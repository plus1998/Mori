import { formatUserFacingError } from "./user-facing-error";
import { UserFacingErrorText } from "./UserFacingErrorText";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Copy, Eraser, Globe2, KeyRound, LifeBuoy, Link2, Loader2, LogOut, Mail, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Shield, ShieldCheck, Terminal, Trash2, X, Zap } from "lucide-react";
import "./components/CodexExternalLoginDialog.css";
import { AccountTerminalDialog } from "./components/AccountTerminalDialog";
import { AccountWakeBatchesPanel, type WakeBatchAccountOption, type WakeBatchApi, type WakeBatchModelOption } from "./components/AccountWakeBatchesPanel";
import { AccountWakeDialog, type AccountWakeDialogStatus } from "./components/AccountWakeDialog";
import { LoginAccountEditor, LoginAccountProfileFields } from "./components/LoginAccountEditor";
import { AccountStatusPopover } from "./components/AccountStatusPopover";
import { AccountWebEngineMenuItems } from "./components/AccountWebEngineMenuItems";
import { ClearAccountBrowserCacheDialog } from "./components/ClearAccountBrowserCacheDialog";
import { CloakBrowserSetupDialog } from "./components/CloakBrowserSetupDialog";
import { isCloakBrowserReadyForAccount, useCloakBrowserState } from "./cloakbrowser-store";
import { AccountQuotaSummary } from "./components/AccountQuotaSummary";
import { AccountUsageHistoryButton } from "./components/AccountUsageHistoryDialog";
import type { SchedulingProjectOption } from "./SchedulingProjectField";
import { selectCheapestLatestWakeModel } from "../shared/account-wake-model";
import { resolveAntigravityModelUnitPricing, type AntigravityApiPricing } from "../shared/antigravity-api-pricing";
import { sortAntigravityQuotaBuckets } from "../shared/antigravity-quota-window";
import type { AntigravityAccountInput, AntigravityAccountQuota, AntigravityAccountView, AntigravityLoginMode } from "../shared/ipc";

import {
  ACCOUNT_LOGIN_FILTERS,
  type AccountLoginFilter,
  antigravityAccountLoginState,
  countAccountLoginFilters,
  matchesAccountLoginFilter,
} from "./account-login-filters";
import { AccountListFilterControls } from "./components/AccountListFilterControls";

type AccountMenu = { id: string; kind: "web" | "cli" | "more" };
type QuotaState = { loading: boolean; quota?: AntigravityAccountQuota; error?: string };
type PricedWakeModelOption = WakeBatchModelOption & { apiPricing?: AntigravityApiPricing };

function quotaKey(account: Pick<AntigravityAccountView, "id" | "loginGeneration">) {
  return JSON.stringify([account.id, account.loginGeneration]);
}

export function AntigravityAccountsPanel({
  available,
  projects = [],
  currentProjectPath,
}: {
  available: boolean;
  projects?: readonly SchedulingProjectOption[] | undefined;
  currentProjectPath?: string | undefined;
}) {
  const { i18n, t } = useTranslation();
  const eco = window.eco;
  const zh = i18n.language === "zh-CN";
  const [accounts, setAccounts] = useState<AntigravityAccountView[]>([]);
  const [quotas, setQuotas] = useState<Record<string, QuotaState>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<AccountLoginFilter>("all");
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<AccountMenu>();
  const [clearBrowserAccount, setClearBrowserAccount] = useState<AntigravityAccountView>();
  const [cloakSetup, setCloakSetup] = useState<{ account: AntigravityAccountView; openAfter: "web" | "cli" | false }>();
  const { status: cloakStatus, preferences: cloakPreferences } = useCloakBrowserState();
  const [terminalAccount, setTerminalAccount] = useState<AntigravityAccountView>();
  const menuAnchor = useRef<HTMLDivElement>(null);
  const [signOut, setSignOut] = useState<{ account: AntigravityAccountView; kind: "web" | "cli" | "delete" }>();
  const [editor, setEditor] = useState<AntigravityAccountInput>();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [login, setLogin] = useState<{ id: string; mode: AntigravityLoginMode }>();
  const [externalLogin, setExternalLogin] = useState<{ account: AntigravityAccountView; mode: "code" | "refresh-token" }>();
  const [submitted, setSubmitted] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [authorizationUrl, setAuthorizationUrl] = useState<string>();
  const [linkCopied, setLinkCopied] = useState(false);
  const wakingRef = useRef(false);
  const wakeModelLoadedRef = useRef(false);
  const wakeDialogModelsRequestedRef = useRef(new Set<string>());
  const [wakeStatus, setWakeStatus] = useState<Record<string, AccountWakeDialogStatus>>({});
  const [wakeModel, setWakeModel] = useState<string | null>(null);
  const [wakeModelReady, setWakeModelReady] = useState(false);
  const [wakeModelSaving, setWakeModelSaving] = useState(false);
  const [wakeModelError, setWakeModelError] = useState("");
  const [wakePanelOpen, setWakePanelOpen] = useState(false);
  const [wakeDialogAccountId, setWakeDialogAccountId] = useState<string | null>(null);
  const [wakeBatchModels, setWakeBatchModels] = useState<PricedWakeModelOption[]>([]);
  const [wakeDialogModels, setWakeDialogModels] = useState<Record<string, PricedWakeModelOption[]>>({});

  const refresh = useCallback(async () => {
    if (!window.eco?.listAntigravityAccounts) return;
    const list = await window.eco.listAntigravityAccounts();
    setAccounts(list);
    setQuotas(current => {
      let changed = false;
      const next = { ...current };
      for (const account of list) {
        if (!account.connected || !account.quota) continue;
        const key = quotaKey(account);
        const existing = next[key];
        if (existing?.quota && existing.quota.fetchedAt >= account.quota.fetchedAt) continue;
        next[key] = { loading: existing?.loading ?? false, quota: account.quota };
        changed = true;
      }
      return changed ? next : current;
    });
  }, []);
  const report = useCallback((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)), []);

  useEffect(() => {
    if (!eco || (!wakePanelOpen && !wakeDialogAccountId) || wakeModelLoadedRef.current) return;
    wakeModelLoadedRef.current = true;
    let cancelled = false;
    void eco.antigravityAccountsGetWakeModel().then((modelId) => {
      if (cancelled) return;
      setWakeModel(modelId);
      setWakeModelReady(true);
    }).catch((failure) => {
      wakeModelLoadedRef.current = false;
      if (!cancelled) setWakeModelError(failure instanceof Error ? failure.message : String(failure));
    });
    return () => { cancelled = true; };
  }, [eco, wakePanelOpen, wakeDialogAccountId]);

  const wakeAccount = accounts.find((account) => account.id === wakeDialogAccountId);
  const wakeAccountModelKey = wakeAccount ? quotaKey(wakeAccount) : undefined;

  useEffect(() => {
    if (!eco || !wakeDialogAccountId || !wakeAccountModelKey) return;
    if (wakeDialogModelsRequestedRef.current.has(wakeAccountModelKey)) return;
    wakeDialogModelsRequestedRef.current.add(wakeAccountModelKey);
    let cancelled = false;
    setWakeModelError("");
    void eco.listAntigravityModels(wakeDialogAccountId).then((catalog) => {
      if (cancelled) return;
      const mapped = catalog.models.map((model) => ({
        modelId: model.id,
        displayName: model.displayName,
        ...(model.apiPricing && { apiPricing: model.apiPricing }),
      }));
      setWakeDialogModels((previous) => ({ ...previous, [wakeAccountModelKey]: mapped }));
    }).catch((failure) => {
      wakeDialogModelsRequestedRef.current.delete(wakeAccountModelKey);
      if (!cancelled) setWakeModelError(failure instanceof Error ? failure.message : String(failure));
    });
    return () => { cancelled = true; };
  }, [eco, wakeDialogAccountId, wakeAccountModelKey]);

  useEffect(() => {
    if (!eco || !wakePanelOpen) return;
    let cancelled = false;
    void (async () => {
      const cached = await eco.listCachedAntigravityWakeModels();
      if (cancelled) return;
      if (cached.length > 0) {
        setWakeBatchModels(cached.map((model) => ({
          modelId: model.id,
          displayName: model.displayName,
          ...(model.apiPricing && { apiPricing: model.apiPricing }),
        })));
        return;
      }
      const firstConnected = accounts.find((account) => account.connected);
      if (!available || !firstConnected) return;
      const catalog = await eco.listAntigravityModels(firstConnected.id);
      if (cancelled) return;
      setWakeBatchModels(catalog.models.map((model) => ({
        modelId: model.id,
        displayName: model.displayName,
        ...(model.apiPricing && { apiPricing: model.apiPricing }),
      })));
    })().catch((failure) => {
      if (!cancelled) setWakeModelError(failure instanceof Error ? failure.message : String(failure));
    });
    return () => { cancelled = true; };
  }, [eco, wakePanelOpen, accounts, available]);

  async function handleWakeModelChange(modelId: string | null) {
    if (!eco || wakeModelSaving) return;
    setWakeModelSaving(true);
    setWakeModelError("");
    try {
      await eco.antigravityAccountsSetWakeModel(modelId);
      setWakeModel(modelId);
    } catch (failure) {
      setWakeModelError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setWakeModelSaving(false);
    }
  }

  async function handleWake(accountId: string) {
    if (!eco || wakingRef.current) return;
    wakingRef.current = true;
    setBusy(true);
    setMenu(undefined);
    setWakeStatus((previous) => ({
      ...previous,
      [accountId]: { phase: "waking", message: t("settings.openaiAccounts.waking") },
    }));
    try {
      const result = await eco.antigravityAccountsWake(accountId);
      setWakeStatus((previous) => ({
        ...previous,
        [accountId]: {
          phase: "done",
          message: result.quotaError
            ? t("settings.openaiAccounts.wokeQuotaFailed", { message: formatUserFacingError(result.quotaError, { translate: t }) })
            : t("settings.openaiAccounts.woke"),
          reply: result.reply,
        },
      }));
      await refresh();
    } catch (failure) {
      setWakeStatus((previous) => ({
        ...previous,
        [accountId]: {
          phase: "error",
          message: t("settings.openaiAccounts.wakeFailed", {
            message: failure instanceof Error ? failure.message : String(failure),
          }),
        },
      }));
    } finally {
      wakingRef.current = false;
      setBusy(false);
    }
  }

  const wakeBatchAccounts = useMemo<WakeBatchAccountOption[]>(
    () =>
      accounts.map((account) => ({
        id: account.id,
        name: account.name,
        subtitle: account.email,
        searchText: `${account.name} ${account.email ?? ""}`,
        ready: available && account.connected,
      })),
    [accounts, available],
  );
  const wakeBatchApi = useMemo<WakeBatchApi | null>(
    () =>
      eco
        ? {
            list: () => eco.antigravityAccountsWakeBatchesList(),
            save: (input) => eco.antigravityAccountsWakeBatchesSave(input),
            remove: (id, expectedRevision) =>
              eco.antigravityAccountsWakeBatchesRemove(id, expectedRevision),
            run: (id, retry) => eco.antigravityAccountsWakeBatchesRun(id, retry),
          }
        : null,
    [eco],
  );
  const handleWakeBatchSettled = useCallback(() => {
    void refresh().catch(report);
  }, [refresh, report]);
  const defaultBatchWakeModel = useMemo(
    () =>
      selectCheapestLatestWakeModel(
        wakeBatchModels.map((model) => ({
          modelId: model.modelId,
          pricing: resolveAntigravityModelUnitPricing(model.apiPricing),
        })),
      ),
    [wakeBatchModels],
  );
  const activeDialogModels = useMemo(
    () => (wakeAccountModelKey ? (wakeDialogModels[wakeAccountModelKey] ?? []) : []),
    [wakeAccountModelKey, wakeDialogModels],
  );
  const defaultDialogWakeModel = useMemo(
    () =>
      selectCheapestLatestWakeModel(
        activeDialogModels.map((model) => ({
          modelId: model.modelId,
          pricing: resolveAntigravityModelUnitPricing(model.apiPricing),
        })),
      ),
    [activeDialogModels],
  );
  const currentWakeStatus = wakeDialogAccountId ? wakeStatus[wakeDialogAccountId] : undefined;

  const refreshQuota = useCallback(async (account: AntigravityAccountView, force: boolean) => {
    if (!window.eco?.queryAntigravityAccountQuota) return;
    const key = quotaKey(account);
    setQuotas(current => ({ ...current, [key]: { ...current[key], loading: true } }));
    try {
      const quota = await window.eco.queryAntigravityAccountQuota(account.id, force, account.loginGeneration);
      setQuotas(current => {
        const existing = current[key]?.quota;
        const resolved = existing && existing.fetchedAt > quota.fetchedAt ? existing : quota;
        return { ...current, [key]: { loading: false, quota: resolved } };
      });
    } catch (failure) {
      setQuotas(current => ({ ...current, [key]: {
        ...current[key], loading: false, error: failure instanceof Error ? failure.message : String(failure),
      } }));
    }
  }, []);

  useEffect(() => window.eco?.onAntigravityQuotaChanged(event => {
    const key = quotaKey({ id: event.accountId, loginGeneration: event.loginGeneration });
    setQuotas(current => {
      if ("quota" in event) {
        const existing = current[key]?.quota;
        const resolved = existing && existing.fetchedAt > event.quota.fetchedAt ? existing : event.quota;
        return { ...current, [key]: { loading: false, quota: resolved } };
      }
      return { ...current, [key]: { ...current[key], loading: false, error: event.error } };
    });
  }), []);

  const loadedQuotaAccounts = useRef(new Set<string>());
  useEffect(() => {
    if (!available) return;
    for (const account of accounts) {
      const key = quotaKey(account);
      if (!account.connected || loadedQuotaAccounts.current.has(key)) continue;
      loadedQuotaAccounts.current.add(key);
      if (account.quota) continue;
      void refreshQuota(account, false);
    }
  }, [accounts, available, refreshQuota]);

  useEffect(() => window.eco?.onAntigravityWebSessionChanged?.(event => {
    setAccounts(current =>
      current.map(account =>
        account.id === event.accountId ? { ...account, webHasSession: event.webHasSession } : account,
      ),
    );
  }), []);

  useEffect(() => {
    void refresh().catch(report).finally(() => setLoading(false));
    const onFocus = () => { void refresh().catch(report); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh, report]);
  useEffect(() => {
    if (!menu) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuAnchor.current?.contains(event.target)) setMenu(undefined);
    };
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [menu]);
  useEffect(() => {
    if (!login) return;
    let stopped = false;
    async function poll(id: string) {
      try {
        const status = await window.eco!.getAntigravityLoginStatus(id);
        if (stopped) return;
        if (status.state === "pending") {
          setAuthorizationUrl(status.authorizationUrl);
        } else if (status.state !== "idle") {
          setLogin(undefined);
          setCode("");
          setAuthorizationUrl(undefined);
          if (status.state === "failed") setError(status.message);
          if (status.state === "connected") setSucceeded(true);
          await refresh();
        }
      } catch (failure) {
        if (!stopped) report(failure);
      }
    }
    const timer = setInterval(() => void poll(login.id), 500);
    return () => {
      stopped = true;
      clearInterval(timer);
      void window.eco?.cancelAntigravityLogin(login.id).catch(() => {});
    };
  }, [login, refresh, report]);

  async function mutate(action: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      report(failure);
    } finally {
      setBusy(false);
    }
  }

  function signIn(id: string, mode: AntigravityLoginMode, refreshToken?: string) {
    void mutate(async () => {
      await window.eco!.startAntigravityLogin(id, mode, refreshToken);
      if (mode === "refresh-token") setCode("");
      setAuthorizationUrl(undefined);
      setLinkCopied(false);
      setSubmitted(false);
      setSucceeded(false);
      setLogin({ id, mode });
    });
  }

  function closeExternal() {
    if (busy) return;
    setLogin(undefined);
    setExternalLogin(undefined);
    setAuthorizationUrl(undefined);
    setCode("");
    setError("");
  }

  const locked = busy || Boolean(login);
  const loginCounts = countAccountLoginFilters(accounts, antigravityAccountLoginState);
  const unknownWebCount = loginCounts.all - loginCounts.webIn - loginCounts.webOut;
  const search = query.trim().toLocaleLowerCase();
  const visibleAccounts = accounts.filter(account =>
    matchesAccountLoginFilter(antigravityAccountLoginState(account), filter) &&
    account.name.toLocaleLowerCase().includes(search),
  );
  const cliLabel = "CLI";
  const externalLabel = zh ? "外部授权" : "External authorization";
  const refreshTokenLabel = zh ? "用刷新令牌登录" : "Sign in with refresh token";
  const externalAccount = externalLogin?.account;
  const importingToken = externalLogin?.mode === "refresh-token";
  const signOutLabel = zh ? "退出登录" : "Sign out";
  const confirmLabel = signOut?.kind === "delete" ? t("common.delete") : signOutLabel;

  function openEditor(account?: AntigravityAccountView) {
    setError("");
    if (!account) {
      setEditor({ name: "", proxyMode: "system", email: "", password: "", twoFactorSecret: "" });
      return;
    }
    void mutate(async () => {
      const details = await window.eco!.getAntigravityAccountDetails(account.id);
      setEditor({
        id: details.id,
        name: details.name,
        proxyMode: details.proxyMode,
        ...(details.proxyUrl ? { proxyUrl: details.proxyUrl } : {}),
        email: details.email ?? "",
        password: details.password ?? "",
        twoFactorSecret: details.twoFactorSecret ?? "",
      });
    });
  }

  function openAssistant(accountId: string) {
    setError("");
    void window.eco!.openAIAccountsOpenAssistant(accountId, "antigravity").catch(report);
  }

  function openExternal(account: AntigravityAccountView, mode: "code" | "refresh-token") {
    setError("");
    setCode("");
    setMenu(undefined);
    setSucceeded(false);
    setSubmitted(false);
    setExternalLogin({ account, mode });
  }

  function toggleMenu(id: string, kind: AccountMenu["kind"]) {
    setMenu(current => current?.id === id && current.kind === kind ? undefined : { id, kind });
  }

  return (
    <section className="codex-accounts-panel providers-list-section">
      <div className="codex-accounts-hero">
        <div className="codex-accounts-heading"><h2>Antigravity</h2></div>
        <div className="codex-account-header-actions">
          <button type="button" className="codex-action-secondary" disabled={locked} onClick={() => { setWakeModelError(""); setWakePanelOpen(true); }}>
            <Zap size={14} />
            {t("wakeBatch.title")}
          </button>
          <button type="button" className="settings-primary-button" disabled={locked} onClick={() => openEditor()}>
            <Plus size={15} />
            {t("settings.openaiAccounts.addAccount")}
          </button>
        </div>
      </div>
      {wakePanelOpen && wakeBatchApi ? (
        <AccountWakeBatchesPanel
          eyebrow="ANTIGRAVITY ACCOUNTS"
          defaultSubtitle="Antigravity"
          accounts={wakeBatchAccounts}
          model={wakeModel}
          defaultModelId={defaultBatchWakeModel}
          models={wakeBatchModels}
          modelBusy={wakeModelSaving || !wakeModelReady}
          modelError={wakeModelError}
          onModelChange={handleWakeModelChange}
          api={wakeBatchApi}
          hideTrigger
          open={wakePanelOpen}
          onOpenChange={setWakePanelOpen}
          onRunSettled={handleWakeBatchSettled}
        />
      ) : null}
      {!available && <div className="codex-account-sync-error" role="status">{zh ? "使用 CLI 前请先安装 Antigravity CLI（agy），然后重新打开此页面。" : "To use the CLI, install Antigravity CLI (agy) and reopen this page."}</div>}
      {!editor && !externalAccount && !signOut && error && <div className="codex-account-sync-error" role="alert"><UserFacingErrorText error={error} /></div>}
      {!loading && (
        <>
          <div className="codex-accounts-toolbar account-login-summary">
            <span>{t("settings.openaiAccounts.accountCount", { count: loginCounts.all })}</span>
            <span>{t("settings.openaiAccounts.webSignedInCount", { total: loginCounts.webIn })}</span>
            <span>{t("settings.openaiAccounts.cliSignedInCount", { total: loginCounts.cliIn })}</span>
            {unknownWebCount > 0 && <span>{t("settings.openaiAccounts.webStatusUnknownCount", { total: unknownWebCount })}</span>}
          </div>
          <AccountListFilterControls
            value={filter}
            options={ACCOUNT_LOGIN_FILTERS.map(({ value, labelKey }) => ({ value, label: t(labelKey), count: loginCounts[value] }))}
            onChange={(value) => { setMenu(undefined); setFilter(value); }}
            search={query}
            onSearchChange={(value) => { setMenu(undefined); setQuery(value); }}
          />
        </>
      )}
      {loading ? (
        <div className="codex-empty-state" role="status"><Loader2 size={20} className="mcp-spin" /><p>{t("common.loading")}</p></div>
      ) : accounts.length === 0 ? (
        <div className="codex-empty-state">
          <KeyRound size={22} aria-hidden="true" />
          <strong>{zh ? "暂无 Antigravity 账号" : "No Antigravity accounts"}</strong>
          <p>{zh ? "添加 Google 账号以使用 Antigravity。" : "Add a Google account to use Antigravity."}</p>
        </div>
      ) : visibleAccounts.length === 0 ? (
        <div className="codex-empty-state">
          <Search size={22} aria-hidden="true" />
          <strong>{search ? (zh ? "没有匹配的账号" : "No matching accounts") : t("settings.openaiAccounts.filterEmpty")}</strong>
        </div>
      ) : (
        <div className="codex-account-list">
          {visibleAccounts.map(account => {
            const quotaState = account.connected ? quotas[quotaKey(account)] : undefined;
            const quota = quotaState?.quota;
            const openMenu = menu?.id === account.id ? menu.kind : undefined;
            const signingIn = login?.id === account.id && login.mode === "cloakbrowser";
            const status = signingIn
              ? (zh ? "等待浏览器授权" : "Waiting for browser authorization")
              : account.connected
                ? t("settings.openaiAccounts.externalSignedIn")
                : t("settings.openaiAccounts.notLoggedIn");
            const tone = signingIn ? "warning" : account.connected ? "ready" : "danger";
            const moreLabel = t("settings.openaiAccounts.moreActionsAria", { name: account.name });
            const loginLabel = `${cliLabel} · ${account.name}`;
            const webLabel = `Web · ${account.name}`;
            const webTone = account.webHasSession === undefined ? "warning" : account.webHasSession ? "ready" : "danger";
            const webStatus = t(account.webHasSession === undefined
              ? "settings.openaiAccounts.webStatusUnknown"
              : account.webHasSession ? "settings.openaiAccounts.webLoggedIn" : "settings.openaiAccounts.webNotLoggedIn");
            const proxyLabel = t(account.proxyMode === "manual" ? "settings.openaiAccounts.proxyOwn" :
              account.proxyMode === "direct" ? "settings.openaiAccounts.proxyDirect" : "settings.openaiAccounts.proxySystem");
            return (
              <article className={`codex-account-card${openMenu ? " has-open-popover" : ""}`} key={account.id}>
                <div className="codex-account-card-main">
                  <div className="codex-account-avatar" aria-hidden="true"><span>{account.name.slice(0, 1).toLocaleUpperCase()}</span></div>
                  <div className="codex-account-identity">
                    <div className="codex-account-identity-title"><strong title={account.name}>{account.name}</strong></div>
                    {account.email && account.email.trim().toLocaleLowerCase() !== account.name.trim().toLocaleLowerCase() ? (
                      <span title={account.email}>{account.email}</span>
                    ) : null}
                    {signingIn && <span role="status">{status}</span>}
                  </div>
                  <div className="codex-account-header-actions" ref={openMenu ? menuAnchor : undefined}
                    onBlur={event => {
                      if (openMenu && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMenu(undefined);
                    }}
                    onKeyDown={event => {
                      if (event.key !== "Escape" || !openMenu) return;
                      event.stopPropagation();
                      event.currentTarget.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
                      setMenu(undefined);
                    }}
                    onClick={event => {
                      if (!(event.target instanceof Element) || !event.target.closest('button[role="menuitem"]')) return;
                      event.currentTarget.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
                      setMenu(undefined);
                    }}>
                    <div className="codex-account-status-tags">
                      <div className="codex-account-status-wrap">
                        <button type="button" className={`codex-status-tag is-${webTone}`} aria-label={webLabel}
                          aria-haspopup="menu" aria-expanded={openMenu === "web"} disabled={busy}
                          onClick={() => toggleMenu(account.id, "web")}>
                          <i /><span>Web</span><ChevronDown size={11} />
                        </button>
                        {openMenu === "web" && (
                          <AccountStatusPopover aria-label={webLabel}>
                            <div className="codex-account-status-popover-header">
                              <span>Gemini</span><strong className={`is-${webTone}`}><i />{webStatus}</strong>
                            </div>
                            <AccountWebEngineMenuItems
                              provider="antigravity"
                              accountId={account.id}
                              allowBuiltin={false}
                              openLabel={
                                account.webHasSession
                                  ? (zh ? "打开 Gemini 网页" : "Open Gemini")
                                  : (zh ? "登录 Gemini 网页" : "Sign in to Gemini Web")
                              }
                              disabled={busy}
                              onOpen={(engine) =>
                                void mutate(async () => {
                                  await window.eco!.openAntigravityWeb(account.id, engine);
                                  await refresh();
                                })
                              }
                              onConfigureCloak={(openAfter) => setCloakSetup({ account, openAfter: openAfter ? "web" : false })}
                            />
                            <button type="button" role="menuitem" className="codex-account-status-item" disabled={busy}
                              onClick={() => void mutate(async () => {
                                await window.eco!.refreshAntigravityWebSession(account.id);
                                await refresh();
                              })}>
                              <RefreshCw size={14} />{zh ? "检测登录状态" : "Check sign-in status"}
                            </button>
                            <div className="account-web-engine-divider" role="separator" />
                            <button type="button" role="menuitem" className="codex-account-status-item"
                              onClick={() => openAssistant(account.id)}>
                              <LifeBuoy size={14} />{t("assistant.title")}
                            </button>
                            {account.webHasSession && (
                              <button type="button" role="menuitem" className="codex-account-status-item"
                                onClick={() => { setError(""); setSignOut({ account, kind: "web" }); }}>
                                <LogOut size={14} />{signOutLabel}
                              </button>
                            )}
                          </AccountStatusPopover>
                        )}
                      </div>
                      <div className="codex-account-status-wrap">
                        <button type="button" className={`codex-status-tag is-${tone}`} aria-label={loginLabel}
                          aria-haspopup="menu" aria-expanded={openMenu === "cli"} disabled={locked && !signingIn}
                          onClick={() => toggleMenu(account.id, "cli")}>
                          {signingIn ? <Loader2 size={11} className="mcp-spin" /> : <i />}
                          <span>{cliLabel}</span><ChevronDown size={11} />
                        </button>
                        {openMenu === "cli" && (
                          <AccountStatusPopover aria-label={loginLabel}>
                            <div className="codex-account-status-popover-header">
                              <span>Antigravity CLI</span><strong className={`is-${tone}`}><i />{status}</strong>
                            </div>
                            {signingIn ? (
                              <>
                                <button type="button" role="menuitem" className="codex-account-status-item"
                                  onClick={() => openAssistant(account.id)}>
                                  <LifeBuoy size={14} />{t("assistant.title")}
                                </button>
                                <button type="button" role="menuitem" className="codex-account-status-item" disabled={busy}
                                  onClick={() => void mutate(() => window.eco!.cancelAntigravityLogin(account.id))}>
                                  <X size={14} />{t("common.cancel")}
                                </button>
                              </>
                            ) : account.connected ? (
                              <>
                                <button type="button" role="menuitem" className="codex-account-status-item is-primary"
                                  disabled={!available || locked} onClick={() => { setError(""); setTerminalAccount(account); }}>
                                  <Terminal size={14} />{t("settings.openaiAccounts.openInTerminal")}
                                </button>
                                <button type="button" role="menuitem" className="codex-account-status-item"
                                  disabled={!available || locked || quotaState?.loading} onClick={() => void refreshQuota(account, true)}>
                                  <RefreshCw size={14} />{t("settings.openaiAccounts.refreshQuota")}
                                </button>
                                <button type="button" role="menuitem" className="codex-account-status-item"
                                  onClick={() => openAssistant(account.id)}>
                                  <LifeBuoy size={14} />{t("assistant.title")}
                                </button>
                                <button type="button" role="menuitem" className="codex-account-status-item" disabled={!available || locked}
                                  onClick={() => { setError(""); setSignOut({ account, kind: "cli" }); }}>
                                  <LogOut size={14} />{signOutLabel}
                                </button>
                              </>
                            ) : (
                              <>
                                <button type="button" role="menuitem" className="codex-account-status-item is-primary" disabled={!available || locked}
                                  onClick={() => {
                                    if (!isCloakBrowserReadyForAccount(cloakStatus, cloakPreferences, "antigravity", account.id)) {
                                      setCloakSetup({ account, openAfter: "cli" });
                                      return;
                                    }
                                    signIn(account.id, "cloakbrowser");
                                  }}>
                                  <Shield size={14} />{zh ? "用 CloakBrowser 授权" : "Authorize in CloakBrowser"}
                                </button>
                                <button type="button" role="menuitem" className="codex-account-status-item" disabled={!available || locked}
                                  onClick={() => openExternal(account, "code")}>
                                  <Link2 size={14} />{externalLabel}
                                </button>
                                <button type="button" role="menuitem" className="codex-account-status-item" disabled={!available || locked}
                                  onClick={() => openExternal(account, "refresh-token")}>
                                  <KeyRound size={14} />{refreshTokenLabel}
                                </button>
                                <button type="button" role="menuitem" className="codex-account-status-item"
                                  onClick={() => openAssistant(account.id)}>
                                  <LifeBuoy size={14} />{t("assistant.title")}
                                </button>
                              </>
                            )}
                          </AccountStatusPopover>
                        )}
                      </div>
                    </div>
                    <div className="codex-account-actions">
                      <AccountUsageHistoryButton kind="antigravity_login" accountId={account.id} name={account.name} />
                      <div className="codex-account-actions-menu-wrap">
                        <button type="button" className="mcp-icon-button" aria-label={moreLabel} title={moreLabel}
                          aria-haspopup="menu" aria-expanded={openMenu === "more"} disabled={locked}
                          onClick={() => toggleMenu(account.id, "more")}>
                          <MoreHorizontal size={16} />
                        </button>
                        {openMenu === "more" && (
                          <div className="codex-account-actions-menu" role="menu" aria-label={moreLabel}>
                            <button type="button" role="menuitem" className="codex-account-actions-menu-item" onClick={() => openEditor(account)}>
                              <Pencil size={14} />{t("settings.openaiAccounts.editAccount")}
                            </button>
                            <button type="button" role="menuitem" className="codex-account-actions-menu-item"
                              disabled={!available || locked || !account.connected}
                              title={t("settings.openaiAccounts.wakeHint")}
                              onClick={() => {
                                setWakeModelError("");
                                setWakeStatus((previous) => {
                                  const next = { ...previous };
                                  delete next[account.id];
                                  return next;
                                });
                                setWakeDialogAccountId(account.id);
                              }}>
                              <Zap size={14} />{t("settings.openaiAccounts.wake")}
                            </button>
                            <button type="button" role="menuitem" className="codex-account-actions-menu-item"
                              onClick={() => setClearBrowserAccount(account)}>
                              <Eraser size={14} />{t("settings.openaiAccounts.clearBrowserCache")}
                            </button>
                            <button type="button" role="menuitem" className="codex-account-actions-menu-item"
                              onClick={() => { setError(""); setSignOut({ account, kind: "delete" }); }}>
                              <Trash2 size={14} />{t("common.delete")}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                {quotaState && (
                  <div className="codex-account-quotas">
                    <AccountQuotaSummary
                      windows={quota ? sortAntigravityQuotaBuckets(quota.windows).map(bucket => ({
                        id: bucket.id,
                        label: `${bucket.group} · ${bucket.window === "weekly"
                          ? t("settings.openaiAccounts.weeklyQuota")
                          : bucket.window === "5h" ? t("settings.openaiAccounts.windowHours", { count: 5 }) : bucket.name}`,
                        usedPercent: (1 - bucket.remainingFraction) * 100,
                        resetAt: bucket.resetAt,
                      })) : undefined}
                      fetchedAt={quota?.fetchedAt}
                      loading={quotaState.loading}
                      error={quotaState.loading === false ? quotaState.error : undefined}
                      showUnknownReset
                      showIdle={false}
                    />
                  </div>
                )}
                <details className="codex-account-details">
                  <summary>{t("settings.openaiAccounts.accountDetails")}<ChevronDown size={13} /></summary>
                  <div className="codex-account-details-content">
                    <div className="codex-account-details-row">
                      <button type="button" className="codex-proxy-link" disabled={locked} onClick={() => openEditor(account)}>
                        <Globe2 size={13} />{proxyLabel}
                      </button>
                      <div className="codex-profile-presence" aria-label={t("settings.openaiAccounts.profilePresenceAria")}>
                        {([
                          ["email", t("settings.openaiAccounts.emailField"), Mail],
                          ["password", t("settings.openaiAccounts.passwordField"), KeyRound],
                          ["twoFactorSecret", t("settings.openaiAccounts.fieldTwoFactor"), ShieldCheck],
                        ] as const).map(([key, label, Icon]) => (
                          <span
                            key={key}
                            className={account.profileFields?.[key] ? "is-saved" : ""}
                            title={t(
                              account.profileFields?.[key]
                                ? "settings.openaiAccounts.fieldSavedNamed"
                                : "settings.openaiAccounts.fieldUnsavedNamed",
                              { name: label },
                            )}
                          >
                            <Icon size={12} />{label}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </details>
              </article>
            );
          })}
        </div>
      )}
      <AccountWakeDialog
        open={Boolean(wakeAccount)}
        accountName={wakeAccount?.name ?? ""}
        canWake={Boolean(wakeAccount && available && wakeAccount.connected)}
        busy={busy}
        wakeModel={wakeModel}
        wakeModelReady={wakeModelReady}
        wakeModelSaving={wakeModelSaving}
        wakeModelError={wakeModelError}
        wakeModels={activeDialogModels}
        defaultWakeModel={defaultDialogWakeModel}
        status={currentWakeStatus}
        onModelChange={handleWakeModelChange}
        onWake={() => {
          if (wakeAccount) return handleWake(wakeAccount.id);
        }}
        onClose={() => setWakeDialogAccountId(null)}
      />
      {clearBrowserAccount && <ClearAccountBrowserCacheDialog provider="antigravity" account={clearBrowserAccount}
        onClose={() => setClearBrowserAccount(undefined)} onCleared={() => void refresh().catch(report)} />}
      {cloakSetup && (
        <CloakBrowserSetupDialog
          provider="antigravity"
          account={cloakSetup.account}
          onClose={() => setCloakSetup(undefined)}
          onReadyToOpen={
            cloakSetup.openAfter === "web"
              ? () =>
                  mutate(async () => {
                    await window.eco!.openAntigravityWeb(cloakSetup.account.id, "cloakbrowser");
                    await refresh();
                  })
              : cloakSetup.openAfter === "cli"
                ? () => {
                    signIn(cloakSetup.account.id, "cloakbrowser");
                  }
                : undefined
          }
        />
      )}
      {terminalAccount && (
        <AccountTerminalDialog
          provider="antigravity"
          account={terminalAccount}
          projects={projects}
          currentProjectPath={currentProjectPath}
          onClose={() => setTerminalAccount(undefined)}
        />
      )}
      {signOut && (
        <div className="settings-modal-backdrop">
          <button type="button" className="settings-modal-backdrop-close" aria-label={t("common.close")} disabled={busy}
            onClick={() => setSignOut(undefined)} tabIndex={-1} />
          <div className="settings-modal settings-modal-provider-editor codex-account-editor" role="dialog" aria-modal="true" aria-labelledby="agy-sign-out-title"
            onKeyDown={event => {
              if (event.key === "Escape" && !busy) { event.stopPropagation(); setSignOut(undefined); }
            }}>
            <header className="settings-modal-header">
              <h2 className="settings-modal-title" id="agy-sign-out-title">{confirmLabel}{signOut.kind === "cli" ? " CLI" : signOut.kind === "web" ? " Web" : ""} · {signOut.account.name}</h2>
            </header>
            <div className="settings-modal-body">
              {error && <div className="codex-account-sync-error" role="alert"><UserFacingErrorText error={error} /></div>}
              <p>{signOut.kind === "delete"
                ? (zh ? "删除此账号的本地配置、Gemini 网页会话和 CLI 凭证。Mori 对话记录会保留，使用此账号的旧对话将无法继续。"
                  : "Remove this account’s local settings, Gemini web session, and CLI credentials. Mori keeps its conversation history. Conversations linked to this account cannot continue.")
                : signOut.kind === "web"
                ? (zh ? "退出会清除此账号在 Mori 内的 Gemini 网页会话。" : "Signing out clears this account’s Gemini web session in Mori.")
                : (zh ? "退出后，此账号的旧 CLI 会话将无法继续。" : "Signing out will prevent continuing this account’s existing CLI conversations.")}</p>
            </div>
            <footer className="settings-modal-footer settings-modal-footer-split">
              <button type="button" className="settings-modal-cancel" disabled={busy} onClick={() => setSignOut(undefined)} autoFocus>{t("common.cancel")}</button>
              <button type="button" className={signOut.kind === "delete" ? "plan-button grok-api-key-delete-button" : "plan-button primary"} disabled={busy} onClick={() => void mutate(async () => {
                if (signOut.kind === "delete") await window.eco!.deleteAntigravityAccount(signOut.account.id);
                else if (signOut.kind === "web") await window.eco!.clearAntigravityWeb(signOut.account.id);
                else await window.eco!.logoutAntigravity(signOut.account.id);
                if (signOut.kind !== "web") {
                  setQuotas(current => {
                    const next = { ...current };
                    delete next[quotaKey(signOut.account)];
                    return next;
                  });
                }
                await refresh();
                setSignOut(undefined);
              })}>
                {busy && <Loader2 size={14} className="mcp-spin" />}{confirmLabel}
              </button>
            </footer>
          </div>
        </div>
      )}
      {externalAccount && (
        <div className="settings-modal-backdrop">
          <button type="button" className="settings-modal-backdrop-close" aria-label={t("common.close")} onClick={closeExternal} tabIndex={-1} />
          <div className="settings-modal codex-external-login" role="dialog" aria-modal="true" aria-labelledby="agy-external-title"
            onKeyDown={event => {
              if (event.key === "Escape") { event.stopPropagation(); closeExternal(); }
              if (event.key !== "Tab") return;
              const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled)"));
              const next = event.shiftKey && document.activeElement === controls[0] ? controls.at(-1)
                : !event.shiftKey && document.activeElement === controls.at(-1) ? controls[0] : undefined;
              if (next) { event.preventDefault(); next.focus(); }
            }}>
            <header className="codex-external-header">
              <div className="codex-external-mark" aria-hidden="true">{importingToken ? <KeyRound size={20} /> : <Globe2 size={20} />}</div>
              <div className="codex-external-heading">
                <h2 id="agy-external-title">{importingToken ? refreshTokenLabel : externalLabel} · {externalAccount.name}</h2>
                <p>{importingToken
                  ? (zh ? "粘贴 Antigravity CLI 个人账号的 refresh_token。" : "Paste the refresh_token from a personal Antigravity CLI sign-in.")
                  : (zh ? "可以在另一台电脑完成 Google 授权。" : "You can authorize with Google on another computer.")}</p>
              </div>
              <button type="button" className="codex-external-icon-button codex-external-close" aria-label={t("common.close")} onClick={closeExternal}><X size={17} /></button>
            </header>
            <div className="codex-external-body">
              {importingToken ? (
                <form id="agy-refresh-token-form" onSubmit={event => {
                  event.preventDefault();
                  if (!locked && !succeeded && code.trim()) signIn(externalAccount.id, "refresh-token", code);
                }}>
                  <div className="codex-external-link-row">
                    <input type="password" aria-label={zh ? "刷新令牌" : "Refresh token"} placeholder="refresh_token"
                      autoFocus autoComplete="off" spellCheck={false} maxLength={4096} value={code}
                      onChange={event => setCode(event.target.value)} disabled={locked || succeeded} />
                  </div>
                </form>
              ) : (
                <>
                  <section className="codex-external-step">
                    <div className="codex-external-step-heading">
                      <span className="codex-external-step-number" aria-hidden="true">1</span>
                      <h3>{t("settings.openaiAccounts.externalBrowserStep")}</h3>
                    </div>
                    <div className="codex-external-link-row">
                      <Link2 size={16} className="codex-external-link-icon" aria-hidden="true" />
                      <input aria-label={t("settings.openaiAccounts.externalAuthUrl")} readOnly value={authorizationUrl ?? ""}
                        placeholder={t("settings.openaiAccounts.externalLinkPlaceholder")} onFocus={event => event.currentTarget.select()} />
                      <button type="button" className="codex-external-button is-primary" disabled={busy || succeeded || Boolean(login && !authorizationUrl)}
                        onClick={() => {
                          if (!authorizationUrl) { signIn(externalAccount.id, "code"); return; }
                          void navigator.clipboard.writeText(authorizationUrl).then(() => setLinkCopied(true)).catch(report);
                        }}>
                        {authorizationUrl ? <Copy size={14} /> : <Link2 size={14} />}
                        {t(authorizationUrl ? (linkCopied ? "settings.openaiAccounts.externalCopyDone" : "settings.openaiAccounts.externalCopy")
                          : "settings.openaiAccounts.externalGenerate")}
                      </button>
                    </div>
                  </section>
                  <section className="codex-external-step codex-external-callback-step">
                    <div className="codex-external-step-heading">
                      <span className="codex-external-step-number" aria-hidden="true">2</span>
                      <h3>{zh ? "填写授权结果" : "Enter the authorization result"}</h3>
                    </div>
                    <p className="codex-external-step-hint">{zh ? "在浏览器完成授权后，将 Antigravity 页面显示的授权码粘贴到这里。也可以粘贴包含授权码的完整返回地址。" : "After authorizing in your browser, paste the code shown by Antigravity or the full returned URL containing the code."}</p>
                    <textarea className="codex-external-callback" aria-label={zh ? "授权码或完整返回地址" : "Authorization code or returned URL"}
                      value={code} onChange={event => setCode(event.target.value)} disabled={!authorizationUrl || busy || submitted}
                      rows={3} autoComplete="off" spellCheck={false} />
                  </section>
                  {login && !authorizationUrl && !submitted && <p role="status" className="codex-external-feedback"><Loader2 size={14} className="mcp-spin" />{zh ? "正在生成授权链接…" : "Generating authorization link…"}</p>}
                  {submitted && login && <p role="status" className="codex-external-feedback"><Loader2 size={14} className="mcp-spin" />{t("settings.openaiAccounts.externalWaiting")}</p>}
                </>
              )}
              {importingToken && login && <p role="status" className="codex-external-feedback"><Loader2 size={14} className="mcp-spin" />{zh ? "正在验证刷新令牌…" : "Verifying refresh token…"}</p>}
              {succeeded && <p role="status" className="codex-external-feedback is-success">{t("settings.openaiAccounts.externalSignedIn")}</p>}
              {error && <p role="alert" className="codex-external-feedback is-error"><UserFacingErrorText error={error} /></p>}
            </div>
            <footer className="codex-external-footer">
              <button type="button" className="codex-external-text-button" onClick={closeExternal}>{t("common.close")}</button>
              {importingToken ? (
                succeeded ? (
                  <button type="button" className="codex-external-button is-primary" onClick={closeExternal}>{t("common.done")}</button>
                ) : (
                  <button type="submit" form="agy-refresh-token-form" className="codex-external-button is-primary" disabled={locked || !code.trim()}>
                    {zh ? "登录" : "Sign in"}
                  </button>
                )
              ) : (
                <button type="button" className="codex-external-button is-primary"
                  disabled={!succeeded && (!authorizationUrl || !code.trim() || busy || submitted)}
                  onClick={() => {
                    if (succeeded) { closeExternal(); return; }
                    void mutate(async () => {
                      await window.eco!.submitAntigravityLoginCode(externalAccount.id, code);
                      setCode("");
                      setAuthorizationUrl(undefined);
                      setSubmitted(true);
                    });
                  }}>
                  {t(succeeded ? "common.done" : "settings.openaiAccounts.externalComplete")}
                </button>
              )}
            </footer>
          </div>
        </div>
      )}
      {editor && (
        <LoginAccountEditor
          editing={Boolean(editor.id)}
          name={editor.name}
          onNameChange={name => setEditor({ ...editor, name })}
          mode={editor.proxyMode}
          onModeChange={proxyMode => setEditor({ ...editor, proxyMode })}
          proxyUrl={editor.proxyUrl ?? ""}
          onProxyUrlChange={proxyUrl => setEditor({ ...editor, proxyUrl })}
          busy={busy}
          error={error}
          onClose={() => { if (!busy) { setEditor(undefined); setError(""); } }}
          profileFields={(
            <LoginAccountProfileFields
              email={editor.email ?? ""}
              onEmailChange={email => setEditor({ ...editor, email })}
              hint={
                zh
                  ? "登录助手可一键复制邮箱和密码，并生成 2FA 验证码。"
                  : "The login helper lets you copy email and password and generates 2FA codes."
              }
              secrets={{
                password: editor.password ?? "",
                twoFactorSecret: editor.twoFactorSecret ?? "",
                instanceKey: editor.id ?? "new",
                onPasswordChange: password => setEditor({ ...editor, password }),
                onTwoFactorSecretChange: twoFactorSecret => setEditor({ ...editor, twoFactorSecret }),
              }}
            />
          )}
          actions={(
            <button type="button" className="plan-button primary"
              disabled={busy || !editor.name.trim() || (editor.proxyMode === "manual" && !editor.proxyUrl?.trim())}
              onClick={() => void mutate(async () => {
                await window.eco!.saveAntigravityAccount(editor);
                await refresh();
                setEditor(undefined);
              })}>
              {t("common.save")}
            </button>
          )}
        >
          <p className="mcp-field-hint">
            {zh ? "代理用于 CloakBrowser 的 Gemini 网页和 agy 请求。CLI 外部授权使用打开链接的浏览器自己的网络设置。"
              : "This proxy applies to Gemini Web in CloakBrowser and agy requests. External CLI authorization uses the browser’s own network settings."}
          </p>
        </LoginAccountEditor>
      )}
    </section>
  );
}
