import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ExternalDocumentWriteRequest,
  ExternalDocumentWriteResult,
} from "../shared/external-document";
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
  PrincipalRecord,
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
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, filePath);
}

/**
 * M5 Local Organized Knowledge Library Service.
 * - No remote search: only fetches a Feishu docx/wiki URL when the user explicitly submits or refreshes it.
 * - Stores lossless Markdown + YAML frontmatter under `<dataDir>/operator-knowledge/<docId>.md`.
 * - Routine queries & triage recall read local SQLite FTS5 + Markdown ONLY, with SQL-level visibilityScope isolation.
 */
export class OperatorKnowledgeService {
  readonly knowledgeDir: string;

  constructor(private readonly deps: OperatorKnowledgeServiceDeps) {
    this.knowledgeDir = deps.knowledgeDir ? path.resolve(deps.knowledgeDir) : path.join(deps.dataDir, "operator-knowledge");
  }

  private getMarkdownPath(docId: string): string {
    return path.join(this.knowledgeDir, `${docId}.md`);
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
      throw new Error(`文档《${existing.title}》来源于 ${existing.sourcePlatform}，请使用远端刷新或写回流程更新。`);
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
    const purpose = input.purpose !== undefined ? input.purpose.trim() : existing?.purpose ?? "";
    const localMarkdownPath = existing?.localMarkdownPath || this.getMarkdownPath(docId);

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
    writeFileAtomic(localMarkdownPath, fullMarkdown);

    const record: KnowledgeDocRecord = {
      id: docId,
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

    const saved = this.deps.store.saveKnowledgeDoc(record, cleanBody);
    this.deps.onChanged?.();
    return {
      ...saved,
      markdownContent: fullMarkdown,
    };
  }

  async ingestUrl(input: OperatorIngestKnowledgeUrlInput): Promise<OperatorKnowledgeIngestResult> {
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
    const docId = existing?.id ?? `kdoc_${randomUUID().slice(0, 12)}`;
    const now = nowIso();
    const purpose = input.purpose?.trim() ?? existing?.purpose ?? "";
    const localMarkdownPath = existing?.localMarkdownPath || this.getMarkdownPath(docId);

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

    writeFileAtomic(localMarkdownPath, converted.fullMarkdown);

    const record: KnowledgeDocRecord = {
      id: docId,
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

    const saved = this.deps.store.saveKnowledgeDoc(record, converted.markdownBody);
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

  async refreshDoc(docId: string, channelId?: string): Promise<OperatorKnowledgeIngestResult> {
    const existing = this.deps.store.getKnowledgeDoc(docId);
    if (!existing) {
      throw new Error(`知识库文档不存在：${docId}`);
    }
    if (existing.sourcePlatform !== "feishu") {
      throw new Error(`文档来源为 ${existing.sourcePlatform}，暂不支持远端刷新。`);
    }
    return this.ingestUrl({
      url: existing.sourceUrl,
      ...(channelId ? { channelId } : {}),
      purpose: existing.purpose,
      visibilityScope: existing.visibilityScope,
      projectPath: existing.projectPath ?? null,
      forceRefresh: true,
    });
  }

  updateDocMeta(input: OperatorUpdateKnowledgeMetaInput): KnowledgeDocDetail {
    const existing = this.deps.store.getKnowledgeDoc(input.id);
    if (!existing) {
      throw new Error(`知识库文档不存在：${input.id}`);
    }

    const nextTitle = input.title?.trim() || existing.title;
    const nextPurpose = input.purpose !== undefined ? input.purpose.trim() : existing.purpose;
    const nextVisibility = input.visibilityScope ?? existing.visibilityScope;
    const nextWritePolicy: KnowledgeWritePolicy = input.writePolicy ?? existing.writePolicy ?? "owner_confirm";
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

    const rawDisk = fs.existsSync(existing.localMarkdownPath)
      ? fs.readFileSync(existing.localMarkdownPath, "utf8")
      : "";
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
    writeFileAtomic(existing.localMarkdownPath, rebuilt);

    const updatedRecord: KnowledgeDocRecord = {
      ...existing,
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

    const saved = this.deps.store.saveKnowledgeDoc(updatedRecord, body);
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
  async writeToFeishu(
    input: OperatorWriteKnowledgeFeishuInput,
  ): Promise<OperatorWriteKnowledgeFeishuResult> {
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
      input.mode === "create"
        ? undefined
        : (input.targetUrl?.trim() || existing?.sourceUrl || "").trim();
    if (input.mode !== "create" && !targetUrl) {
      throw new Error(`模式为 ${input.mode} 时必须指定目标飞书文档链接或已绑定的知识库 docId。`);
    }

    const title = (input.title?.trim() || existing?.title || "未命名文档").trim();
    const expectedRevisionId =
      input.mode !== "create"
        ? (input.expectedRevisionId ?? existing?.remoteRevision)
        : undefined;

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

    const now = nowIso();
    const matchedRemote =
      existing && input.mode !== "create"
        ? existing
        : this.deps.store.findKnowledgeDocByRemote("feishu", written.remoteToken);
    const docId = matchedRemote?.id ?? `kdoc_${randomUUID().slice(0, 12)}`;
    const localMarkdownPath = matchedRemote?.localMarkdownPath || this.getMarkdownPath(docId);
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
    writeFileAtomic(localMarkdownPath, fullMarkdown);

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

    const saved = this.deps.store.saveKnowledgeDoc(record, finalLocalBody);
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
    const removed = this.deps.store.deleteKnowledgeDoc(docId);
    if (!removed) return { deleted: false };
    try {
      if (removed.localMarkdownPath && fs.existsSync(removed.localMarkdownPath)) {
        fs.unlinkSync(removed.localMarkdownPath);
      }
    } catch {
      // Ignore filesystem unlink error if already removed
    }
    this.deps.onChanged?.();
    return { deleted: true };
  }

  /**
   * Local-only FTS5 search with SQL-level visibilityScope enforcement.
   * Never calls remote Feishu APIs.
   */
  searchLocal(input: OperatorSearchKnowledgeInput): KnowledgeDocRecord[] {
    const effectivePrincipal = this.deps.store.getPrincipal(input.principalId ?? "owner");
    if (!effectivePrincipal) throw new Error("知识库查询的成员身份已失效。");
    const trimmed = input.query.trim();
    const limit = Math.max(1, Math.min(20, input.limit ?? 10));
    if (!trimmed) {
      const all = this.deps.store.listKnowledgeDocs(limit * 3);
      if (effectivePrincipal.role === "owner") return all.slice(0, limit);
      const allowedSet = new Set(effectivePrincipal.allowedProjects);
      return all
        .filter(
          (doc) =>
            doc.visibilityScope === "external_safe" ||
            (doc.visibilityScope === "project_shared" &&
              doc.projectPath !== undefined &&
              allowedSet.has(doc.projectPath)),
        )
        .slice(0, limit);
    }
    return this.deps.store.recallKnowledgeForPrincipal(effectivePrincipal, trimmed, limit);
  }

  /**
   * Local-only recall injected into TriageState.recalledKnowledge (and external reception).
   * Strictly bounded and SQL-visibility filtered; zero remote network calls.
   */
  recallForTriage(
    principal: Pick<PrincipalRecord, "id" | "role" | "allowedProjects">,
    query: string,
    limit = 4,
  ): TriageState["recalledKnowledge"] {
    const docs = this.deps.store.recallKnowledgeForPrincipal(principal, query, limit);
    return docs.map((doc) => ({
      docId: doc.id,
      title: doc.title,
      purpose: doc.purpose || doc.sourceType,
      snippet: doc.summary.slice(0, 220),
    }));
  }
}
