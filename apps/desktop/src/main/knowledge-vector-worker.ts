import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { getLoadablePath } from "sqlite-vec";
import type { KnowledgeScope } from "./knowledge-index";

export type VectorJob = {
  generation: number;
  dimension: number;
  fingerprint: string;
  rows?: Array<{ id: number; hash: string; vector: Float32Array }>;
  query?: { scope: KnowledgeScope; vector: Float32Array; k: number };
};

const db = new DatabaseSync(workerData.file, { allowExtension: true });
try {
  db.loadExtension(getLoadablePath().replace(/app\.asar([\\/])/u, "app.asar.unpacked$1"));
} finally {
  db.enableLoadExtension(false);
}
db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL");

function execute(job: VectorJob) {
  const { generation, dimension, fingerprint, query } = job;
  if (
    !Number.isSafeInteger(generation) ||
    generation < 1 ||
    !Number.isSafeInteger(dimension) ||
    (fingerprint && (dimension < 1 || dimension > 8192))
  )
    throw new Error("dimension");
  const table = "operator_knowledge_vec_" + generation;
  const visible = `FROM operator_knowledge_chunks c JOIN operator_knowledge_docs d ON d.id=c.doc_id
    JOIN operator_knowledge_versions v ON v.doc_id=d.id AND v.revision=c.revision
    WHERE v.local_only=0 AND v.file=d.local_markdown_path AND v.stamp=d.updated_at`;
  db.exec(query ? "BEGIN" : "BEGIN IMMEDIATE");
  try {
    let result: unknown[] = [];
    const current = db
      .prepare("SELECT 1 FROM operator_knowledge_index_state WHERE id=1 AND generation=? AND fingerprint=?")
      .get(generation, fingerprint);
    if (current && query && fingerprint) {
      const { scope, k, vector } = query;
      result = db
        .prepare(`SELECT rowid,distance FROM ${table} WHERE embedding MATCH ? AND k=? AND rowid IN (
        SELECT c.id ${visible} AND c.generation=? AND ${scope.clause}) ORDER BY distance`)
        .all(vector, BigInt(k), generation, ...scope.params);
    } else if (current) {
      for (const { name } of db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'operator_knowledge_vec_%'")
        .all()) {
        if (
          typeof name === "string" &&
          /^operator_knowledge_vec_\d+$/u.test(name) &&
          (!fingerprint || name !== table)
        )
          db.exec("DROP TABLE " + name);
      }
      if (fingerprint) {
        db.exec(
          `CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING vec0(embedding float[${dimension}] distance_metric=cosine)`,
        );
        const remove = db.prepare("DELETE FROM " + table + " WHERE rowid=?");
        for (const { id } of db.prepare("SELECT id FROM operator_knowledge_cleanup").all())
          remove.run(BigInt(Number(id)));
        const check = db.prepare(`SELECT 1 ${visible} AND c.id=? AND c.hash=? AND c.generation<>?`);
        const insert = db.prepare("INSERT INTO " + table + "(rowid,embedding) VALUES(?,?)");
        const mark = db.prepare("UPDATE operator_knowledge_chunks SET generation=? WHERE id=?");
        for (const row of job.rows ?? []) {
          if (!check.get(row.id, row.hash, generation)) continue;
          insert.run(BigInt(row.id), row.vector);
          mark.run(generation, row.id);
        }
      }
      db.exec("DELETE FROM operator_knowledge_cleanup");
    }
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

parentPort!.on("message", ({ id, job }: { id: number; job: VectorJob }) => {
  try {
    parentPort!.postMessage({ id, result: execute(job) });
  } catch (error) {
    parentPort!.postMessage({
      id,
      error:
        error instanceof Error && error.message === "dimension" ? "向量维度不受支持" : "向量索引读写失败",
    });
  }
});
