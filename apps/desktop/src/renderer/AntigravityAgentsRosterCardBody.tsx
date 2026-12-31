import { UserFacingErrorText } from "./UserFacingErrorText";
import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Ellipsis, Folder, MessageSquare, RotateCw, Trash2 } from "lucide-react";
import { moveRoleFocus, roleHints, ROLE_SEARCH_THRESHOLD, RoleSearch } from "./composer-subagent-list";
import "./antigravity-agent-roster.css";
import { useTranslation } from "react-i18next";
import type { AntigravityBuiltinSubagentType } from "../shared/ipc";

import type { AntigravityAgentManagementResult, AntigravityManagedAgentFile, AntigravitySessionRoleBlocker } from "../shared/antigravity-agent-management";

export type AntigravityRosterAction =
  | { kind: "export"; roleId: string; scope: "session" | "project" }
  | { kind: "disable" | "restore" | "delete"; ref: string };

export interface AntigravityAgentsRosterCardBodyProps {
  agents: readonly AntigravityManagedAgentFile[];
  builtins: readonly AntigravityBuiltinSubagentType[];
  moriRoles?: readonly { id: string; name: string; description?: string }[];
  projectPath?: string;
  workspacePath?: string;
  accountName?: string;
  canEditSession?: boolean;
  sessionRoleBlocker?: AntigravitySessionRoleBlocker;
  canEditProject?: boolean;
  onRefresh?: () => void;
  heading?: string;
  onAction?: (action: AntigravityRosterAction) => Promise<Pick<AntigravityAgentManagementResult, "changed" | "exported"> | void>;
}

type Panel =
  | { kind: "role"; id: string }
  | { kind: "file"; ref: string }
  | { kind: "tools" };

export function AntigravityBuiltinAgentReference({
  builtins,
}: { builtins: readonly AntigravityBuiltinSubagentType[] }) {
  const { t } = useTranslation();
  if (builtins.length === 0) return null;
  const source = t("workspaceCards.antigravityAgents.nativeSource");
  const note = t("workspaceCards.antigravityAgents.nativeReferenceNote");
  return (
    <div className="agy-roster-list" role="group" aria-label={source} title={note}>
      {builtins.map(name => <div key={name} className="agy-roster-row" tabIndex={-1}>
        <span className="agy-roster-name">{name}</span>
      </div>)}
    </div>
  );
}

export function AntigravityAgentsRosterCardBody({
  agents, builtins, moriRoles = [], projectPath, workspacePath, accountName, canEditSession, sessionRoleBlocker, canEditProject, onAction, onRefresh, heading,
}: AntigravityAgentsRosterCardBodyProps) {
  const { t } = useTranslation();
  const separateWorktree = Boolean(workspacePath && projectPath && workspacePath !== projectPath);
  const key = (suffix: string) => t("workspaceCards.antigravityAgents." + suffix);
  const [panel, setPanel] = useState<Panel>();
  const [confirm, setConfirm] = useState<AntigravityRosterAction>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<NonNullable<AntigravityAgentManagementResult["exported"]>>();
  const [query, setQuery] = useState("");
  const scopeId = useId();
  const header = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const origin = useRef<{ button: HTMLButtonElement; top: number } | null>(null);
  const selected = panel?.kind === "role" ? moriRoles.find(r => r.id === panel.id) : undefined;
  const file = panel?.kind === "file" ? agents.find(f => f.ref === panel.ref && f.source === "project") : undefined;
  const tools = panel?.kind === "tools";
  const filter = query.trim().toLowerCase();
  const matches = (item: { name: string; description?: string }) =>
    !filter || item.name.toLowerCase().includes(filter) || item.description?.toLowerCase().includes(filter);
  const hints = roleHints(moriRoles);
  // A session action writes a native file, not a checkbox setting. The host
  // associates a rescan with the original role by its deterministic export name.
  const roleById = new Map(moriRoles.map(role => [role.id, role]));
  const exportedIds = new Set(agents.flatMap(item => item.moriExport ? [item.moriExport.roleId] : []));
  const search = agents.length + moriRoles.length - exportedIds.size > ROLE_SEARCH_THRESHOLD || Boolean(query);
  const original = (item: AntigravityManagedAgentFile) => item.moriExport && roleById.get(item.moriExport.roleId);
  const roles = moriRoles.filter(role => !exportedIds.has(role.id) && matches(role));
  const found = agents.filter(item => matches(original(item) ?? item) || matches(item) || (item.moriExport?.legacyName && matches({ name: item.moriExport.legacyName })));
  const sessionFiles = found.filter(f => f.moriExport?.scope === "session");
  const projectFiles = found.filter(f => f.source === "project" && f.moriExport?.scope !== "session");
  const accountFiles = found.filter(f => f.source === "account");
  const canScan = Boolean(workspacePath || onRefresh || builtins.length);

  // The loading row can be replaced after the surrounding popover's first focus pass.
  // Keep the list mounted so going back from a role also restores its exact position.
  useLayoutEffect(() => {
    if (!panel && origin.current) {
      const { button, top } = origin.current;
      origin.current = null;
      if (list.current) list.current.scrollTop = button.isConnected ? top : 0;
      if (button.isConnected && !button.disabled) {
        button.focus({ preventScroll: true });
        button.scrollIntoView({ block: "nearest", inline: "nearest" });
        return;
      }
    }
    if (detail.current) detail.current.scrollTop = 0;
    if (heading) header.current?.focus({ preventScroll: true });
  }, [panel, confirm, heading]);

  const open = (next: Panel, button: HTMLButtonElement) => {
    origin.current = { button, top: list.current?.scrollTop ?? 0 };
    setError(undefined);
    setSaved(undefined);
    setPanel(next);
  };
  const back = () => {
    setError(undefined);
    if (confirm) setConfirm(undefined);
    else setPanel(undefined);
  };
  const submit = async (action: AntigravityRosterAction) => {
    if (busy || !onAction) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await onAction(action);
      if (result?.changed) {
        setSaved(result.exported);
        setConfirm(undefined);
        setPanel(undefined);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };
  const updateSearch = (text: string) => {
    setQuery(text);
    setSaved(undefined);
    if (list.current) list.current.scrollTop = 0;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) {
      if (event.key === "Escape") event.stopPropagation();
      return;
    }
    if (event.key === "Escape" && (panel || query)) {
      event.stopPropagation();
      event.preventDefault();
      if (!busy) panel ? back() : updateSearch("");
      return;
    }
    if (panel && event.key === "ArrowLeft" && !busy) {
      event.preventDefault();
      back();
      return;
    }
    if (!panel && search && (event.metaKey || event.ctrlKey) && event.key === "f") {
      event.preventDefault();
      header.current?.querySelector("input")?.select();
      return;
    }
    if (panel && detail.current) moveRoleFocus(event, detail.current, "button:not(:disabled)");
    else if (list.current) moveRoleFocus(event, list.current, ".agy-roster-row");
  };

  const fileRow = (entry: AntigravityManagedAgentFile) => {
    const linked = original(entry);
    const name = linked?.name ?? entry.moriExport?.legacyName ?? entry.name;
    const hint = linked && hints.get(linked.id);
    const manageable = Boolean(onAction && entry.source === "project" && (entry.canDisable || entry.canRestore || entry.canDelete));
    const status = entry.disabled ? "disabled" : entry.outsideWorktree ? "outsideWorktree" : entry.shadowed ? "shadowed" : undefined;
    return <div key={entry.ref} className="agy-roster-row" tabIndex={-1}>
      <span className="agy-roster-name" title={entry.description || entry.name}>{name}</span>
      {hint && <span className="agy-roster-hint">{hint}</span>}
      {entry.draftOnly && <span className="agy-roster-state">{key("draft")}</span>}
      {!!entry.conflictsWith?.length && <span className="agy-roster-state" title={key("nameConflict")}>{key("nameConflict")}</span>}
      {linked && !status && !entry.draftOnly && <span className="agy-roster-state is-written" title={key("fileOnly")}>
        <Check size={13} aria-hidden />{key("saved")}
      </span>}
      {status && <span className="agy-roster-state" title={key(status)}>{key(status + "Tag")}</span>}
      {manageable && <button type="button" className="agy-roster-more" disabled={busy}
        aria-label={t("workspaceCards.antigravityAgents.actionsFor", { name })}
        onClick={e => open({ kind: "file", ref: entry.ref }, e.currentTarget)}>
        <Ellipsis size={16} aria-hidden />
      </button>}
    </div>;
  };
  const worktreeHint = sessionRoleBlocker ? key("sessionBlocker." + sessionRoleBlocker) : key("worktreeNeeded");
  const scopeOption = (scope: "project" | "session", enabled: boolean | undefined, hint: string) => selected && (
    <button type="button" className="agy-roster-row agy-roster-option" disabled={busy || !enabled}
      aria-labelledby={scopeId + scope + "-name"} aria-describedby={scopeId + scope + "-hint"}
      onClick={() => setConfirm({ kind: "export", roleId: selected.id, scope })}>
      {scope === "project" ? <Folder size={15} aria-hidden /> : <MessageSquare size={15} aria-hidden />}
      <span className="agy-roster-option-text">
        <span id={scopeId + scope + "-name"}>{key(scope === "project" ? "exportProject" : "exportWorktree")}</span>
        <small id={scopeId + scope + "-hint"}>{hint}</small>
      </span>
      <ChevronRight size={14} aria-hidden />
    </button>
  );
  const confirmPath = confirm?.kind === "export" ? confirm.scope === "project" ? projectPath : workspacePath : file?.filePath;
  const confirmText = confirm?.kind === "export"
    ? confirm.scope === "project" ? separateWorktree ? "confirmProjectExportFromWorktree" : "confirmProjectExport" : "confirmSessionExport"
    : "confirmSessionChange";
  const canConfirm = confirm?.kind === "export"
    ? selected?.id === confirm.roleId && (confirm.scope === "project" ? canEditProject : canEditSession)
    : confirm && file?.ref === confirm.ref && (confirm.kind === "restore" ? file.canRestore : file.canDisable);
  const title = tools ? key("details") : selected?.name ?? (file && original(file)?.name) ?? file?.name ?? heading;
  return (
    <div className={!panel && search ? "agy-roster is-filterable" : "agy-roster"} aria-busy={busy} onKeyDown={onKeyDown}>
      <div ref={header} className="agy-roster-heading" tabIndex={-1} data-panel-autofocus>
        {panel && <button type="button" className="agy-roster-more" disabled={busy}
          aria-label={t("settings.back")} onClick={back}><ChevronLeft size={17} aria-hidden /></button>}
        {title && <span title={title}>{title}</span>}
        {!panel && search && <RoleSearch value={query} onChange={updateSearch} />}
        {!panel && canScan && <button type="button" className="agy-roster-more" aria-label={key("details")} title={key("details")}
          onClick={e => open({ kind: "tools" }, e.currentTarget)}><Ellipsis size={16} aria-hidden /></button>}
      </div>
      {saved && !agents.some(item => item.filePath === saved.filePath && item.moriExport) && <p className="agy-roster-feedback" role="status" title={saved.filePath}>
        <Check size={13} aria-hidden />{key(saved.draftOnly ? "draftSaved" : "saved")}
      </p>}
      {!panel && <p className="agy-roster-feedback">{key("fileOnly")}</p>}
      <div ref={list} className="agy-roster-list" role="group" aria-label={key("roles")} hidden={Boolean(panel)}>
        {sessionFiles.length > 0 && <div role="group" aria-label={key("session")}>
          <div className="agy-roster-group-title">{key("session")}</div>
          {sessionFiles.map(fileRow)}
        </div>}
        {projectFiles.length > 0 && <div role="group" aria-label={key("projectTag")}>
          <div className="agy-roster-group-title">{key("projectTag")}</div>
          {projectFiles.map(fileRow)}
        </div>}
        {accountFiles.length > 0 && <div role="group" aria-label={key("accountTag")} title={accountName}>
          <div className="agy-roster-group-title">{key("accountReadonly")}</div>
          {accountFiles.map(fileRow)}
        </div>}
        {roles.length > 0 && <div role="group" aria-label={key("moriTag")}>
          <div className="agy-roster-group-title">{key("moriTag")}</div>
          {roles.map(role => {
            const hint = hints.get(role.id);
            return <button key={role.id} type="button" className="agy-roster-row agy-roster-select"
              title={role.description || role.name} disabled={busy || !onAction}
              onClick={e => open({ kind: "role", id: role.id }, e.currentTarget)}>
              <span className="agy-roster-name">{role.name}</span>
              {hint && <span className="agy-roster-hint">{hint}</span>}
              <ChevronRight size={14} aria-hidden />
            </button>;
          })}
        </div>}
        {!filter && <AntigravityBuiltinAgentReference builtins={builtins} />}
        {!roles.length && !found.length && (!builtins.length || filter) &&
          <p className="agy-roster-empty" role="status">{filter ? t("subagentSettings.noResults") : key("noRoles")}</p>}
      </div>
      {panel && <div ref={detail} className="agy-roster-detail">
        {error && <p className="is-danger" role="alert"><UserFacingErrorText error={error} /></p>}
        {tools ? <>
          {workspacePath && <p>{key("workDirectory")}<code>{workspacePath}</code></p>}
          {onRefresh && <button type="button" className="agy-roster-button" disabled={busy}
            onClick={() => { onRefresh(); back(); }}><RotateCw size={13} aria-hidden />{key("refresh")}</button>}
        </> : confirm ? <div role="group" aria-label={key("confirm")}>
          <p>{key(confirmText)}{confirm.kind !== "export" && confirmPath && <code>{confirmPath}</code>}</p>
          <div className="agy-roster-actions">
            <button type="button" className="agy-roster-button" disabled={busy} onClick={back}>{key("cancel")}</button>
            <button type="button" className="agy-roster-button is-primary" disabled={busy || !canConfirm}
              onClick={() => void submit(confirm)}>{key("confirm")}</button>
          </div>
        </div> : selected ? <>
          {selected.description && <p>{selected.description}</p>}
          {scopeOption("session", canEditSession, canEditSession ? key("sessionScope") : worktreeHint)}
          {scopeOption("project", canEditProject, key(!canEditProject ? "projectUnavailable" :
            separateWorktree ? "projectScopeOutside" : "projectScope"))}
        </> : file ? <>
          {file.description && <p>{file.description}{file.moriExport && <code>{file.name}</code>}</p>}
          {(file.canDisable || file.canRestore) && <button type="button" className="agy-roster-row" disabled={busy || !canEditSession}
            title={!canEditSession ? worktreeHint : undefined}
            onClick={() => setConfirm({ kind: file.disabled ? "restore" : "disable", ref: file.ref })}>
            {key(file.disabled ? "restore" : "disable")}
          </button>}
          {file.canDelete && <button type="button" className="agy-roster-row is-danger" disabled={busy}
            title={file.filePath} onClick={() => void submit({ kind: "delete", ref: file.ref })}>
            <Trash2 size={14} aria-hidden />{key("delete")}
          </button>}
        </> : <p role="status">{t("subagentSettings.noResults")}</p>}
      </div>}
    </div>
  );
}
