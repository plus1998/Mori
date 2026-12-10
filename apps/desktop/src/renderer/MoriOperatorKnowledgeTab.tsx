import {
  AlertTriangle,
  BookOpen,
  Check,
  Download,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KNOWLEDGE_WRITE_POLICIES,
  MEMORY_VISIBILITY_SCOPES,
  type KnowledgeDocDetail,
  type KnowledgeDocRecord,
  type KnowledgeWritePolicy,
  type MemoryVisibilityScope,
  type OperatorSnapshot,
} from "../shared/im-operator";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
} from "./components/SettingsControls";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  if (typeof window.eco.moriOperatorIngestKnowledgeUrl !== "function") {
    throw new Error("主进程/Preload 尚未重启以加载 M5 知识库 IPC 接口，请重启 Electron dev 进程后再试。");
  }
  return window.eco;
}

const VISIBILITY_META: Record<MemoryVisibilityScope, { label: string; color: string; bg: string }> = {
  owner_only: { label: "仅主人可见", color: "#b91c1c", bg: "rgba(239, 68, 68, 0.14)" },
  project_shared: { label: "授权项目共享", color: "#0369a1", bg: "rgba(14, 165, 233, 0.14)" },
  external_safe: { label: "对外安全口径", color: "#15803d", bg: "rgba(34, 197, 94, 0.14)" },
};

const SOURCE_TYPE_LABELS: Record<KnowledgeDocRecord["sourceType"], string> = {
  docx: "飞书云文档 (docx)",
  wiki_docx: "知识库云文档 (wiki→docx)",
  markdown: "本地 Markdown",
};

const WRITE_POLICY_LABELS: Record<KnowledgeWritePolicy, string> = {
  read_only: "只读（禁止写回远端）",
  owner_confirm: "覆写前需主人确认",
  auto_draft: "草稿区允许自动写回",
};

export function MoriOperatorKnowledgeTab({
  snapshot,
  onReload,
}: {
  snapshot: OperatorSnapshot;
  onReload: () => Promise<void>;
}) {
  // Top ingestion bar
  const [urlInput, setUrlInput] = useState("");
  const [purposeInput, setPurposeInput] = useState("");
  const [ingestVisibility, setIngestVisibility] = useState<MemoryVisibilityScope>("owner_only");
  const [ingestProjectPath, setIngestProjectPath] = useState("");
  const [ingesting, setIngesting] = useState(false);

  // Local FTS5 search (with principal visibility verification)
  const [searchQuery, setSearchQuery] = useState("");
  const [searchPrincipalId, setSearchPrincipalId] = useState("owner");
  const [searchResults, setSearchResults] = useState<KnowledgeDocRecord[] | null>(null);
  const [searching, setSearching] = useState(false);

  // Selected document detail & metadata editor
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<KnowledgeDocDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editPurpose, setEditPurpose] = useState("");
  const [editVisibility, setEditVisibility] = useState<MemoryVisibilityScope>("owner_only");
  const [editWritePolicy, setEditWritePolicy] = useState<KnowledgeWritePolicy>("owner_confirm");
  const [editProjectPath, setEditProjectPath] = useState("");
  const [savingMeta, setSavingMeta] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [writingBackMode, setWritingBackMode] = useState<"replace" | "create" | null>(null);
  const [resolvingWriteReqId, setResolvingWriteReqId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const knowledgeDocs = snapshot.knowledgeDocs ?? [];
  const pendingWriteRequests = snapshot.pendingDocWriteRequests ?? [];

  const displayedDocs = useMemo(
    () => searchResults ?? knowledgeDocs,
    [searchResults, knowledgeDocs],
  );

  const loadDetail = useCallback(async (docId: string) => {
    setSelectedId(docId);
    setLoadingDetail(true);
    setError("");
    try {
      const next = await desktopApi().moriOperatorReadKnowledgeDoc(docId);
      setDetail(next);
      setEditTitle(next.title);
      setEditPurpose(next.purpose);
      setEditVisibility(next.visibilityScope);
      setEditWritePolicy(next.writePolicy ?? "owner_confirm");
      setEditProjectPath(next.projectPath ?? "");
    } catch (err) {
      setDetail(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedId && knowledgeDocs.length > 0) {
      void loadDetail(knowledgeDocs[0]!.id);
    } else if (
      selectedId &&
      !knowledgeDocs.some((doc) => doc.id === selectedId)
    ) {
      setSelectedId(null);
      setDetail(null);
    }
  }, [selectedId, knowledgeDocs, loadDetail]);

  const handleIngest = async () => {
    const trimmedUrl = urlInput.trim();
    if (!trimmedUrl) {
      setError("请粘贴飞书新版文档（/docx/...）或知识库文档（/wiki/...）链接。");
      return;
    }
    setIngesting(true);
    setError("");
    setNotice("");
    try {
      const res = await desktopApi().moriOperatorIngestKnowledgeUrl({
        url: trimmedUrl,
        ...(purposeInput.trim() ? { purpose: purposeInput.trim() } : {}),
        visibilityScope: ingestVisibility,
        projectPath: ingestProjectPath || null,
      });
      setUrlInput("");
      setPurposeInput("");
      setSearchResults(null);
      setDetail(res.doc);
      setSelectedId(res.doc.id);
      setEditTitle(res.doc.title);
      setEditPurpose(res.doc.purpose);
      setEditVisibility(res.doc.visibilityScope);
      setEditProjectPath(res.doc.projectPath ?? "");
      setNotice(
        res.fetchedRemote
          ? `已拉取《${res.doc.title}》并落盘为本地 Markdown（${res.doc.contentCharCount} 字${res.doc.unsupportedBlockCount > 0 ? `，含 ${res.doc.unsupportedBlockCount} 个未支持块已标注` : ""}）。`
          : `本地知识库已存在《${res.doc.title}》（未重复访问飞书；如需拉取最新版本请点击「从远端显式刷新」）。`,
      );
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIngesting(false);
    }
  };

  const handleSearch = async () => {
    setSearching(true);
    setError("");
    try {
      const hits = await desktopApi().moriOperatorSearchKnowledgeDocs({
        query: searchQuery,
        principalId: searchPrincipalId,
        limit: 30,
      });
      setSearchResults(hits);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  const handleClearSearch = () => {
    setSearchQuery("");
    setSearchResults(null);
  };

  const handleSaveMeta = async () => {
    if (!detail) return;
    setSavingMeta(true);
    setError("");
    setNotice("");
    try {
      const updated = await desktopApi().moriOperatorUpdateKnowledgeDocMeta({
        id: detail.id,
        title: editTitle.trim() || detail.title,
        purpose: editPurpose.trim(),
        visibilityScope: editVisibility,
        writePolicy: editWritePolicy,
        projectPath: editProjectPath || null,
      });
      setDetail(updated);
      setNotice("已更新文档元信息并同步重写本地 Markdown Frontmatter 与 FTS 索引。");
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingMeta(false);
    }
  };

  const handleRefreshRemote = async (docId: string) => {
    setRefreshingId(docId);
    setError("");
    setNotice("");
    try {
      const res = await desktopApi().moriOperatorRefreshKnowledgeDoc(docId);
      setDetail(res.doc);
      setEditTitle(res.doc.title);
      setEditPurpose(res.doc.purpose);
      setEditVisibility(res.doc.visibilityScope);
      setEditProjectPath(res.doc.projectPath ?? "");
      setNotice(
        `已从飞书远端重新拉取《${res.doc.title}》${res.doc.remoteRevision !== undefined ? `（rev.${res.doc.remoteRevision}）` : ""}并覆盖本地 Markdown。`,
      );
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshingId(null);
    }
  };

  const handleWriteBackFeishu = async (mode: "replace" | "create") => {
    if (!detail) return;
    if (typeof desktopApi().moriOperatorWriteKnowledgeFeishu !== "function") {
      setError("主进程/Preload 尚未重启以加载云文档写回 IPC，请重启 Electron dev 后重试。");
      return;
    }
    setWritingBackMode(mode);
    setError("");
    setNotice("");
    try {
      const res = await desktopApi().moriOperatorWriteKnowledgeFeishu({
        mode,
        ...(mode === "replace" ? { docId: detail.id } : {}),
        title: editTitle.trim() || detail.title,
        ...(mode === "create"
          ? {
              markdownContent: detail.markdownContent.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, ""),
              purpose: editPurpose.trim(),
              visibilityScope: editVisibility,
              projectPath: editProjectPath || null,
            }
          : {}),
      });
      setDetail(res.doc);
      setSelectedId(res.doc.id);
      setNotice(
        mode === "create"
          ? `已发布为新飞书云文档《${res.doc.title}》（rev.${res.revisionId}，写入 ${res.blocksWritten} 块）：${res.sourceUrl}`
          : `已按乐观锁校验并写回飞书《${res.doc.title}》（最新 rev.${res.revisionId}，写入 ${res.blocksWritten} 块）。`,
      );
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setWritingBackMode(null);
    }
  };

  const handleResolveWriteRequest = async (requestId: string, decision: "approve" | "reject") => {
    if (typeof desktopApi().moriOperatorResolveDocWriteRequest !== "function") {
      setError("主进程/Preload 尚未重启以加载云文档写回审批 IPC，请重启 Electron dev 后重试。");
      return;
    }
    setResolvingWriteReqId(requestId);
    setError("");
    setNotice("");
    try {
      const res = await desktopApi().moriOperatorResolveDocWriteRequest({ requestId, decision });
      setNotice(
        decision === "reject"
          ? `已拒绝云文档写回申请《${res.request.title}》。`
          : `已确认并写回飞书《${res.writeResult?.doc.title ?? res.request.title}》（rev.${res.writeResult?.revisionId ?? "?"}）。`,
      );
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setResolvingWriteReqId(null);
    }
  };

  const handleDelete = async (docId: string) => {
    setDeletingId(docId);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorDeleteKnowledgeDoc(docId);
      if (selectedId === docId) {
        setSelectedId(null);
        setDetail(null);
      }
      setSearchResults((prev) => (prev ? prev.filter((item) => item.id !== docId) : null));
      setNotice("已从本地知识库与磁盘删除该文档。");
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Pending Agent doc_write confirmation queue */}
      {pendingWriteRequests.length > 0 ? (
        <div
          style={{
            border: "1px solid rgba(245, 158, 11, 0.45)",
            background: "rgba(245, 158, 11, 0.08)",
            borderRadius: 10,
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <strong style={{ fontSize: 13 }}>
            待主人确认的飞书云文档写回申请（{pendingWriteRequests.length}）
          </strong>
          {pendingWriteRequests.map((req) => (
            <div
              key={req.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "8px 10px",
                borderRadius: 8,
                background: "rgba(128, 128, 128, 0.08)",
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 200, flex: 1 }}>
                <strong style={{ fontSize: 12 }}>
                  《{req.title}》 ·{" "}
                  {req.mode === "create" ? "新建飞书文档" : req.mode === "replace" ? "覆写已有文档" : "追加内容"}
                  {req.expectedRevisionId !== undefined ? `（乐观锁 rev.${req.expectedRevisionId}）` : ""}
                </strong>
                <span style={{ fontSize: 11, opacity: 0.78 }}>
                  {req.targetUrl ? `目标：${req.targetUrl} · ` : ""}
                  正文 {req.markdownContent.length} 字 · 发起人：{req.requestedByPrincipalId}
                </span>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <SettingsButton
                  type="button"
                  variant="primary"
                  disabled={resolvingWriteReqId === req.id}
                  onClick={() => void handleResolveWriteRequest(req.id, "approve")}
                >
                  {resolvingWriteReqId === req.id ? (
                    <LoaderCircle size={13} className="spinning" />
                  ) : (
                    <Check size={13} />
                  )}
                  <span>确认写回</span>
                </SettingsButton>
                <SettingsButton
                  type="button"
                  variant="ghost"
                  disabled={resolvingWriteReqId === req.id}
                  onClick={() => void handleResolveWriteRequest(req.id, "reject")}
                >
                  <X size={13} />
                  <span>拒绝</span>
                </SettingsButton>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Ingestion bar */}
      <div
        style={{
          border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
          borderRadius: 10,
          padding: 12,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <BookOpen size={15} />
            <strong style={{ fontSize: 13 }}>用户投喂外链文档 → 本地无损 Markdown 知识库</strong>
          </div>
          {/* Full-width under the title: sharing a row with the title left the right edge ragged. */}
          <span className="mori-muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
            日常问答仅检索本地 SQLite FTS5 + Markdown，绝不主动搜索飞书云盘；仅显式刷新时才重拉远端。旧版 doc 与表格会明确提示不支持。
          </span>
        </div>

        {/* Two rows instead of one five-column grid: the fixed columns used to total 710px,
            which squeezed the trailing `auto` column down to a single CJK character per line
            and turned the button into a vertical strip. */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <SettingsInput
            placeholder="粘贴飞书文档链接，如 /docx/… 或 /wiki/…"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleIngest();
            }}
            style={{ flex: 1, minWidth: 0 }}
          />
          <SettingsButton
            type="button"
            variant="primary"
            disabled={ingesting || !urlInput.trim()}
            onClick={() => void handleIngest()}
          >
            {ingesting ? <LoaderCircle size={14} className="spinning" /> : <Download size={14} />}
            <span>拉取并入库</span>
          </SettingsButton>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <SettingsInput
            placeholder="用途备注（可选，如：发布规范）"
            value={purposeInput}
            onChange={(e) => setPurposeInput(e.target.value)}
            style={{ flex: 1, minWidth: 200 }}
          />
          <SettingsSelect
            value={ingestVisibility}
            onChange={(e) => setIngestVisibility(e.target.value as MemoryVisibilityScope)}
            style={{ flex: "0 0 auto", width: "auto" }}
          >
            {MEMORY_VISIBILITY_SCOPES.map((scope) => (
              <option key={scope} value={scope}>
                {VISIBILITY_META[scope].label}
              </option>
            ))}
          </SettingsSelect>
          <SettingsSelect
            value={ingestProjectPath}
            onChange={(e) => setIngestProjectPath(e.target.value)}
            style={{ flex: "0 0 auto", width: "auto", maxWidth: 240 }}
          >
            <option value="">不绑定项目（全局）</option>
            {snapshot.projects.map((proj) => (
              <option key={proj.projectPath} value={proj.projectPath}>
                {proj.displayName}
              </option>
            ))}
          </SettingsSelect>
        </div>

        {error ? (
          <p role="alert" className="mori-error" style={{ margin: 0, fontSize: 12 }}>
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" style={{ margin: 0, color: "#16a34a", fontSize: 12 }}>
            {notice}
          </p>
        ) : null}
      </div>

      {/* Main split pane: Left list + Right preview/meta editor */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(280px, 0.95fr) minmax(360px, 1.45fr)",
          gap: 14,
          minHeight: 420,
        }}
      >
        {/* Left: Local search & doc list */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <SettingsInput
              style={{ flex: "1 1 140px" }}
              placeholder="本地 FTS5 关键词召回测试..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleSearch();
              }}
            />
            <SettingsSelect
              value={searchPrincipalId}
              onChange={(e) => setSearchPrincipalId(e.target.value)}
              title="按选定成员身份验证 SQL 可见范围硬隔离"
            >
              {snapshot.members.map((m) => (
                <option key={m.id} value={m.id}>
                  视角：{m.displayName || m.id} ({m.role})
                </option>
              ))}
            </SettingsSelect>
            <SettingsButton type="button" variant="secondary" disabled={searching} onClick={() => void handleSearch()}>
              {searching ? <LoaderCircle size={13} className="spinning" /> : <Search size={13} />}
              <span>召回</span>
            </SettingsButton>
            {searchResults !== null ? (
              <SettingsButton type="button" variant="ghost" onClick={handleClearSearch}>
                清除
              </SettingsButton>
            ) : null}
          </div>

          <div style={{ fontSize: 12, opacity: 0.72 }}>
            {searchResults !== null
              ? `本地召回命中 ${displayedDocs.length} 篇（按所选身份 SQL 隔离）`
              : `已收录本地文档共 ${displayedDocs.length} 篇`}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {displayedDocs.length === 0 ? (
              <p className="mori-muted" style={{ fontSize: 12 }}>
                {searchResults !== null
                  ? "在当前身份权限范围内未命中本地文档。"
                  : "暂无已收录文档。可在上方粘贴飞书文档链接，或在飞书/微信直接把文档链接发给 Mori。"}
              </p>
            ) : (
              displayedDocs.map((doc) => {
                const selected = doc.id === selectedId;
                const vis = VISIBILITY_META[doc.visibilityScope];
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => void loadDetail(doc.id)}
                    style={{
                      textAlign: "left",
                      padding: "10px 12px",
                      borderRadius: 8,
                      cursor: "pointer",
                      background: selected ? "rgba(59, 130, 246, 0.1)" : "transparent",
                      border: selected
                        ? "1px solid rgba(59, 130, 246, 0.55)"
                        : "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
                      color: "inherit",
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <strong style={{ fontSize: 13 }}>{doc.title}</strong>
                      <span
                        style={{
                          fontSize: 11,
                          padding: "1px 6px",
                          borderRadius: 999,
                          color: vis.color,
                          background: vis.bg,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {vis.label}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.75, display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <span>{SOURCE_TYPE_LABELS[doc.sourceType]}</span>
                      {doc.remoteRevision !== undefined ? <span>rev.{doc.remoteRevision}</span> : null}
                      <span>{doc.contentCharCount} 字</span>
                    </div>
                    {doc.purpose ? (
                      <div style={{ fontSize: 12, opacity: 0.85 }}>用途：{doc.purpose}</div>
                    ) : null}
                    <div
                      style={{
                        fontSize: 11,
                        opacity: 0.68,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {doc.summary}
                    </div>
                    {doc.unsupportedBlockCount > 0 ? (
                      <div style={{ fontSize: 11, color: "#d97706", display: "flex", alignItems: "center", gap: 4 }}>
                        <AlertTriangle size={12} />
                        <span>含 {doc.unsupportedBlockCount} 个未支持块（已显式标注占位）</span>
                      </div>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Metadata editor & local Markdown preview */}
        <div
          style={{
            border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
            borderRadius: 10,
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 10,
            minHeight: 380,
          }}
        >
          {loadingDetail ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <LoaderCircle size={15} className="spinning" />
              <span>正在读取本地 Markdown...</span>
            </div>
          ) : !detail ? (
            <p className="mori-muted" style={{ fontSize: 12, margin: 0 }}>
              点击左侧文档查看本地整理后的无损 Markdown 内容、修改可见范围或从飞书显式刷新。
            </p>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <strong style={{ fontSize: 14 }}>{detail.title}</strong>
                  <span style={{ fontSize: 11, opacity: 0.7 }}>
                    最近同步：{new Date(detail.syncedAt).toLocaleString()} · 本地文件：{detail.localMarkdownPath}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <SettingsButton
                    type="button"
                    variant="secondary"
                    disabled={refreshingId === detail.id}
                    onClick={() => void handleRefreshRemote(detail.id)}
                  >
                    {refreshingId === detail.id ? (
                      <LoaderCircle size={13} className="spinning" />
                    ) : (
                      <RefreshCw size={13} />
                    )}
                    <span>从远端显式刷新</span>
                  </SettingsButton>
                  {detail.sourcePlatform === "feishu" && detail.writePolicy !== "read_only" ? (
                    <SettingsButton
                      type="button"
                      variant="secondary"
                      disabled={writingBackMode !== null}
                      onClick={() => void handleWriteBackFeishu("replace")}
                    >
                      {writingBackMode === "replace" ? (
                        <LoaderCircle size={13} className="spinning" />
                      ) : (
                        <Upload size={13} />
                      )}
                      <span>写回原飞书文档</span>
                    </SettingsButton>
                  ) : null}
                  <SettingsButton
                    type="button"
                    variant="secondary"
                    disabled={writingBackMode !== null}
                    onClick={() => void handleWriteBackFeishu("create")}
                  >
                    {writingBackMode === "create" ? (
                      <LoaderCircle size={13} className="spinning" />
                    ) : (
                      <Upload size={13} />
                    )}
                    <span>发布为新飞书文档</span>
                  </SettingsButton>
                  <SettingsButton
                    type="button"
                    variant="ghost"
                    disabled={deletingId === detail.id}
                    onClick={() => void handleDelete(detail.id)}
                  >
                    <Trash2 size={13} />
                    <span>删除</span>
                  </SettingsButton>
                </div>
              </div>

              {/* Metadata form */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                  padding: 10,
                  borderRadius: 8,
                  background: "rgba(128, 128, 128, 0.06)",
                }}
              >
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>标题</span>
                  <SettingsInput value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>用途说明（参与本地检索）</span>
                  <SettingsInput
                    value={editPurpose}
                    placeholder="如：接口规范 / 值班 SOP"
                    onChange={(e) => setEditPurpose(e.target.value)}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>可见范围（SQL 硬隔离）</span>
                  <SettingsSelect
                    value={editVisibility}
                    onChange={(e) => setEditVisibility(e.target.value as MemoryVisibilityScope)}
                  >
                    {MEMORY_VISIBILITY_SCOPES.map((scope) => (
                      <option key={scope} value={scope}>
                        {VISIBILITY_META[scope].label}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>所属项目（项目共享时必选）</span>
                  <SettingsSelect
                    value={editProjectPath}
                    onChange={(e) => setEditProjectPath(e.target.value)}
                  >
                    <option value="">不绑定项目（全局）</option>
                    {snapshot.projects.map((proj) => (
                      <option key={proj.projectPath} value={proj.projectPath}>
                        {proj.displayName}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, gridColumn: "1 / -1" }}>
                  <span>云文档写回策略（doc_write 权限控制）</span>
                  <SettingsSelect
                    value={editWritePolicy}
                    onChange={(e) => setEditWritePolicy(e.target.value as KnowledgeWritePolicy)}
                  >
                    {KNOWLEDGE_WRITE_POLICIES.map((policy) => (
                      <option key={policy} value={policy}>
                        {WRITE_POLICY_LABELS[policy]}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontSize: 11, opacity: 0.72, display: "flex", alignItems: "center", gap: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <ExternalLink size={12} />
                    <span>来源：{detail.sourceUrl}</span>
                  </span>
                  <SettingsButton
                    type="button"
                    variant="primary"
                    disabled={savingMeta}
                    onClick={() => void handleSaveMeta()}
                  >
                    {savingMeta ? <LoaderCircle size={13} className="spinning" /> : <Save size={13} />}
                    <span>保存元信息</span>
                  </SettingsButton>
                </div>
              </div>

              {/* Local lossless Markdown content */}
              <div style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1, minHeight: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600 }}>
                  本地整理后的 Markdown 全文（含 YAML Frontmatter）
                </div>
                <pre
                  style={{
                    margin: 0,
                    padding: 12,
                    borderRadius: 8,
                    border: "1px solid var(--border-subtle, rgba(128,128,128,0.2))",
                    background: "rgba(128, 128, 128, 0.05)",
                    fontSize: 12,
                    lineHeight: 1.55,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    maxHeight: 420,
                    overflow: "auto",
                    fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
                  }}
                >
                  {detail.markdownContent}
                </pre>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
