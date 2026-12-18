import { type KnowledgePage, OWNER_PRINCIPAL_ID } from "../shared/im-operator";
import { digest, short, shouldRecallKnowledge } from "./knowledge-chunks";
import { knowledgeScope } from "./knowledge-index";
import { KnowledgeVectors } from "./knowledge-vectors";
import {
  type MemoryReadCaller,
  type MemoryReader,
  PUBLIC_MEMORY_PREVIEW,
  resolveAssistantPrincipal,
} from "./operator-memory-service";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ExternalDocumentWriteRequest, ExternalDocumentWriteResult } from "../shared/external-document";
import type {
  KnowledgeDocDetail,
  KnowledgeDocRecord,
  KnowledgeWritePolicy,
  MemoryVisibilityScope,
  OperatorIngestKnowledgeUrlInput,
  OperatorSaveLocalKnowledgeInput,
  OperatorSearchKnowledgeInput,
  OperatorUpdateKnowledgeMetaInput,
  OperatorWriteKnowledgeFeishuInput,
  OperatorWriteKnowledgeFeishuResult,
  TriageState,
} from "../shared/im-operator";
import type { FetchedFeishuDocument } from "./feishu-im-adapter";
import {
  buildKnowledgeMarkdownDocument,
  convertFeishuDocxBlocksToMarkdown,
  deriveKnowledgeSummary,
  parseFeishuDocumentUrl,
  splitKnowledgeMarkdownFrontmatter,
} from "./feishu-docx-markdown";
import type { OperatorStore } from "./operator-store";

export interface OperatorKnowledgeIngestResult {
  doc: KnowledgeDocDetail;
  alreadyExisted: boolean;
  fetchedRemote: boolean;
}

export interface OperatorKnowledgeServiceDeps {
  dataDir: string;
  /** Optional explicit directory for organized Markdown knowledge documents. */
  knowledgeDir?: string;
  store: OperatorStore;
  fetchFeishuDocument: (url: string, channelId?: string) => Promise<FetchedFeishuDocument>;
  writeFeishuDocument?: (
    request: ExternalDocumentWriteRequest,
    channelId?: string,
  ) => Promise<ExternalDocumentWriteResult>;
  onChanged?: () => void;
}

function nowIso(): string {
  return new Date().toISOString();
}

function writeFileAtomic(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = filePath + ".tmp";
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

export type KnowledgeCaller =
  | MemoryReadCaller
  | { channelId: string; senderPlatformId: string; expectedPrincipalId?: string; group: true };

export function knowledgeLines(items: TriageState["recalledKnowledge"]) {
  return items.map(
    (k) =>
      `- ${k.reference ? "[" + k.reference + "] " : ""}${k.title}${k.heading ? " › " + k.heading : ""}　${k.snippet}`,
  );
}

export class OperatorKnowledgeService {
  readonly knowledgeDir: string;
  readonly vectors: KnowledgeVectors;
  private failures = new Map<string, string>();
  private migrating = false;
  private get index() {
    return this.deps.store.knowledgeIndex;
  }

  constructor(private readonly deps: OperatorKnowledgeServiceDeps) {
    this.knowledgeDir = deps.knowledgeDir
      ? path.resolve(deps.knowledgeDir)
      : path.join(deps.dataDir, "operator-knowledge");
    this.vectors = new KnowledgeVectors(deps.store, () => deps.onChanged?.());
    this.migrate();
  }

  status() {
    return this.vectors.status([...this.failures.values()]);
  }

  // Only remove files registered by this service. Never glob a directory of user documents.
  private recoverWrites() {
    const db = this.index.db;
    for (const { file } of db.prepare("SELECT file FROM operator_knowledge_files").all()) {
      if (typeof file !== "string" || path.dirname(file) !== this.knowledgeDir) continue;
      try {
        if (!db.prepare("SELECT 1 FROM operator_knowledge_docs WHERE local_markdown_path=?").get(file))
          fs.rmSync(file, { force: true });
        fs.rmSync(file + ".tmp", { force: true });
        db.prepare("DELETE FROM operator_knowledge_files WHERE file=?").run(file);
        this.failures.delete(file);
      } catch {
        this.failures.set(file, "旧版文件清理失败");
      }
    }
  }

  migrate() {
    if (this.migrating) return;
    this.recoverWrites();
    this.migrating = true;
    const pending = this.index.pendingDocs();
    const next = () => {
      if (this.deps.store.onClosing.signal.aborted) return;
      for (const { id } of pending.splice(0, 4)) {
        const doc = this.deps.store.getKnowledgeDoc(id);
        if (!doc) continue;
        try {
          // AssistantRegistry moved legacy operator-knowledge along with the database.
          if (
            path.basename(path.dirname(doc.localMarkdownPath)) === "operator-knowledge" &&
            path.basename(doc.localMarkdownPath) === doc.id + ".md" &&
            !fs.existsSync(doc.localMarkdownPath)
          ) {
            doc.localMarkdownPath = path.join(this.knowledgeDir, path.basename(doc.localMarkdownPath));
          }
          if (path.resolve(path.dirname(doc.localMarkdownPath)) !== path.resolve(this.knowledgeDir))
            throw new Error("invalid directory");
          const body = splitKnowledgeMarkdownFrontmatter(
            fs.readFileSync(doc.localMarkdownPath, "utf8"),
          ).body.trim();
          if (!body) throw new Error("empty");
          this.deps.store.saveKnowledgeDoc(doc, body);
          this.failures.delete(id);
        } catch {
          this.failures.set(id, doc.title);
        }
      }
      this.vectors.schedule();
      this.deps.onChanged?.();
      if (pending.length) setImmediate(next);
      else this.migrating = false;
    };
    if (pending.length) setImmediate(next);
    else this.migrating = false;
  }

  private getMarkdownPath(docId: string): string {
    return path.join(this.knowledgeDir, `${docId}.${randomUUID()}.md`);
  }

  private save(record: KnowledgeDocRecord, body: string, markdown: string) {
    const previous = this.deps.store.getKnowledgeDoc(record.id);
    const file =
      record.localMarkdownPath === previous?.localMarkdownPath
        ? this.getMarkdownPath(record.id)
        : record.localMarkdownPath;
    const track = this.index.db.prepare("INSERT OR IGNORE INTO operator_knowledge_files VALUES(?)");
    track.run(file);
    if (previous) track.run(previous.localMarkdownPath);
    let saved: KnowledgeDocRecord;
    try {
      writeFileAtomic(file, markdown);
      saved = this.deps.store.saveKnowledgeDoc({ ...record, localMarkdownPath: file }, body);
    } finally {
      this.recoverWrites();
    }
    this.failures.delete(record.id);
    this.vectors.schedule();
    return saved;
  }

  principal(caller: KnowledgeCaller): MemoryReader {
    if (caller === PUBLIC_MEMORY_PREVIEW) return { id: "public", role: "guest", allowedProjects: [] };
    const principal = resolveAssistantPrincipal(this.deps.store, caller, "知识库");
    if (typeof caller === "object" && "group" in caller && caller.group)
      return { id: principal.id, role: "guest", allowedProjects: [] };
    return principal;
  }

  requireOwner(caller: KnowledgeCaller) {
    const p = this.principal(caller);
    if (p.id !== OWNER_PRINCIPAL_ID || p.role !== "owner") throw new Error("仅主人可管理知识库。");
  }

  visibleDoc(caller: KnowledgeCaller, docId: string, project?: string) {
    if (!docId || !this.index.lookup(knowledgeScope(this.principal(caller), { docId }, project)))
      throw new Error("资料不存在或无权访问。");
    return this.deps.store.getKnowledgeDoc(docId)!;
  }

  verify(caller: KnowledgeCaller, hits: TriageState["recalledKnowledge"]) {
    for (const hit of hits) {
      if (
        !hit.reference ||
        !this.index.lookup(knowledgeScope(this.principal(caller), { docId: hit.docId }), hit.reference)
      )
        throw new Error("知识库权限或原文已变更，已停止投递。");
    }
  }

  verifyReferences(caller: KnowledgeCaller, refs: string[]) {
    const scope = knowledgeScope(this.principal(caller), {});
    if (refs.some((ref) => !ref || !this.index.lookup(scope, ref)))
      throw new Error("知识资料已变更或超出接收人可见范围。");
  }

  bindCitation(messageId: string, reference: string) {
    const hit = this.index.lookup(knowledgeScope(this.principal(OWNER_PRINCIPAL_ID), {}), reference);
    if (!hit || hit.start === undefined) return undefined;
    this.index.db
      .prepare("INSERT OR IGNORE INTO operator_knowledge_citations VALUES(?,?)")
      .run(messageId, reference);
    const title = this.deps.store.getKnowledgeDoc(hit.id)!.title;
    return short([title, hit.heading].filter(Boolean).join(" › "), 64).replace(/[【】|]/gu, " ");
  }

  openCitation(messageId: string, reference: string) {
    if (
      !this.index.db
        .prepare("SELECT 1 FROM operator_knowledge_citations WHERE message_id=? AND reference=?")
        .get(messageId, reference)
    )
      throw new Error("知识引用已失效或无权读取。");
    return this.read(OWNER_PRINCIPAL_ID, { reference });
  }

  read(
    caller: KnowledgeCaller,
    input: { docId?: string; reference?: string; offset?: number; limit?: number },
    project?: string,
  ) {
    if (!input.docId && !input.reference) throw new Error("请提供 docId 或 reference。");
    const hit = this.index.lookup(knowledgeScope(this.principal(caller), input, project), input.reference);
    if (!hit) throw new Error("知识引用已失效或无权读取。");
    const doc = this.deps.store.getKnowledgeDoc(hit.id)!;
    if (
      path.resolve(path.dirname(doc.localMarkdownPath)) !== path.resolve(this.knowledgeDir) ||
      !fs.existsSync(doc.localMarkdownPath)
    )
      throw new Error("知识库原文文件缺失。");
    const body = splitKnowledgeMarkdownFrontmatter(
      fs.readFileSync(doc.localMarkdownPath, "utf8"),
    ).body.trim();
    const located = hit.start !== undefined ? hit : undefined;
    if (located && digest(body) !== located.body_hash) throw new Error("原文已修改，知识引用已失效。");
    const offset = Math.max(0, Math.floor(input.offset ?? (located ? Math.max(0, located.start - 450) : 0)));
    const limit = Math.max(1, Math.min(16000, Math.floor(input.limit ?? (located ? 2000 : 8000))));
    const content = body.slice(offset, offset + limit);
    const reference = input.reference || this.index.referenceAt(doc.id, offset);
    return {
      id: doc.id,
      docId: doc.id,
      title: doc.title,
      purpose: doc.purpose,
      sourcePlatform: doc.sourcePlatform,
      visibilityScope: doc.visibilityScope,
      updatedAt: doc.updatedAt,
      syncedAt: doc.syncedAt,
      ...(this.principal(caller).role === "owner" ? { sourceUrl: doc.sourceUrl } : {}),
      ...(reference ? { reference } : {}),
      ...(located ? { heading: located.heading, start: located.start, end: located.end } : {}),
      offset,
      nextOffset: offset + content.length,
      hasMore: offset + content.length < body.length,
      totalLength: body.length,
      content,
    };
  }

  listDocs(limit = 100): KnowledgeDocRecord[] {
    return this.deps.store.listKnowledgeDocs(limit);
  }

  readDocDetail(docId: string): KnowledgeDocDetail {
    const doc = this.deps.store.getKnowledgeDoc(docId);
    if (!doc) {
      throw new Error(`知识库文档不存在：${docId}`);
    }
    if (!fs.existsSync(doc.localMarkdownPath)) {
      throw new Error(
        `本地 Markdown 文件缺失（${doc.localMarkdownPath}），请点击「从远端显式刷新」重新同步。`,
      );
    }
    const markdownContent = fs.readFileSync(doc.localMarkdownPath, "utf8");
    return {
      ...doc,
      markdownContent,
    };
  }

  /**
   * Create or update a local Markdown knowledge document directly without requiring an external Feishu link.
   * Available to both personal and work assistants within their isolated knowledge directory & SQLite FTS5 index.
   */
  saveLocalDoc(input: OperatorSaveLocalKnowledgeInput): KnowledgeDocDetail {
    const title = input.title.trim();
    if (!title) {
      throw new Error("知识文档标题不能为空。");
    }
    const cleanBody = splitKnowledgeMarkdownFrontmatter(input.markdownContent).body.trim();
    if (!cleanBody) {
      throw new Error("知识文档正文不能为空。");
    }

    const existing = input.id?.trim() ? this.deps.store.getKnowledgeDoc(input.id.trim()) : undefined;
    if (input.id?.trim() && !existing) {
      throw new Error(`知识库文档不存在：${input.id.trim()}`);
    }
    if (existing && existing.sourcePlatform !== "manual") {
      throw new Error(
        `文档《${existing.title}》来源于 ${existing.sourcePlatform}，请使用远端刷新或写回流程更新。`,
      );
    }

    const visibilityScope: MemoryVisibilityScope =
      input.visibilityScope ?? existing?.visibilityScope ?? "owner_only";
    const resolvedProjectPath =
      input.projectPath === null
        ? undefined
        : input.projectPath !== undefined
          ? input.projectPath.trim()
            ? path.resolve(input.projectPath.trim())
            : undefined
          : existing?.projectPath;

    if (visibilityScope === "project_shared" && !resolvedProjectPath) {
      throw new Error("可见范围为「项目共享 (project_shared)」时必须绑定所属项目。");
    }

    const docId = existing?.id ?? `kdoc_${randomUUID().slice(0, 12)}`;
    const now = nowIso();
    const purpose = input.purpose !== undefined ? input.purpose.trim() : (existing?.purpose ?? "");
    const localMarkdownPath = this.getMarkdownPath(docId);

    const fullMarkdown = buildKnowledgeMarkdownDocument(
      {
        id: docId,
        title,
        sourcePlatform: "manual",
        sourceType: "markdown",
        sourceUrl: "",
        remoteToken: docId,
        purpose,
        visibilityScope,
        ...(resolvedProjectPath ? { projectPath: resolvedProjectPath } : {}),
        syncedAt: now,
        unsupportedBlockCount: 0,
      },
      cleanBody,
    );

    const record: KnowledgeDocRecord = {
      id: docId,
      ...(input.localOnly !== undefined ? { localOnly: input.localOnly } : {}),
      sourcePlatform: "manual",
      sourceType: "markdown",
      sourceUrl: "",
      remoteToken: docId,
      title,
      purpose,
      summary: deriveKnowledgeSummary(cleanBody),
      visibilityScope,
      writePolicy: existing?.writePolicy ?? "read_only",
      ...(resolvedProjectPath ? { projectPath: resolvedProjectPath } : {}),
      localMarkdownPath,
      contentCharCount: cleanBody.length,
      unsupportedBlockCount: 0,
      syncedAt: now,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const saved = this.save(record, cleanBody, fullMarkdown);
    this.deps.onChanged?.();
    return {
      ...saved,
      markdownContent: fullMarkdown,
    };
  }

  async ingestUrl(
    input: OperatorIngestKnowledgeUrlInput,
    caller?: KnowledgeCaller,
  ): Promise<OperatorKnowledgeIngestResult> {
    if (caller !== undefined) this.requireOwner(caller);
    const parsed = parseFeishuDocumentUrl(input.url);
    const existing = this.deps.store.findKnowledgeDocByRemote("feishu", parsed.token);

    if (existing && !input.forceRefresh && fs.existsSync(existing.localMarkdownPath)) {
      return {
        doc: this.readDocDetail(existing.id),
        alreadyExisted: true,
        fetchedRemote: false,
      };
    }

    const visibilityScope: MemoryVisibilityScope =
      input.visibilityScope ?? existing?.visibilityScope ?? "owner_only";
    const resolvedProjectPath =
      input.projectPath === null
        ? undefined
        : input.projectPath?.trim()
          ? path.resolve(input.projectPath.trim())
          : existing?.projectPath;

    if (visibilityScope === "project_shared" && !resolvedProjectPath) {
      throw new Error("可见范围为「项目共享 (project_shared)」时必须绑定所属项目。");
    }

    const fetched = await this.deps.fetchFeishuDocument(parsed.normalizedUrl, input.channelId);
    if (caller !== undefined) this.requireOwner(caller);
    if (
      this.deps.store.findKnowledgeDocByRemote("feishu", parsed.token)?.localMarkdownPath !==
      existing?.localMarkdownPath
    )
      throw new Error("拉取期间本地文档已变更，请重试。");
    const docId = existing?.id ?? `kdoc_${randomUUID().slice(0, 12)}`;
    const now = nowIso();
    const purpose = input.purpose?.trim() ?? existing?.purpose ?? "";
    const localMarkdownPath = this.getMarkdownPath(docId);

    const converted = convertFeishuDocxBlocksToMarkdown({
      blocks: fetched.blocks,
      frontmatter: {
        id: docId,
        title: fetched.title,
        sourcePlatform: "feishu",
        sourceType: fetched.sourceType,
        sourceUrl: fetched.sourceUrl,
        remoteToken: fetched.remoteToken,
        ...(fetched.revisionId !== undefined ? { remoteRevision: fetched.revisionId } : {}),
        purpose,
        visibilityScope,
        ...(resolvedProjectPath ? { projectPath: resolvedProjectPath } : {}),
        syncedAt: now,
      },
    });

    const record: KnowledgeDocRecord = {
      id: docId,
      ...(input.localOnly !== undefined ? { localOnly: input.localOnly } : {}),
      sourcePlatform: "feishu",
      sourceType: fetched.sourceType,
      sourceUrl: fetched.sourceUrl,
      remoteToken: fetched.remoteToken,
      ...(fetched.revisionId !== undefined ? { remoteRevision: fetched.revisionId } : {}),
      title: fetched.title,
      purpose,
      summary: converted.summary,
      visibilityScope,
      writePolicy: existing?.writePolicy ?? "owner_confirm",
      ...(resolvedProjectPath ? { projectPath: resolvedProjectPath } : {}),
      localMarkdownPath,
      contentCharCount: converted.markdownBody.length,
      unsupportedBlockCount: converted.unsupportedBlockCount,
      syncedAt: now,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const saved = this.save(record, converted.markdownBody, converted.fullMarkdown);
    this.deps.onChanged?.();

    return {
      doc: {
        ...saved,
        markdownContent: converted.fullMarkdown,
      },
      alreadyExisted: Boolean(existing),
      fetchedRemote: true,
    };
  }

  async refreshDoc(
    docId: string,
    channelId?: string,
    caller?: KnowledgeCaller,
  ): Promise<OperatorKnowledgeIngestResult> {
    const existing = this.deps.store.getKnowledgeDoc(docId);
    if (!existing) {
      throw new Error(`知识库文档不存在：${docId}`);
    }
    if (existing.sourcePlatform !== "feishu") {
      throw new Error(`文档来源为 ${existing.sourcePlatform}，暂不支持远端刷新。`);
    }
    return this.ingestUrl(
      {
        url: existing.sourceUrl,
        ...(channelId ? { channelId } : {}),
        purpose: existing.purpose,
        visibilityScope: existing.visibilityScope,
        projectPath: existing.projectPath ?? null,
        forceRefresh: true,
      },
      caller,
    );
  }

  updateDocMeta(input: OperatorUpdateKnowledgeMetaInput): KnowledgeDocDetail {
    const existing = this.deps.store.getKnowledgeDoc(input.id);
    if (!existing) {
      throw new Error(`知识库文档不存在：${input.id}`);
    }

    const nextTitle = input.title?.trim() || existing.title;
    const nextPurpose = input.purpose !== undefined ? input.purpose.trim() : existing.purpose;
    const nextVisibility = input.visibilityScope ?? existing.visibilityScope;
    const nextWritePolicy: KnowledgeWritePolicy =
      input.writePolicy ?? existing.writePolicy ?? "owner_confirm";
    const nextProjectPath =
      input.projectPath === null
        ? undefined
        : input.projectPath !== undefined
          ? input.projectPath.trim()
            ? path.resolve(input.projectPath.trim())
            : undefined
          : existing.projectPath;

    if (nextVisibility === "project_shared" && !nextProjectPath) {
      throw new Error("可见范围为「项目共享 (project_shared)」时必须绑定所属项目。");
    }

    const rawDisk = this.readDocDetail(existing.id).markdownContent;
    const { body } = splitKnowledgeMarkdownFrontmatter(rawDisk);
    const updatedAt = nowIso();
    const rebuilt = buildKnowledgeMarkdownDocument(
      {
        id: existing.id,
        title: nextTitle,
        sourcePlatform: existing.sourcePlatform,
        sourceType: existing.sourceType,
        sourceUrl: existing.sourceUrl,
        remoteToken: existing.remoteToken,
        ...(existing.remoteRevision !== undefined ? { remoteRevision: existing.remoteRevision } : {}),
        purpose: nextPurpose,
        visibilityScope: nextVisibility,
        ...(nextProjectPath ? { projectPath: nextProjectPath } : {}),
        syncedAt: existing.syncedAt,
        unsupportedBlockCount: existing.unsupportedBlockCount,
      },
      body,
    );

    const updatedRecord: KnowledgeDocRecord = {
      ...existing,
      localOnly: input.localOnly ?? existing.localOnly ?? false,
      title: nextTitle,
      purpose: nextPurpose,
      summary: body.trim() ? deriveKnowledgeSummary(body) : existing.summary,
      visibilityScope: nextVisibility,
      writePolicy: nextWritePolicy,
      ...(nextProjectPath ? { projectPath: nextProjectPath } : {}),
      updatedAt,
    };
    if (!nextProjectPath) {
      delete updatedRecord.projectPath;
    }

    const saved = this.save(updatedRecord, body, rebuilt);
    this.deps.onChanged?.();
    return {
      ...saved,
      markdownContent: rebuilt,
    };
  }

  /**
   * M5 Write-back: Creates a new Feishu docx or updates (replace/append) an existing
   * Feishu docx/wiki-docx with optimistic revision_id lock, then immediately syncs
   * the local organized Markdown file & SQLite FTS5 index.
   */
  async writeToFeishu(input: OperatorWriteKnowledgeFeishuInput): Promise<OperatorWriteKnowledgeFeishuResult> {
    if (!this.deps.writeFeishuDocument) {
      throw new Error("当前未配置飞书云文档写回能力（ExternalDocumentProvider.writeDocument 不可用）。");
    }

    const existing = input.docId ? this.deps.store.getKnowledgeDoc(input.docId) : undefined;
    if (input.docId && !existing) {
      throw new Error(`未找到本地知识库文档：${input.docId}`);
    }

    if (input.mode !== "create" && existing?.writePolicy === "read_only") {
      throw new Error(
        `文档《${existing.title}》的写回策略已设为「只读 (read_only)」，禁止覆写远端飞书文档。`,
      );
    }

    let markdownBody = input.markdownContent;
    if (markdownBody === undefined && existing && fs.existsSync(existing.localMarkdownPath)) {
      const rawDisk = fs.readFileSync(existing.localMarkdownPath, "utf8");
      markdownBody = splitKnowledgeMarkdownFrontmatter(rawDisk).body;
    }
    const cleanBody = (markdownBody ?? "").trim();
    if (!cleanBody) {
      throw new Error("写回飞书文档失败：Markdown 正文内容不能为空。");
    }

    const targetUrl =
      input.mode === "create" ? undefined : (input.targetUrl?.trim() || existing?.sourceUrl || "").trim();
    if (input.mode !== "create" && !targetUrl) {
      throw new Error(`模式为 ${input.mode} 时必须指定目标飞书文档链接或已绑定的知识库 docId。`);
    }

    if (targetUrl) {
      const known = this.deps.store.findKnowledgeDocByRemote(
        "feishu",
        parseFeishuDocumentUrl(targetUrl).token,
      );
      if ((known && known.id !== existing?.id) || (existing?.sourceUrl && targetUrl !== existing.sourceUrl))
        throw new Error("写回链接与知识库文档不符，请核对绑定的 docId。");
    }
    const title = (input.title?.trim() || existing?.title || "未命名文档").trim();
    const expectedRevisionId =
      input.mode !== "create" ? (input.expectedRevisionId ?? existing?.remoteRevision) : undefined;

    const visibilityScope: MemoryVisibilityScope =
      input.visibilityScope ?? existing?.visibilityScope ?? "owner_only";
    const resolvedProjectPath =
      input.projectPath === null
        ? undefined
        : input.projectPath?.trim()
          ? path.resolve(input.projectPath.trim())
          : existing?.projectPath;
    if (visibilityScope === "project_shared" && !resolvedProjectPath) {
      throw new Error("可见范围为「项目共享 (project_shared)」时必须绑定所属项目。");
    }

    const written = await this.deps.writeFeishuDocument(
      {
        mode: input.mode,
        title,
        markdownContent: cleanBody,
        ...(targetUrl ? { targetUrl } : {}),
        ...(input.folderToken?.trim() ? { folderToken: input.folderToken.trim() } : {}),
        ...(expectedRevisionId !== undefined ? { expectedRevisionId } : {}),
      },
      input.channelId,
    );

    if (
      existing &&
      this.deps.store.getKnowledgeDoc(existing.id)?.localMarkdownPath !== existing.localMarkdownPath
    )
      throw new Error("飞书已写入，但本地资料已变更，请显式刷新。");
    const now = nowIso();
    const matchedRemote =
      existing && input.mode !== "create"
        ? existing
        : this.deps.store.findKnowledgeDocByRemote("feishu", written.remoteToken);
    const docId = matchedRemote?.id ?? `kdoc_${randomUUID().slice(0, 12)}`;
    const localMarkdownPath = this.getMarkdownPath(docId);
    const purpose = input.purpose?.trim() ?? matchedRemote?.purpose ?? "";
    const writePolicy: KnowledgeWritePolicy =
      input.writePolicy ??
      matchedRemote?.writePolicy ??
      (input.mode === "create" ? "auto_draft" : "owner_confirm");

    let finalLocalBody = cleanBody;
    if (input.mode === "append" && matchedRemote && fs.existsSync(matchedRemote.localMarkdownPath)) {
      const prevBody = splitKnowledgeMarkdownFrontmatter(
        fs.readFileSync(matchedRemote.localMarkdownPath, "utf8"),
      ).body.trim();
      finalLocalBody = prevBody ? `${prevBody}\n\n${cleanBody}` : cleanBody;
    }

    const fullMarkdown = buildKnowledgeMarkdownDocument(
      {
        id: docId,
        title: written.title,
        sourcePlatform: "feishu",
        sourceType: written.sourceType,
        sourceUrl: written.sourceUrl,
        remoteToken: written.remoteToken,
        remoteRevision: written.revisionId,
        purpose,
        visibilityScope,
        ...(resolvedProjectPath ? { projectPath: resolvedProjectPath } : {}),
        syncedAt: now,
        unsupportedBlockCount: 0,
      },
      finalLocalBody,
    );

    const record: KnowledgeDocRecord = {
      id: docId,
      sourcePlatform: "feishu",
      sourceType: written.sourceType,
      sourceUrl: written.sourceUrl,
      remoteToken: written.remoteToken,
      remoteRevision: written.revisionId,
      title: written.title,
      purpose,
      summary: deriveKnowledgeSummary(finalLocalBody),
      visibilityScope,
      writePolicy,
      ...(resolvedProjectPath ? { projectPath: resolvedProjectPath } : {}),
      localMarkdownPath,
      contentCharCount: finalLocalBody.length,
      unsupportedBlockCount: 0,
      syncedAt: now,
      createdAt: matchedRemote?.createdAt ?? now,
      updatedAt: now,
    };

    const saved = this.save(record, finalLocalBody, fullMarkdown);
    this.deps.onChanged?.();

    return {
      doc: {
        ...saved,
        markdownContent: fullMarkdown,
      },
      sourceUrl: written.sourceUrl,
      documentId: written.documentId,
      revisionId: written.revisionId,
      blocksWritten: written.blocksWritten,
      warnings: written.warnings,
    };
  }

  deleteDoc(docId: string): { deleted: boolean } {
    const existing = this.deps.store.getKnowledgeDoc(docId);
    if (!existing) return { deleted: false };
    this.index.db
      .prepare("INSERT OR IGNORE INTO operator_knowledge_files VALUES(?)")
      .run(existing.localMarkdownPath);
    this.deps.store.deleteKnowledgeDoc(docId);
    this.failures.delete(docId);
    this.recoverWrites();
    this.vectors.schedule();
    this.deps.onChanged?.();
    return { deleted: true };
  }

  // Local management preview. Model tools always pass a separately verified caller.
  searchLocal(input: OperatorSearchKnowledgeInput): KnowledgeDocRecord[] {
    return this.index.page(
      knowledgeScope(this.principal(input.principalId ?? OWNER_PRINCIPAL_ID), input),
      input,
    ).docs;
  }

  async search(
    caller: KnowledgeCaller,
    input: OperatorSearchKnowledgeInput,
    project?: string,
    automatic = false,
  ): Promise<KnowledgePage> {
    const actor = this.principal(caller);
    const scope = knowledgeScope(actor, input, project);
    const result = await this.vectors.search(
      input.query.trim(),
      scope,
      (input.cursor ?? 0) + (input.limit ?? 10) * 4,
    );
    const current = this.principal(caller);
    if (
      current.id !== actor.id ||
      current.role !== actor.role ||
      JSON.stringify(current.allowedProjects) !== JSON.stringify(actor.allowedProjects)
    )
      throw new Error("知识库权限已变更，请重新查询。");
    const page = this.index.page(scope, input, [...result.hits], automatic);
    return { ...page, mode: result.mode };
  }

  async recallForTriage(caller: KnowledgeCaller, query: string): Promise<TriageState["recalledKnowledge"]> {
    if (!shouldRecallKnowledge(query)) return [];
    const { docs } = await this.search(caller, { query, limit: 3 }, undefined, true);
    const items: TriageState["recalledKnowledge"] = [];
    for (const doc of docs) {
      if (!doc.match) continue;
      const item = {
        docId: doc.id,
        title: short(doc.title, 24),
        purpose: "",
        heading: short(doc.match.heading, 18),
        reference: doc.match.reference,
        snippet: doc.match.snippet,
      };
      if (Array.from(knowledgeLines([...items, item]).join("\n")).length > 555) break;
      items.push(item);
    }
    return items;
  }
}
