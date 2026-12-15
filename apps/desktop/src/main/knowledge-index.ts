import { randomBytes } from "node:crypto";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { KnowledgeDocRecord, KnowledgePage, OperatorSearchKnowledgeInput } from "../shared/im-operator";
import { extractSnippet, prepareKnowledge, queryTerms } from "./knowledge-chunks";
import { memoryReadScope, type MemoryReader } from "./operator-memory-service";

export type KnowledgeScope = { clause: string; params: string[] };
export type VectorHit = { rowid: number; distance: number };
export function knowledgeScope(
  actor: MemoryReader,
  input: Partial<OperatorSearchKnowledgeInput>,
  taskProject?: string,
): KnowledgeScope {
  const scope = memoryReadScope(actor);
  const parts = ["1"];
  const params: string[] = [];
  if (!scope.all) {
    parts.push(
      "(d.visibility_scope='external_safe' OR (d.visibility_scope='project_shared' AND d.project_path IN (SELECT value FROM json_each(?))))",
    );
    params.push(JSON.stringify(scope.projects));
  }
  if (taskProject) {
    parts.push("(d.project_path IS NULL OR d.project_path=?)");
    params.push(path.resolve(taskProject));
  }
  if (input.projectPath?.trim()) {
    parts.push("d.project_path=?");
    params.push(path.resolve(input.projectPath.trim()));
  }
  const named = [...(input.query ?? "").matchAll(/《([^》\n]{1,160})》/gu)].map((m) => m[1]!);
  if (named.length) {
    parts.push("d.title IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(named));
  }
  if (input.docId) {
    parts.push("d.id=?");
    params.push(input.docId);
  }
  return { clause: parts.join(" AND "), params };
}

type Candidate = {
  id: number;
  doc_id: string;
  seq: number;
  reference: string;
  heading: string;
  text: string;
  context: string;
  start: number;
  end: number;
  title: string;
  purpose: string;
};
const joined = `operator_knowledge_chunks c JOIN operator_knowledge_docs d ON d.id=c.doc_id
 JOIN operator_knowledge_versions v ON v.doc_id=c.doc_id AND v.revision=c.revision AND v.file=d.local_markdown_path AND v.stamp=d.updated_at`;
const columns = "c.id,c.doc_id,c.seq,c.reference,c.heading,c.text,c.context,c.start,c.end,d.title,d.purpose";

export class KnowledgeIndex {
  constructor(
    readonly db: DatabaseSync,
    private readonly getDoc: (id: string) => KnowledgeDocRecord | undefined,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS operator_knowledge_versions(
        doc_id TEXT PRIMARY KEY REFERENCES operator_knowledge_docs(id) ON DELETE CASCADE,
        revision TEXT NOT NULL, body_hash TEXT NOT NULL, stamp TEXT NOT NULL, file TEXT NOT NULL,
        splitter INTEGER NOT NULL, local_only INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS operator_knowledge_chunks(
        id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id TEXT NOT NULL REFERENCES operator_knowledge_docs(id) ON DELETE CASCADE,
        revision TEXT NOT NULL, seq INTEGER NOT NULL, heading TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL,
        text TEXT NOT NULL, context TEXT NOT NULL, hash TEXT NOT NULL, reference TEXT UNIQUE NOT NULL,
        generation INTEGER NOT NULL DEFAULT 0, UNIQUE(doc_id, revision, seq)
      );
      CREATE TABLE IF NOT EXISTS operator_knowledge_citations(
        message_id TEXT NOT NULL, reference TEXT NOT NULL REFERENCES operator_knowledge_chunks(reference) ON DELETE CASCADE,
        PRIMARY KEY(message_id,reference)
      );
      CREATE INDEX IF NOT EXISTS operator_kb_cited ON operator_knowledge_citations(reference);
      CREATE INDEX IF NOT EXISTS operator_kb_generation ON operator_knowledge_chunks(generation);
      CREATE VIRTUAL TABLE IF NOT EXISTS operator_knowledge_chunks_fts USING fts5(title,heading,body);
      CREATE TABLE IF NOT EXISTS operator_knowledge_index_state(
        id INTEGER PRIMARY KEY CHECK(id=1), generation INTEGER NOT NULL, fingerprint TEXT NOT NULL, error TEXT
      );
      INSERT OR IGNORE INTO operator_knowledge_index_state VALUES(1,1,'',NULL);
      CREATE TABLE IF NOT EXISTS operator_knowledge_files(file TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS operator_knowledge_cleanup(id INTEGER PRIMARY KEY);
      CREATE TRIGGER IF NOT EXISTS operator_kb_delete AFTER DELETE ON operator_knowledge_chunks BEGIN
        DELETE FROM operator_knowledge_chunks_fts WHERE rowid=old.id;
        INSERT OR IGNORE INTO operator_knowledge_cleanup SELECT old.id WHERE old.generation>0;
      END;
    `);
  }

  pendingDocs() {
    return this.db
      .prepare(`SELECT d.id FROM operator_knowledge_docs d LEFT JOIN operator_knowledge_versions v ON v.doc_id=d.id
      WHERE v.doc_id IS NULL OR v.splitter<>1 OR v.stamp<>d.updated_at OR v.file<>d.local_markdown_path`)
      .all() as { id: string }[];
  }

  // Called inside the same write transaction as the document pointer and legacy index.
  replace(doc: KnowledgeDocRecord, data: ReturnType<typeof prepareKnowledge>) {
    const prev = this.db.prepare("SELECT * FROM operator_knowledge_versions WHERE doc_id=?").get(doc.id);
    const local = doc.localOnly === undefined ? Number(prev?.local_only ?? 0) : Number(doc.localOnly);
    this.db
      .prepare("INSERT OR REPLACE INTO operator_knowledge_versions VALUES(?,?,?,?,?,1,?)")
      .run(doc.id, data.revision, data.bodyHash, doc.updatedAt, doc.localMarkdownPath, local);
    if (prev?.revision === data.revision && prev.splitter === 1) {
      if (local && !prev.local_only) {
        this.db
          .prepare(
            "INSERT OR IGNORE INTO operator_knowledge_cleanup SELECT id FROM operator_knowledge_chunks WHERE doc_id=? AND generation>0",
          )
          .run(doc.id);
        this.db.prepare("UPDATE operator_knowledge_chunks SET generation=0 WHERE doc_id=?").run(doc.id);
      }
      return;
    }
    this.db.prepare("DELETE FROM operator_knowledge_chunks WHERE doc_id=?").run(doc.id);
    const insert =
      this.db.prepare(`INSERT INTO operator_knowledge_chunks(doc_id,revision,seq,heading,start,end,text,context,hash,reference)
      VALUES(?,?,?,?,?,?,?,?,?,?)`);
    const fts = this.db.prepare(
      "INSERT INTO operator_knowledge_chunks_fts(rowid,title,heading,body) VALUES(?,?,?,?)",
    );
    data.chunks.forEach((c, seq) => {
      const row = insert.run(
        doc.id,
        data.revision,
        seq,
        c.heading,
        c.start,
        c.end,
        c.text,
        c.context,
        c.hash,
        randomBytes(12).toString("hex"),
      );
      fts.run(row.lastInsertRowid, data.titleTokens, c.sectionTokens, c.tokens);
    });
  }

  referenceAt(docId: string, offset: number) {
    return this.db
      .prepare(`SELECT c.reference FROM ${joined} WHERE d.id=? AND c.end>? ORDER BY c.seq LIMIT 1`)
      .get(docId, offset)?.reference as string | undefined;
  }

  lookup(
    scope: KnowledgeScope,
    reference?: string,
  ):
    | { id: string; start: number; end: number; heading: string; body_hash: string }
    | { id: string; start?: never }
    | undefined {
    if (reference) {
      return this.db
        .prepare(`SELECT d.id,c.start,c.end,c.heading,v.body_hash FROM ${joined}
        WHERE c.reference=? AND ${scope.clause}`)
        .get(reference, ...scope.params) as
        | { id: string; start: number; end: number; heading: string; body_hash: string }
        | undefined;
    }
    return this.db
      .prepare(`SELECT d.id FROM operator_knowledge_docs d WHERE ${scope.clause}`)
      .get(...scope.params) as { id: string } | undefined;
  }

  private excerpt(row: Candidate, terms: string[]) {
    let text = row.text;
    // Merge short consecutive paragraphs only within the same authorized document and section.
    if (text.length < 120 && !text.includes("|") && !row.context) {
      const neighbors = this.db
        .prepare(`SELECT c.seq,c.text FROM ${joined} WHERE d.id=? AND c.heading=?
        AND c.seq IN (?,?) ORDER BY c.seq`)
        .all(row.doc_id, row.heading, row.seq - 1, row.seq + 1);
      for (const next of neighbors) {
        const part = String(next.text);
        if (part.includes("|") || text.length + part.length >= 120 || /^(?:~~~|\x60{3})/u.test(part))
          continue;
        text = Number(next.seq) < row.seq ? part + "\n" + text : text + "\n" + part;
      }
    }
    return extractSnippet(text, row.context, terms);
  }

  page(
    scope: KnowledgeScope,
    input: OperatorSearchKnowledgeInput,
    vectors: VectorHit[] = [],
    automatic = false,
  ): KnowledgePage {
    const { clause, params } = scope;
    const limit = Math.max(1, Math.min(100, Math.floor(input.limit ?? 10)));
    const offset = Math.max(0, Math.floor(input.cursor ?? 0));
    const query = input.query.trim();
    const page = (docs: KnowledgeDocRecord[], total: number): KnowledgePage => ({
      docs,
      total,
      mode: "fulltext",
      ...(offset + limit < total ? { nextCursor: offset + limit } : {}),
    });
    if (!query) {
      const from = " FROM operator_knowledge_docs d WHERE " + clause;
      const total = Number(this.db.prepare("SELECT count(*) n" + from).get(...params)!.n);
      const ids = this.db
        .prepare("SELECT d.id" + from + " ORDER BY d.updated_at DESC,d.id LIMIT ? OFFSET ?")
        .all(...params, limit, offset);
      return page(
        ids.map((r) => this.getDoc(String(r.id))!),
        total,
      );
    }
    const { terms, match } = queryTerms(query);
    const best = new Map<string, { row: Candidate; score: number }>();
    const semantic = new Map<number, { distance: number; vector: number }>();
    vectors.forEach(({ rowid, distance }, rank) => {
      if (Number.isFinite(distance) && distance <= 0.36)
        semantic.set(rowid, { distance, vector: 1 / (61 + rank) });
    });
    // Stream lexical matches and retain just the best evidence per document.
    function merge(row: Candidate, lexical: number) {
      const { distance, vector } = semantic.get(row.id) ?? { distance: Infinity, vector: 0 };
      semantic.delete(row.id);
      const haystack = [row.title, row.purpose, row.heading, row.context, row.text].join("\n").toLowerCase();
      const matched = terms.filter((term) => haystack.includes(term)).length;
      const exact = haystack.includes(query.toLowerCase());
      const coverage = matched / Math.max(1, terms.length);
      if (automatic && !exact && distance > 0.3 && (coverage < 0.5 || !matched)) return;
      const score = lexical + vector + coverage * 0.025 + (exact ? 0.02 : 0);
      if ((best.get(row.doc_id)?.score ?? -1) < score) best.set(row.doc_id, { row, score });
    }
    if (match) {
      const rows = this.db
        .prepare(`SELECT ${columns} FROM operator_knowledge_chunks_fts f
        JOIN ${joined} WHERE f.rowid=c.id AND operator_knowledge_chunks_fts MATCH ? AND ${clause}
        ORDER BY bm25(operator_knowledge_chunks_fts,4,3,1),c.id`)
        .iterate(match, ...params);
      let rank = 0;
      for (const result of rows) merge(result as Candidate, 1 / (61 + rank++));
    }
    if (semantic.size) {
      const valid = this.db.prepare(
        `SELECT ${columns} FROM ${joined} WHERE c.id=? AND v.local_only=0 AND ${clause}`,
      );
      for (const id of semantic.keys()) {
        const row = valid.get(id, ...params) as Candidate | undefined;
        if (row) merge(row, 0);
      }
    }
    return page(
      [...best.values()]
        .sort((a, b) => b.score - a.score)
        .slice(offset, offset + limit)
        .map(({ row }) => ({
          ...this.getDoc(row.doc_id)!,
          match: {
            reference: row.reference,
            heading: row.heading,
            start: row.start,
            end: row.end,
            snippet: this.excerpt(row, terms),
          },
        })),
      best.size,
    );
  }
}
