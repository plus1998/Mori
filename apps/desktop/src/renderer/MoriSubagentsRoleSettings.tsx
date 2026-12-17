import { ChevronRight, Plus } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MORI_SUBAGENT_ROLE_LIMITS, type MoriSubagentRole, type MoriSubagentRoleInput } from "../shared/mori-subagent-roles";
import { SettingsSyncControl, type SettingsSyncControlProps } from "./SettingsSyncControl";
import "./mori-subagents-role-settings.css";

type Editor = { kind: "create" } | { kind: "edit"; role: MoriSubagentRole };
type Work = "save" | "delete";
const prefix = "moriSubagents.roles.";

export function MoriSubagentsRoleSettings({ onChange, revision = 0, sync }: {
  onChange: () => void;
  revision?: number;
  sync?: Omit<SettingsSyncControlProps, "domain">;
}) {
  const { t } = useTranslation();
  const [roles, setRoles] = useState<MoriSubagentRole[] | undefined>();
  const [loadedRevision, setLoadedRevision] = useState<number>();
  const [readError, setReadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [work, setWork] = useState<Work>();
  const [syncing, setSyncing] = useState(false);
  const [failure, setFailure] = useState<Work>();
  const [notice, setNotice] = useState<{ kind: Work; name: string }>();
  const activeWork = useRef(false);
  const trigger = useRef<HTMLElement | null>(null);
  const deleteCancel = useRef<HTMLButtonElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const sectionId = useId();
  const confirmationId = useId();

  useEffect(() => {
    let active = true;
    const eco = window.eco;
    setReadError(false);
    if (!eco?.listMoriSubagentRoles) {
      setReadError(true);
      return;
    }
    void eco.listMoriSubagentRoles().then(items => {
      if (active) {
        setRoles(items);
        setLoadedRevision(revision);
      }
    }).catch(() => {
      if (active) setReadError(true);
    });
    return () => { active = false; };
  }, [loadAttempt, revision]);

  useEffect(() => {
    if (confirmingDelete) deleteCancel.current?.focus();
  }, [confirmingDelete]);

  function closeEditor(focus = trigger.current) {
    setEditor(undefined);
    setConfirmingDelete(false);
    setFailure(undefined);
    requestAnimationFrame(() => (focus?.isConnected ? focus : createTrigger.current)?.focus());
  }

  function open(next: Editor, from: HTMLElement) {
    if (activeWork.current) return;
    trigger.current = from;
    setEditor(next);
    setConfirmingDelete(false);
    setFailure(undefined);
    setNotice(undefined);
  }

  async function mutate(kind: Work, action: () => Promise<string>, restoreFocus?: HTMLElement | null) {
    if (activeWork.current) return;
    activeWork.current = true;
    setWork(kind);
    setFailure(undefined);
    setNotice(undefined);
    try {
      const name = await action();
      setEditor(undefined);
      setConfirmingDelete(false);
      setNotice({ kind, name });
      onChange();
      requestAnimationFrame(() => (restoreFocus?.isConnected ? restoreFocus : createTrigger.current)?.focus());
    } catch {
      setFailure(kind);
    } finally {
      activeWork.current = false;
      setWork(undefined);
    }
  }

  function save(input: MoriSubagentRoleInput) {
    void mutate("save", async () => {
      const eco = window.eco;
      if (!eco?.saveMoriSubagentRole) throw new Error("Missing role bridge");
      const saved = await eco.saveMoriSubagentRole(input);
      setRoles(items => [...(items ?? []).filter(role => role.id !== saved.id), saved]);
      return saved.name;
    }, trigger.current);
  }

  function remove(role: MoriSubagentRole) {
    void mutate("delete", async () => {
      const eco = window.eco;
      if (!eco?.deleteMoriSubagentRole) throw new Error("Missing role bridge");
      await eco.deleteMoriSubagentRole(role.id);
      setRoles(items => items?.filter(candidate => candidate.id !== role.id));
      return role.name;
    });
  }

  function cancelDelete() {
    setConfirmingDelete(false);
    setFailure(undefined);
    requestAnimationFrame(() => deleteTrigger.current?.focus());
  }

  function renderEditor(role?: MoriSubagentRole) {
    return <MoriSubagentRoleEditor role={role} busy={work === "save"} error={failure === "save"}
      onCancel={() => closeEditor()} onSave={save} />;
  }

  const listRefreshing = loadedRevision !== revision;
  const labelCounts = new Map<string, number>();
  const nameKey = (name: string) => name.normalize("NFKC").toLowerCase();
  for (const role of roles ?? []) {
    const key = nameKey(role.name);
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }

  return (
    <section className="mori-subagents-roles" aria-labelledby={sectionId}>
      <header className="settings-page-header settings-page-header-with-action mori-subagents-roles-heading">
        <h1 id={sectionId}>{t("settings.subagents")}</h1>
        <div className="mori-subagents-roles-heading-actions">
          {sync && <SettingsSyncControl {...sync} domain="agentLibrary"
            disabled={sync.disabled || editor !== undefined || Boolean(work) || syncing}
            onSync={async (domain, mode) => {
              setSyncing(true);
              try {
                return await sync.onSync(domain, mode);
              } finally {
                setSyncing(false);
              }
            }} />}
          <button ref={createTrigger} type="button" className="mcp-add-button" disabled={!roles || editor !== undefined || syncing || listRefreshing || readError}
            onClick={event => open({ kind: "create" }, event.currentTarget)}>
            <Plus size={16} aria-hidden />{t(prefix + "new")}
          </button>
        </div>
      </header>
      {notice && <p className="mori-subagents-roles-note" role="status">
        {t(prefix + (notice.kind === "save" ? "saved" : "deleted"), { name: notice.name })}
      </p>}
      {(!roles || listRefreshing || readError) && (readError ? (
        <div className="mori-subagents-roles-load-error">
          <p className="mori-subagents-roles-note" role="alert">{t(prefix + "loadError")}</p>
          <button type="button" className="settings-secondary-button" onClick={() => setLoadAttempt(x => x + 1)}>
            {t(prefix + "retry")}
          </button>
        </div>
      ) : <p className="mori-subagents-roles-note" role="status">{t(prefix + "loading")}</p>)}
      {editor?.kind === "create" && renderEditor()}
      {roles?.length === 0 && !editor && !listRefreshing && !readError && <p className="mori-subagents-roles-note">{t(prefix + "empty")}</p>}
      {roles && roles.length > 0 && (
        <ul className="mori-subagents-roles-list">
          {[...roles].sort((a, b) => a.name.localeCompare(b.name)).map(role => {
            const selected = editor?.kind !== undefined && editor.kind !== "create" && editor.role.id === role.id;
            return <li className="mori-subagents-roles-item" key={role.id}>
              <button type="button" className="mori-subagents-roles-row" aria-expanded={selected}
                disabled={Boolean(work) || syncing || listRefreshing || readError || (editor !== undefined && !selected)}
                onClick={event => selected ? closeEditor() : open({ kind: "edit", role }, event.currentTarget)}>
                <span>{role.name}
                  {role.builtIn && <span className="mori-subagents-roles-built-in">{t(prefix + "builtIn")}</span>}
                  {(labelCounts.get(nameKey(role.name)) ?? 0) > 1 && role.description &&
                    <small className="mori-subagents-roles-same-name">{role.description}</small>}
                </span><ChevronRight size={16} aria-hidden />
              </button>
              {selected && editor.kind === "edit" && <>
                <div className="mori-subagents-roles-detail" hidden={confirmingDelete}>
                  {renderEditor(role)}
                  {!role.builtIn && <button ref={deleteTrigger} type="button" className="mori-subagents-roles-remove" disabled={Boolean(work)}
                    onClick={() => { setConfirmingDelete(true); setFailure(undefined); }}>
                    {t(prefix + "delete")}
                  </button>}
                </div>
                {confirmingDelete && (
                  <div className="mori-subagents-roles-detail mori-subagents-roles-confirm"
                    role="group" aria-labelledby={confirmationId} aria-busy={work === "delete"}
                    onKeyDown={event => {
                      if (event.key === "Escape" && !work) {
                        event.stopPropagation();
                        cancelDelete();
                      }
                    }}>
                    <p id={confirmationId}>{t(prefix + "confirmDelete", { name: role.name })}</p>
                    {failure === "delete" && <p className="settings-form-error" role="alert">{t(prefix + "deleteError")}</p>}
                    <div className="mori-subagents-roles-actions">
                      <button ref={deleteCancel} type="button" className="settings-secondary-button" disabled={Boolean(work)}
                        onClick={cancelDelete}>{t("common.cancel")}</button>
                      <button type="button" className="settings-danger-button" disabled={Boolean(work)}
                        onClick={() => remove(role)}>{t(prefix + "delete")}</button>
                    </div>
                  </div>
                )}
              </>}
            </li>;
          })}
        </ul>
      )}
    </section>
  );
}

export function MoriSubagentRoleEditor({ role, busy, error, onSave, onCancel }: {
  role?: MoriSubagentRole | undefined;
  busy: boolean;
  error: boolean;
  onSave: (input: MoriSubagentRoleInput) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [instructions, setInstructions] = useState(role?.instructions ?? "");
  const firstField = useRef<HTMLInputElement>(null);
  useEffect(() => { firstField.current?.focus(); }, []);

  const readOnly = role?.builtIn === true;
  const valid = Boolean(name.trim() && (description.trim() || role?.description === description) && instructions.trim());
  const keepUnchanged = (value: string, stored?: string) => value === stored ? value : value.trim();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || readOnly || !valid) return;
    onSave({
      ...(role ? { id: role.id } : {}),
      name: keepUnchanged(name, role?.name),
      description: keepUnchanged(description, role?.description),
      instructions: keepUnchanged(instructions, role?.instructions),
    });
  }

  return <form className="mori-subagents-roles-editor" aria-label={t(prefix + (readOnly ? "builtIn" : role ? "edit" : "new"))}
    aria-busy={busy} onSubmit={submit} onKeyDown={event => {
      if (event.key === "Escape" && !busy && !event.nativeEvent.isComposing) {
        event.stopPropagation();
        onCancel();
      }
    }}>
    <label className="mcp-field">
      <span className="mcp-field-label">{t(prefix + "name")}</span>
      <input ref={firstField} className="mcp-field-input" required={!readOnly} maxLength={MORI_SUBAGENT_ROLE_LIMITS.name} value={name} disabled={busy} readOnly={readOnly}
        onChange={event => setName(event.currentTarget.value)} />
    </label>
    <label className="mcp-field">
      <span className="mcp-field-label">{t(prefix + "description")}</span>
      <input className="mcp-field-input" required={!readOnly && role?.description !== ""} maxLength={MORI_SUBAGENT_ROLE_LIMITS.description} value={description} disabled={busy} readOnly={readOnly}
        onChange={event => setDescription(event.currentTarget.value)} />
    </label>
    <label className="mcp-field">
      <span className="mcp-field-label">{t(prefix + "instructions")}</span>
      <textarea className="mcp-field-input mcp-field-textarea" rows={5} required={!readOnly} maxLength={MORI_SUBAGENT_ROLE_LIMITS.instructions} value={instructions} disabled={busy} readOnly={readOnly}
        onChange={event => setInstructions(event.currentTarget.value)} />
    </label>
    <p className="mori-subagents-roles-note">{t(prefix + (readOnly ? "builtInNote" : role?.usesLocalCompatibility ? "retainedSettings" : "readOnly"))}</p>
    {error && <p className="settings-form-error" role="alert">{t(prefix + "saveError")}</p>}
    <div className="mori-subagents-roles-actions">
      <button type="button" className="settings-secondary-button" onClick={onCancel} disabled={busy}>{t(readOnly ? "common.close" : "common.cancel")}</button>
      {!readOnly && <button type="submit" className="mcp-save-button" disabled={busy || !valid}>{t("common.save")}</button>}
    </div>
  </form>;
}
