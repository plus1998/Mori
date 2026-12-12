import { moriOperatorUiText } from "./mori-ui-copy";
import {
  Brain,
  Check,
  GitMerge,
  LoaderCircle,
  Pencil,
  Pin,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  MEMORY_LAYERS,
  MEMORY_VISIBILITY_SCOPES,
  type MemoryLayer,
  type MemoryVisibilityScope,
  type OperatorMemoryRecord,
  type OperatorSnapshot,
} from "../shared/im-operator";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { Switch } from "./components/Switch";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

const LAYER_LABELS: Record<MemoryLayer, string> = {
  owner_facts: "主人规则与事实",
  projects: "项目知识",
  people: "人物画像",
  episodic: "情景经历",
};

const PERSONAL_LAYER_LABELS: Record<MemoryLayer, string> = {
  owner_facts: "个人偏好与事实",
  projects: "项目备忘",
  people: "联系人备注",
  episodic: "经历与记录",
};

const VISIBILITY_META: Record<MemoryVisibilityScope, { label: string; color: string; bg: string }> = {
  owner_only: { label: "仅主人可见", color: "#b91c1c", bg: "rgba(239, 68, 68, 0.14)" },
  project_shared: { label: "授权项目共享", color: "#0369a1", bg: "rgba(14, 165, 233, 0.14)" },
  external_safe: { label: "对外安全口径", color: "#15803d", bg: "rgba(34, 197, 94, 0.14)" },
};

const PRIORITY_OPTIONS = [
  { label: "普通", value: 2 },
  { label: "重要", value: 3 },
  { label: "关键", value: 5 },
] as const;

function priorityBucket(importance: number): 2 | 3 | 5 {
  if (importance >= 4) return 5;
  if (importance <= 2) return 2;
  return 3;
}

export function MoriOperatorMemoryTab({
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
  const layerLabels = isPersonal ? PERSONAL_LAYER_LABELS : LAYER_LABELS;

  const [layerFilter, setLayerFilter] = useState<MemoryLayer | "all">("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchPrincipalId, setSearchPrincipalId] = useState("owner");
  const [searchResults, setSearchResults] = useState<OperatorMemoryRecord[] | null>(null);
  const [searching, setSearching] = useState(false);

  // Collapsible editor drawer: closed by default so list gets full width
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [mergeMode, setMergeMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mergeSourceIds, setMergeSourceIds] = useState<string[] | null>(null);

  // Proposal resolution state
  const [resolvingProposalId, setResolvingProposalId] = useState<string | null>(null);

  // Editor fields
  const [layer, setLayer] = useState<MemoryLayer>("owner_facts");
  const [visibilityScope, setVisibilityScope] = useState<MemoryVisibilityScope>("owner_only");
  const [projectPath, setProjectPath] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [pinned, setPinned] = useState(false);
  const [importance, setImportance] = useState(3);
  const [saving, setSaving] = useState(false);
  const [pinningId, setPinningId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const projectNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const proj of snapshot.projects) {
      map.set(proj.projectPath, proj.displayName);
    }
    return map;
  }, [snapshot.projects]);

  const pendingProposals = useMemo(
    () => (snapshot.memoryProposals ?? []).filter((p) => p.status === "pending_owner"),
    [snapshot.memoryProposals],
  );

  const displayedMemories = useMemo(() => {
    let base = searchResults ?? snapshot.memories;
    if (layerFilter !== "all") {
      base = base.filter((m) => m.layer === layerFilter);
    }
    if (projectFilter !== "all") {
      if (projectFilter === "__none__") {
        base = base.filter((m) => !m.projectPath);
      } else {
        base = base.filter((m) => m.projectPath === projectFilter);
      }
    }
    return base;
  }, [searchResults, snapshot.memories, layerFilter, projectFilter]);

  const formatProjectLabel = (path: string) => {
    const named = projectNameMap.get(path);
    if (named) return named;
    const segments = path.split(/[\\/]/).filter(Boolean);
    return segments[segments.length - 1] ?? path;
  };

  const closeEditor = () => {
    setEditorOpen(false);
    setEditingId(undefined);
    setMergeSourceIds(null);
    setTitle("");
    setContent("");
    setPinned(false);
    setImportance(3);
    setError("");
  };

  const openCreateEditor = () => {
    if (editorOpen && !editingId && !mergeSourceIds) {
      closeEditor();
      return;
    }
    setMergeMode(false);
    setSelectedIds([]);
    setMergeSourceIds(null);
    setEditingId(undefined);
    setLayer(layerFilter === "all" ? "owner_facts" : layerFilter);
    setVisibilityScope("owner_only");
    setProjectPath(projectFilter !== "all" && projectFilter !== "__none__" ? projectFilter : "");
    setTitle("");
    setContent("");
    setPinned(false);
    setImportance(3);
    setError("");
    setNotice("");
    setEditorOpen(true);
  };

  const loadIntoEditor = (mem: OperatorMemoryRecord) => {
    setMergeSourceIds(null);
    setEditingId(mem.id);
    setLayer(mem.layer);
    setVisibilityScope(mem.visibilityScope);
    setProjectPath(mem.projectPath ?? "");
    setTitle(mem.title);
    setContent(mem.content);
    setPinned(mem.pinned);
    setImportance(mem.importance);
    setError("");
    setNotice("");
    setEditorOpen(true);
  };

  const toggleMergeMode = () => {
    if (mergeMode) {
      setMergeMode(false);
      setSelectedIds([]);
      if (mergeSourceIds) closeEditor();
      return;
    }
    closeEditor();
    setMergeMode(true);
    setSelectedIds([]);
    setNotice("");
    setError("");
  };

  const toggleSelectForMerge = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const startMergeEditor = () => {
    const picked = selectedIds
      .map((id) => snapshot.memories.find((m) => m.id === id))
      .filter((m): m is OperatorMemoryRecord => Boolean(m));
    if (picked.length < 2) return;
    const primary = picked[0]!;
    setEditingId(undefined);
    setMergeSourceIds(picked.map((m) => m.id));
    setLayer(primary.layer);
    setVisibilityScope(primary.visibilityScope);
    setProjectPath(primary.projectPath ?? picked.find((m) => m.projectPath)?.projectPath ?? "");
    setTitle(primary.title);
    setContent(picked.map((m) => `- ${m.title}：${m.content}`).join("\n"));
    setPinned(picked.some((m) => m.pinned));
    setImportance(Math.max(...picked.map((m) => m.importance)));
    setError("");
    setNotice(`已载入 ${picked.length} 条记忆，精炼正文后点击「合并保存」。`);
    setEditorOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const effectiveVisibility: MemoryVisibilityScope = isPersonal ? "owner_only" : visibilityScope;
      const normalizedProject =
        effectiveVisibility === "project_shared" || projectPath.trim()
          ? projectPath.trim() || null
          : null;
      if (mergeSourceIds && mergeSourceIds.length >= 2) {
        const res = await desktopApi().moriOperatorMergeMemories({
          sourceIds: mergeSourceIds,
          ...(mergeSourceIds[0] ? { targetId: mergeSourceIds[0] } : {}),
          layer,
          visibilityScope: effectiveVisibility,
          projectPath: normalizedProject,
          title,
          content,
          pinned,
          importance,
        }, assistantId);
        setNotice(
          `已将 ${mergeSourceIds.length} 条记忆合并为 1 条（移除 ${res.removedIds.length} 条重复记忆）。`,
        );
        setSelectedIds([]);
        setMergeMode(false);
      } else {
        const res = await desktopApi().moriOperatorSaveMemory({
          ...(editingId ? { id: editingId } : {}),
          layer,
          visibilityScope: effectiveVisibility,
          projectPath: normalizedProject,
          title,
          content,
          pinned,
          importance,
        }, assistantId);
        setNotice(
          res.evictedCount > 0
            ? `记忆已保存（该分类已达上限，自动归档了 ${res.evictedCount} 条最旧的非置顶记忆）。`
            : editingId
              ? "记忆已更新。"
              : "记忆已保存，将在后续对话中生效。",
        );
      }
      closeEditor();
      setSearchResults(null);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePin = async (mem: OperatorMemoryRecord) => {
    setPinningId(mem.id);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorSaveMemory({
        id: mem.id,
        layer: mem.layer,
        visibilityScope: isPersonal ? "owner_only" : mem.visibilityScope,
        projectPath: mem.projectPath ?? null,
        title: mem.title,
        content: mem.content,
        pinned: !mem.pinned,
        importance: mem.importance,
      }, assistantId);
      if (editingId === mem.id) {
        setPinned(!mem.pinned);
      }
      setSearchResults((prev) =>
        prev ? prev.map((item) => (item.id === mem.id ? { ...item, pinned: !mem.pinned } : item)) : null,
      );
      setNotice(!mem.pinned ? `已置顶「${mem.title}」。` : `已取消置顶「${mem.title}」。`);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPinningId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorDeleteMemory(id, assistantId);
      if (editingId === id) closeEditor();
      setSelectedIds((prev) => prev.filter((item) => item !== id));
      setSearchResults((prev) => (prev ? prev.filter((item) => item.id !== id) : null));
      setNotice("已删除记忆条目。");
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingId(null);
    }
  };

  const handleResolveProposal = async (proposalId: string, action: "approve" | "reject") => {
    setResolvingProposalId(proposalId);
    setError("");
    setNotice("");
    try {
      const res = await desktopApi().moriOperatorResolveMemoryProposal({ proposalId, action }, assistantId);
      setNotice(
        action === "approve"
          ? `已同意并写入记忆库：${res.savedMemory?.title ?? res.proposal.title}`
          : `已忽略记忆提议「${res.proposal.title}」。`,
      );
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setResolvingProposalId(null);
    }
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    setError("");
    try {
      const hits = await desktopApi().moriOperatorSearchMemories({
        query: searchQuery,
        principalId: isPersonal ? "owner" : searchPrincipalId,
        ...(layerFilter !== "all" ? { layer: layerFilter } : {}),
        ...(projectFilter !== "all" && projectFilter !== "__none__"
          ? { projectPath: projectFilter }
          : {}),
        limit: 30,
      }, assistantId);
      setSearchResults(hits);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  const showProjectSelect = snapshot.projects.length > 0 || Boolean(projectPath);
  const activePriority = priorityBucket(importance);

  return (
    <div className="mori-mem-root">
      {/* Header */}
      <div className="mori-mem-header">
        <div className="mori-mem-title-group">
          <div className="mori-mem-title-row">
            <Brain size={15} />
            <span>{isPersonal ? "个人记忆库" : "工作记忆库"}</span>
            <span className="mori-mem-count">{moriOperatorUiText("· 共")} {snapshot.memories.length} {moriOperatorUiText("条")}</span>
          </div>
          <span className="mori-mem-desc">
            {isPersonal
              ? "Mori 在对话中会自动记住你的偏好与习惯，你也可以随时在这里增改、置顶或清理。"
              : "当前工作伙伴的长期记忆，按可见范围隔离不同成员与群聊的检索边界。"}
          </span>
        </div>
        <div className="mori-mem-header-actions">
          {snapshot.memories.length >= 2 ? (
            <SettingsButton
              type="button"
              variant={mergeMode ? "secondary" : "ghost"}
              onClick={toggleMergeMode}
            >
              <GitMerge size={13} />
              <span>{mergeMode ? "退出合并" : "合并重复"}</span>
            </SettingsButton>
          ) : null}
          <SettingsButton
            type="button"
            variant={editorOpen && !editingId && !mergeSourceIds ? "secondary" : "primary"}
            onClick={openCreateEditor}
          >
            <Plus size={14} />
            <span>{moriOperatorUiText("新建记忆")}</span>
          </SettingsButton>
        </div>
      </div>

      {/* Pending memory proposals */}
      {pendingProposals.length > 0 ? (
        <div className="mori-mem-proposals">
          <div className="mori-mem-proposals-head">
            <ShieldAlert size={14} color="#d97706" />
            <span>
              {isPersonal
                ? `待确认的记忆提议（${pendingProposals.length}）`
                : `待主人审批的敏感记忆提议（${pendingProposals.length}）`}
            </span>
          </div>
          {pendingProposals.map((proposal) => {
            const vis = VISIBILITY_META[proposal.visibilityScope];
            const busy = resolvingProposalId === proposal.id;
            return (
              <div key={proposal.id} className="mori-mem-proposal-item">
                <div className="mori-mem-proposal-top">
                  <div className="mori-mem-proposal-meta">
                    <strong>{proposal.title}</strong>
                    <span className="mori-mem-pill">{layerLabels[proposal.layer]}</span>
                    {!isPersonal ? (
                      <span
                        className="mori-mem-pill"
                        style={{ color: vis.color, background: vis.bg }}
                      >
                        {vis.label}
                      </span>
                    ) : null}
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <SettingsButton
                      variant="primary"
                      type="button"
                      disabled={busy}
                      onClick={() => void handleResolveProposal(proposal.id, "approve")}
                    >
                      {busy ? <LoaderCircle size={12} className="spinning" /> : <Check size={12} />}
                      <span>{isPersonal ? "记住" : "批准入库"}</span>
                    </SettingsButton>
                    <SettingsButton
                      variant="ghost"
                      type="button"
                      disabled={busy}
                      onClick={() => void handleResolveProposal(proposal.id, "reject")}
                    >
                      <X size={12} />
                      <span>{isPersonal ? "忽略" : "拒绝"}</span>
                    </SettingsButton>
                  </div>
                </div>
                <div className="mori-mem-proposal-body">{proposal.content}</div>
                <small className="mori-muted">
                  {moriOperatorUiText("需确认原因：")}{proposal.sensitivityReason || proposal.reason}
                  {proposal.projectPath ? ` · 项目：${formatProjectLabel(proposal.projectPath)}` : ""}
                </small>
              </div>
            );
          })}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>{error}</p>
      ) : null}
      {notice ? (
        <p role="status" style={{ margin: 0, color: "#16a34a", fontSize: 12 }}>{notice}</p>
      ) : null}

      {/* Collapsible create / edit / merge panel */}
      {editorOpen ? (
        <div className="mori-mem-editor">
          <div className="mori-mem-editor-head">
            <strong>
              {mergeSourceIds
                ? `合并 ${mergeSourceIds.length} 条记忆`
                : editingId
                  ? "编辑记忆"
                  : "新建记忆"}
            </strong>
            <SettingsButton variant="ghost" type="button" onClick={closeEditor}>
              <X size={13} />
              <span>{moriOperatorUiText("收起")}</span>
            </SettingsButton>
          </div>

          <div className="mori-mem-field">
            <span className="mori-mem-field-label">{moriOperatorUiText("标题")}</span>
            <SettingsInput
              value={title}
              placeholder={isPersonal ? "例如：回复风格偏好 / 常住城市 / 写作习惯" : "例如：支付回调发布窗口规则"}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus
            />
          </div>

          <div className="mori-mem-editor-fields">
            <div className="mori-mem-field">
              <span className="mori-mem-field-label">{isPersonal ? "分类" : "记忆层级"}</span>
              <SettingsSelect value={layer} onChange={(e) => setLayer(e.target.value as MemoryLayer)}>
                {MEMORY_LAYERS.map((l) => (
                  <option key={l} value={l}>{layerLabels[l]}</option>
                ))}
              </SettingsSelect>
            </div>

            {!isPersonal ? (
              <div className="mori-mem-field">
                <span className="mori-mem-field-label">{moriOperatorUiText("可见范围")}</span>
                <SettingsSelect
                  value={visibilityScope}
                  onChange={(e) => setVisibilityScope(e.target.value as MemoryVisibilityScope)}
                >
                  {MEMORY_VISIBILITY_SCOPES.map((s) => (
                    <option key={s} value={s}>{VISIBILITY_META[s].label}</option>
                  ))}
                </SettingsSelect>
              </div>
            ) : null}

            {showProjectSelect ? (
              <div className="mori-mem-field">
                <span className="mori-mem-field-label">
                  {isPersonal ? "关联项目（可选）" : "关联项目"}
                </span>
                <SettingsSelect value={projectPath} onChange={(e) => setProjectPath(e.target.value)}>
                  <option value="">{moriOperatorUiText("不限定项目（全局）")}</option>
                  {snapshot.projects.map((p) => (
                    <option key={p.projectPath} value={p.projectPath}>
                      {p.displayName}
                    </option>
                  ))}
                </SettingsSelect>
              </div>
            ) : null}
          </div>

          <div className="mori-mem-field">
            <span className="mori-mem-field-label">{moriOperatorUiText("内容")}</span>
            <SettingsTextarea
              rows={4}
              value={content}
              placeholder={
                isPersonal
                  ? "例如：写方案先给结论再展开细节；平时偏好简洁的中文回答。"
                  : "例如：每周五 18:00 后禁止向生产分支发版，紧急修复需先在 staging 回归。"
              }
              onChange={(e) => setContent(e.target.value)}
            />
            <span className="mori-muted" style={{ fontSize: 11.5 }}>
              {moriOperatorUiText("请勿存入密码或 API Key（敏感凭据请存放在「密码箱」，系统会自动拦截密钥类内容）。")}
            </span>
          </div>

          <div className="mori-mem-editor-foot">
            <div className="mori-mem-editor-options">
              <div className="mori-mem-priority-group">
                <span>{moriOperatorUiText("重要程度")}</span>
                <div className="mori-mem-priority-pills" role="group" aria-label={moriOperatorUiText("重要程度")}>
                  {PRIORITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`mori-mem-priority-pill ${activePriority === opt.value ? "is-active" : ""}`}
                      onClick={() => setImportance(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mori-mem-pin-toggle">
                <span>{isPersonal ? "置顶常驻" : "置顶常驻上下文"}</span>
                <Switch checked={pinned} onCheckedChange={setPinned} />
              </div>
            </div>

            <div className="mori-mem-editor-actions">
              <SettingsButton variant="ghost" type="button" onClick={closeEditor}>
                {moriOperatorUiText("取消")}
              </SettingsButton>
              <SettingsButton
                variant="primary"
                type="button"
                disabled={saving || !title.trim() || !content.trim()}
                onClick={() => void handleSave()}
              >
                {saving ? <LoaderCircle size={14} className="spinning" /> : null}
                <span>
                  {mergeSourceIds ? "合并保存" : editingId ? "保存修改" : "保存记忆"}
                </span>
              </SettingsButton>
            </div>
          </div>
        </div>
      ) : null}

      {/* Unified filter tabs + search row */}
      <div className="mori-mem-toolbar">
        <div className="mori-mem-tabs" role="tablist" aria-label={moriOperatorUiText("记忆分类筛选")}>
          <button
            type="button"
            role="tab"
            aria-selected={layerFilter === "all"}
            className={`mori-mem-tab ${layerFilter === "all" ? "is-active" : ""}`}
            onClick={() => setLayerFilter("all")}
          >
            <span>{moriOperatorUiText("全部")}</span>
            <span className="mori-mem-tab-num">{snapshot.memories.length}</span>
          </button>
          {MEMORY_LAYERS.map((l) => {
            const count = snapshot.memoryStats.counts[l] ?? 0;
            const limit = snapshot.memoryStats.limits[l] ?? 80;
            const nearCap = count >= Math.floor(limit * 0.8);
            return (
              <button
                key={l}
                type="button"
                role="tab"
                aria-selected={layerFilter === l}
                className={`mori-mem-tab ${layerFilter === l ? "is-active" : ""}`}
                title={`${layerLabels[l]}：已存 ${count} 条 / 上限 ${limit} 条`}
                onClick={() => setLayerFilter(l)}
              >
                <span>{layerLabels[l]}</span>
                <span className="mori-mem-tab-num">
                  {nearCap ? `${count}/${limit}` : count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mori-mem-search-row">
          <div className="mori-mem-search-box">
            <Search size={13} className="mori-mem-search-icon" />
            <SettingsInput
              value={searchQuery}
              placeholder={isPersonal ? "搜索个人记忆…" : "检索记忆关键词…"}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleSearch();
              }}
            />
            {searchQuery || searchResults !== null ? (
              <button
                type="button"
                className="mori-mem-search-clear"
                aria-label={moriOperatorUiText("清除搜索")}
                onClick={() => {
                  setSearchQuery("");
                  setSearchResults(null);
                }}
              >
                <X size={12} />
              </button>
            ) : null}
          </div>

          {!isPersonal && snapshot.members.length > 0 ? (
            <SettingsSelect
              style={{ flex: "0 0 auto", width: "auto", maxWidth: 200 }}
              value={searchPrincipalId}
              onChange={(e) => setSearchPrincipalId(e.target.value)}
            >
              {snapshot.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {moriOperatorUiText("视角：")}{m.displayName || m.id} ({m.role})
                </option>
              ))}
            </SettingsSelect>
          ) : null}

          {snapshot.projects.length > 0 ? (
            <SettingsSelect
              style={{ flex: "0 0 auto", width: "auto", maxWidth: 190 }}
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
            >
              <option value="all">{moriOperatorUiText("全部项目")}</option>
              <option value="__none__">{moriOperatorUiText("仅全局记忆")}</option>
              {snapshot.projects.map((p) => (
                <option key={p.projectPath} value={p.projectPath}>
                  {p.displayName}
                </option>
              ))}
            </SettingsSelect>
          ) : null}

          <SettingsButton
            variant="secondary"
            type="button"
            disabled={searching}
            onClick={() => void handleSearch()}
          >
            {searching ? <LoaderCircle size={13} className="spinning" /> : null}
            <span>{moriOperatorUiText("搜索")}</span>
          </SettingsButton>
        </div>

        {mergeMode ? (
          <div className="mori-mem-merge-bar">
            <span>
              {moriOperatorUiText("勾选 2 条及以上相似记忆即可合并去重（已选")} {selectedIds.length} {moriOperatorUiText("条）")}
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <SettingsButton
                variant="primary"
                type="button"
                disabled={selectedIds.length < 2}
                onClick={startMergeEditor}
              >
                <GitMerge size={13} />
                <span>{moriOperatorUiText("合并已选 (")}{selectedIds.length})</span>
              </SettingsButton>
              <SettingsButton variant="ghost" type="button" onClick={toggleMergeMode}>
                {moriOperatorUiText("取消")}
              </SettingsButton>
            </div>
          </div>
        ) : null}
      </div>

      {/* Memory list */}
      {displayedMemories.length === 0 ? (
        <div className="mori-mem-empty">
          <Brain size={20} className="mori-muted" />
          <div className="mori-mem-empty-title">
            {searchResults !== null ? "没有找到匹配的记忆" : "还没有记忆条目"}
          </div>
          <div className="mori-mem-empty-desc">
            {searchResults !== null
              ? isPersonal
                ? "试试换一个关键词，或清空搜索查看全部记忆。"
                : "在当前检索条件与成员权限范围内未命中记忆。"
              : isPersonal
                ? "对话过程中 Mori 会自动积累你的偏好与备忘，你也可以现在手动记一条。"
                : "可以录入工作规则、项目约定或对外安全口径，让工作伙伴在群聊与任务中始终遵循。"}
          </div>
          {searchResults === null && !editorOpen ? (
            <SettingsButton variant="secondary" type="button" onClick={openCreateEditor}>
              <Plus size={13} />
              <span>{moriOperatorUiText("新建一条记忆")}</span>
            </SettingsButton>
          ) : null}
        </div>
      ) : (
        <div className="mori-mem-list">
          {displayedMemories.map((mem) => {
            const vis = VISIBILITY_META[mem.visibilityScope];
            const isChecked = selectedIds.includes(mem.id);
            const isEditing = editorOpen && editingId === mem.id;
            const isPinBusy = pinningId === mem.id;
            return (
              <div
                key={mem.id}
                className={`mori-mem-card ${isEditing || isChecked ? "is-selected" : ""}`}
                onClick={() => {
                  if (mergeMode) {
                    toggleSelectForMerge(mem.id);
                  } else {
                    loadIntoEditor(mem);
                  }
                }}
              >
                <div className="mori-mem-card-top">
                  <div className="mori-mem-card-head">
                    {mergeMode ? (
                      <input
                        type="checkbox"
                        checked={isChecked}
                        aria-label={`选择合并 ${mem.title}`}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSelectForMerge(mem.id)}
                      />
                    ) : null}
                    {mem.pinned ? <Pin size={12} color="var(--accent, #2563eb)" /> : null}
                    <span className="mori-mem-card-title">{mem.title}</span>
                    <span className="mori-mem-pill">{layerLabels[mem.layer]}</span>
                    {mem.importance >= 4 ? (
                      <span className="mori-mem-pill mori-mem-pill-important">{moriOperatorUiText("关键")}</span>
                    ) : null}
                    {!isPersonal ? (
                      <span
                        className="mori-mem-pill"
                        style={{ color: vis.color, background: vis.bg }}
                      >
                        {vis.label}
                      </span>
                    ) : null}
                  </div>
                  {!mergeMode ? (
                    <div className="mori-mem-card-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={`mori-mem-icon-btn ${mem.pinned ? "is-pinned" : ""}`}
                        title={mem.pinned ? "取消置顶" : "置顶常驻"}
                        aria-label={mem.pinned ? `取消置顶 ${mem.title}` : `置顶 ${mem.title}`}
                        disabled={isPinBusy}
                        onClick={() => void handleTogglePin(mem)}
                      >
                        {isPinBusy ? <LoaderCircle size={13} className="spinning" /> : <Pin size={13} />}
                      </button>
                      <button
                        type="button"
                        className="mori-mem-icon-btn"
                        title={moriOperatorUiText("编辑")}
                        aria-label={`编辑 ${mem.title}`}
                        onClick={() => loadIntoEditor(mem)}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="mori-mem-icon-btn is-danger"
                        title={moriOperatorUiText("删除")}
                        aria-label={`删除 ${mem.title}`}
                        disabled={deletingId === mem.id}
                        onClick={() => void handleDelete(mem.id)}
                      >
                        {deletingId === mem.id ? (
                          <LoaderCircle size={13} className="spinning" />
                        ) : (
                          <Trash2 size={13} />
                        )}
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className="mori-mem-card-body">{mem.content}</div>

                {mem.projectPath ? (
                  <div className="mori-mem-card-foot">
                    <span>{moriOperatorUiText("项目：")}{formatProjectLabel(mem.projectPath)}</span>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
