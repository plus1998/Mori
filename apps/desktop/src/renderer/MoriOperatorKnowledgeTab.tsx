import { moriOperatorUiText } from "./mori-ui-copy";
import {
  AlertTriangle,
  BookOpen,
  Check,
  Download,
  ExternalLink,
  FileUp,
  Link2,
  LoaderCircle,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  SettingsTextarea,
} from "./components/SettingsControls";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  if (typeof window.eco.moriOperatorIngestKnowledgeUrl !== "function") {
    throw new Error("知识库功能尚未就绪，请重启 Mori 后再试。");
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
  assistantId,
  assistantKind,
  snapshot,
  onReload,
}: {
  assistantId?: string | undefined;
  assistantKind?: "personal" | "work" | undefined;
  snapshot: OperatorSnapshot;
  onReload: () => Promise<void>;
}) {
  const isPersonal = assistantKind === "personal" || assistantId === "personal";
  // Collapsible add/import panel: null = browsing/reading; "local" = new Markdown; "feishu" = import Feishu URL
  const [addPanel, setAddPanel] = useState<"local" | "feishu" | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [urlInput, setUrlInput] = useState("");
  const [localTitle, setLocalTitle] = useState("");
  const [localBody, setLocalBody] = useState("");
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
      const next = await desktopApi().moriOperatorReadKnowledgeDoc(docId, assistantId);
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
  }, [assistantId]);

  const handleCreateLocal = async () => {
    const title = localTitle.trim();
    const markdownContent = localBody.trim();
    if (!title || !markdownContent) {
      setError("请填写本地知识文档的标题与 Markdown 正文。");
      return;
    }
    setIngesting(true);
    setError("");
    setNotice("");
    try {
      const saved = await desktopApi().moriOperatorSaveLocalKnowledgeDoc(
        {
          title,
          markdownContent,
          ...(purposeInput.trim() ? { purpose: purposeInput.trim() } : {}),
          visibilityScope: isPersonal ? "owner_only" : ingestVisibility,
          projectPath: ingestProjectPath || null,
        },
        assistantId,
      );
      setLocalTitle("");
      setLocalBody("");
      setPurposeInput("");
      setAddPanel(null);
      setSearchResults(null);
      setDetail(saved);
      setSelectedId(saved.id);
      setEditTitle(saved.title);
      setEditPurpose(saved.purpose);
      setEditVisibility(saved.visibilityScope);
      setEditWritePolicy(saved.writePolicy ?? "read_only");
      setEditProjectPath(saved.projectPath ?? "");
      setNotice(`已保存知识文档《${saved.title}》（${saved.contentCharCount} 字）。`);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIngesting(false);
    }
  };

  const handleImportLocalFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIngesting(true);
    setError("");
    setNotice("");
    let importedCount = 0;
    let lastSaved: KnowledgeDocDetail | null = null;
    try {
      for (const file of Array.from(files)) {
        const text = (await file.text()).trim();
        if (!text) continue;
        const baseName = file.name.replace(/\.(md|markdown|txt)$/i, "").trim() || file.name;
        const saved = await desktopApi().moriOperatorSaveLocalKnowledgeDoc(
          {
            title: baseName,
            markdownContent: text,
            visibilityScope: isPersonal ? "owner_only" : ingestVisibility,
            projectPath: ingestProjectPath || null,
          },
          assistantId,
        );
        lastSaved = saved;
        importedCount += 1;
      }
      if (importedCount === 0) {
        setError("所选文件内容为空，未导入任何文档。");
      } else {
        setSearchResults(null);
        if (lastSaved) {
          setDetail(lastSaved);
          setSelectedId(lastSaved.id);
          setEditTitle(lastSaved.title);
          setEditPurpose(lastSaved.purpose);
          setEditVisibility(lastSaved.visibilityScope);
          setEditWritePolicy(lastSaved.writePolicy ?? "read_only");
          setEditProjectPath(lastSaved.projectPath ?? "");
        }
        setNotice(
          importedCount === 1 && lastSaved
            ? `已导入本地文档《${lastSaved.title}》（${lastSaved.contentCharCount} 字）。`
            : `已批量导入 ${importedCount} 篇本地文档。`,
        );
        await onReload();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIngesting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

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
        visibilityScope: isPersonal ? "owner_only" : ingestVisibility,
        projectPath: ingestProjectPath || null,
      }, assistantId);
      setUrlInput("");
      setPurposeInput("");
      setAddPanel(null);
      setSearchResults(null);
      setDetail(res.doc);
      setSelectedId(res.doc.id);
      setEditTitle(res.doc.title);
      setEditPurpose(res.doc.purpose);
      setEditVisibility(res.doc.visibilityScope);
      setEditProjectPath(res.doc.projectPath ?? "");
      setNotice(
        res.fetchedRemote
          ? `已导入《${res.doc.title}》（${res.doc.contentCharCount} 字${res.doc.unsupportedBlockCount > 0 ? `，含 ${res.doc.unsupportedBlockCount} 处暂不支持的排版块` : ""}）。`
          : `知识库中已有《${res.doc.title}》；如需同步最新版本，请在详情中点击刷新。`,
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
        principalId: isPersonal ? "owner" : searchPrincipalId,
        limit: 30,
      }, assistantId);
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
      }, assistantId);
      setDetail(updated);
      setNotice("已保存文档信息并更新搜索索引。");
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
      const res = await desktopApi().moriOperatorRefreshKnowledgeDoc(docId, undefined, assistantId);
      setDetail(res.doc);
      setEditTitle(res.doc.title);
      setEditPurpose(res.doc.purpose);
      setEditVisibility(res.doc.visibilityScope);
      setEditProjectPath(res.doc.projectPath ?? "");
      setNotice(
        `已从飞书同步《${res.doc.title}》的最新内容。`,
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
      setError("云文档同步功能尚未就绪，请重启 Mori 后重试。");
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
      }, assistantId);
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
      setError("云文档同步确认功能尚未就绪，请重启 Mori 后重试。");
      return;
    }
    setResolvingWriteReqId(requestId);
    setError("");
    setNotice("");
    try {
      const res = await desktopApi().moriOperatorResolveDocWriteRequest({ requestId, decision }, assistantId);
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
      await desktopApi().moriOperatorDeleteKnowledgeDoc(docId, assistantId);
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
            {moriOperatorUiText("待主人确认的飞书云文档写回申请（")}{pendingWriteRequests.length}）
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
                  {moriOperatorUiText("正文")} {req.markdownContent.length} {moriOperatorUiText("字 · 发起人：")}{req.requestedByPrincipalId}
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
                  <span>{moriOperatorUiText("确认写回")}</span>
                </SettingsButton>
                <SettingsButton
                  type="button"
                  variant="ghost"
                  disabled={resolvingWriteReqId === req.id}
                  onClick={() => void handleResolveWriteRequest(req.id, "reject")}
                >
                  <X size={13} />
                  <span>{moriOperatorUiText("拒绝")}</span>
                </SettingsButton>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Top action bar */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          multiple
          style={{ display: "none" }}
          onChange={(e) => void handleImportLocalFiles(e.target.files)}
        />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <BookOpen size={15} />
              <strong style={{ fontSize: 13 }}>{isPersonal ? "个人知识库" : "工作知识库"}</strong>
              <span className="mori-muted" style={{ fontSize: 12 }}>
                {moriOperatorUiText("· 共")} {knowledgeDocs.length} {moriOperatorUiText("篇")}
              </span>
            </div>
            <span className="mori-muted" style={{ fontSize: 12 }}>
              {isPersonal
                ? "你的专属资料库，仅个人助理可检索，与工作伙伴完全隔离。"
                : "当前工作伙伴独立知识库，支持本地文档与飞书导入，并按可见范围隔离群内检索。"}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <SettingsButton
              type="button"
              variant={addPanel === "local" ? "primary" : "secondary"}
              disabled={ingesting}
              onClick={() => setAddPanel((curr) => (curr === "local" ? null : "local"))}
            >
              <Plus size={14} />
              <span>{moriOperatorUiText("新建文档")}</span>
            </SettingsButton>
            <SettingsButton
              type="button"
              variant="secondary"
              disabled={ingesting}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp size={14} />
              <span>{moriOperatorUiText("导入本地文件")}</span>
            </SettingsButton>
            <SettingsButton
              type="button"
              variant={addPanel === "feishu" ? "primary" : "ghost"}
              disabled={ingesting}
              onClick={() => setAddPanel((curr) => (curr === "feishu" ? null : "feishu"))}
            >
              <Link2 size={14} />
              <span>{moriOperatorUiText("从飞书导入")}</span>
            </SettingsButton>
          </div>
        </div>

        {addPanel !== null ? (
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
            {addPanel === "local" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <SettingsInput
                    placeholder={isPersonal ? "文档标题（如：个人常用资料 / 读书笔记）" : "文档标题（如：项目部署规范 / 值班 SOP）"}
                    value={localTitle}
                    onChange={(e) => setLocalTitle(e.target.value)}
                    style={{ flex: 1, minWidth: 0 }}
                    autoFocus
                  />
                  <SettingsButton
                    type="button"
                    variant="primary"
                    disabled={ingesting || !localTitle.trim() || !localBody.trim()}
                    onClick={() => void handleCreateLocal()}
                  >
                    {ingesting ? <LoaderCircle size={14} className="spinning" /> : <Save size={14} />}
                    <span>{moriOperatorUiText("保存文档")}</span>
                  </SettingsButton>
                  <SettingsButton type="button" variant="ghost" onClick={() => setAddPanel(null)}>
                    {moriOperatorUiText("取消")}
                  </SettingsButton>
                </div>
                <SettingsTextarea
                  rows={5}
                  placeholder={moriOperatorUiText("输入 Markdown 正文内容…")}
                  value={localBody}
                  onChange={(e) => setLocalBody(e.target.value)}
                />
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <SettingsInput
                    placeholder={moriOperatorUiText("粘贴飞书云文档或知识库链接（如 /docx/… 或 /wiki/…）")}
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleIngest();
                    }}
                    style={{ flex: 1, minWidth: 0 }}
                    autoFocus
                  />
                  <SettingsButton
                    type="button"
                    variant="primary"
                    disabled={ingesting || !urlInput.trim()}
                    onClick={() => void handleIngest()}
                  >
                    {ingesting ? <LoaderCircle size={14} className="spinning" /> : <Download size={14} />}
                    <span>{moriOperatorUiText("拉取并导入")}</span>
                  </SettingsButton>
                  <SettingsButton type="button" variant="ghost" onClick={() => setAddPanel(null)}>
                    {moriOperatorUiText("取消")}
                  </SettingsButton>
                </div>
                <span className="mori-muted" style={{ fontSize: 11 }}>
                  {moriOperatorUiText("需先在左侧「飞书」中绑定飞书应用并开通云文档读取权限，导入后会保存到本地方便随时检索。")}
                </span>
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <SettingsInput
                placeholder={moriOperatorUiText("用途备注（可选，参与检索）")}
                value={purposeInput}
                onChange={(e) => setPurposeInput(e.target.value)}
                style={{ flex: 1, minWidth: 180 }}
              />
              {!isPersonal ? (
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
              ) : null}
              {snapshot.projects.length > 0 ? (
                <SettingsSelect
                  value={ingestProjectPath}
                  onChange={(e) => setIngestProjectPath(e.target.value)}
                  style={{ flex: "0 0 auto", width: "auto", maxWidth: 240 }}
                >
                  <option value="">{moriOperatorUiText("不绑定项目（全局）")}</option>
                  {snapshot.projects.map((proj) => (
                    <option key={proj.projectPath} value={proj.projectPath}>
                      {proj.displayName}
                    </option>
                  ))}
                </SettingsSelect>
              ) : null}
            </div>
          </div>
        ) : null}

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
          gridTemplateColumns: "minmax(260px, 0.95fr) minmax(340px, 1.45fr)",
          gap: 14,
          minHeight: 420,
        }}
      >
        {/* Left: Local search & doc list */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <SettingsInput
              style={{ flex: "1 1 140px" }}
              placeholder={isPersonal ? "搜索知识文档…" : "本地 FTS5 关键词召回测试…"}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleSearch();
              }}
            />
            {!isPersonal ? (
              <SettingsSelect
                value={searchPrincipalId}
                onChange={(e) => setSearchPrincipalId(e.target.value)}
                title={moriOperatorUiText("按选定成员身份验证 SQL 可见范围硬隔离")}
              >
                {snapshot.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {moriOperatorUiText("视角：")}{m.displayName || m.id} ({m.role})
                  </option>
                ))}
              </SettingsSelect>
            ) : null}
            <SettingsButton type="button" variant="secondary" disabled={searching} onClick={() => void handleSearch()}>
              {searching ? <LoaderCircle size={13} className="spinning" /> : <Search size={13} />}
              <span>{isPersonal ? "搜索" : "召回"}</span>
            </SettingsButton>
            {searchResults !== null ? (
              <SettingsButton type="button" variant="ghost" onClick={handleClearSearch}>
                {moriOperatorUiText("清除")}
              </SettingsButton>
            ) : null}
          </div>

          <div style={{ fontSize: 12, opacity: 0.72 }}>
            {searchResults !== null
              ? isPersonal
                ? `搜索命中 ${displayedDocs.length} 篇`
                : `本地召回命中 ${displayedDocs.length} 篇（按所选身份 SQL 隔离）`
              : `已收录文档共 ${displayedDocs.length} 篇`}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {displayedDocs.length === 0 ? (
              <p className="mori-muted" style={{ fontSize: 12 }}>
                {searchResults !== null
                  ? isPersonal
                    ? "未找到匹配的知识文档。"
                    : "在当前身份权限范围内未命中本地文档。"
                  : isPersonal
                    ? "暂无知识文档。点击上方「新建文档」「导入本地文件」或「从飞书导入」即可添加。"
                    : "暂无已收录文档。点击上方「新建文档」「导入本地文件」或「从飞书导入」即可添加。"}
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
                      {!isPersonal ? (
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
                      ) : null}
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.75, display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <span>{SOURCE_TYPE_LABELS[doc.sourceType]}</span>
                      {doc.remoteRevision !== undefined ? <span>rev.{doc.remoteRevision}</span> : null}
                      <span>{doc.contentCharCount} {moriOperatorUiText("字")}</span>
                    </div>
                    {doc.purpose ? (
                      <div style={{ fontSize: 12, opacity: 0.85 }}>{moriOperatorUiText("用途：")}{doc.purpose}</div>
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
                        <span>{moriOperatorUiText("含")} {doc.unsupportedBlockCount} {moriOperatorUiText("个未支持块（已显式标注占位）")}</span>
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
              <span>{moriOperatorUiText("正在读取本地 Markdown...")}</span>
            </div>
          ) : !detail ? (
            <p className="mori-muted" style={{ fontSize: 12, margin: 0 }}>
              {isPersonal
                ? "选择左侧文档查看内容、编辑备注或管理文档。"
                : "点击左侧文档查看 Markdown 内容、修改可见范围或同步飞书文档。"}
            </p>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, overflowWrap: "anywhere" }}>
                  <strong style={{ fontSize: 14 }}>{detail.title}</strong>
                  <span style={{ fontSize: 11, opacity: 0.7 }}>
                    {moriOperatorUiText("最近更新：")}{new Date(detail.syncedAt).toLocaleString()} {moriOperatorUiText("· 本地文件：")}{detail.localMarkdownPath}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {detail.sourcePlatform === "feishu" ? (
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
                      <span>{moriOperatorUiText("从飞书刷新")}</span>
                    </SettingsButton>
                  ) : null}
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
                      <span>{moriOperatorUiText("写回原飞书文档")}</span>
                    </SettingsButton>
                  ) : null}
                  {!isPersonal ? (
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
                      <span>{moriOperatorUiText("发布为新飞书文档")}</span>
                    </SettingsButton>
                  ) : null}
                  <SettingsButton
                    type="button"
                    variant="ghost"
                    disabled={deletingId === detail.id}
                    onClick={() => void handleDelete(detail.id)}
                  >
                    <Trash2 size={13} />
                    <span>{moriOperatorUiText("删除")}</span>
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
                  <span>{moriOperatorUiText("标题")}</span>
                  <SettingsInput value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>{moriOperatorUiText("用途说明（参与本地检索）")}</span>
                  <SettingsInput
                    value={editPurpose}
                    placeholder={isPersonal ? "如：常用参考 / 个人清单" : "如：接口规范 / 值班 SOP"}
                    onChange={(e) => setEditPurpose(e.target.value)}
                  />
                </label>
                {!isPersonal ? (
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>{moriOperatorUiText("可见范围（SQL 硬隔离）")}</span>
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
                ) : null}
                {snapshot.projects.length > 0 ? (
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                    <span>{isPersonal ? "关联项目（可选）" : "所属项目（项目共享时必选）"}</span>
                    <SettingsSelect
                      value={editProjectPath}
                      onChange={(e) => setEditProjectPath(e.target.value)}
                    >
                      <option value="">{moriOperatorUiText("不绑定项目（全局）")}</option>
                      {snapshot.projects.map((proj) => (
                        <option key={proj.projectPath} value={proj.projectPath}>
                          {proj.displayName}
                        </option>
                      ))}
                    </SettingsSelect>
                  </label>
                ) : null}
                {detail.sourcePlatform === "feishu" ? (
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, gridColumn: "1 / -1" }}>
                    <span>{moriOperatorUiText("云文档写回策略")}</span>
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
                ) : null}
                <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontSize: 11, opacity: 0.72, display: "flex", alignItems: "center", gap: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <ExternalLink size={12} />
                    <span>{moriOperatorUiText("来源：")}{detail.sourceUrl || "本地文档"}</span>
                  </span>
                  <SettingsButton
                    type="button"
                    variant="primary"
                    disabled={savingMeta}
                    onClick={() => void handleSaveMeta()}
                  >
                    {savingMeta ? <LoaderCircle size={13} className="spinning" /> : <Save size={13} />}
                    <span>{moriOperatorUiText("保存信息")}</span>
                  </SettingsButton>
                </div>
              </div>

              {/* Local lossless Markdown content */}
              <div style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1, minHeight: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600 }}>
                  {moriOperatorUiText("文档内容")}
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
