import { UserFacingErrorText } from "./UserFacingErrorText";
import { moriOperatorUiText } from "./mori-ui-copy";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LoaderCircle,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  isValidMoriVaultKey,
  moriVaultEnvVarName,
  moriVaultPlaceholder,
  type MoriVaultApprovalMode,
  type MoriVaultEntryKind,
  type MoriVaultEntryPublic,
  type MoriVaultSavePromptRequest,
  type MoriVaultSaveRespondInput,
} from "../shared/mori-vault";
import { SettingsButton, SettingsInput, SettingsSelect } from "./components/SettingsControls";
import { SettingsSection } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { ICON_SIZE, ICON_STROKE } from "./icon-metrics";

function desktopApi() {
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

interface EditorState {
  id?: string;
  kind: MoriVaultEntryKind;
  key: string;
  name: string;
  site: string;
  username: string;
  note: string;
  value: string;
  approvalMode: MoriVaultApprovalMode;
}

const EMPTY_EDITOR: EditorState = {
  kind: "login",
  key: "",
  name: "",
  site: "",
  username: "",
  note: "",
  value: "",
  approvalMode: "always_ask",
};

function VaultKindSelector({
  kind,
  disabled,
  onChange,
}: {
  kind: MoriVaultEntryKind;
  disabled: boolean;
  onChange: (next: MoriVaultEntryKind) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="mori-vault-kind-switch" role="radiogroup" aria-label={t("moriUi.moriAssistant.vaultTitle")}>
      <button
        type="button"
        role="radio"
        aria-checked={kind === "login"}
        disabled={disabled}
        className={`mori-vault-kind-option${kind === "login" ? " is-active" : ""}`}
        onClick={() => onChange("login")}
      >
        <UserRound size={14} strokeWidth={ICON_STROKE} aria-hidden />
        <span>{t("moriUi.moriAssistant.vaultKindLogin")}</span>
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={kind === "secret"}
        disabled={disabled}
        className={`mori-vault-kind-option${kind === "secret" ? " is-active" : ""}`}
        onClick={() => onChange("secret")}
      >
        <KeyRound size={14} strokeWidth={ICON_STROKE} aria-hidden />
        <span>{t("moriUi.moriAssistant.vaultKindSecret")}</span>
      </button>
    </div>
  );
}

export function MoriVaultSettings({
  assistantId,
  writeApprovalMode,
  writeApprovalDisabled = false,
  onWriteApprovalModeChange,
  onModalStateChange,
}: {
  assistantId?: string;
  writeApprovalMode?: MoriVaultApprovalMode;
  writeApprovalDisabled?: boolean;
  onWriteApprovalModeChange?: (mode: MoriVaultApprovalMode) => void;
  onModalStateChange?: ((state: { dirty: boolean; saving: boolean }) => void) | undefined;
} = {}) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<MoriVaultEntryPublic[]>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [showEditorValue, setShowEditorValue] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const modalDirty = !!editor || !!confirmDeleteId;
  const modalSaving = saving;
  useEffect(() => {
    onModalStateChange?.({ dirty: modalDirty, saving: modalSaving });
  }, [modalDirty, modalSaving, onModalStateChange]);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await desktopApi().moriAssistantVaultList(assistantId);
      setEntries(list);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }, [assistantId]);

  useEffect(() => {
    void load();
    const off = desktopApi().onMoriAssistantChanged(() => {
      void load();
    });
    return () => {
      off();
    };
  }, [load]);

  const trimmedQuery = query.trim().toLowerCase();
  const visibleEntries = useMemo(() => {
    if (!entries) return [];
    if (!trimmedQuery) return entries;
    return entries.filter((item) =>
      `${item.name} ${item.site} ${item.username} ${item.key} ${item.note}`
        .toLowerCase()
        .includes(trimmedQuery),
    );
  }, [entries, trimmedQuery]);

  const openCreate = () => {
    setEditor({ ...EMPTY_EDITOR });
    setShowEditorValue(false);
    setShowAdvanced(false);
    setConfirmDeleteId(null);
    setError("");
  };

  const openEdit = (entry: MoriVaultEntryPublic) => {
    setEditor({
      id: entry.id,
      kind: entry.kind,
      key: entry.key,
      name: entry.name,
      site: entry.site,
      username: entry.username,
      note: entry.note,
      value: "",
      approvalMode: entry.approvalMode,
    });
    setShowEditorValue(false);
    setShowAdvanced(false);
    setConfirmDeleteId(null);
    setError("");
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editor || saving) return;
    setSaving(true);
    setError("");
    try {
      const trimmedKey = editor.key.trim();
      const saved = await desktopApi().moriAssistantVaultSave({
        ...(editor.id ? { id: editor.id } : {}),
        ...(trimmedKey ? { key: trimmedKey } : {}),
        kind: editor.kind,
        name: editor.name.trim(),
        ...(editor.kind === "login"
          ? { site: editor.site.trim(), username: editor.username.trim() }
          : { site: "", username: "" }),
        note: editor.note.trim(),
        ...(editor.value ? { value: editor.value } : {}),
        approvalMode: editor.approvalMode,
      }, assistantId);
      setRevealed((current) => {
        if (!current[saved.id]) return current;
        const next = { ...current };
        delete next[saved.id];
        return next;
      });
      setEditor(null);
      setShowEditorValue(false);
      setShowAdvanced(false);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleReveal = async (id: string) => {
    if (revealed[id] !== undefined) {
      setRevealed((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      return;
    }
    setRevealingId(id);
    setError("");
    try {
      const result = await desktopApi().moriAssistantVaultReveal(id, assistantId);
      setRevealed((current) => ({ ...current, [id]: result.value }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRevealingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setSaving(true);
    setError("");
    try {
      await desktopApi().moriAssistantVaultDelete(id, assistantId);
      setRevealed((current) => {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
      setConfirmDeleteId(null);
      if (editor?.id === id) setEditor(null);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  const handleApprovalChange = async (entry: MoriVaultEntryPublic, approvalMode: MoriVaultApprovalMode) => {
    if (entry.approvalMode === approvalMode) return;
    setSaving(true);
    setError("");
    try {
      await desktopApi().moriAssistantVaultSave({
        id: entry.id,
        key: entry.key,
        kind: entry.kind,
        name: entry.name,
        site: entry.site,
        username: entry.username,
        note: entry.note,
        approvalMode,
      }, assistantId);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  };

  const copyText = async (token: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedToken(token);
      window.setTimeout(() => {
        setCopiedToken((current) => (current === token ? null : current));
      }, 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const previewKey = editor?.key.trim() ?? "";
  const previewValid = previewKey ? isValidMoriVaultKey(previewKey) : false;

  return (
    <SettingsSection
      className="mori-settings-section mori-vault-section"
      title={t("moriUi.moriAssistant.vaultTitle")}
      description={
        <>
          {t("moriUi.moriAssistant.vaultHint")} {t("moriUi.moriAssistant.vaultUsageHint")}
        </>
      }
    >
      {writeApprovalMode && onWriteApprovalModeChange ? (
        <SettingsGroup>
          <SettingsRow
            label={t("moriUi.moriAssistant.vaultWriteApprovalLabel")}
            description={t("moriUi.moriAssistant.vaultWriteApprovalHint")}
            control={(controlProps) => (
              <SettingsSelect
                {...controlProps}
                value={writeApprovalMode}
                disabled={writeApprovalDisabled}
                onChange={(event) =>
                  onWriteApprovalModeChange(event.target.value as MoriVaultApprovalMode)
                }
              >
                <option value="always_ask">{t("moriUi.moriAssistant.askEveryTime")}</option>
                <option value="always_allow">{t("moriUi.moriAssistant.alwaysAllow")}</option>
              </SettingsSelect>
            )}
          />
        </SettingsGroup>
      ) : null}

      <div className="mori-vault-toolbar">
        <label className="mori-skills-search">
          <Search size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
          <SettingsInput
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("moriUi.moriAssistant.vaultSearch")}
            aria-label={t("moriUi.moriAssistant.vaultSearch")}
          />
          {query ? (
            <button
              type="button"
              className="mori-skills-search-clear"
              aria-label={t("moriUi.moriAssistant.skillsClearSearch")}
              onClick={() => setQuery("")}
            >
              <X size={12} strokeWidth={ICON_STROKE} aria-hidden />
            </button>
          ) : null}
        </label>
        <SettingsButton variant="primary" type="button" onClick={openCreate} disabled={saving}>
          <Plus size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
          {t("moriUi.moriAssistant.vaultAdd")}
        </SettingsButton>
      </div>

      {error ? (
        <p className="mori-error" role="alert">
          <UserFacingErrorText error={error} />
        </p>
      ) : null}

      {editor ? (
        <form className="mori-vault-form" onSubmit={handleSave}>
          <VaultKindSelector
            kind={editor.kind}
            disabled={saving}
            onChange={(nextKind) =>
              setEditor((current) => (current ? { ...current, kind: nextKind } : current))
            }
          />

          <div className="mori-vault-form-grid">
            <label className="mori-vault-field">
              <span>{t("moriUi.moriAssistant.vaultNameLabel")}</span>
              <SettingsInput
                value={editor.name}
                onChange={(event) =>
                  setEditor((current) => (current ? { ...current, name: event.target.value } : current))
                }
                placeholder={
                  editor.kind === "login"
                    ? t("moriUi.moriAssistant.vaultLoginNamePlaceholder")
                    : t("moriUi.moriAssistant.vaultSecretNamePlaceholder")
                }
                required
                maxLength={80}
                disabled={saving}
              />
            </label>
            {editor.kind === "login" ? (
              <label className="mori-vault-field">
                <span>{t("moriUi.moriAssistant.vaultSiteLabel")}</span>
                <SettingsInput
                  value={editor.site}
                  onChange={(event) =>
                    setEditor((current) => (current ? { ...current, site: event.target.value } : current))
                  }
                  placeholder={t("moriUi.moriAssistant.vaultSitePlaceholder")}
                  maxLength={300}
                  disabled={saving}
                />
              </label>
            ) : null}
          </div>

          {editor.kind === "login" ? (
            <label className="mori-vault-field">
              <span className="mori-vault-field-head">
                {t("moriUi.moriAssistant.vaultUsernameLabel")}
                <span className="mori-vault-vis-tag is-visible">
                  {t("moriUi.moriAssistant.vaultVisibleBadge")}
                </span>
              </span>
              <SettingsInput
                value={editor.username}
                onChange={(event) =>
                  setEditor((current) => (current ? { ...current, username: event.target.value } : current))
                }
                placeholder={t("moriUi.moriAssistant.vaultUsernamePlaceholder")}
                maxLength={200}
                disabled={saving}
              />
            </label>
          ) : null}

          <label className="mori-vault-field">
            <span className="mori-vault-field-head">
              {editor.kind === "login"
                ? t("moriUi.moriAssistant.vaultPasswordLabel")
                : t("moriUi.moriAssistant.vaultSecretLabel")}
              <span className="mori-vault-vis-tag is-encrypted">
                <Lock size={10} aria-hidden />
                {t("moriUi.moriAssistant.vaultEncryptedBadge")}
              </span>
            </span>
            <div className="mori-vault-secret-input">
              <SettingsInput
                type={showEditorValue ? "text" : "password"}
                autoComplete="off"
                value={editor.value}
                onChange={(event) =>
                  setEditor((current) => (current ? { ...current, value: event.target.value } : current))
                }
                placeholder={
                  editor.id
                    ? editor.kind === "login"
                      ? t("moriUi.moriAssistant.vaultPasswordEditPlaceholder")
                      : t("moriUi.moriAssistant.vaultSecretEditPlaceholder")
                    : editor.kind === "login"
                      ? t("moriUi.moriAssistant.vaultPasswordPlaceholder")
                      : t("moriUi.moriAssistant.vaultSecretPlaceholder")
                }
                required={!editor.id}
                disabled={saving}
              />
              <SettingsButton
                variant="ghost"
                type="button"
                aria-label={showEditorValue ? t("moriUi.moriAssistant.vaultHide") : t("moriUi.moriAssistant.vaultReveal")}
                onClick={() => setShowEditorValue((value) => !value)}
              >
                {showEditorValue ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
              </SettingsButton>
            </div>
          </label>

          <div className="mori-vault-form-grid">
            <label className="mori-vault-field">
              <span>{t("moriUi.moriAssistant.vaultNoteLabel")}</span>
              <SettingsInput
                value={editor.note}
                onChange={(event) =>
                  setEditor((current) => (current ? { ...current, note: event.target.value } : current))
                }
                placeholder={t("moriUi.moriAssistant.vaultNotePlaceholder")}
                maxLength={400}
                disabled={saving}
              />
            </label>
            <label className="mori-vault-field">
              <span>{t("moriUi.moriAssistant.vaultApprovalLabel")}</span>
              <SettingsSelect
                value={editor.approvalMode}
                onChange={(event) =>
                  setEditor((current) =>
                    current
                      ? { ...current, approvalMode: event.target.value as MoriVaultApprovalMode }
                      : current,
                  )
                }
                disabled={saving}
              >
                <option value="always_ask">{t("moriUi.moriAssistant.askEveryTime")}</option>
                <option value="always_allow">{t("moriUi.moriAssistant.alwaysAllow")}</option>
              </SettingsSelect>
            </label>
          </div>

          <div className="mori-vault-advanced">
            <button
              type="button"
              className="mori-vault-advanced-toggle"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((value) => !value)}
            >
              {showAdvanced ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
              {t("moriUi.moriAssistant.vaultAdvancedToggle")}
            </button>
            {showAdvanced ? (
              <div className="mori-vault-advanced-body">
                <label className="mori-vault-field">
                  <span>{t("moriUi.moriAssistant.vaultKeyLabel")}</span>
                  <SettingsInput
                    value={editor.key}
                    onChange={(event) =>
                      setEditor((current) => (current ? { ...current, key: event.target.value } : current))
                    }
                    placeholder={t("moriUi.moriAssistant.vaultKeyPlaceholder")}
                    maxLength={64}
                    disabled={saving}
                  />
                </label>
                <p className="mori-muted mori-vault-key-hint">{t("moriUi.moriAssistant.vaultKeyAutoHint")}</p>
                {previewValid ? (
                  <div className="mori-vault-preview-badges">
                    <button
                      type="button"
                      className="mori-vault-code-btn"
                      title={t("moriUi.moriAssistant.vaultCopyPlaceholder")}
                      onClick={() => void copyText(`editor:${previewKey}`, moriVaultPlaceholder(previewKey))}
                    >
                      <code>{moriVaultPlaceholder(previewKey)}</code>
                      {copiedToken === `editor:${previewKey}` ? <Check size={11} aria-hidden /> : <Copy size={11} aria-hidden />}
                    </button>
                    <code className="mori-vault-env-tag">${moriVaultEnvVarName(previewKey)}</code>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="mori-vault-form-actions">
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={saving}
              onClick={() => {
                setEditor(null);
                setShowEditorValue(false);
                setShowAdvanced(false);
                setError("");
              }}
            >
              {t("moriUi.moriAssistant.vaultCancel")}
            </SettingsButton>
            <SettingsButton variant="primary" type="submit" disabled={saving}>
              {saving ? <LoaderCircle size={14} className="spinning" aria-hidden /> : <ShieldCheck size={14} aria-hidden />}
              {t("moriUi.moriAssistant.vaultSave")}
            </SettingsButton>
          </div>
        </form>
      ) : null}

      {loading && !entries ? (
        <p className="mori-muted" role="status">
          {t("moriUi.moriAssistant.vaultLoading")}
        </p>
      ) : !entries || entries.length === 0 ? (
        <p className="mori-skills-empty">{t("moriUi.moriAssistant.vaultEmpty")}</p>
      ) : visibleEntries.length === 0 ? (
        <p className="mori-skills-empty">{t("moriUi.moriAssistant.vaultNoMatch")}</p>
      ) : (
        <ul className="mori-skills-list mori-vault-list">
          {visibleEntries.map((entry) => {
            const revealedValue = revealed[entry.id];
            const isRevealing = revealingId === entry.id;
            const isConfirmingDelete = confirmDeleteId === entry.id;
            return (
              <li className="mori-skills-row mori-vault-row" key={entry.id}>
                <div className="mori-skills-row-main">
                  <div className="mori-skills-row-title">
                    {entry.kind === "login" ? (
                      <UserRound size={13} strokeWidth={ICON_STROKE} aria-hidden className="mori-vault-icon" />
                    ) : (
                      <KeyRound size={13} strokeWidth={ICON_STROKE} aria-hidden className="mori-vault-icon" />
                    )}
                    <span className="mori-skills-name" title={entry.name}>
                      {entry.name}
                    </span>
                    <span className="mori-skills-layout">
                      {entry.kind === "login"
                        ? t("moriUi.moriAssistant.vaultKindLoginBadge")
                        : t("moriUi.moriAssistant.vaultKindSecretBadge")}
                    </span>
                  </div>
                  {entry.kind === "login" && (entry.username || entry.site) ? (
                    <div className="mori-vault-meta-row">
                      {entry.username ? (
                        <button
                          type="button"
                          className="mori-vault-meta-chip"
                          title={t("moriUi.moriAssistant.vaultCopyUsername")}
                          onClick={() => void copyText(`user:${entry.id}`, entry.username)}
                        >
                          <span>{entry.username}</span>
                          {copiedToken === `user:${entry.id}` ? <Check size={11} aria-hidden /> : <Copy size={11} aria-hidden />}
                        </button>
                      ) : null}
                      {entry.site ? (
                        <span className="mori-vault-meta-site" title={entry.site}>
                          <Globe size={11} aria-hidden />
                          <span>{entry.site}</span>
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  {entry.note ? <p className="mori-skills-desc">{entry.note}</p> : null}
                  {revealedValue !== undefined ? (
                    <div className="mori-vault-revealed-wrap">
                      <pre className="mori-vault-revealed">{revealedValue}</pre>
                      <SettingsButton
                        variant="ghost"
                        type="button"
                        title={t("moriUi.moriAssistant.vaultCopySecret")}
                        aria-label={t("moriUi.moriAssistant.vaultCopySecret")}
                        onClick={() => void copyText(`secret:${entry.id}`, revealedValue)}
                      >
                        {copiedToken === `secret:${entry.id}` ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                      </SettingsButton>
                    </div>
                  ) : null}
                </div>
                <div className="mori-vault-row-actions">
                  <SettingsSelect
                    aria-label={`${entry.name} ${t("moriUi.moriAssistant.vaultApprovalLabel")}`}
                    value={entry.approvalMode}
                    disabled={saving}
                    onChange={(event) =>
                      void handleApprovalChange(entry, event.target.value as MoriVaultApprovalMode)
                    }
                  >
                    <option value="always_ask">{t("moriUi.moriAssistant.askEveryTime")}</option>
                    <option value="always_allow">{t("moriUi.moriAssistant.alwaysAllow")}</option>
                  </SettingsSelect>
                  <SettingsButton
                    variant="ghost"
                    type="button"
                    disabled={isRevealing}
                    title={revealedValue !== undefined ? t("moriUi.moriAssistant.vaultHide") : t("moriUi.moriAssistant.vaultReveal")}
                    aria-label={revealedValue !== undefined ? t("moriUi.moriAssistant.vaultHide") : t("moriUi.moriAssistant.vaultReveal")}
                    onClick={() => void handleToggleReveal(entry.id)}
                  >
                    {isRevealing ? (
                      <LoaderCircle size={14} className="spinning" aria-hidden />
                    ) : revealedValue !== undefined ? (
                      <EyeOff size={14} aria-hidden />
                    ) : (
                      <Eye size={14} aria-hidden />
                    )}
                  </SettingsButton>
                  <SettingsButton
                    variant="ghost"
                    type="button"
                    disabled={saving}
                    title={t("moriUi.moriAssistant.vaultEdit")}
                    aria-label={t("moriUi.moriAssistant.vaultEdit")}
                    onClick={() => openEdit(entry)}
                  >
                    <Pencil size={14} aria-hidden />
                  </SettingsButton>
                  {isConfirmingDelete ? (
                    <SettingsButton
                      variant="secondary"
                      type="button"
                      disabled={saving}
                      onClick={() => void handleDelete(entry.id)}
                    >
                      {t("moriUi.moriAssistant.vaultConfirmDelete")}
                    </SettingsButton>
                  ) : (
                    <SettingsButton
                      variant="ghost"
                      type="button"
                      disabled={saving}
                      title={t("moriUi.moriAssistant.vaultDelete")}
                      aria-label={t("moriUi.moriAssistant.vaultDelete")}
                      onClick={() => setConfirmDeleteId(entry.id)}
                    >
                      <Trash2 size={14} aria-hidden />
                    </SettingsButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsSection>
  );
}

export function MoriVaultSavePromptCard({
  pendingId,
  title,
  detail,
  request,
  disabled,
  onSubmit,
}: {
  pendingId: string;
  title: string;
  detail?: string;
  request: MoriVaultSavePromptRequest;
  disabled: boolean;
  onSubmit: (input: MoriVaultSaveRespondInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<MoriVaultEntryKind>(request.kind);
  const [name, setName] = useState(request.name);
  const [site, setSite] = useState(request.site);
  const [username, setUsername] = useState(request.username);
  const [note, setNote] = useState(request.note);
  const [value, setValue] = useState("");
  const [approvalMode, setApprovalMode] = useState<MoriVaultApprovalMode>(request.approvalMode);
  const [showValue, setShowValue] = useState(false);

  useEffect(() => {
    setKind(request.kind);
    setName(request.name);
    setSite(request.site);
    setUsername(request.username);
    setNote(request.note);
    setValue("");
    setApprovalMode(request.approvalMode);
    setShowValue(false);
  }, [pendingId, request.approvalMode, request.kind, request.name, request.note, request.site, request.username]);

  const hasPrefilledValue = Boolean(request.hasPrefilledValue);
  const canSubmit = !disabled && Boolean(name.trim()) && (Boolean(value) || hasPrefilledValue);

  const handleFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    void onSubmit({
      id: pendingId,
      ...(request.key ? { key: request.key } : {}),
      kind,
      name: name.trim(),
      ...(kind === "login"
        ? { site: site.trim(), username: username.trim() }
        : { site: "", username: "" }),
      note: note.trim(),
      ...(value ? { value } : {}),
      approvalMode,
    });
  };

  return (
    <form className="mori-question mori-vault-prompt" onSubmit={handleFormSubmit}>
      <div className="mori-vault-prompt-head">
        <KeyRound size={15} strokeWidth={ICON_STROKE} aria-hidden />
        <strong>{title}</strong>
      </div>
      {detail ? <p className="mori-vault-prompt-reason">{detail}</p> : null}
      <p className="mori-muted mori-vault-prompt-hint">{t("moriUi.moriAssistant.vaultPromptHint")}</p>
      <VaultKindSelector kind={kind} disabled={disabled} onChange={setKind} />
      <div className="mori-vault-form-grid">
        <label className="mori-vault-field">
          <span>{t("moriUi.moriAssistant.vaultNameLabel")}</span>
          <SettingsInput
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={
              kind === "login"
                ? t("moriUi.moriAssistant.vaultLoginNamePlaceholder")
                : t("moriUi.moriAssistant.vaultSecretNamePlaceholder")
            }
            required
            maxLength={80}
            disabled={disabled}
          />
        </label>
        {kind === "login" ? (
          <label className="mori-vault-field">
            <span>{t("moriUi.moriAssistant.vaultSiteLabel")}</span>
            <SettingsInput
              value={site}
              onChange={(event) => setSite(event.target.value)}
              placeholder={t("moriUi.moriAssistant.vaultSitePlaceholder")}
              maxLength={300}
              disabled={disabled}
            />
          </label>
        ) : null}
      </div>
      {kind === "login" ? (
        <label className="mori-vault-field">
          <span className="mori-vault-field-head">
            {t("moriUi.moriAssistant.vaultUsernameLabel")}
            <span className="mori-vault-vis-tag is-visible">
              {t("moriUi.moriAssistant.vaultVisibleBadge")}
            </span>
          </span>
          <SettingsInput
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder={t("moriUi.moriAssistant.vaultUsernamePlaceholder")}
            maxLength={200}
            disabled={disabled}
          />
        </label>
      ) : null}
      <label className="mori-vault-field">
        <span className="mori-vault-field-head">
          {kind === "login"
            ? t("moriUi.moriAssistant.vaultPasswordLabel")
            : t("moriUi.moriAssistant.vaultSecretLabel")}
          <span className="mori-vault-vis-tag is-encrypted">
            <Lock size={10} aria-hidden />
            {t("moriUi.moriAssistant.vaultEncryptedBadge")}
          </span>
          {hasPrefilledValue && !value ? (
            <span className="mori-vault-vis-tag is-prefilled">
              <Check size={10} aria-hidden />
              {t("moriUi.moriAssistant.vaultPrefilledBadge")}
            </span>
          ) : null}
        </span>
        <div className="mori-vault-secret-input">
          <SettingsInput
            type={showValue ? "text" : "password"}
            autoComplete="off"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={
              hasPrefilledValue
                ? kind === "login"
                  ? t("moriUi.moriAssistant.vaultPasswordPrefilledPlaceholder")
                  : t("moriUi.moriAssistant.vaultSecretPrefilledPlaceholder")
                : kind === "login"
                  ? t("moriUi.moriAssistant.vaultPasswordPlaceholder")
                  : t("moriUi.moriAssistant.vaultSecretPlaceholder")
            }
            required={!hasPrefilledValue}
            disabled={disabled}
          />
          <SettingsButton
            variant="ghost"
            type="button"
            disabled={disabled || (hasPrefilledValue && !value)}
            aria-label={showValue ? t("moriUi.moriAssistant.vaultHide") : t("moriUi.moriAssistant.vaultReveal")}
            onClick={() => setShowValue((prev) => !prev)}
          >
            {showValue ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
          </SettingsButton>
        </div>
      </label>
      <div className="mori-vault-form-grid">
        <label className="mori-vault-field">
          <span>{t("moriUi.moriAssistant.vaultNoteLabel")}</span>
          <SettingsInput
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t("moriUi.moriAssistant.vaultNotePlaceholder")}
            maxLength={400}
            disabled={disabled}
          />
        </label>
        <label className="mori-vault-field">
          <span>{t("moriUi.moriAssistant.vaultApprovalLabel")}</span>
          <SettingsSelect
            value={approvalMode}
            onChange={(event) => setApprovalMode(event.target.value as MoriVaultApprovalMode)}
            disabled={disabled}
          >
            <option value="always_ask">{t("moriUi.moriAssistant.askEveryTime")}</option>
            <option value="always_allow">{t("moriUi.moriAssistant.alwaysAllow")}</option>
          </SettingsSelect>
        </label>
      </div>
      <div className="mori-approval-actions">
        <SettingsButton
          variant="secondary"
          type="button"
          disabled={disabled}
          onClick={() => void onSubmit({ id: pendingId, cancelled: true })}
        >
          {t("moriUi.moriAssistant.vaultCancel")}
        </SettingsButton>
        <SettingsButton
          variant="primary"
          type="submit"
          disabled={!canSubmit}
        >
          {disabled ? <LoaderCircle size={14} className="spinning" aria-hidden /> : <ShieldCheck size={14} aria-hidden />}
          {t("moriUi.moriAssistant.vaultSave")}
        </SettingsButton>
      </div>
    </form>
  );
}
