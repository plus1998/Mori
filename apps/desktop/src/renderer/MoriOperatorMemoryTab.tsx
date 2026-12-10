import { Brain, Check, GitMerge, LoaderCircle, Pin, Plus, Search, ShieldAlert, Trash2, X } from "lucide-react";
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

const VISIBILITY_META: Record<MemoryVisibilityScope, { label: string; color: string; bg: string }> = {
  owner_only: { label: "仅主人可见", color: "#b91c1c", bg: "rgba(239, 68, 68, 0.14)" },
  project_shared: { label: "授权项目共享", color: "#0369a1", bg: "rgba(14, 165, 233, 0.14)" },
  external_safe: { label: "对外安全口径", color: "#15803d", bg: "rgba(34, 197, 94, 0.14)" },
};

export function MoriOperatorMemoryTab({
  snapshot,
  onReload,
}: {
  snapshot: OperatorSnapshot;
  onReload: () => Promise<void>;
}) {
  const [layerFilter, setLayerFilter] = useState<MemoryLayer | "all">("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchPrincipalId, setSearchPrincipalId] = useState("owner");
  const [searchResults, setSearchResults] = useState<OperatorMemoryRecord[] | null>(null);
  const [searching, setSearching] = useState(false);

  // Merge selection state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mergeSourceIds, setMergeSourceIds] = useState<string[] | null>(null);

  // Proposal resolution state
  const [resolvingProposalId, setResolvingProposalId] = useState<string | null>(null);

  // Editor state
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [layer, setLayer] = useState<MemoryLayer>("owner_facts");
  const [visibilityScope, setVisibilityScope] = useState<MemoryVisibilityScope>("owner_only");
  const [projectPath, setProjectPath] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [pinned, setPinned] = useState(false);
  const [importance, setImportance] = useState(3);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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

  const resetEditor = () => {
    setEditingId(undefined);
    setMergeSourceIds(null);
    setTitle("");
    setContent("");
    setPinned(false);
    setImportance(3);
    setError("");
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
    setNotice(`已载入 ${picked.length} 条记忆到合并编辑器，确认精炼正文后点击「合并保存」。`);
  };

  const handleSave = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const normalizedProject =
        visibilityScope === "project_shared" || projectPath.trim()
          ? projectPath.trim() || null
          : null;
      if (mergeSourceIds && mergeSourceIds.length >= 2) {
        const res = await desktopApi().moriOperatorMergeMemories({
          sourceIds: mergeSourceIds,
          ...(mergeSourceIds[0] ? { targetId: mergeSourceIds[0] } : {}),
          layer,
          visibilityScope,
          projectPath: normalizedProject,
          title,
          content,
          pinned,
          importance,
        });
        setNotice(
          `已将 ${mergeSourceIds.length} 条记忆合并为 1 条（移除 ${res.removedIds.length} 条重复记忆，FTS5 索引已更新）。`,
        );
        setSelectedIds([]);
      } else {
        const res = await desktopApi().moriOperatorSaveMemory({
          ...(editingId ? { id: editingId } : {}),
          layer,
          visibilityScope,
          projectPath: normalizedProject,
          title,
          content,
          pinned,
          importance,
        });
        setNotice(
          res.evictedCount > 0
            ? `记忆已保存（超出层级配额，自动淘汰 ${res.evictedCount} 条最旧非置顶记忆）。`
            : "记忆已保存并重建 FTS5 索引（新会话将生效，已打开会话保持 Frozen Snapshot 缓存稳定）。",
        );
      }
      resetEditor();
      setSearchResults(null);
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorDeleteMemory(id);
      if (editingId === id) resetEditor();
      setSelectedIds((prev) => prev.filter((item) => item !== id));
      setSearchResults(null);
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
      const res = await desktopApi().moriOperatorResolveMemoryProposal({ proposalId, action });
      setNotice(
        action === "approve"
          ? `已批准敏感记忆提议并写入记忆库：${res.savedMemory?.title ?? res.proposal.title}`
          : `已拒绝记忆提议 ${res.proposal.id}。`,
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
        principalId: searchPrincipalId,
        ...(layerFilter !== "all" ? { layer: layerFilter } : {}),
        ...(projectFilter !== "all" && projectFilter !== "__none__"
          ? { projectPath: projectFilter }
          : {}),
        limit: 30,
      });
      setSearchResults(hits);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Quota overview */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: 8 }}>
        {MEMORY_LAYERS.map((l) => {
          const count = snapshot.memoryStats.counts[l] ?? 0;
          const limit = snapshot.memoryStats.limits[l] ?? 80;
          return (
            <div
              key={l}
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-subtle, rgba(128,128,128,0.2))",
                fontSize: 12,
              }}
            >
              <div className="mori-muted">{LAYER_LABELS[l]}</div>
              <strong style={{ fontSize: 15, fontVariantNumeric: "tabular-nums" }}>
                {count} / {limit}
              </strong>
            </div>
          );
        })}
      </div>

      {/* Pending sensitive memory proposals requiring Owner approval */}
      {pendingProposals.length > 0 ? (
        <div
          style={{
            padding: 12,
            borderRadius: 10,
            border: "1px solid rgba(245, 158, 11, 0.45)",
            background: "rgba(245, 158, 11, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            fontSize: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <ShieldAlert size={14} color="#d97706" />
            <strong>待主人审批的敏感记忆提议（{pendingProposals.length}）</strong>
          </div>
          {pendingProposals.map((proposal) => {
            const vis = VISIBILITY_META[proposal.visibilityScope];
            const busy = resolvingProposalId === proposal.id;
            return (
              <div
                key={proposal.id}
                style={{
                  padding: 10,
                  borderRadius: 8,
                  border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
                  background: "var(--surface-primary, rgba(255,255,255,0.03))",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <strong>{proposal.title}</strong>
                    <span
                      style={{
                        fontSize: 10,
                        padding: "1px 6px",
                        borderRadius: 999,
                        color: vis.color,
                        background: vis.bg,
                      }}
                    >
                      {vis.label}
                    </span>
                    <small className="mori-muted">
                      {LAYER_LABELS[proposal.layer]} · {proposal.id}
                    </small>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <SettingsButton
                      variant="primary"
                      type="button"
                      disabled={busy}
                      onClick={() => void handleResolveProposal(proposal.id, "approve")}
                    >
                      {busy ? <LoaderCircle size={12} className="spinning" /> : <Check size={12} />}
                      <span>批准入库</span>
                    </SettingsButton>
                    <SettingsButton
                      variant="ghost"
                      type="button"
                      disabled={busy}
                      onClick={() => void handleResolveProposal(proposal.id, "reject")}
                    >
                      <X size={12} />
                      <span>拒绝</span>
                    </SettingsButton>
                  </div>
                </div>
                <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", opacity: 0.9 }}>
                  {proposal.content}
                </div>
                <small className="mori-muted">
                  需确认原因：{proposal.sensitivityReason || proposal.reason}
                  {proposal.projectPath ? ` · 项目：${proposal.projectPath}` : ""}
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

      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 14 }}>
        {/* Left: Memory list & FTS5 visibility test */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <SettingsInput
              style={{ flex: 1, minWidth: 140 }}
              value={searchQuery}
              placeholder="FTS5 中文/英文检索（支持 2 字词）…"
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleSearch();
              }}
            />
            <SettingsSelect
              value={searchPrincipalId}
              onChange={(e) => setSearchPrincipalId(e.target.value)}
            >
              {snapshot.members.map((m) => (
                <option key={m.id} value={m.id}>
                  视角：{m.displayName || m.id} ({m.role})
                </option>
              ))}
            </SettingsSelect>
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={searching}
              onClick={() => void handleSearch()}
            >
              {searching ? <LoaderCircle size={13} className="spinning" /> : <Search size={13} />}
              <span>检索</span>
            </SettingsButton>
            {searchResults !== null ? (
              <SettingsButton
                variant="ghost"
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSearchResults(null);
                }}
              >
                清除
              </SettingsButton>
            ) : null}
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <SettingsButton
              type="button"
              variant={layerFilter === "all" ? "primary" : "ghost"}
              onClick={() => setLayerFilter("all")}
            >
              全部 ({snapshot.memories.length})
            </SettingsButton>
            {MEMORY_LAYERS.map((l) => (
              <SettingsButton
                key={l}
                type="button"
                variant={layerFilter === l ? "primary" : "ghost"}
                onClick={() => setLayerFilter(l)}
              >
                {LAYER_LABELS[l]}
              </SettingsButton>
            ))}
            <SettingsSelect
              style={{ marginLeft: "auto", maxWidth: 200 }}
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
            >
              <option value="all">全部项目</option>
              <option value="__none__">无关联项目（全局）</option>
              {snapshot.projects.map((p) => (
                <option key={p.projectPath} value={p.projectPath}>
                  项目：{p.displayName}
                </option>
              ))}
            </SettingsSelect>
          </div>

          {selectedIds.length >= 2 ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
              <SettingsButton variant="secondary" type="button" onClick={startMergeEditor}>
                <GitMerge size={13} />
                <span>合并已选 ({selectedIds.length})</span>
              </SettingsButton>
              <SettingsButton variant="ghost" type="button" onClick={() => setSelectedIds([])}>
                取消勾选
              </SettingsButton>
            </div>
          ) : null}

          {displayedMemories.length === 0 ? (
            <p className="mori-muted" style={{ fontSize: 12 }}>
              {searchResults !== null
                ? "在所选成员的 SQL 权限边界下未检索到匹配记忆。"
                : "暂无匹配的记忆条目，可在右侧录入主人规则、项目事实或对外安全口径。"}
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 460, overflowY: "auto" }}>
              {displayedMemories.map((mem) => {
                const vis = VISIBILITY_META[mem.visibilityScope];
                const isSelected = selectedIds.includes(mem.id);
                return (
                  <div
                    key={mem.id}
                    onClick={() => loadIntoEditor(mem)}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      cursor: "pointer",
                      border: editingId === mem.id || isSelected
                        ? "1px solid #3b82f6"
                        : "1px solid var(--border-subtle, rgba(128,128,128,0.2))",
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                      fontSize: 12,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          aria-label={`选择合并 ${mem.title}`}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleSelectForMerge(mem.id)}
                        />
                        {mem.pinned ? <Pin size={12} color="#3b82f6" /> : <Brain size={12} />}
                        <strong>{mem.title}</strong>
                        <span
                          style={{
                            fontSize: 10,
                            padding: "1px 6px",
                            borderRadius: 999,
                            color: vis.color,
                            background: vis.bg,
                          }}
                        >
                          {vis.label}
                        </span>
                        <small className="mori-muted">
                          {LAYER_LABELS[mem.layer]} · P{mem.importance}
                        </small>
                      </div>
                      <SettingsButton
                        variant="ghost"
                        type="button"
                        disabled={deletingId === mem.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(mem.id);
                        }}
                      >
                        <Trash2 size={13} />
                      </SettingsButton>
                    </div>
                    <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", opacity: 0.88 }}>
                      {mem.content}
                    </div>
                    {mem.projectPath ? (
                      <small className="mori-muted" style={{ fontFamily: "monospace", fontSize: 11 }}>
                        项目：{mem.projectPath}
                      </small>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Create / Edit / Merge memory form */}
        <div
          style={{
            padding: 12,
            borderRadius: 10,
            border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
            display: "flex",
            flexDirection: "column",
            gap: 10,
            fontSize: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <strong>
              {mergeSourceIds
                ? `合并 ${mergeSourceIds.length} 条记忆`
                : editingId
                  ? "编辑记忆条目"
                  : "新增结构化记忆"}
            </strong>
            {editingId || mergeSourceIds ? (
              <SettingsButton variant="ghost" type="button" onClick={resetEditor}>
                <Plus size={13} />
                <span>转为新建</span>
              </SettingsButton>
            ) : null}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span>记忆层级</span>
              <SettingsSelect value={layer} onChange={(e) => setLayer(e.target.value as MemoryLayer)}>
                {MEMORY_LAYERS.map((l) => (
                  <option key={l} value={l}>{LAYER_LABELS[l]}</option>
                ))}
              </SettingsSelect>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span>SQL 权限隔离作用域</span>
              <SettingsSelect
                value={visibilityScope}
                onChange={(e) => setVisibilityScope(e.target.value as MemoryVisibilityScope)}
              >
                {MEMORY_VISIBILITY_SCOPES.map((s) => (
                  <option key={s} value={s}>{VISIBILITY_META[s].label} ({s})</option>
                ))}
              </SettingsSelect>
            </label>
          </div>

          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span>关联项目（project_shared 必填）</span>
            <SettingsSelect value={projectPath} onChange={(e) => setProjectPath(e.target.value)}>
              <option value="">-- 无特定项目 --</option>
              {snapshot.projects.map((p) => (
                <option key={p.projectPath} value={p.projectPath}>
                  {p.displayName} ({p.projectPath})
                </option>
              ))}
            </SettingsSelect>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span>标题</span>
            <SettingsInput
              value={title}
              placeholder="例如：支付回调发布窗口规则"
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span>正文内容（严禁存入密码/API Key，系统会自动拦截）</span>
            <SettingsTextarea
              rows={5}
              value={content}
              placeholder="例如：每周五 18:00 后禁止向生产分支发版，紧急修复需先在 staging 回归。"
              onChange={(e) => setContent(e.target.value)}
            />
          </label>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span>重要度 (1~5)</span>
              <SettingsInput
                type="number"
                min="1"
                max="5"
                style={{ width: 64 }}
                value={importance}
                onChange={(e) => setImportance(Number(e.target.value))}
              />
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span>置顶入 Frozen Snapshot</span>
              <Switch checked={pinned} onCheckedChange={setPinned} />
            </div>
          </div>

          <SettingsButton
            variant="primary"
            type="button"
            disabled={saving || !title.trim() || !content.trim()}
            onClick={() => void handleSave()}
          >
            {saving ? <LoaderCircle size={14} className="spinning" /> : null}
            <span>
              {mergeSourceIds ? "合并保存" : editingId ? "更新记忆" : "保存记忆"}
            </span>
          </SettingsButton>
        </div>
      </div>
    </div>
  );
}
