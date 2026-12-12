import { AccountUsageHistoryButton } from "./components/AccountUsageHistoryDialog";
import { CloakBrowserSetupDialog } from "./components/CloakBrowserSetupDialog";
import { CustomSelect } from "./components/CustomSelect";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, ExternalLink, Globe2, KeyRound, MoreHorizontal, Plus, RefreshCw, ShieldCheck, Trash2, UserRound, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { type AppLocale, formatAppDateTime } from "../shared/locale";

import { isAccountWebBrowserEngine, type AccountWebBrowserEngine } from "../shared/cloakbrowser";
import { isCloakBrowserReadyForAccount, useCloakBrowserState } from "./cloakbrowser-store";

const browserProvider = "chatgpt-subscription";

type Account = {
  accountId: string;
  displayName: string;
  email?: string;
  proxyUrl?: string;
  status: string;
  enabled: boolean;
  hasCredentials: boolean;
  loginPending?: boolean;
  lastErrorCode?: string;
  lastSuccessAt?: number;
};

type ModelOption = { id: string; displayName?: string };

// Exported for the i18n regression test: both build account-row copy outside JSX, which is where
// locale-blind formatting and untranslated labels hide.
export function statusLabel(account: Account, t: TFunction<"translation", undefined>): string {
  if (!account.enabled || account.status === "disabled") return t("settings.chatgptAccounts.statusDisabled");
  if (account.status === "ready") return t("settings.chatgptAccounts.statusReady");
  if (account.status === "refreshing") return t("settings.chatgptAccounts.statusRefreshing");
  if (account.status === "subscription_usage_paused") return t("settings.chatgptAccounts.statusUsagePaused");
  if (account.status === "rate_limited") return t("settings.chatgptAccounts.statusRateLimited");
  if (account.status === "temporarily_unavailable") return t("settings.chatgptAccounts.statusTemporarilyUnavailable");
  if (account.status === "not_eligible") return t("settings.chatgptAccounts.statusNotEligible");
  if (account.status === "reauthorization_required") return t("settings.chatgptAccounts.statusReauthorizationRequired");
  return t("settings.openaiAccounts.filterMissing");
}

function statusTone(account: Account): "ready" | "warning" | "muted" | "danger" {
  if (!account.enabled || account.status === "disabled") return "muted";
  if (account.status === "ready") return "ready";
  if (account.status === "rate_limited" || account.status === "subscription_usage_paused" || account.status === "not_eligible" || account.status === "reauthorization_required") return "danger";
  if (account.status === "temporarily_unavailable" || account.status === "refreshing") return "warning";
  return "muted";
}

export function formatLastUsed(timestamp: number | undefined, t: TFunction<"translation", undefined>, locale: AppLocale): string {
  if (!timestamp) return t("settings.chatgptAccounts.neverUsed");
  return t("settings.chatgptAccounts.lastSuccess", {
    time: formatAppDateTime(locale, new Date(timestamp), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }),
  });
}

export function ChatGPTSubscriptionAccountsPanel({
  initialAccountId,
  onInitialAccountHandled,
}: {
  initialAccountId?: string;
  onInitialAccountHandled?: () => void;
} = {}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? i18n.language) as AppLocale;
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [busy, setBusy] = useState(false);
  const [addEngine, setAddEngine] = useState<AccountWebBrowserEngine>("builtin");
  const [cloakSetup, setCloakSetup] = useState<Account>();
  const { status: cloakStatus, preferences: cloakPreferences } = useCloakBrowserState();
  const [message, setMessage] = useState<string>();
  const [accountsError, setAccountsError] = useState<string>();
  const [models, setModels] = useState<ModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string>();
  const [dialog, setDialog] = useState<"add" | Account>();
  const [displayName, setDisplayName] = useState("");
  const [proxyDraft, setProxyDraft] = useState("");
  const [proxyAccount, setProxyAccount] = useState<Account>();
  const [testDialog, setTestDialog] = useState<Account>();
  const [testResult, setTestResult] = useState<{ success: boolean; message: string }>();
  const [menu, setMenu] = useState<{ account: Account; top: number; left: number }>();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLFormElement>(null);
  const handledInitialAccountIdRef = useRef<string | undefined>(undefined);
  const modelsRequestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!window.eco?.chatGptSubscriptionAccountsList) return;
    try {
      const next = (await window.eco.chatGptSubscriptionAccountsList()) as Account[];
      setAccounts(next);
      setAccountsError(undefined);
      return next;
    } catch (error) {
      setAccountsError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const loadAccountModels = useCallback(async (accountId: string, force = false) => {
    if (!window.eco?.chatGptSubscriptionAccountModelsList) return;
    const requestId = ++modelsRequestIdRef.current;
    setModelsLoading(true);
    setModelsError(undefined);
    try {
      const next = await window.eco.chatGptSubscriptionAccountModelsList(accountId, force);
      if (modelsRequestIdRef.current !== requestId) return;
      setModels(next);
      setSelectedModel((current) => next.some((model) => model.id === current) ? current : next[0]?.id ?? "");
    } catch (error) {
      if (modelsRequestIdRef.current === requestId) {
        setModelsError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (modelsRequestIdRef.current === requestId) setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return window.eco?.onChatGptSubscriptionLoginResult((result) => {
      setMessage(result.success ? undefined : result.message || t("settings.chatgptAccounts.authFailed"));
      void refresh();
    });
  }, [refresh, t]);

  useEffect(() => {
    if (!testDialog) {
      modelsRequestIdRef.current += 1;
      setModelsLoading(false);
      setModelsError(undefined);
      return;
    }
    void loadAccountModels(testDialog.accountId, false);
  }, [testDialog?.accountId, loadAccountModels]);

  useEffect(() => {
    const targetAccountId = initialAccountId?.trim();
    if (
      !targetAccountId ||
      handledInitialAccountIdRef.current === targetAccountId ||
      accounts.length === 0
    ) {
      return;
    }
    const account = accounts.find((candidate) => candidate.accountId === targetAccountId);
    if (!account) {
      handledInitialAccountIdRef.current = targetAccountId;
      setMessage(t("settings.chatgptAccounts.accountNotFound"));
      onInitialAccountHandled?.();
      return;
    }
    handledInitialAccountIdRef.current = targetAccountId;
    setTestResult(undefined);
    setTestDialog(account);
    onInitialAccountHandled?.();
  }, [accounts, initialAccountId, onInitialAccountHandled, t]);

  useEffect(() => {
    if (!dialog && !proxyAccount && !testDialog) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!busy) { setDialog(undefined); setProxyAccount(undefined); setTestDialog(undefined); }
      } else if (event.key === "Tab") {
        const elements = dialogRef.current?.querySelectorAll<HTMLElement>("input:not(:disabled), select:not(:disabled), button:not(:disabled), a[href]");
        const first = elements?.[0];
        const last = elements?.[elements.length - 1];
        if (event.shiftKey && document.activeElement === first && last) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last && first) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => { document.removeEventListener("keydown", handleKeyDown, true); previouslyFocused?.focus(); };
  }, [dialog, proxyAccount, testDialog, busy]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(undefined);
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !menuTriggerRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { close(); menuTriggerRef.current?.focus(); }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
      if (event.key === "Tab") close();
    };
    menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  async function addAccount(copyAuthorization = false) {
    if (!window.eco) return;
    setBusy(true); setMessage(undefined);
    try {
      const name = displayName.trim();
      if (!name) return;
      const account = (await window.eco.chatGptSubscriptionAccountCreate(name, proxyDraft.trim() || undefined)) as Account;
      setDialog(undefined);
      await refresh();
      if (copyAuthorization) await copyAuthorizationLink(account.accountId);
      else await openAuthorization(account, addEngine);
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function saveProxy() {
    if (!window.eco || !proxyAccount) return;
    setBusy(true); setMessage(undefined);
    try {
      await window.eco.chatGptSubscriptionAccountSetProxy(proxyAccount.accountId, proxyDraft.trim() || undefined);
      setProxyAccount(undefined); await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function startAuthorization(accountId: string, engine: AccountWebBrowserEngine) {
    const eco = window.eco;
    if (!eco) throw new Error(t("settings.chatgptAccounts.authFailed"));
    const result = await eco.chatGptSubscriptionAccountLogin(accountId, engine);
    await refresh();
    if (!result.success) throw new Error(result.message);
  }

  async function openAuthorization(account: Account, engine: AccountWebBrowserEngine) {
    if (engine === "cloakbrowser" &&
      !isCloakBrowserReadyForAccount(cloakStatus, cloakPreferences, browserProvider, account.accountId)) {
      setCloakSetup(account);
      return;
    }
    await startAuthorization(account.accountId, engine);
  }

  async function login(account: Account, engine: AccountWebBrowserEngine = "builtin") {
    setBusy(true); setMessage(undefined);
    try { await openAuthorization(account, engine); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function cancelAuthorization(accountId: string) {
    setBusy(true); setMessage(undefined);
    try {
      const eco = window.eco;
      if (!eco) throw new Error(t("settings.chatgptAccounts.authFailed"));
      await eco.chatGptSubscriptionAccountCancelLogin(accountId);
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function copyAuthorizationLink(accountId: string) {
    const eco = window.eco;
    if (!eco) throw new Error(t("settings.chatgptAccounts.authFailed"));
    if (!navigator.clipboard?.writeText) throw new Error(t("settings.chatgptAccounts.clipboardUnsupported"));
    const result = await eco.chatGptSubscriptionAccountAuthorizationUrl(accountId);
    if (!result.success || !result.authorizationUrl) throw new Error(result.message || t("settings.chatgptAccounts.authUrlGenerateFailed"));
    try {
      await navigator.clipboard.writeText(result.authorizationUrl);
    } catch (error) {
      await eco.chatGptSubscriptionAccountCancelLogin(accountId);
      throw error;
    }
    setMessage(t("settings.chatgptAccounts.linkCopied"));
    await refresh();
  }

  async function copyAuthorizationUrl(account: Account) {
    setBusy(true); setMessage(undefined);
    try { await copyAuthorizationLink(account.accountId); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function testAccount(account: Account) {
    setBusy(true); setMessage(undefined); setTestResult(undefined);
    try {
      const result = await window.eco?.chatGptSubscriptionAccountTest(account.accountId, selectedModel);
      if (!result) throw new Error(t("settings.chatgptAccounts.testServiceUnavailable"));
      setTestResult(result);
      const next = await refresh();
      const updated = next?.find((candidate) => candidate.accountId === account.accountId);
      if (updated) setTestDialog(updated);
    } catch (error) { setTestResult({ success: false, message: error instanceof Error ? error.message : String(error) }); }
    finally { setBusy(false); }
  }

  async function setEnabled(account: Account) {
    setBusy(true); setMessage(undefined);
    try { await window.eco?.chatGptSubscriptionAccountSetEnabled(account.accountId, !account.enabled); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function resetAvailability(account: Account) {
    setBusy(true); setMessage(undefined);
    try {
      await window.eco?.chatGptSubscriptionAccountResetAvailability(account.accountId);
      await refresh();
      setMessage(t("settings.chatgptAccounts.clearedUnavailable"));
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function deleteAccount(account: Account) {
    setBusy(true); setMessage(undefined);
    try { await window.eco?.chatGptSubscriptionAccountDelete(account.accountId); setDialog(undefined); await refresh(); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  const availableCount = accounts.filter((account) => account.enabled && account.status === "ready").length;
  const openAddDialog = () => { setMessage(undefined); setDisplayName(t("settings.chatgptAccounts.defaultAccountName", { index: accounts.length + 1 })); setProxyDraft(""); setAddEngine("builtin"); setDialog("add"); };

  return (
    <section className="chatgpt-subscription-panel providers-list-section">
      <div className="chatgpt-subscription-hero">
        <div className="chatgpt-subscription-heading">
          <h2>{t("settings.models.tab.chatgptAccounts")}</h2>
        </div>
        <div className="chatgpt-header-actions">
          <button type="button" className="settings-primary-button" disabled={busy} onClick={openAddDialog}><Plus size={15} /> {t("settings.chatgptAccounts.addAccount")}</button>
        </div>
        <p className="chatgpt-subscription-description"><ShieldCheck size={14} />{t("settings.chatgptAccounts.description")}</p>
      </div>

      <div className="chatgpt-list-toolbar">
        <span>
          {t("settings.openaiAccounts.accountCount", { count: accounts.length })}
          <span className="chatgpt-toolbar-divider">·</span>
          {t("settings.chatgptAccounts.availableCount", { total: availableCount })}
        </span>
        <div className="chatgpt-toolbar-links">
          <a className="chatgpt-inline-link" href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">{t("settings.chatgptAccounts.plansAndWorkspace")} <ExternalLink size={12} /></a>
        </div>
      </div>

      {message ? <p className="chatgpt-notice" role="status">{message}</p> : null}
      {accountsError ? <p className="chatgpt-notice is-error" role="alert">{accountsError}</p> : null}
      {accounts.length === 0 ? (
        <div className="chatgpt-empty-state">
          <UserRound size={24} />
          <strong>{t("settings.chatgptAccounts.emptyTitle")}</strong>
          <p>{t("settings.chatgptAccounts.emptyHint")}</p>
          <button type="button" className="settings-primary-button" disabled={busy} onClick={openAddDialog}><Plus size={15} /> {t("settings.chatgptAccounts.addAccount")}</button>
        </div>
      ) : (
        <div className="chatgpt-account-list">
          {accounts.map((account) => {
            const tone = statusTone(account);
            return <article key={account.accountId} className="chatgpt-account-row">
              <div className="chatgpt-account-row-main">
                <div className="chatgpt-account-avatar"><img src="./provider-icons/openai.svg" alt="ChatGPT" /></div>
                <div className="chatgpt-account-identity"><strong title={account.displayName}>{account.displayName}</strong><span title={account.email}>{account.email || t("settings.chatgptAccounts.emailUnbound")}</span></div>
                <span className={`chatgpt-status-badge is-${tone}`}><i />{statusLabel(account, t)}</span>
                <div className="chatgpt-account-actions">
                  {account.loginPending ? (
                    <button type="button" className="chatgpt-action-secondary" disabled={busy} onClick={() => void cancelAuthorization(account.accountId)}>
                      {t("settings.chatgptAccounts.cancelAuthorization")}
                    </button>
                  ) : account.hasCredentials && account.status !== "reauthorization_required" ? <button type="button" className="chatgpt-action-secondary" disabled={busy} onClick={() => { setTestResult(undefined); setTestDialog(account);  }}>{t("settings.chatgptAccounts.testConnection")}</button> : <button type="button" className="chatgpt-action-primary" disabled={busy} onClick={() => void login(account)}><KeyRound size={14} />{account.hasCredentials ? t("settings.chatgptAccounts.reauthorize") : t("settings.chatgptAccounts.startAuthorization")}</button>}
                  <AccountUsageHistoryButton kind="chatgpt_oauth" accountId={account.accountId} name={account.displayName} />
                  <button type="button" className="mcp-icon-button" aria-label={t("settings.openaiAccounts.moreActionsAria", { name: account.displayName })} aria-haspopup="menu" aria-expanded={menu?.account.accountId === account.accountId} disabled={busy} onClick={(event) => {
                    if (menu?.account.accountId === account.accountId) { setMenu(undefined); return; }
                    menuTriggerRef.current = event.currentTarget;
                    const rect = event.currentTarget.getBoundingClientRect();
                    setMenu({ account, top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 246)), left: Math.max(8, Math.min(rect.right - 220, window.innerWidth - 228)) });
                  }}><MoreHorizontal size={16} /></button>
                </div>
              </div>
              <div className="chatgpt-account-meta">
                <button type="button" className="chatgpt-proxy-link" disabled={busy} onClick={() => { setMessage(undefined); setProxyDraft(account.proxyUrl ?? ""); setProxyAccount(account); }}><Globe2 size={13} />{account.proxyUrl ? t("settings.openaiAccounts.proxyOwn") : t("settings.chatgptAccounts.proxyGlobal")}<span>{t("settings.models.providerConfigure")}</span></button>
                <span>{formatLastUsed(account.lastSuccessAt, t, locale)}</span>
              </div>
              {account.status === "not_eligible" ? <p className="chatgpt-account-warning">{t("settings.chatgptAccounts.notEligibleWarning")}</p> : null}
              {account.status === "subscription_usage_paused" ? <p className="chatgpt-account-warning">{t("settings.chatgptAccounts.usagePausedWarning")} <a className="chatgpt-inline-link" href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">{t("settings.chatgptAccounts.usageLink")} <ExternalLink size={12} /></a></p> : null}
            </article>;
          })}
        </div>
      )}

      {menu ? createPortal(
        <div ref={menuRef} className="account-action-menu chatgpt-action-menu" role="menu" aria-label={t("settings.openaiAccounts.accountActionsAria")} style={{ position: "fixed", top: menu.top, left: menu.left }}>
          {!accounts.find(account => account.accountId === menu.account.accountId)?.loginPending ? <>
            <button type="button" role="menuitem" className="account-action-item" onClick={() => { setMenu(undefined); void login(menu.account); }}><KeyRound size={14} />{menu.account.hasCredentials ? t("settings.chatgptAccounts.reauthorize") : t("settings.chatgptAccounts.startAuthorization")}</button>
            <button type="button" role="menuitem" className="account-action-item" onClick={() => { setMenu(undefined); void login(menu.account, "cloakbrowser"); }}><Globe2 size={14} />{t("settings.chatgptAccounts.authorizeWithCloakBrowser")}</button>
            <button type="button" role="menuitem" className="account-action-item" onClick={() => { setMenu(undefined); void copyAuthorizationUrl(menu.account); }}><Copy size={14} />{t("settings.chatgptAccounts.copyAuthorizationUrl")}</button>
          </> : null}
          {menu.account.hasCredentials && !["ready", "needs_login", "disabled", "subscription_usage_paused"].includes(menu.account.status) ? <button type="button" role="menuitem" className="account-action-item" onClick={() => { setMenu(undefined); void resetAvailability(menu.account); }}><RefreshCw size={14} />{t("settings.chatgptAccounts.recheck")}</button> : null}
          <button type="button" role="menuitem" className="account-action-item" onClick={() => { setMenu(undefined); void setEnabled(menu.account); }}>{menu.account.enabled ? t("settings.chatgptAccounts.disableAccount") : t("settings.chatgptAccounts.enableAccount")}</button>
          <button type="button" role="menuitem" className="account-action-item danger" onClick={() => { setMenu(undefined); setMessage(undefined); setDialog(menu.account); }}><Trash2 size={14} />{t("settings.chatgptAccounts.deleteAccount")}</button>
        </div>, document.body,
      ) : null}

      {testDialog ? createPortal(
        <div className="settings-modal-backdrop">
          <button type="button" className="settings-modal-backdrop-close" aria-label={t("common.close")} disabled={busy} onClick={() => setTestDialog(undefined)} tabIndex={-1} />
          <form ref={dialogRef} className="settings-modal settings-modal-provider-editor chatgpt-test-modal" role="dialog" aria-modal="true" aria-labelledby="chatgpt-test-title" onSubmit={(event) => { event.preventDefault(); if (!busy && selectedModel) void testAccount(testDialog); }}>
            <header className="settings-modal-header"><h2 className="settings-modal-title" id="chatgpt-test-title">{t("settings.chatgptAccounts.testConnection")}</h2><button type="button" className="mcp-icon-button" aria-label={t("common.close")} disabled={busy} onClick={() => setTestDialog(undefined)}><X size={17} /></button></header>
            <div className="settings-modal-body openai-account-modal-body">
              <p className="chatgpt-test-description">{t("settings.chatgptAccounts.testDescription", { name: testDialog.displayName })}</p>
              <div className="chatgpt-test-model-section">
                <label className="mcp-field"><span className="mcp-field-label">{t("settings.chatgptAccounts.testModel")}</span><CustomSelect className="mcp-field-input" value={selectedModel} onChange={(event) => { setSelectedModel(event.target.value); setTestResult(undefined); }} disabled={busy || modelsLoading || !models.length} autoFocus><option value="">{modelsLoading ? t("settings.chatgptAccounts.fetchingModels") : t("settings.chatgptAccounts.chooseModel")}</option>{models.map((model) => <option key={model.id} value={model.id}>{model.displayName || model.id}</option>)}</CustomSelect></label>
                <button type="button" className="chatgpt-inline-link chatgpt-test-refresh-link" disabled={busy || modelsLoading} onClick={() => void loadAccountModels(testDialog.accountId, true)}><RefreshCw size={13} />{t("settings.chatgptAccounts.refetchModels")}</button>
              </div>
              {modelsError ? <p className="chatgpt-notice is-error" role="alert">{modelsError}</p> : null}
              {testDialog.status === "not_eligible" ? <p className="chatgpt-notice">{t("settings.chatgptAccounts.notEligibleTestNotice")}</p> : null}
              {testResult ? <p className={`chatgpt-notice ${testResult.success ? "is-success" : "is-error"}`} role="status">{testResult.message}</p> : null}
            </div>
            <footer className="settings-modal-footer"><button type="button" className="settings-modal-cancel" disabled={busy} onClick={() => setTestDialog(undefined)}>{t("common.close")}</button><button type="submit" className="settings-primary-button" disabled={busy || modelsLoading || !selectedModel}>{busy ? t("settings.chatgptAccounts.testing") : t("settings.chatgptAccounts.sendHi")}</button></footer>
          </form>
        </div>, document.body,
      ) : null}

      {dialog ? createPortal(
        <div className="settings-modal-backdrop">
          <button type="button" className="settings-modal-backdrop-close" aria-label={t("common.close")} disabled={busy} onClick={() => setDialog(undefined)} tabIndex={-1} />
          <form ref={dialogRef} className="settings-modal settings-modal-provider-editor" role="dialog" aria-modal="true" aria-labelledby="chatgpt-account-dialog-title" onSubmit={(event) => { event.preventDefault(); if (!busy) void (dialog === "add" ? addAccount() : deleteAccount(dialog)); }}>
            <header className="settings-modal-header"><h2 className="settings-modal-title" id="chatgpt-account-dialog-title">{dialog === "add" ? t("settings.chatgptAccounts.addDialogTitle") : t("settings.chatgptAccounts.deleteDialogTitle")}</h2><button type="button" className="mcp-icon-button" aria-label={t("common.close")} disabled={busy} onClick={() => setDialog(undefined)}><X size={17} /></button></header>
            <div className="settings-modal-body openai-account-modal-body">
              {dialog === "add" ? <><label className="mcp-field"><span className="mcp-field-label">{t("settings.chatgptAccounts.displayNameField")}</span><input className="mcp-field-input" value={displayName} onChange={(event) => setDisplayName(event.target.value)} disabled={busy} required autoFocus /><span className="mcp-field-hint">{t("settings.chatgptAccounts.addDialogHint")}</span></label><label className="mcp-field"><span className="mcp-field-label">{t("settings.chatgptAccounts.proxyFieldLabel")} <em>{t("settings.chatgptAccounts.optionalSuffix")}</em></span><input className="mcp-field-input" value={proxyDraft} onChange={(event) => setProxyDraft(event.target.value)} placeholder={t("settings.chatgptAccounts.proxyPlaceholder")} disabled={busy} /><span className="mcp-field-hint">{t("settings.chatgptAccounts.proxyFormatHint")}</span></label></> : <div className="chatgpt-delete-copy"><div className="chatgpt-delete-icon"><Trash2 size={18} /></div><p>{t("settings.chatgptAccounts.deleteConfirm", { name: dialog.displayName })}</p><small>{t("settings.chatgptAccounts.deleteConfirmHint")}</small></div>}
              {dialog === "add" ? (
                <label className="mcp-field">
                  <span className="mcp-field-label">{t("settings.chatgptAccounts.authorizationBrowser")}</span>
                  <CustomSelect className="mcp-field-input" value={addEngine} disabled={busy} onChange={event => {
                    if (isAccountWebBrowserEngine(event.target.value)) setAddEngine(event.target.value);
                  }}>
                    <option value="builtin">{t("settings.chatgptAccounts.builtinBrowser")}</option>
                    <option value="cloakbrowser">CloakBrowser</option>
                  </CustomSelect>
                </label>
              ) : null}
              {message ? <p className="settings-form-error" role="alert">{message}</p> : null}
            </div>
            <footer className="settings-modal-footer"><button type="button" className="settings-modal-cancel" disabled={busy} onClick={() => setDialog(undefined)} autoFocus={dialog !== "add"}>{t("common.cancel")}</button><div className="settings-modal-footer-actions">{dialog === "add" ? <button type="button" className="settings-modal-cancel" disabled={busy || !displayName.trim()} onClick={() => void addAccount(true)}>{t("settings.chatgptAccounts.addAndCopyLink")}</button> : null}<button type="submit" className={dialog === "add" ? "settings-primary-button" : "settings-danger-button"} disabled={busy || (dialog === "add" && !displayName.trim())}>{busy ? t("settings.chatgptAccounts.processing") : dialog === "add" ? t("settings.chatgptAccounts.addAndLogin") : t("settings.chatgptAccounts.deleteAccount")}</button></div></footer>
          </form>
        </div>, document.body,
      ) : null}

      {proxyAccount ? createPortal(
        <div className="settings-modal-backdrop">
          <button type="button" className="settings-modal-backdrop-close" aria-label={t("common.close")} disabled={busy} onClick={() => setProxyAccount(undefined)} tabIndex={-1} />
          <form ref={dialogRef} className="settings-modal settings-modal-provider-editor" role="dialog" aria-modal="true" aria-labelledby="chatgpt-account-proxy-title" onSubmit={(event) => { event.preventDefault(); void saveProxy(); }}>
            <header className="settings-modal-header"><h2 className="settings-modal-title" id="chatgpt-account-proxy-title">{t("settings.chatgptAccounts.proxyFieldLabel")}</h2><button type="button" className="mcp-icon-button" aria-label={t("common.close")} disabled={busy} onClick={() => setProxyAccount(undefined)}><X size={17} /></button></header>
            <div className="settings-modal-body openai-account-modal-body"><p className="chatgpt-proxy-account-name">{proxyAccount.displayName}</p><label className="mcp-field"><span className="mcp-field-label">{t("settings.chatgptAccounts.proxyUrlField")}</span><input className="mcp-field-input" value={proxyDraft} onChange={(event) => setProxyDraft(event.target.value)} placeholder={t("settings.chatgptAccounts.proxyPlaceholder")} disabled={busy} autoFocus /><span className="mcp-field-hint">{t("settings.chatgptAccounts.proxyModalHint")}</span></label>{message ? <p className="settings-form-error" role="alert">{message}</p> : null}</div>
            <footer className="settings-modal-footer"><button type="button" className="settings-modal-cancel" disabled={busy} onClick={() => setProxyAccount(undefined)}>{t("common.cancel")}</button><div className="settings-modal-footer-actions"><button type="submit" className="settings-primary-button" disabled={busy}>{busy ? t("settings.openaiAccounts.saving") : t("settings.chatgptAccounts.saveProxy")}</button></div></footer>
          </form>
        </div>, document.body,
      ) : null}
      {cloakSetup ? (
        <CloakBrowserSetupDialog
          provider={browserProvider}
          account={{ id: cloakSetup.accountId, name: cloakSetup.displayName }}
          onClose={() => setCloakSetup(undefined)}
          onReadyToOpen={() => startAuthorization(cloakSetup.accountId, "cloakbrowser")}
        />
      ) : null}
    </section>
  );
}
