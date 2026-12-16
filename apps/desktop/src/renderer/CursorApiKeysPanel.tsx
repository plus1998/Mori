import { ChevronDown, Eraser, Globe2, KeyRound, Link2, Loader2, MoreHorizontal, Pencil, Plus, Power, RefreshCw, Search, Shield, Terminal, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { AccountWebBrowserEngine, CursorAccountQuotaResult, CursorApiKeyInput, CursorApiKeyView } from "../shared/ipc";
import type { OpenAIAccountProxyMode } from "../shared/openai-account";
import { isCloakBrowserReadyForAccount, useCloakBrowserState } from "./cloakbrowser-store";
import { AccountQuotaSummary } from "./components/AccountQuotaSummary";
import { AccountListFilterControls, type AccountListFilterOption } from "./components/AccountListFilterControls";
import {
  type GrokAccountFilter,
  countAccountLoginFilters,
  grokAccountLoginState,
  matchesGrokAccountFilter,
} from "./account-login-filters";
import { AccountStatusPopover } from "./components/AccountStatusPopover";
import { AccountTerminalDialog } from "./components/AccountTerminalDialog";
import { AccountWebEngineMenuItems } from "./components/AccountWebEngineMenuItems";
import { CustomSelect } from "./components/CustomSelect";
import { ClearAccountBrowserCacheDialog } from "./components/ClearAccountBrowserCacheDialog";
import { CloakBrowserSetupDialog } from "./components/CloakBrowserSetupDialog";
import { CursorExternalLoginDialog } from "./components/CursorExternalLoginDialog";
import { LoginAccountProxyFields } from "./components/LoginAccountEditor";
import type { SchedulingProjectOption } from "./SchedulingProjectField";
import {
  deleteCachedCursorQuota,
  fetchCachedCursorQuota,
  getCachedCursorQuota,
  resolveEffectiveCursorQuotaResult,
  subscribeCachedCursorQuota,
} from "./quota-pool";
import "./components/openai-account-cards.css";
import "./cursor-api-keys.css";

interface CursorApiKeysPanelProps {
  busy?: boolean | undefined;
  revision?: number;
  projects?: readonly SchedulingProjectOption[] | undefined;
  currentProjectPath?: string | undefined;
}

type DialogState =
  | { type: "add" }
  | { type: "edit"; account: CursorApiKeyView }
  | { type: "delete"; account: CursorApiKeyView }
  | { type: "import" };

type QuotaState = { loading: true } | { loading: false; result: CursorAccountQuotaResult };

type AccountMenu = { id: string; kind: "web" | "cli" | "more" };

export function CursorApiKeysPanel({
  busy = false,
  revision = 0,
  projects = [],
  currentProjectPath,
}: CursorApiKeysPanelProps) {
  const { t, i18n } = useTranslation();
  const [accounts, setAccounts] = useState<CursorApiKeyView[]>([]);
  const [dialog, setDialog] = useState<DialogState>();
  const [authKind, setAuthKind] = useState<"apiKey" | "oauth">("apiKey");
  const [proxyMode, setProxyMode] = useState<OpenAIAccountProxyMode>("system");
  const [proxyUrl, setProxyUrl] = useState("");
  const [name, setName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [importText, setImportText] = useState("");
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [mutating, setMutating] = useState(false);
  const [externalAccount, setExternalAccount] = useState<CursorApiKeyView>();
  const [authorizingId, setAuthorizingId] = useState<string>();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<GrokAccountFilter>("all");
  const [quotas, setQuotas] = useState<Record<string, QuotaState>>({});
  const [, setQuotaCacheVersion] = useState(0);
  const [accountMenu, setAccountMenu] = useState<AccountMenu>();
  const [clearBrowserAccount, setClearBrowserAccount] = useState<CursorApiKeyView>();
  const [terminalAccount, setTerminalAccount] = useState<CursorApiKeyView>();
  const [cloakSetup, setCloakSetup] = useState<{ account: CursorApiKeyView; openAfter: false | "web" | "cli" }>();
  const { status: cloakStatus, preferences: cloakPreferences } = useCloakBrowserState();
  const disabled = busy || loading || mutating;
  const refreshingQuota = Object.values(quotas).some((quota) => quota.loading);
  const refreshableAccounts = accounts.filter(
    (account) => account.enabled && account.oauthExpiresAt !== undefined && account.oauthExpiresAt !== 0,
  );
  const now = Date.now();
  const loginCounts = countAccountLoginFilters(accounts, (account) => grokAccountLoginState(account, now));
  const enabledCount = accounts.filter((account) => account.enabled).length;
  const filters: readonly AccountListFilterOption<GrokAccountFilter>[] = [
    { value: "all", label: t("settings.openaiAccounts.filterAll"), count: loginCounts.all },
    { value: "cliIn", label: t("settings.openaiAccounts.filterCliReady"), count: loginCounts.cliIn },
    { value: "cliOut", label: t("settings.openaiAccounts.filterCliMissing"), count: loginCounts.cliOut },
    { value: "apiKey", label: "API Key", count: loginCounts.all - loginCounts.cliIn - loginCounts.cliOut },
    { value: "enabled", label: t("settings.cursorApiKeys.stateEnabled"), count: enabledCount },
    { value: "disabled", label: t("settings.cursorApiKeys.stateDisabled"), count: loginCounts.all - enabledCount },
  ];
  const query = searchQuery.trim().toLocaleLowerCase();
  const filteredAccounts = accounts.filter((account) =>
    matchesGrokAccountFilter(account, statusFilter, now) &&
    (!query || account.name.toLocaleLowerCase().includes(query)),
  );

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        if (!window.eco?.listCursorApiKeys) throw new Error(t("settings.cursorApiKeys.unavailable"));
        const keys = await window.eco.listCursorApiKeys();
        if (!cancelled) setAccounts(keys);
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [t, revision]);

  useEffect(() => {
    return subscribeCachedCursorQuota(() => {
      setQuotaCacheVersion((version) => version + 1);
    });
  }, []);

  const menuOpen = accountMenu !== undefined;
  useEffect(() => {
    if (!menuOpen) return;
    function dismissMenu(event: PointerEvent) {
      if (!(event.target instanceof Element) || !event.target.closest(".cursor-api-key-actions")) {
        setAccountMenu(undefined);
      }
    }
    document.addEventListener("pointerdown", dismissMenu);
    return () => document.removeEventListener("pointerdown", dismissMenu);
  }, [menuOpen]);

  function toggleMenu(id: string, kind: AccountMenu["kind"]) {
    setAccountMenu((previous) => previous?.id === id && previous.kind === kind ? undefined : { id, kind });
  }

  const mutate = async (operation: (api: NonNullable<typeof window.eco>) => Promise<void>) => {
    if (disabled) return;
    setAccountMenu(undefined);
    setMutating(true);
    setError(undefined);
    setMessage(undefined);
    try {
      if (!window.eco?.listCursorApiKeys) throw new Error(t("settings.cursorApiKeys.unavailable"));
      await operation(window.eco);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setMutating(false);
    }
  };

  const closeDialog = () => {
    if (mutating) return;
    setDialog(undefined);
    setApiKey("");
    setImportText("");
    setError(undefined);
  };

  useEffect(() => {
    if (!dialog) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (!mutating) {
        setDialog(undefined);
        setApiKey("");
        setImportText("");
        setError(undefined);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [dialog, mutating]);

  const openAdd = () => {
    setError(undefined);
    setMessage(undefined);
    setName(`Cursor ${accounts.length + 1}`);
    setAuthKind("apiKey");
    setProxyMode("system");
    setProxyUrl("");
    setApiKey("");
    setDialog({ type: "add" });
  };

  const openEdit = (account: CursorApiKeyView) => {
    setAccountMenu(undefined);
    setError(undefined);
    setMessage(undefined);
    setName(account.name);
    setAuthKind(account.oauthExpiresAt === undefined ? "apiKey" : "oauth");
    setProxyMode(account.proxyMode ?? "system");
    setProxyUrl(account.proxyUrl ?? "");
    setApiKey("");
    setDialog({ type: "edit", account });
  };

  const save = async () => {
    if (!dialog || (dialog.type !== "add" && dialog.type !== "edit")) return;
    await mutate(async (api) => {
      const input: CursorApiKeyInput = {
        ...(dialog.type === "edit" ? { id: dialog.account.id } : {}),
        name,
        proxyMode,
        ...(proxyMode === "manual" ? { proxyUrl } : {}),
        ...(authKind === "apiKey" && apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        enabled: dialog.type === "edit" ? dialog.account.enabled : true,
      };
      const updated = await api.saveCursorApiKey({
        ...input,
        ...(authKind === "oauth" ? { authKind } : {}),
      });
      setAccounts((current) => dialog.type === "edit"
        ? current.map((item) => item.id === updated.id ? updated : item)
        : [...current, updated]);
      setDialog(undefined);
      setApiKey("");
    });
  };

  const clearQuota = useCallback((id: string) => {
    deleteCachedCursorQuota(id);
    setQuotas(({ [id]: _removed, ...current }) => current);
  }, []);

  const onExternalConnected = useCallback((account: CursorApiKeyView) => {
    setAccounts(current => current.map(item => item.id === account.id ? account : item));
    clearQuota(account.id);
  }, [clearQuota]);

  const refreshQuota = async (id: string) => {
    setQuotas((current) => ({ ...current, [id]: { loading: true } }));
    let result: CursorAccountQuotaResult;
    try {
      const api = window.eco;
      if (!api) throw new Error(t("settings.cursorApiKeys.unavailable"));
      result = await fetchCachedCursorQuota(id, (accountId) => api.queryCursorAccountQuota(accountId));
    } catch (failure) {
      if (failure instanceof Error && failure.message) {
        setError(failure.message);
      }
      result = { ok: false, code: "quotaRequestFailed" };
    }
    if (result.ok) {
      const savedQuota = result.quota;
      setAccounts((current) =>
        current.map((item) => (item.id === id ? { ...item, quota: savedQuota } : item)),
      );
    }
    setQuotas((current) => current[id]?.loading ? { ...current, [id]: { loading: false, result } } : current);
  };

  const openWeb = async (id: string, engine?: AccountWebBrowserEngine) => {
    await mutate((api) => api.openCursorAccountWeb(id, engine));
  };

  const authorizeCli = async (id: string) => {
    await mutate(async (api) => {
      setAuthorizingId(id);
      try {
        const updated = await api.loginCursorOAuth(id);
        setAccounts((current) => current.map((item) => item.id === id ? updated : item));
        clearQuota(id);
      } finally {
        setAuthorizingId(undefined);
      }
    });
  };

  const importKeys = async () => {
    await mutate(async (api) => {
      const result = await api.importCursorApiKeys(importText);
      setDialog(undefined);
      setImportText("");
      setMessage(
        t("settings.cursorApiKeys.importDone", {
          added: result.added,
          updated: result.updated,
          skipped: result.skipped,
        }),
      );
      setAccounts(result.accounts);
    });
  };

  const toggle = async (account: CursorApiKeyView) => {
    await mutate(async (api) => {
      const updated = await api.setCursorApiKeyEnabled(account.id, !account.enabled);
      setAccounts((current) => current.map((item) => (item.id === updated.id ? updated : item)));
    });
  };

  const remove = async (account: CursorApiKeyView) => {
    await mutate(async (api) => {
      await api.deleteCursorApiKey(account.id);
      setAccounts((current) => current.filter((item) => item.id !== account.id));
      clearQuota(account.id);
      setDialog(undefined);
    });
  };

  return (
    <section className="codex-accounts-panel providers-list-section cursor-api-keys-panel">
      <div className="codex-accounts-hero">
        <div className="codex-accounts-heading">
          <h2>{t("settings.cursorApiKeys.title")}</h2>
        </div>
        <div className="codex-account-header-actions">
          <button type="button" className="codex-action-secondary"
            disabled={disabled || refreshingQuota || refreshableAccounts.length === 0}
            onClick={() => { void Promise.all(refreshableAccounts.map((account) => refreshQuota(account.id))); }}>
            <RefreshCw size={14} className={refreshingQuota ? "mcp-spin" : undefined} />
            {t(refreshingQuota ? "settings.openaiAccounts.quotaLoading" : "settings.openaiAccounts.refreshQuota")}
          </button>
          <button type="button" className="codex-action-secondary" disabled={disabled} onClick={() => { setError(undefined); setMessage(undefined); setDialog({ type: "import" }); }}>
            <Upload size={14} />
            {t("settings.cursorApiKeys.import")}
          </button>
          <button type="button" className="settings-primary-button" disabled={disabled} onClick={openAdd}>
            <Plus size={15} />
            {t("settings.cursorApiKeys.add")}
          </button>
        </div>
        <p className="codex-accounts-description">{t("settings.cursorApiKeys.description")}</p>
      </div>

      {error && !dialog ? <div className="codex-account-sync-error" role="alert">{error}</div> : null}
      {message ? <div className="openai-import-result" role="status">{message}</div> : null}

      <div className="codex-accounts-toolbar account-login-summary">
        <span>{t("settings.openaiAccounts.accountCount", { count: loginCounts.all })}</span>
        <span>{t("settings.openaiAccounts.cliSignedInCount", { total: loginCounts.cliIn })}</span>
        <span>{t("settings.cursorApiKeys.enabledCount", { count: enabledCount })}</span>
        <span>{t("settings.cursorApiKeys.webStatusUnavailable")}</span>
      </div>
      <AccountListFilterControls
        value={statusFilter}
        options={filters}
        onChange={(value) => { setAccountMenu(undefined); setStatusFilter(value); }}
        search={searchQuery}
        onSearchChange={(value) => { setAccountMenu(undefined); setSearchQuery(value); }}
      />

      {loading ? (
        <div className="codex-empty-state" role="status"><Loader2 size={20} className="mcp-spin" /><p>{t("settings.cursorApiKeys.loading")}</p></div>
      ) : accounts.length === 0 ? (
        <div className="codex-empty-state">
          <KeyRound size={22} />
          <strong>{t("settings.cursorApiKeys.empty")}</strong>
          <p>{t("settings.cursorApiKeys.emptyHint")}</p>
          <button type="button" className="settings-primary-button" disabled={disabled} onClick={openAdd}><Plus size={14} />{t("settings.cursorApiKeys.add")}</button>
        </div>
      ) : filteredAccounts.length === 0 ? (
        <div className="codex-empty-state">
          <Search size={22} />
          <strong>{t(query ? "settings.openaiAccounts.noMatch" : "settings.openaiAccounts.filterEmpty")}</strong>
        </div>
      ) : (
        <div className="codex-account-list">
          {filteredAccounts.map((account) => {
            const quotaState = quotas[account.id];
            const quotaLoading = quotaState?.loading === true;
            const quotaResult = resolveEffectiveCursorQuotaResult(
              quotaState?.loading === false ? quotaState.result : getCachedCursorQuota(account.id),
              account.quota,
            );
            const quota = quotaResult?.ok ? quotaResult.quota : undefined;
            const quotaError = !quotaLoading && quotaResult?.ok === false
              ? quotaResult.code === "quotaHttpError"
                ? t("settings.cursorApiKeys.quotaHttpError", { status: quotaResult.status })
                : t(`settings.cursorApiKeys.${quotaResult.code}`)
              : undefined;
            const usesOAuth = account.oauthExpiresAt !== undefined;
            const canRefreshQuota = usesOAuth && account.enabled && account.oauthExpiresAt !== 0;
            const expired = account.oauthExpiresAt !== undefined && account.oauthExpiresAt <= now;
            const statusTone = !account.enabled ? "danger" : expired ? "warning" : "ready";
            const cliLabel = usesOAuth ? "CLI" : "API Key";
            const cliStatus = !usesOAuth
              ? t(account.enabled ? "settings.cursorApiKeys.stateEnabled" : "settings.cursorApiKeys.stateDisabled")
              : t(account.oauthExpiresAt === 0
                ? "settings.cursorApiKeys.oauthNotAuthorized"
                : expired ? "settings.cursorApiKeys.oauthExpired" : "settings.cursorApiKeys.oauthAuthorized");
            const moreLabel = t("settings.openaiAccounts.moreActionsAria", { name: account.name });
            const menu = accountMenu?.id === account.id ? accountMenu.kind : undefined;
            return (
              <article className={`codex-account-card cursor-api-key-card${account.enabled ? "" : " is-disabled"}${menu ? " has-open-popover" : ""}`} key={account.id}>
                <div className="codex-account-card-main">
                  <div className="codex-account-avatar" aria-hidden="true"><KeyRound size={16} /></div>
                  <div className="codex-account-identity">
                    <div className="codex-account-identity-title">
                      <strong title={account.name}>{account.name}</strong>
                      {quota ? <span className="codex-account-plan">{quota.planType}</span> : null}
                    </div>
                    <span className="cursor-api-key-preview">
                      {account.oauthExpiresAt === undefined
                        ? account.apiKeyPreview
                        : account.oauthExpiresAt === 0
                          ? t("settings.cursorApiKeys.oauthNotAuthorized")
                          : account.oauthExpiresAt <= now
                            ? t("settings.cursorApiKeys.oauthExpired")
                            : t("settings.cursorApiKeys.oauthExpires", { date: new Date(account.oauthExpiresAt).toLocaleDateString() })}
                    </span>
                  </div>
                  <div
                    className="codex-account-header-actions cursor-api-key-actions"
                    onBlur={(event) => {
                      if (menu && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                        setAccountMenu(undefined);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Escape" || !menu) return;
                      event.stopPropagation();
                      setAccountMenu(undefined);
                      event.currentTarget.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
                    }}
                    onClick={(event) => {
                      if (!(event.target instanceof Element) || !event.target.closest("button[role=menuitem]")) return;
                      event.currentTarget.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
                      setAccountMenu(undefined);
                    }}
                  >
                    <div className="codex-account-status-tags">
                      <div className="codex-account-status-wrap">
                        <button type="button" className="codex-status-tag" aria-haspopup="menu"
                          aria-expanded={menu === "web"} disabled={disabled}
                          onClick={() => toggleMenu(account.id, "web")}>
                          <i />
                          <span>Web</span>
                          <ChevronDown size={11} />
                        </button>
                        {menu === "web" ? (
                          <AccountStatusPopover aria-label="Web">
                            <div className="codex-account-status-popover-header">
                              <span>Web</span>
                              <strong>{t("settings.cursorApiKeys.webStatusUnavailable")}</strong>
                            </div>
                            <AccountWebEngineMenuItems
                              provider="cursor"
                              accountId={account.id}
                              allowBuiltin={false}
                              openLabel={t("settings.cursorApiKeys.openWeb")}
                              disabled={disabled}
                              onOpen={(engine) => void openWeb(account.id, engine)}
                              onConfigureCloak={(openAfter) => setCloakSetup({ account, openAfter: openAfter ? "web" : false })}
                            />
                          </AccountStatusPopover>
                        ) : null}
                      </div>
                      <div className="codex-account-status-wrap">
                        <button type="button" className={`codex-status-tag is-${statusTone}`} aria-haspopup="menu"
                          aria-expanded={menu === "cli"} disabled={disabled}
                          onClick={() => toggleMenu(account.id, "cli")}>
                          {authorizingId === account.id ? <Loader2 size={11} className="mcp-spin" /> : <i />}
                          <span>{cliLabel}</span>
                          <ChevronDown size={11} />
                        </button>
                        {menu === "cli" ? (
                          <AccountStatusPopover aria-label={cliLabel}>
                            <div className="codex-account-status-popover-header">
                              <span>{cliLabel}</span>
                              <strong className={`is-${statusTone}`}><i />{cliStatus}
                                {usesOAuth && !account.enabled ? " · " + t("settings.cursorApiKeys.stateDisabled") : ""}
                              </strong>
                            </div>
                            {account.enabled && account.oauthExpiresAt !== 0 && !expired ? (
                              <button
                                type="button"
                                role="menuitem"
                                className="codex-account-status-item is-primary"
                                disabled={disabled}
                                onClick={() => {
                                  setError(undefined);
                                  setTerminalAccount(account);
                                }}
                              >
                                <Terminal size={14} />
                                <span>{t("settings.openaiAccounts.openInTerminal")}</span>
                              </button>
                            ) : null}
                            {usesOAuth ? (
                              <button
                                type="button"
                                role="menuitem"
                                className={`codex-account-status-item${!account.enabled || account.oauthExpiresAt === 0 || expired ? " is-primary" : ""}`}
                                disabled={disabled}
                                onClick={() => {
                                  if (!isCloakBrowserReadyForAccount(cloakStatus, cloakPreferences, "cursor", account.id)) {
                                    setCloakSetup({ account, openAfter: "cli" });
                                    return;
                                  }
                                  void authorizeCli(account.id);
                                }}
                              >
                                <Shield size={14} />
                                <span>{t(account.oauthExpiresAt === 0 ? "settings.cursorApiKeys.oauthLogin" : "settings.cursorApiKeys.oauthRelogin")}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                role="menuitem"
                                className={`codex-account-status-item${!account.enabled ? " is-primary" : ""}`}
                                disabled={disabled}
                                onClick={() => openEdit(account)}
                              >
                                <KeyRound size={14} />
                                <span>{t("settings.cursorApiKeys.edit")}</span>
                              </button>
                            )}
                            {usesOAuth && (
                              <button type="button" role="menuitem" className="codex-account-status-item"
                                disabled={disabled} onClick={() => setExternalAccount(account)}>
                                <Link2 size={14} />
                                <span>{i18n.language === "zh-CN" ? "外部授权" : "External authorization"}</span>
                              </button>
                            )}
                            <button type="button" role="menuitem" className="codex-account-status-item"
                              disabled={disabled} onClick={() => void toggle(account)}>
                              <Power size={14} />
                              <span>{t(account.enabled ? "settings.cursorApiKeys.disable" : "settings.cursorApiKeys.enabled")}</span>
                            </button>
                          </AccountStatusPopover>
                        ) : null}
                      </div>
                    </div>
                    <div className="codex-account-actions">
                      <div className="codex-account-actions-menu-wrap">
                        <button
                          type="button"
                          className="mcp-icon-button"
                          aria-label={moreLabel}
                          title={moreLabel}
                          aria-haspopup="menu"
                          aria-expanded={menu === "more"}
                          disabled={disabled}
                          onClick={() => toggleMenu(account.id, "more")}
                        >
                          <MoreHorizontal size={16} />
                        </button>
                        {menu === "more" ? (
                          <div className="codex-account-actions-menu" role="menu" aria-label={moreLabel}>
                            {usesOAuth ? (
                              <button
                                type="button"
                                role="menuitem"
                                className="codex-account-actions-menu-item"
                                disabled={disabled || quotaLoading || !canRefreshQuota}
                                onClick={() => void refreshQuota(account.id)}
                              >
                                <RefreshCw size={14} />
                                {t("settings.openaiAccounts.refreshQuota")}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              role="menuitem"
                              className="codex-account-actions-menu-item"
                              disabled={disabled}
                              onClick={() => openEdit(account)}
                            >
                              <Pencil size={14} />
                              {t("settings.cursorApiKeys.edit")}
                            </button>
                            <button type="button" role="menuitem" className="codex-account-actions-menu-item"
                              disabled={disabled} onClick={() => setClearBrowserAccount(account)}>
                              <Eraser size={14} />{t("settings.openaiAccounts.clearBrowserCache")}
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="codex-account-actions-menu-item"
                              disabled={disabled}
                              onClick={() => {
                                setError(undefined);
                                setDialog({ type: "delete", account });
                              }}
                            >
                              <Trash2 size={14} />
                              {t("settings.cursorApiKeys.delete")}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
                {quotaLoading || quotaResult ? (
                  <div className="codex-account-quotas">
                    <AccountQuotaSummary windows={quota?.buckets.map(({ kind, usedPercent }) => ({
                      id: kind,
                      label: t(`settings.cursorApiKeys.quotaBucket.${kind}`),
                      usedPercent,
                      resetAt: quota.resetAt,
                    }))} fetchedAt={quota?.fetchedAt} loading={quotaLoading} error={quotaError} showIdle={false} />
                  </div>
                ) : null}
                <details className="codex-account-details">
                  <summary>
                    {t("settings.openaiAccounts.accountDetails")}
                    <ChevronDown size={13} />
                  </summary>
                  <div className="codex-account-details-content">
                    <div className="codex-account-details-row">
                      <button type="button" className="codex-proxy-link" disabled={disabled} onClick={() => openEdit(account)}>
                        <Globe2 size={13} />
                        {t(account.proxyMode === "manual"
                          ? "settings.openaiAccounts.proxyOwn"
                          : account.proxyMode === "direct"
                            ? "settings.openaiAccounts.proxyDirect"
                            : "settings.openaiAccounts.proxySystem")}
                      </button>
                    </div>
                  </div>
                </details>
              </article>
            );
          })}
        </div>
      )}

      {externalAccount && createPortal(
        <CursorExternalLoginDialog account={externalAccount} onClose={() => setExternalAccount(undefined)} onConnected={onExternalConnected} />,
        document.body,
      )}

      {dialog ? createPortal(
        <div className="settings-modal-backdrop">
          <button type="button" className="settings-modal-backdrop-close" aria-label={t("common.close")} disabled={mutating} onClick={closeDialog} tabIndex={-1} />
          <div className="settings-modal settings-modal-provider-editor cursor-api-key-modal" role="dialog" aria-modal="true" aria-labelledby="cursor-api-key-dialog-title">
            <header className="settings-modal-header">
              <h2 className="settings-modal-title" id="cursor-api-key-dialog-title">
                {dialog.type === "import"
                  ? t("settings.cursorApiKeys.importTitle")
                  : dialog.type === "delete"
                    ? t("settings.cursorApiKeys.delete")
                  : dialog.type === "edit"
                    ? t("settings.cursorApiKeys.editTitle")
                    : t("settings.cursorApiKeys.addTitle")}
              </h2>
              <button type="button" className="mcp-icon-button" aria-label={t("common.close")} disabled={mutating} onClick={closeDialog}>
                <X size={17} />
              </button>
            </header>
            {dialog.type === "delete" ? (
              <div className="settings-modal-body"><p>{t("settings.cursorApiKeys.deleteConfirm", { name: dialog.account.name })}</p></div>
            ) : dialog.type === "import" ? (
              <div className="settings-modal-body">
                <p className="cursor-api-key-import-hint">{t("settings.cursorApiKeys.importHint")}</p>
                <textarea
                  className="mcp-field-input mcp-field-textarea cursor-api-key-import-textarea"
                  rows={8}
                  value={importText}
                  placeholder={t("settings.cursorApiKeys.importPlaceholder")}
                  disabled={disabled}
                  aria-label={t("settings.cursorApiKeys.importTitle")}
                  spellCheck={false}
                  onChange={(event) => setImportText(event.target.value)}
                  autoFocus
                />
              </div>
            ) : (
              <div className="settings-modal-body cursor-api-key-fields">
                <label className="mcp-field">
                  <span className="mcp-field-label">{t("settings.cursorApiKeys.name")}</span>
                  <input className="mcp-field-input" value={name} placeholder={t("settings.cursorApiKeys.namePlaceholder")} disabled={disabled} onChange={(event) => setName(event.target.value)} autoFocus />
                </label>
                {dialog.type === "add" ? (
                  <label className="mcp-field">
                    <span className="mcp-field-label">{t("settings.cursorApiKeys.authMethod")}</span>
                    <CustomSelect className="mcp-field-input" value={authKind} disabled={disabled} onChange={(event) => setAuthKind(event.target.value === "oauth" ? "oauth" : "apiKey")}>
                      <option value="apiKey">API Key</option>
                      <option value="oauth">OAuth</option>
                    </CustomSelect>
                  </label>
                ) : null}
                <LoginAccountProxyFields mode={proxyMode} proxyUrl={proxyUrl} onModeChange={setProxyMode}
                  onProxyUrlChange={setProxyUrl} disabled={disabled} />
                {authKind === "oauth" ? (
                  <p className="mcp-field-hint">{t("settings.cursorApiKeys.oauthHint")}</p>
                ) : <label className="mcp-field">
                  <span className="mcp-field-label">{t("settings.cursorApiKeys.value")}</span>
                  <input className="mcp-field-input" type="password" autoComplete="off" value={apiKey} placeholder={dialog.type === "edit" ? dialog.account.apiKeyPreview : t("settings.cursorApiKeys.valuePlaceholder")} disabled={disabled} onChange={(event) => setApiKey(event.target.value)} />
                  {dialog.type === "edit" ? <span className="mcp-field-hint">{t("settings.cursorApiKeys.keepExisting")}</span> : null}
                </label>}
              </div>
            )}
            {error ? <p className="settings-form-error cursor-api-key-dialog-error" role="alert">{error}</p> : null}
            <footer className="settings-modal-footer">
              <button type="button" className="settings-modal-cancel" disabled={mutating} onClick={closeDialog}>{t("common.cancel")}</button>
              {dialog.type === "delete" ? (
                <button type="button" className="plan-button cursor-api-key-delete-button" disabled={disabled} onClick={() => void remove(dialog.account)}>{t("settings.cursorApiKeys.delete")}</button>
              ) : dialog.type === "import" ? (
                <button type="button" className="plan-button primary" disabled={disabled || !importText.trim()} onClick={() => void importKeys()}>{mutating ? <Loader2 size={14} className="mcp-spin" /> : null}{t("settings.cursorApiKeys.import")}</button>
              ) : (
                <button type="button" className="plan-button primary" disabled={disabled || !name.trim() || (proxyMode === "manual" && !proxyUrl.trim()) || (authKind === "apiKey" && !apiKey.trim() && dialog.type === "add")} onClick={() => void save()}>{mutating ? <Loader2 size={14} className="mcp-spin" /> : null}{t("common.save")}</button>
              )}
            </footer>
          </div>
        </div>, document.body,
      ) : null}
      {clearBrowserAccount && <ClearAccountBrowserCacheDialog provider="cursor" account={clearBrowserAccount}
        onClose={() => setClearBrowserAccount(undefined)} />}
      {terminalAccount && (
        <AccountTerminalDialog
          provider="cursor"
          account={terminalAccount}
          projects={projects}
          currentProjectPath={currentProjectPath}
          onClose={() => setTerminalAccount(undefined)}
        />
      )}
      {cloakSetup && (
        <CloakBrowserSetupDialog
          provider="cursor"
          account={cloakSetup.account}
          onClose={() => setCloakSetup(undefined)}
          onReadyToOpen={
            cloakSetup.openAfter === "web"
              ? () => openWeb(cloakSetup.account.id, "cloakbrowser")
              : cloakSetup.openAfter === "cli"
                ? () => authorizeCli(cloakSetup.account.id)
                : undefined
          }
        />
      )}
    </section>
  );
}
