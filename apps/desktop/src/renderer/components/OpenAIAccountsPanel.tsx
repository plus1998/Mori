import { AccountTerminalDialog } from "./AccountTerminalDialog";
import { CustomSelect } from "./CustomSelect";
import type { SchedulingProjectOption } from "../SchedulingProjectField";
import { AccountQuotaSummary } from "./AccountQuotaSummary";
import { LoginAccountEditor, LoginAccountProfileFields } from "./LoginAccountEditor";
import { AccountStatusPopover } from "./AccountStatusPopover";
import { AccountWebEngineMenuItems } from "./AccountWebEngineMenuItems";
import { ClearAccountBrowserCacheDialog } from "./ClearAccountBrowserCacheDialog";
import { CloakBrowserSetupDialog } from "./CloakBrowserSetupDialog";
import { isAccountWebBrowserEngine, type AccountWebBrowserEngine } from "../../shared/cloakbrowser";
import { isCloakBrowserReadyForAccount, refreshCloakBrowserState, useCloakBrowserState } from "../cloakbrowser-store";
import { codexQuotaPeriod } from "../codex-quota-reminder";
import { AccountWakeBatchesPanel, type WakeBatchAccountOption, type WakeBatchApi } from "./AccountWakeBatchesPanel";
import { AccountWakeDialog, type AccountWakeDialogStatus } from "./AccountWakeDialog";
import { canUseOpenAIAccountCredentials, canUseOpenAIAccountWebCredentials } from "../../shared/openai-account";
import { QuotaRefreshedAt } from "../QuotaRefreshedAt";
import { CodexResetCreditExpiry } from "../CodexResetCreditExpiry";
import { useOpenAIAccountsData, type OpenAIAccountsData } from "../useOpenAIAccountsData";
import {
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  memo,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Plus,
  Trash2,
  Eraser,
  Check,
  Loader2,
  LogIn,
  FileUp,
  Search,
  X,
  Pencil,
  RefreshCw,
  MoreHorizontal,
  GripVertical,
  Globe2,
  ShieldCheck,
  UserRound,
  Mail,
  KeyRound,
  Inbox,
  ChevronDown,
  Zap,
  Monitor,
  RotateCcw,
  RotateCw,
  Share2,
  Terminal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  CodexDesktopAccountSyncState,
  OpenAIAccount,
  OpenAIAccountAssistantTarget,
  OpenAIAccountDetails,
  OpenAIAccountProxyMode,
  OpenAIAccountQuota,
} from "../../shared/openai-account";
import { type AppLocale, formatAppDateTime } from "../../shared/locale";
import { AccountUsageHistoryButton } from "./AccountUsageHistoryDialog";
import { CodexExternalLoginDialog } from "./CodexExternalLoginDialog";
import { CodexAccountSharingDialog } from "./CodexAccountSharingDialog";
import { SharedCodexAccountCard } from "./SharedCodexAccountCard";
import type { CodexModelCatalogSnapshot } from "../../shared/models";
import { selectCheapestLatestWakeModel } from "../../shared/account-wake-model";
import {
  moveOpenAIAccount,
  OPENAI_ACCOUNT_ORDER_STORAGE_KEY,
  readOpenAIAccountOrder,
  sortOpenAIAccounts,
} from "../openai-account-order";
import { ACCOUNT_LOGIN_FILTERS, type AccountLoginFilter } from "../account-login-filters";
import { filterOpenAIAccounts, summarizeOpenAIAccountLogins } from "../openai-account-filter";
import { AccountListFilterControls } from "./AccountListFilterControls";
import "./openai-account-cards.css";

const CODEX_ACCOUNT_ACTION_MENU_WIDTH = 220;
const MENU_VIEWPORT_MARGIN = 8;
const EMPTY_ACCOUNTS: OpenAIAccount[] = [];

export function OpenAIAccountQuotaSummary({ quota, isLoggedIn, loading, error, showRefreshedAt = true }: {
  quota: OpenAIAccountQuota | undefined;
  isLoggedIn: boolean;
  loading: boolean;
  error: string | undefined;
  showRefreshedAt?: boolean;
}) {
  const { t } = useTranslation();
  const windows = quota && [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow].flatMap((window, index) => {
    if (!window) return [];
    const period = codexQuotaPeriod(window.limitWindowSeconds);
    const label = period === "month"
      ? t("settings.openaiAccounts.monthlyQuota")
      : period === "week"
        ? t("settings.openaiAccounts.weeklyQuota")
        : window.limitWindowSeconds > 0
          ? t("settings.openaiAccounts.windowHours", { count: window.limitWindowSeconds / 3_600 })
          : t("settings.openaiAccounts.quotaWindow");
    const resetAt = window.resetAt > 0 ? window.resetAt * 1_000
      : window.resetAfterSeconds > 0 ? quota.fetchedAt + window.resetAfterSeconds * 1_000 : undefined;
    return [{ id: String(index), label, usedPercent: window.usedPercent, resetAt }];
  });
  return <AccountQuotaSummary windows={windows} loading={loading} error={error} showIdle={isLoggedIn || Boolean(error)}
    fetchedAt={showRefreshedAt ? quota?.fetchedAt : undefined} />;
}

export { LoginAccountProxyFields as OpenAIAccountProxyFields, LoginAccountProfileFields as OpenAIAccountProfileFields } from "./LoginAccountEditor";

export function OpenAIAccountProfilePresence({ fields }: { fields: OpenAIAccount["profileFields"] }) {
  const { t } = useTranslation();
  return <div className="codex-profile-presence" aria-label={t("settings.openaiAccounts.profilePresenceAria")}>
    {([
      ["email", t("settings.openaiAccounts.emailField"), Mail], ["password", t("settings.openaiAccounts.passwordField"), KeyRound],
      ["twoFactorSecret", t("settings.openaiAccounts.fieldTwoFactor"), ShieldCheck], ["pickupUrl", t("settings.openaiAccounts.fieldPickup"), Inbox],
    ] as const).map(([key, label, Icon]) => <span key={key} className={fields?.[key] ? "is-saved" : ""} title={t(fields?.[key] ? "settings.openaiAccounts.fieldSavedNamed" : "settings.openaiAccounts.fieldUnsavedNamed", { name: label })}><Icon size={12} />{label}</span>)}
  </div>;
}

interface OpenAIAccountCardProps {
  account: OpenAIAccount;
  accountIndex: number;
  locale: AppLocale;
  busy: boolean;
  isDragging: boolean;
  dropPosition: "before" | "after" | null;
  openStatusMenuKind: "web" | "codex" | null;
  isActionMenuOpen: boolean;
  isLoggingIn: boolean;
  anyLoggingIn: boolean;
  isQuotaLoading: boolean;
  quotaError: string | undefined;
  statusMenuRef: RefObject<HTMLDivElement | null>;
  onToggleStatusMenu: (accountId: string, kind: "web" | "codex", trigger: HTMLButtonElement) => void;
  onCloseStatusMenu: () => void;
  onToggleActionMenu: (accountId: string, trigger: HTMLButtonElement) => void;
  onOpenChatGPT: (accountId: string, engine?: AccountWebBrowserEngine) => void;
  onConfigureCloak: (account: OpenAIAccount, openAfter: boolean, target?: "web" | "codex") => void;
  onOpenAssistant: (accountId: string, target: Exclude<OpenAIAccountAssistantTarget, "claude">) => void;
  onLogin: (accountId: string, engine: AccountWebBrowserEngine) => void;
  onExternalLogin: (accountId: string) => void;
  onOpenTerminal?: ((account: OpenAIAccount) => void) | undefined;
  onShare: (accountId: string) => void;
  onOpenEdit: (accountId: string) => void;
  onDragStart: (accountId: string, event: DragEvent<HTMLButtonElement>) => void;
  onDragOver: (accountId: string, event: DragEvent<HTMLElement>) => void;
  onDragLeave: (accountId: string, event: DragEvent<HTMLElement>) => void;
  onDrop: (accountId: string, event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onKeyboardReorder: (accountId: string, accountIndex: number, event: ReactKeyboardEvent<HTMLButtonElement>) => void;
}

const OpenAIAccountCard = memo(function OpenAIAccountCard({
  account,
  accountIndex,
  locale,
  busy,
  isDragging,
  dropPosition,
  openStatusMenuKind,
  isActionMenuOpen,
  isLoggingIn,
  anyLoggingIn,
  isQuotaLoading,
  quotaError,
  statusMenuRef,
  onToggleStatusMenu,
  onCloseStatusMenu,
  onToggleActionMenu,
  onOpenChatGPT,
  onConfigureCloak,
  onOpenAssistant,
  onLogin,
  onExternalLogin,
  onOpenTerminal,
  onShare,
  onOpenEdit,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onKeyboardReorder,
}: OpenAIAccountCardProps) {
  const { t } = useTranslation();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const accountQuota = account.quota;
  if (account.sharedSource) {
    return (
      <SharedCodexAccountCard account={account} onOpenTerminal={onOpenTerminal}>
        {accountQuota ? (
          <div className="codex-account-quotas">
            <OpenAIAccountQuotaSummary quota={accountQuota} isLoggedIn={account.isLoggedIn} loading={false} error={undefined} />
          </div>
        ) : null}
      </SharedCodexAccountCard>
    );
  }
  const canUseCreds = canUseOpenAIAccountCredentials(account);
  const canUseWebCreds = canUseOpenAIAccountWebCredentials(account);
  const status = account.authState === "refreshing"
    ? t("settings.openaiAccounts.refreshingCredentials")
    : account.authState === "refreshable"
      ? t("settings.openaiAccounts.refreshableCredentials")
      : !canUseCreds
        ? t(account.authState === "expired" ? "settings.openaiAccounts.expired" : "settings.openaiAccounts.codexNotLoggedIn")
        : t("settings.openaiAccounts.codexLoggedIn");
  const statusTone = account.authState === "refreshable" || account.authState === "refreshing"
    ? "warning" : canUseCreds ? "ready" : "danger";
  const email = account.email || accountQuota?.email;
  const showTextQuota = Boolean(accountQuota || canUseCreds || isQuotaLoading || quotaError);
  const cardClassName = `codex-account-card${isDragging ? " is-dragging" : ""}${dropPosition ? ` is-drop-${dropPosition}` : ""}${openStatusMenuKind ? " has-open-popover" : ""}`;
  return (
    <article
      className={cardClassName}
      onDragOver={(event) => onDragOver(account.id, event)}
      onDragLeave={(event) => onDragLeave(account.id, event)}
      onDrop={(event) => onDrop(account.id, event)}
    >
      <div className="codex-account-card-main">
        <div className="codex-account-avatar">
          <span>{(email || account.name).slice(0, 1).toUpperCase()}</span>
        </div>
        <div className="codex-account-identity">
          <div className="codex-account-identity-title">
            <strong title={account.name}>{account.name}</strong>
            {accountQuota?.planType ? (
              <span className="codex-account-plan" data-plan={accountQuota.planType.trim().toLowerCase()}>
                {accountQuota.planType}
              </span>
            ) : null}
          </div>
          {email && email.trim().toLocaleLowerCase() !== account.name.trim().toLocaleLowerCase() ? (
            <span title={email}>{email}</span>
          ) : null}
          {account.subscription?.status === "available" ? (
            <span>
              {t(account.subscription.willRenew === false
                ? "settings.openaiAccounts.subscriptionEnds"
                : "settings.openaiAccounts.subscriptionActiveUntil", {
                date: formatAppDateTime(locale, new Date(account.subscription.activeUntil), {
                  year: "numeric", month: "2-digit", day: "2-digit",
                }),
              })}
            </span>
          ) : account.subscription ? (
            <span>
              {account.subscription.status === "unavailable"
                ? t("settings.openaiAccounts.subscriptionUnavailable")
                : account.subscription.httpStatus
                  ? t("settings.openaiAccounts.subscriptionHttpError", { status: account.subscription.httpStatus })
                  : t("settings.openaiAccounts.subscriptionError")}
            </span>
          ) : null}
        </div>
        <div className="codex-account-header-actions">
          <div className="codex-account-status-tags">
            <div className="codex-account-status-wrap">
              <button
                type="button"
                className={`codex-status-tag is-${account.webAuthState === "refreshable" ? "warning" : canUseWebCreds ? "ready" : "danger"}`}
                aria-haspopup="menu"
                aria-expanded={openStatusMenuKind === "web"}
                title={t("settings.openaiAccounts.webSectionTitle")}
                onClick={(event: ReactMouseEvent<HTMLButtonElement>) => {
                  event.stopPropagation();
                  onToggleStatusMenu(account.id, "web", event.currentTarget);
                }}
              >
                <i />
                <span>Web</span>
                <ChevronDown size={11} />
              </button>
              {openStatusMenuKind === "web" ? (
                <AccountStatusPopover ref={statusMenuRef} aria-label={t("settings.openaiAccounts.webSectionTitle")}>
                  <div className="codex-account-status-popover-header">
                    <span>{t("settings.openaiAccounts.webSectionTitle")}</span>
                    <strong className={`is-${account.webAuthState === "refreshable" ? "warning" : canUseWebCreds ? "ready" : "danger"}`}>
                      <i />
                      {t(account.webAuthState === "refreshable" ? "settings.openaiAccounts.webRefreshable" : canUseWebCreds ? "settings.openaiAccounts.webLoggedIn" : "settings.openaiAccounts.webNotLoggedIn")}
                    </strong>
                  </div>
                  <AccountWebEngineMenuItems
                    provider="codex"
                    sessionEngine={account.webAuthEngine}
                    accountId={account.id}
                    openLabel={t("settings.openaiAccounts.openChatGPT")}
                    disabled={busy || isLoggingIn}
                    primaryOpen={false}
                    onOpen={(engine) => {
                      onCloseStatusMenu();
                      onOpenChatGPT(account.id, engine);
                    }}
                    onConfigureCloak={(openAfter) => {
                      onCloseStatusMenu();
                      onConfigureCloak(account, openAfter);
                    }}
                  />
                  <div className="account-web-engine-divider" role="separator" />
                  <button type="button" role="menuitem" className="codex-account-status-item is-primary" disabled={busy} onClick={() => { onCloseStatusMenu(); onOpenAssistant(account.id, "web"); }}>
                    <KeyRound size={14} />
                    <span>{t("settings.openaiAccounts.openLoginAssistant")}</span>
                  </button>
                </AccountStatusPopover>
              ) : null}
            </div>
            <div className="codex-account-status-wrap">
              <button
                type="button"
                className={`codex-status-tag is-${statusTone}`}
                aria-haspopup="menu"
                aria-expanded={openStatusMenuKind === "codex"}
                title={t("settings.openaiAccounts.codexSectionTitle")}
                onClick={(event: ReactMouseEvent<HTMLButtonElement>) => {
                  event.stopPropagation();
                  onToggleStatusMenu(account.id, "codex", event.currentTarget);
                }}
              >
                <i />
                <span>Codex</span>
                <ChevronDown size={11} />
              </button>
              {openStatusMenuKind === "codex" ? (
                <AccountStatusPopover ref={statusMenuRef} aria-label={t("settings.openaiAccounts.codexSectionTitle")}>
                  <div className="codex-account-status-popover-header">
                    <span>{t("settings.openaiAccounts.codexSectionTitle")}</span>
                    <strong className={`is-${statusTone}`}><i />{status}</strong>
                  </div>
                  {onOpenTerminal && canUseCreds ? (
                    <button type="button" role="menuitem" className="codex-account-status-item is-primary" disabled={busy || anyLoggingIn}
                      onClick={() => { onCloseStatusMenu(); onOpenTerminal(account); }}>
                      <Terminal size={14} />
                      <span>{t("settings.openaiAccounts.openInTerminal")}</span>
                    </button>
                  ) : null}
                  <AccountWebEngineMenuItems
                    provider="codex"
                    sessionEngine={account.webAuthEngine}
                    accountId={account.id}
                    disabled={busy || anyLoggingIn}
                    primaryOpen={!(onOpenTerminal && canUseCreds)}
                    engineLabels={{
                      builtin: isLoggingIn ? t("settings.openaiAccounts.loggingIn") : t("settings.openaiAccounts.authorizeCodexBuiltin"),
                      cloakbrowser: t("settings.chatgptAccounts.authorizeWithCloakBrowser"),
                    }}
                    onOpen={engine => { onCloseStatusMenu(); onLogin(account.id, engine); }}
                    onConfigureCloak={openAfter => {
                      onCloseStatusMenu();
                      onConfigureCloak(account, openAfter, "codex");
                    }}
                  />
                  <button type="button" role="menuitem" className="codex-account-status-item" disabled={busy || anyLoggingIn} onClick={() => { onCloseStatusMenu(); onExternalLogin(account.id); }}>
                    <Globe2 size={14} />
                    <span>{t("settings.openaiAccounts.externalLogin")}</span>
                  </button>
                  <button type="button" role="menuitem" className="codex-account-status-item" disabled={busy} onClick={() => { onCloseStatusMenu(); onOpenAssistant(account.id, "codex"); }}>
                    <KeyRound size={14} />
                    <span>{t("settings.openaiAccounts.openLoginAssistant")}</span>
                  </button>
                </AccountStatusPopover>
              ) : null}
            </div>
          </div>
          <div className="codex-account-actions">
            <button
              type="button"
              className="mcp-icon-button"
              aria-label={t("codexShare.accountAction")}
              title={account.sharedWithDeviceCount ? t("codexShare.sharedCount", { count: account.sharedWithDeviceCount }) : t("codexShare.accountAction")}
              onClick={() => onShare(account.id)}
            >
              <Share2 size={14} />
              {account.sharedWithDeviceCount ? <span>{account.sharedWithDeviceCount}</span> : null}
            </button>
            <button
              type="button"
              className="mcp-icon-button codex-account-drag-handle"
              draggable={!busy}
              disabled={busy}
              aria-label={t("settings.openaiAccounts.reorderAccount", { name: account.name })}
              title={t("settings.openaiAccounts.reorderHint")}
              aria-keyshortcuts="ArrowUp ArrowDown"
              onDragStart={(event) => onDragStart(account.id, event)}
              onDragEnd={onDragEnd}
              onKeyDown={(event) => onKeyboardReorder(account.id, accountIndex, event)}
            >
              <GripVertical size={15} />
            </button>
            <AccountUsageHistoryButton kind="chatgpt_login" accountId={account.id} name={account.name} />
            <button
              type="button"
              className="mcp-icon-button"
              aria-label={t("settings.openaiAccounts.moreActionsAria", { name: account.name })}
              aria-haspopup="menu"
              aria-expanded={isActionMenuOpen}
              disabled={busy}
              onClick={(event) => onToggleActionMenu(account.id, event.currentTarget)}
            >
              <MoreHorizontal size={16} />
            </button>
          </div>
        </div>
      </div>
      {showTextQuota ? (
        <div className="codex-account-quotas">
          <OpenAIAccountQuotaSummary quota={accountQuota} isLoggedIn={canUseCreds} loading={isQuotaLoading} error={quotaError} showRefreshedAt={true} />
        </div>
      ) : null}
      {account.resetCredits ? (
        <div className="codex-account-quotas">
          <span className="codex-quota-note">
            {t("settings.openaiAccounts.resetCredits", { count: account.resetCredits.availableCount })}
            <CodexResetCreditExpiry {...account.resetCredits} />
          </span>
        </div>
      ) : null}
      <details
        className="codex-account-details"
        onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
      >
        <summary>
          {t("settings.openaiAccounts.accountDetails")}
          <ChevronDown size={13} />
        </summary>
        {detailsOpen ? (
          <div className="codex-account-details-content">
            <OpenAIAccountProfilePresence fields={account.profileFields} />
            <div className="codex-account-details-row">
              <button
                type="button"
                className="codex-proxy-link"
                disabled={busy}
                onClick={() => onOpenEdit(account.id)}
              >
                <Globe2 size={13} />
                {account.proxyMode === "manual"
                  ? t("settings.openaiAccounts.proxyOwn")
                  : account.proxyMode === "direct"
                    ? t("settings.openaiAccounts.proxyDirect")
                    : t("settings.openaiAccounts.proxySystem")}
              </button>
              {account.lastLogin ? (
                <span>
                  {t("settings.openaiAccounts.lastLogin", {
                    time: formatAppDateTime(locale, new Date(account.lastLogin), {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    }),
                  })}
                </span>
              ) : null}
            </div>
            {accountQuota ? (
              <div className="codex-account-details-row">
                <span>Codex</span>
                <QuotaRefreshedAt fetchedAt={accountQuota.fetchedAt} />
              </div>
            ) : null}
          </div>
        ) : null}
      </details>
    </article>
  );
});

export interface OpenAIAccountsPanelProps {
  onError: (message: string) => void;
  data?: OpenAIAccountsData;
  onOpenConnection?: (() => void) | undefined;
  projects?: readonly SchedulingProjectOption[] | undefined;
  currentProjectPath?: string | undefined;
}

export const OpenAIAccountsPanel = memo(function OpenAIAccountsPanel(props: OpenAIAccountsPanelProps) {
  const localData = useOpenAIAccountsData(!props.data);
  return <OpenAIAccountsContent {...props} data={props.data ?? localData} />;
});

function OpenAIAccountsContent({ onError, data, onOpenConnection, projects = [], currentProjectPath }: OpenAIAccountsPanelProps & {
  data: OpenAIAccountsData;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? i18n.language) as AppLocale;
  const eco = window.eco;
  const { accounts: snapshot, error: loadError, refresh } = data;
  const accounts = snapshot ?? EMPTY_ACCOUNTS;
  const [initialOrder] = useState(() => {
    try {
      return { ids: readOpenAIAccountOrder(window.localStorage), error: "" };
    } catch (cause) {
      return { ids: [], error: cause instanceof Error ? cause.message : String(cause) };
    }
  });
  const [accountOrder, setAccountOrder] = useState<string[]>(initialOrder.ids);
  const [draggedAccountId, setDraggedAccountId] = useState<string | null>(null);
  const [accountDropTarget, setAccountDropTarget] = useState<{ id: string; position: "before" | "after" } | null>(null);
  const [operationError, setOperationError] = useState(() => initialOrder.error
    ? t("settings.openaiAccounts.orderLoadFailed", { message: initialOrder.error }) : "");
  const [searchQuery, setSearchQuery] = useState("");
  const [sharingAccountId, setSharingAccountId] = useState<string | null | undefined>();
  const [statusFilter, setStatusFilter] = useState<AccountLoginFilter>("all");
  const [busy, setBusy] = useState(false);
  const [loggingInId, setLoggingInId] = useState<string | null>(null);
  const [quotaErrors, setQuotaErrors] = useState<Record<string, { message: string; attemptedAt: number }>>({});
  const [metadataLoading, setMetadataLoading] = useState<Record<string, boolean>>({});
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [quotaLoadingId, setQuotaLoadingId] = useState<string | null>(null);
  const wakingRef = useRef(false);
  const [wakeStatus, setWakeStatus] = useState<Record<string, AccountWakeDialogStatus>>({});
  const [wakeModel, setWakeModel] = useState<string | null>(null);
  const [wakeModelReady, setWakeModelReady] = useState(false);
  const [wakeModelSaving, setWakeModelSaving] = useState(false);
  const [wakeModelError, setWakeModelError] = useState("");
  const [wakePanelOpen, setWakePanelOpen] = useState(false);
  const [wakeDialogAccountId, setWakeDialogAccountId] = useState<string | null>(null);
  const [wakeModels, setWakeModels] = useState<CodexModelCatalogSnapshot["models"]>([]);
  const wakeModelsAutoFetchedRef = useRef(false);
  const [wakeModelsNeedsInitialFetch, setWakeModelsNeedsInitialFetch] = useState(false);
  const [desktopSyncState, setDesktopSyncState] = useState<CodexDesktopAccountSyncState | null>(null);
  const [desktopSyncLoading, setDesktopSyncLoading] = useState(false);
  const [desktopRestarting, setDesktopRestarting] = useState(false);
  const [desktopToast, setDesktopToast] = useState<{
    id: number;
    tone: "info" | "success" | "error";
    message: string;
    detail?: string;
    showRestart?: boolean;
  } | null>(null);
  const [desktopToastPaused, setDesktopToastPaused] = useState(false);
  const desktopToastSeqRef = useRef(0);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [terminalAccount, setTerminalAccount] = useState<OpenAIAccount>();
  const [clearBrowserAccount, setClearBrowserAccount] = useState<OpenAIAccount>();
  const [cloakSetup, setCloakSetup] = useState<{ account: Pick<OpenAIAccount, "id" | "name">; openAfter: boolean; target: "web" | "codex" }>();
  const { status: cloakStatus, preferences: cloakPreferences } = useCloakBrowserState();
  const [statusMenu, setStatusMenu] = useState<{ accountId: string; kind: "web" | "codex" } | null>(null);
  const [accountActionsOpen, setAccountActionsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const statusMenuRef = useRef<HTMLDivElement>(null);
  const statusTriggerRef = useRef<HTMLButtonElement | null>(null);
  const accountActionsRef = useRef<HTMLDivElement>(null);
  const accountActionsTriggerRef = useRef<HTMLButtonElement>(null);
  const accountActionsMenuRef = useRef<HTMLDivElement>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalEditId, setModalEditId] = useState<string | null>(null);
  const [modalName, setModalName] = useState("");
  const [modalProxyMode, setModalProxyMode] = useState<OpenAIAccountProxyMode>("system");
  const [modalProxy, setModalProxy] = useState("");
  const [modalAuthJson, setModalAuthJson] = useState("");
  const [modalEmail, setModalEmail] = useState("");
  const [modalPassword, setModalPassword] = useState("");
  const [modalPickupUrl, setModalPickupUrl] = useState("");
  const [modalTwoFactorSecret, setModalTwoFactorSecret] = useState("");
  const [modalLoginEngine, setModalLoginEngine] = useState<AccountWebBrowserEngine>("builtin");
  const [modalMode, setModalMode] = useState<"login" | "external" | "manual">("login");
  const [externalLoginId, setExternalLoginId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importMessage, setImportMessage] = useState("");

  // Manual auth state for existing accounts
  const [manualAuthId, setManualAuthId] = useState<string | null>(null);
  const [manualAuthContent, setManualAuthContent] = useState("");

  useEffect(() => {
    if (!eco?.openAIAccountsGetCodexDesktopSync) return;
    let cancelled = false;
    void eco.openAIAccountsGetCodexDesktopSync().then((state) => {
      if (!cancelled) setDesktopSyncState(state);
    }).catch((error) => {
      if (!cancelled) {
        setOperationError(error instanceof Error ? error.message : String(error));
      }
    });
    return () => { cancelled = true; };
  }, [eco, snapshot]);

  useEffect(() => {
    if (!desktopToast || desktopToastPaused || desktopRestarting || desktopToast.tone === "error") return;
    const durationMs = desktopToast.showRestart ? 12_000 : 3_500;
    const timer = window.setTimeout(() => {
      setDesktopToast((current) => current?.id === desktopToast.id ? null : current);
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [desktopToast, desktopToastPaused, desktopRestarting]);

  const handleRestoreCodexDesktopBackup = useCallback(async () => {
    if (!eco?.openAIAccountsRestoreCodexDesktopBackup || desktopSyncLoading) return;
    setDesktopSyncLoading(true);
    setOperationError("");
    try {
      const result = await eco.openAIAccountsRestoreCodexDesktopBackup();
      const latestState = await eco.openAIAccountsGetCodexDesktopSync().catch(() => ({
        accountId: null,
        authPath: result.authPath,
        ...(result.warning ? { credentialsStoreWarning: result.warning } : {}),
        ...(result.syncedAt ? { lastSyncedAt: result.syncedAt } : {}),
      }));
      setDesktopSyncState(latestState);
      const id = ++desktopToastSeqRef.current;
      setDesktopToast({
        id,
        tone: "info",
        message: t("settings.openaiAccounts.codexDesktopRestoredToast"),
        ...(result.warning ? { detail: result.warning } : {}),
        showRestart: true,
      });
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setDesktopSyncLoading(false);
    }
  }, [desktopSyncLoading, eco, t]);

  const handleKeepExternalCodexDesktop = useCallback(async () => {
    if (!eco?.openAIAccountsSetCodexDesktopAccount || desktopSyncLoading) return;
    setDesktopSyncLoading(true);
    setOperationError("");
    try {
      const result = await eco.openAIAccountsSetCodexDesktopAccount(null);
      const latestState = await eco.openAIAccountsGetCodexDesktopSync().catch(() => ({
        accountId: null,
        authPath: result.authPath,
      }));
      setDesktopSyncState(latestState);
      const id = ++desktopToastSeqRef.current;
      setDesktopToast({
        id,
        tone: "success",
        message: t("settings.openaiAccounts.codexDesktopKeptExternalToast"),
      });
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setDesktopSyncLoading(false);
    }
  }, [desktopSyncLoading, eco, t]);

  const handleDesktopAccountChange = useCallback(async (nextValue: string, force = false) => {
    if (!eco?.openAIAccountsSetCodexDesktopAccount || desktopSyncLoading) return;
    const targetAccountId = nextValue.trim() ? nextValue : null;
    if (!force && targetAccountId === null && desktopSyncState?.accountId && desktopSyncState.backup) {
      await handleRestoreCodexDesktopBackup();
      return;
    }
    if (!force && targetAccountId === (desktopSyncState?.accountId ?? null)) return;
    setDesktopSyncLoading(true);
    setOperationError("");
    try {
      const result = await eco.openAIAccountsSetCodexDesktopAccount(targetAccountId);
      const latestState = await eco.openAIAccountsGetCodexDesktopSync().catch(() => ({
        accountId: result.accountId,
        authPath: result.authPath,
        ...(result.warning ? { credentialsStoreWarning: result.warning } : {}),
        ...(result.syncedAt ? { lastSyncedAt: result.syncedAt } : {}),
      }));
      setDesktopSyncState(latestState);
      const id = ++desktopToastSeqRef.current;
      if (result.accountId) {
        const accountName = result.accountName
          ?? accounts.find((candidate) => candidate.id === result.accountId)?.name
          ?? result.accountId;
        setDesktopToast({
          id,
          tone: "info",
          message: t(
            result.backedUpOriginal
              ? "settings.openaiAccounts.codexDesktopSwitchedWithBackupToast"
              : "settings.openaiAccounts.codexDesktopSwitchedToast",
            { name: accountName },
          ),
          ...(result.warning ? { detail: result.warning } : {}),
          showRestart: true,
        });
      } else {
        setDesktopToast({
          id,
          tone: "success",
          message: t("settings.openaiAccounts.codexDesktopClearedToast"),
        });
      }
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setDesktopSyncLoading(false);
    }
  }, [accounts, desktopSyncLoading, desktopSyncState?.accountId, desktopSyncState?.backup, eco, handleRestoreCodexDesktopBackup, t]);

  const handleRestartCodexDesktop = useCallback(async () => {
    if (!eco?.openAIAccountsRestartCodexDesktop || desktopRestarting) return;
    setDesktopRestarting(true);
    try {
      const result = await eco.openAIAccountsRestartCodexDesktop();
      const id = ++desktopToastSeqRef.current;
      setDesktopToast({
        id,
        tone: "success",
        message: t(result.wasRunning
          ? "settings.openaiAccounts.codexDesktopRestartedToast"
          : "settings.openaiAccounts.codexDesktopLaunchedToast"),
      });
    } catch (error) {
      const id = ++desktopToastSeqRef.current;
      setDesktopToast({
        id,
        tone: "error",
        message: error instanceof Error ? error.message : String(error),
        showRestart: true,
      });
    } finally {
      setDesktopRestarting(false);
    }
  }, [desktopRestarting, eco, t]);

  useEffect(() => {
    if (!snapshot) return;
    setQuotaErrors((previous) => Object.fromEntries(Object.entries(previous).filter(([id, error]) => {
      const account = snapshot.find((entry) => entry.id === id);
      return account && (account.quota?.fetchedAt ?? 0) < error.attemptedAt;
    })));
  }, [snapshot]);

  const wakeDataLoadedRef = useRef(false);
  useEffect(() => {
    if (!eco || (!wakePanelOpen && !wakeDialogAccountId) || wakeDataLoadedRef.current) return;
    wakeDataLoadedRef.current = true;
    let cancelled = false;
    void eco.openAIAccountsGetWakeModel().then((modelId) => {
      if (cancelled) return;
      setWakeModel(modelId);
      setWakeModelReady(true);
    }).catch((error) => {
      wakeDataLoadedRef.current = false;
      if (!cancelled) setWakeModelError(error instanceof Error ? error.message : String(error));
    });
    if (eco.getCodexModelCatalog) {
      void eco.getCodexModelCatalog().then((snapshot) => {
        if (cancelled) return;
        setWakeModels(snapshot.models);
        setWakeModelsNeedsInitialFetch(snapshot.status.fetchedAt === undefined && snapshot.models.length === 0);
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [eco, wakePanelOpen, wakeDialogAccountId]);

  useEffect(() => {
    if (!eco?.refreshCodexModelCatalog || (!wakePanelOpen && !wakeDialogAccountId)) return;
    if (!wakeModelsNeedsInitialFetch || wakeModelsAutoFetchedRef.current) return;
    wakeModelsAutoFetchedRef.current = true;
    let cancelled = false;
    void eco.refreshCodexModelCatalog().then((snapshot) => {
      if (cancelled) return;
      setWakeModels(snapshot.models);
      setWakeModelsNeedsInitialFetch(false);
    }).catch((error) => {
      if (!cancelled) setWakeModelError(error instanceof Error ? error.message : String(error));
    });
    return () => { cancelled = true; };
  }, [eco, wakePanelOpen, wakeDialogAccountId, wakeModelsNeedsInitialFetch]);

  async function refreshAccountMetadata(accountId: string, kind: "subscription" | "resetCredits") {
    if (!eco) return;
    setMenuOpenId(null);
    const key = `${accountId}:${kind}`;
    setMetadataLoading((previous) => ({ ...previous, [key]: true }));
    try {
      await eco.openAIAccountsRefreshMetadata(accountId, kind);
      await refresh();
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    } finally {
      setMetadataLoading((previous) => {
        const next = { ...previous };
        delete next[key];
        return next;
      });
    }
  }

  async function handleWakeModelChange(modelId: string | null) {
    if (!eco || wakeModelSaving) return;
    setWakeModelSaving(true);
    setWakeModelError("");
    try {
      await eco.openAIAccountsSetWakeModel(modelId);
      setWakeModel(modelId);
    } catch (error) {
      setWakeModelError(error instanceof Error ? error.message : String(error));
    } finally {
      setWakeModelSaving(false);
    }
  }

  useEffect(() => {
    if (!eco) return undefined;
    const unsubOauth = eco.onCodexOauthLoginResult(async (result) => {
      if (result.accountId && !result.loginId) {
        setLoggingInId((current) => current === result.accountId ? null : current);
        if (!result.success) {
          setOperationError("");
          onError(result.message);
        }
      }
      await refresh();
    });
    return () => {
      if (typeof unsubOauth === "function") unsubOauth();
    };
  }, [eco, onError, refresh]);

  useEffect(() => {
    if (!menuOpenId) return;
    const close = () => setMenuOpenId(null);
    const onScroll = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) close();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (
        !menuRef.current?.contains(event.target as Node) &&
        !menuTriggerRef.current?.contains(event.target as Node)
      )
        close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        menuTriggerRef.current?.focus();
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const items = Array.from(
          menuRef.current?.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input[type='checkbox']:not(:disabled)",
          ) ?? [],
        );
        const index = items.indexOf(
          document.activeElement as HTMLElement,
        );
        items[
          (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
            items.length
        ]?.focus();
      }
      if (event.key === "Tab") close();
    };
    menuRef.current
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus();
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [menuOpenId]);

  useEffect(() => {
    if (!statusMenu) return;
    const close = () => setStatusMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      if (
        !statusMenuRef.current?.contains(event.target as Node) &&
        !statusTriggerRef.current?.contains(event.target as Node)
      ) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        statusTriggerRef.current?.focus();
      }
    };
    const onScroll = (event: Event) => {
      if (!statusMenuRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [statusMenu]);

  useEffect(() => {
    if (!accountActionsOpen) return;
    const close = () => setAccountActionsOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      if (!accountActionsRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        accountActionsTriggerRef.current?.focus();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const items = Array.from(
          accountActionsMenuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
        );
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        return;
      }
      if (event.key === "Tab") close();
    };
    accountActionsMenuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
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
  }, [accountActionsOpen]);

  useLayoutEffect(() => {
    if (!menuOpenId || !menuRef.current) return;
    const height = menuRef.current.getBoundingClientRect().height;
    setMenuPos((current) => {
      const top = Math.max(MENU_VIEWPORT_MARGIN, Math.min(current.top, window.innerHeight - height - MENU_VIEWPORT_MARGIN));
      return top === current.top ? current : { ...current, top };
    });
  }, [menuOpenId]);

  const refreshAccountQuota = useCallback(async (accountId: string) => {
    if (!eco) return;
    try {
      await eco.openAIAccountsQueryQuota(accountId);
      setQuotaErrors((previous) => {
        const next = { ...previous };
        delete next[accountId];
        return next;
      });
    } catch (error) {
      setQuotaErrors((previous) => ({ ...previous, [accountId]: { message: error instanceof Error ? error.message : String(error), attemptedAt: Date.now() } }));
    }
  }, [eco]);

  async function handleWake(accountId: string) {
    if (!eco || wakingRef.current) return;
    wakingRef.current = true;
    setBusy(true);
    setMenuOpenId(null);
    setWakeStatus((previous) => ({ ...previous, [accountId]: { phase: "waking", message: t("settings.openaiAccounts.waking") } }));
    try {
      const result = await eco.openAIAccountsWake(accountId);
      setWakeStatus((previous) => ({ ...previous, [accountId]: {
        phase: "done",
        message: result.quotaError
          ? t("settings.openaiAccounts.wokeQuotaFailed", { message: result.quotaError })
          : t("settings.openaiAccounts.woke"),
        reply: result.reply,
      } }));
      await refresh();
    } catch (error) {
      setWakeStatus((previous) => ({ ...previous, [accountId]: {
        phase: "error",
        message: t("settings.openaiAccounts.wakeFailed", { message: error instanceof Error ? error.message : String(error) }),
      } }));
    } finally {
      wakingRef.current = false;
      setBusy(false);
    }
  }

  const refreshQuotas = useCallback(async () => {
    if (!eco || accounts.length === 0 || quotaLoading || quotaLoadingId !== null) return;
    setQuotaLoading(true);
    try {
      await Promise.all(accounts.filter((account) => canUseOpenAIAccountCredentials(account)).map((account) => refreshAccountQuota(account.id)));
      await refresh();
    } finally {
      setQuotaLoading(false);
    }
  }, [accounts, eco, quotaLoading, quotaLoadingId, refreshAccountQuota, refresh]);

  const orderedAccounts = useMemo(
    () => sortOpenAIAccounts(accounts, accountOrder),
    [accounts, accountOrder],
  );
  const localAccounts = useMemo(
    () => accounts.filter((account) => !account.sharedSource),
    [accounts],
  );

  const orderedAccountsRef = useRef(orderedAccounts);
  orderedAccountsRef.current = orderedAccounts;

  const reorderAccount = useCallback((draggedId: string, targetId: string, position: "before" | "after") => {
    if (draggedId === targetId) return;
    const next = moveOpenAIAccount(orderedAccountsRef.current.map((account) => account.id), draggedId, targetId, position);
    try {
      window.localStorage.setItem(OPENAI_ACCOUNT_ORDER_STORAGE_KEY, JSON.stringify(next));
      setAccountOrder(next);
    } catch (error) {
      setOperationError(t("settings.openaiAccounts.orderSaveFailed", {
        message: error instanceof Error ? error.message : String(error),
      }));
    }
  }, [t]);

  const clearAccountDrag = useCallback(() => {
    setDraggedAccountId(null);
    setAccountDropTarget(null);
  }, []);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Filter after ordering so hidden accounts retain their saved positions.
  const filteredAccounts = useMemo(
    () => filterOpenAIAccounts(orderedAccounts, statusFilter, deferredSearchQuery),
    [orderedAccounts, deferredSearchQuery, statusFilter],
  );
  const loginCounts = useMemo(() => summarizeOpenAIAccountLogins(accounts), [accounts]);

  const filteredAccountsRef = useRef(filteredAccounts);
  filteredAccountsRef.current = filteredAccounts;
  const draggedAccountIdRef = useRef(draggedAccountId);
  draggedAccountIdRef.current = draggedAccountId;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const handleToggleStatusMenu = useCallback((accountId: string, kind: "web" | "codex", trigger: HTMLButtonElement) => {
    setStatusMenu((current) => {
      if (current?.accountId === accountId && current.kind === kind) return null;
      setMenuOpenId(null);
      statusTriggerRef.current = trigger;
      return { accountId, kind };
    });
  }, []);

  const handleCloseStatusMenu = useCallback(() => {
    setStatusMenu(null);
  }, []);

  const handleToggleActionMenu = useCallback((accountId: string, trigger: HTMLButtonElement) => {
    setMenuOpenId((current) => {
      if (current === accountId) return null;
      setStatusMenu(null);
      menuTriggerRef.current = trigger;
      const rect = trigger.getBoundingClientRect();
      const menuWidth = Math.min(
        CODEX_ACCOUNT_ACTION_MENU_WIDTH,
        window.innerWidth - MENU_VIEWPORT_MARGIN * 2,
      );
      setMenuPos({
        top: Math.max(MENU_VIEWPORT_MARGIN, rect.bottom + 4),
        left: Math.max(
          MENU_VIEWPORT_MARGIN,
          Math.min(
            rect.right - menuWidth,
            window.innerWidth - menuWidth - MENU_VIEWPORT_MARGIN,
          ),
        ),
      });
      return accountId;
    });
  }, []);

  const handleCardDragStart = useCallback((accountId: string, event: DragEvent<HTMLButtonElement>) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", accountId);
    const card = event.currentTarget.closest("article");
    if (card) event.dataTransfer.setDragImage(card, 24, 24);
    setMenuOpenId(null);
    setStatusMenu(null);
    setDraggedAccountId(accountId);
  }, []);

  const handleCardDragOver = useCallback((accountId: string, event: DragEvent<HTMLElement>) => {
    const draggedId = draggedAccountIdRef.current;
    if (!draggedId || busyRef.current || draggedId === accountId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    setAccountDropTarget((current) => current?.id === accountId && current.position === position
      ? current : { id: accountId, position });
  }, []);

  const handleCardDragLeave = useCallback((accountId: string, event: DragEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setAccountDropTarget((current) => current?.id === accountId ? null : current);
  }, []);

  const handleCardDrop = useCallback((accountId: string, event: DragEvent<HTMLElement>) => {
    const draggedId = draggedAccountIdRef.current;
    if (!draggedId || busyRef.current) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    reorderAccount(draggedId, accountId, event.clientY < rect.top + rect.height / 2 ? "before" : "after");
    clearAccountDrag();
  }, [clearAccountDrag, reorderAccount]);

  const handleCardKeyboardReorder = useCallback((accountId: string, accountIndex: number, event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const previous = event.key === "ArrowUp";
    const target = filteredAccountsRef.current[accountIndex + (previous ? -1 : 1)];
    if (target) reorderAccount(accountId, target.id, previous ? "before" : "after");
  }, [reorderAccount]);

  const handleExternalLogin = useCallback((accountId: string) => {
    setExternalLoginId(accountId);
  }, []);

  const handleShareAccount = useCallback((accountId: string) => {
    setSharingAccountId(accountId);
  }, []);

  const startCodexLogin = useCallback(async (accountId: string, engine: AccountWebBrowserEngine) => {
    if (!eco) throw new Error(t("assistant.missingAccount"));
    setLoggingInId(accountId);
    setOperationError("");
    try {
      const result = await eco.openAIAccountsStartLogin(accountId, "codex", engine);
      if (!result.success) throw new Error(result.message);
    } catch (error) {
      setLoggingInId(current => current === accountId ? null : current);
      await refreshCloakBrowserState();
      throw error;
    }
  }, [eco, t]);

  const handleLogin = useCallback(async (accountId: string, engine: AccountWebBrowserEngine) => {
    try {
      await startCodexLogin(accountId, engine);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  }, [onError, startCodexLogin]);

  const handleCreate = useCallback(async (saveOnly = false) => {
    const name = modalName.trim();
    if (!eco || !name) return;
    setBusy(true);
    setOperationError("");
    try {
      if (modalEditId) {
        // Edit mode: update existing account
        await eco.openAIAccountsUpdate({
          accountId: modalEditId,
          name,
          proxyMode: modalProxyMode,
          proxyUrl: modalProxyMode === "manual" ? modalProxy.trim() : "",
          email: modalEmail,
          password: modalPassword,
          pickupUrl: modalPickupUrl,
          twoFactorSecret: modalTwoFactorSecret,
        });
        if (!saveOnly && modalMode === "manual" && modalAuthJson.trim()) {
          const authResult = await eco.openAIAccountsSetAuthJson(
            modalEditId,
            modalAuthJson.trim(),
          );
          if (!authResult.success) throw new Error(authResult.message);
        }
      } else {
        // Create mode
        const account = await eco.openAIAccountsCreate({
          name,
          ...(!saveOnly && modalMode === "login" ? { initialBrowser: modalLoginEngine } : {}),
          proxyMode: modalProxyMode,
          ...(modalProxyMode === "manual" ? { proxyUrl: modalProxy.trim() } : {}),
          email: modalEmail,
          password: modalPassword,
          pickupUrl: modalPickupUrl,
          twoFactorSecret: modalTwoFactorSecret,
        });
        setModalEditId(account.id);
        if (!saveOnly && modalMode === "manual" && modalAuthJson.trim()) {
          const authResult = await eco.openAIAccountsSetAuthJson(account.id, modalAuthJson.trim());
          if (!authResult.success) throw new Error(authResult.message);
        } else if (!saveOnly && modalMode === "login") {
          if (modalLoginEngine === "cloakbrowser") await refreshCloakBrowserState();
          if (modalLoginEngine === "cloakbrowser" &&
            !isCloakBrowserReadyForAccount(cloakStatus, cloakPreferences, "codex", account.id)) {
            setCloakSetup({ account, openAfter: true, target: "codex" });
          } else {
            await handleLogin(account.id, modalLoginEngine);
          }
        } else if (!saveOnly && modalMode === "external") {
          setExternalLoginId(account.id);
        }
      }
      setModalOpen(false);
      setModalEditId(null);
      setModalName("");
      setModalProxyMode("system");
      setModalProxy("");
      setModalAuthJson("");
      setModalEmail("");
      setModalPassword("");
      setModalPickupUrl("");
      setModalTwoFactorSecret("");
      setModalMode("login");
      setModalLoginEngine("builtin");
      await refresh();
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [
    eco,
    modalName,
    modalProxyMode,
    modalProxy,
    modalEmail,
    modalPassword,
    modalPickupUrl,
    modalTwoFactorSecret,
    modalMode,
    modalLoginEngine,
    cloakStatus,
    cloakPreferences,
    handleLogin,
    modalAuthJson,
    modalEditId,
    refresh,
  ]);

  const handleDelete = useCallback(
    async (accountId: string) => {
      if (!eco) return;
      setBusy(true);
      try {
        await eco.openAIAccountsDelete(accountId);
        await refresh();
      } catch (error) {
        setOperationError(error instanceof Error ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    },
    [eco, refresh],
  );

  const handleOpenChatGPT = useCallback(async (accountId: string, engine?: AccountWebBrowserEngine) => {
    if (!eco) return;
    setBusy(true);
    setOperationError("");
    try {
      await eco.openAIAccountsOpenChatGPT(accountId, engine);
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [eco]);

  const handleConfigureCloak = useCallback((account: OpenAIAccount, openAfter: boolean, target: "web" | "codex" = "web") => {
    setCloakSetup({ account, openAfter, target });
  }, []);

  const handleOpenAssistant = useCallback(async (accountId: string, target: Exclude<OpenAIAccountAssistantTarget, "claude">) => {
    if (!eco) return;
    setBusy(true);
    setOperationError("");
    try {
      await eco.openAIAccountsOpenAssistant(accountId, target);
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [eco]);

  const handleManualAuth = useCallback(async () => {
    if (!eco || !manualAuthId || !manualAuthContent.trim()) return;
    setBusy(true);
    try {
      const result = await eco.openAIAccountsSetAuthJson(
        manualAuthId,
        manualAuthContent.trim(),
      );
      if (!result.success) throw new Error(result.message);
      setManualAuthId(null);
      setManualAuthContent("");
      await refresh();
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [eco, manualAuthId, manualAuthContent, refresh]);

  const openEdit = useCallback(async (accountId: string) => {
    if (!eco) return;
    setBusy(true);
    setOperationError("");
    try {
      const detail: OpenAIAccountDetails = await eco.openAIAccountsGetDetails(accountId);
      setModalEditId(detail.id);
      setModalName(detail.name);
      setModalProxyMode(detail.proxyMode);
      setModalProxy(detail.proxyUrl ?? "");
      setModalEmail(detail.email ?? "");
      setModalPassword(detail.password ?? "");
      setModalPickupUrl(detail.pickupUrl ?? "");
      setModalTwoFactorSecret(detail.twoFactorSecret ?? "");
      setModalAuthJson("");
      setModalMode("login");
      setModalOpen(true);
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [eco]);

  const handleImport = useCallback(async () => {
    if (!eco) return;
    setBusy(true);
    setImportMessage("");
    setOperationError("");
    try {
      const result = await eco.openAIAccountsImport(importText);
      setImportMessage(t("settings.openaiAccounts.importDone", { added: result.added, updated: result.updated }));
      setImportText("");
      await refresh();
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [eco, importText, refresh, t]);

  const defaultWakeModel = useMemo(
    () =>
      selectCheapestLatestWakeModel(
        wakeModels.map((model) => ({
          modelId: model.modelId,
          pricing: model.apiPricing?.shortContext ?? null,
        })),
      ),
    [wakeModels],
  );
  const wakeBatchAccounts = useMemo<WakeBatchAccountOption[]>(
    () =>
      localAccounts.map((account) => ({
        id: account.id,
        name: account.name,
        subtitle: account.email ?? account.quota?.planType,
        searchText: `${account.name} ${account.email ?? ""}`,
        ready: canUseOpenAIAccountCredentials(account),
      })),
    [localAccounts],
  );
  const wakeBatchApi = useMemo<WakeBatchApi | null>(
    () =>
      eco
        ? {
            list: () => eco.openAIAccountsWakeBatchesList(),
            save: (input) => eco.openAIAccountsWakeBatchesSave(input),
            remove: (id, expectedRevision) =>
              eco.openAIAccountsWakeBatchesRemove(id, expectedRevision),
            run: (id, retry) => eco.openAIAccountsWakeBatchesRun(id, retry),
          }
        : null,
    [eco],
  );
  const handleWakeBatchSettled = useCallback(() => {
    void refresh();
  }, [refresh]);
  const wakeAccount = accounts.find((account) => account.id === wakeDialogAccountId);
  const currentWakeStatus = wakeDialogAccountId ? wakeStatus[wakeDialogAccountId] : undefined;
  return (
    <section className="codex-accounts-panel providers-list-section">
      <div className="codex-accounts-hero">
        <div className="codex-accounts-heading">
          <h2>{t("settings.models.tab.openaiAccounts")}</h2>
        </div>
        <div className="codex-account-header-actions">
          <button
            type="button"
            className="settings-primary-button"
            disabled={busy}
            onClick={() => {
              setModalEditId(null);
              setModalName(t("settings.openaiAccounts.defaultAccountName", { index: accounts.length + 1 }));
              setModalProxyMode("system");
              setModalProxy("");
              setModalAuthJson("");
              setModalEmail("");
              setModalPassword("");
              setModalPickupUrl("");
              setModalTwoFactorSecret("");
              setModalMode("login");
              setModalOpen(true);
            }}
          >
            <Plus size={15} />
            {t("settings.openaiAccounts.addAccount")}
          </button>
          <div className="codex-account-actions-menu-wrap" ref={accountActionsRef}>
            <button
              ref={accountActionsTriggerRef}
              type="button"
              className="codex-action-secondary codex-account-actions-trigger"
              aria-haspopup="menu"
              aria-expanded={accountActionsOpen}
              onClick={() => setAccountActionsOpen((open) => !open)}
            >
              <MoreHorizontal size={15} />
              {t("settings.openaiAccounts.moreActions")}
              <ChevronDown size={13} aria-hidden="true" />
            </button>
            {accountActionsOpen ? (
              <div
                ref={accountActionsMenuRef}
                className="codex-account-actions-menu"
                role="menu"
                aria-label={t("settings.openaiAccounts.moreActions")}
              >
                <button
                  type="button"
                  className="codex-account-actions-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setAccountActionsOpen(false);
                    setWakePanelOpen(true);
                  }}
                >
                  <Zap size={14} />
                  {t("wakeBatch.title")}
                </button>
                <button
                  type="button"
                  className="codex-account-actions-menu-item"
                  role="menuitem"
                  disabled={quotaLoading || quotaLoadingId !== null || !accounts.some((account) => canUseOpenAIAccountCredentials(account))}
                  onClick={() => {
                    setAccountActionsOpen(false);
                    void refreshQuotas();
                  }}
                >
                  <RefreshCw size={14} className={quotaLoading ? "mcp-spin" : undefined} />
                  {quotaLoading
                    ? t("settings.openaiAccounts.refreshing")
                    : t("settings.openaiAccounts.refreshQuota")}
                </button>
                <button
                  type="button"
                  className="codex-account-actions-menu-item"
                  role="menuitem"
                  disabled={busy}
                  onClick={() => {
                    setAccountActionsOpen(false);
                    setImportMessage("");
                    setImportOpen(true);
                  }}
                >
                  <FileUp size={14} />
                  {t("settings.openaiAccounts.bulkImport")}
                </button>
                <button
                  type="button"
                  className="codex-account-actions-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setAccountActionsOpen(false);
                    accountActionsTriggerRef.current?.focus();
                    setSharingAccountId(null);
                  }}
                >
                  <Monitor size={14} />
                  {t("codexShare.open")}
                </button>
              </div>
            ) : null}
          </div>
          {wakePanelOpen && wakeBatchApi ? (
            <AccountWakeBatchesPanel
              eyebrow="CHATGPT ACCOUNTS"
              defaultSubtitle="ChatGPT"
              accounts={wakeBatchAccounts}
              model={wakeModel}
              defaultModelId={defaultWakeModel}
              models={wakeModels}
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
        </div>
      </div>

      {loadError && snapshot !== undefined ? <div className="codex-account-sync-error" role="alert">
        {t("settings.openaiAccounts.loadFailed", { message: loadError })}
        <button type="button" className="chatgpt-inline-link" onClick={() => void refresh()}>{t("common.retry")}</button>
      </div> : null}
      {operationError ? <div className="codex-account-sync-error">{operationError}</div> : null}
      {snapshot !== undefined && eco?.openAIAccountsSetCodexDesktopAccount ? (
        <div className="codex-desktop-sync-bar">
          <div className="codex-desktop-sync-meta">
            <div className="codex-desktop-sync-title">
              <Monitor size={14} aria-hidden="true" />
              <span>{t("settings.openaiAccounts.codexDesktopTitle")}</span>
            </div>
            <p className="codex-desktop-sync-hint">
              {t("settings.openaiAccounts.codexDesktopHint")}
            </p>
            {desktopSyncState?.backup ? (
              <p className="codex-desktop-sync-hint">
                {t("settings.openaiAccounts.codexDesktopBackupNote", {
                  label: desktopSyncState.backup.email
                    ?? (desktopSyncState.backup.authMode === "apikey" ? "API Key" : t("settings.openaiAccounts.codexDesktopBackupFallbackLabel")),
                })}
              </p>
            ) : null}
            {desktopSyncState?.externalChange ? (
              <div className="codex-desktop-external-alert" role="alert">
                <p className="codex-desktop-sync-warning">
                  {desktopSyncState.externalChange.kind === "deleted"
                    ? t("settings.openaiAccounts.codexDesktopExternalDeleted")
                    : (desktopSyncState.externalChange.email || desktopSyncState.externalChange.authMode === "apikey")
                      ? t("settings.openaiAccounts.codexDesktopExternalModifiedNamed", {
                          label: desktopSyncState.externalChange.email ?? "API Key",
                        })
                      : t("settings.openaiAccounts.codexDesktopExternalModified")}
                </p>
                <div className="codex-desktop-external-actions">
                  <button
                    type="button"
                    className="codex-action-secondary codex-desktop-inline-action"
                    disabled={desktopSyncLoading || desktopRestarting}
                    onClick={() => void handleKeepExternalCodexDesktop()}
                  >
                    {t(desktopSyncState.externalChange.kind === "deleted"
                      ? "settings.openaiAccounts.codexDesktopStopManaging"
                      : "settings.openaiAccounts.codexDesktopKeepExternal")}
                  </button>
                  {desktopSyncState.accountId ? (
                    <button
                      type="button"
                      className="codex-action-secondary codex-desktop-inline-action"
                      disabled={desktopSyncLoading || desktopRestarting}
                      onClick={() => void handleDesktopAccountChange(desktopSyncState.accountId!, true)}
                    >
                      {t("settings.openaiAccounts.codexDesktopResyncAccount")}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
            {desktopSyncState?.credentialsStoreWarning ? (
              <p className="codex-desktop-sync-warning" role="status">
                {desktopSyncState.credentialsStoreWarning}
              </p>
            ) : null}
            {desktopSyncState?.lastSyncError && !desktopSyncState.externalChange ? (
              <p className="codex-desktop-sync-error" role="alert">
                {t("settings.openaiAccounts.codexDesktopSyncFailed", { message: desktopSyncState.lastSyncError })}
              </p>
            ) : null}
          </div>
          <div className="codex-desktop-sync-controls">
            <CustomSelect
              className="codex-desktop-sync-select"
              aria-label={t("settings.openaiAccounts.codexDesktopSelectAria")}
              value={desktopSyncState?.accountId ?? ""}
              disabled={busy || desktopSyncLoading || desktopRestarting}
              onValueChange={(value) => void handleDesktopAccountChange(value)}
              menuMinWidth={240}
            >
              <option value="">
                {desktopSyncState?.accountId && desktopSyncState.backup
                  ? t("settings.openaiAccounts.codexDesktopRestoreOption", {
                      label: desktopSyncState.backup.email
                        ?? (desktopSyncState.backup.authMode === "apikey" ? "API Key" : t("settings.openaiAccounts.codexDesktopBackupFallbackLabel")),
                    })
                  : t("settings.openaiAccounts.codexDesktopUnbound")}
              </option>
              {localAccounts.map((account) => {
                const eligible = canUseOpenAIAccountCredentials(account);
                const baseLabel = account.email ? `${account.name} (${account.email})` : account.name;
                const statusLabel = account.authState === "reauthorization_required"
                  ? t("settings.openaiAccounts.codexDesktopStatusReauth")
                  : account.authState === "expired"
                    ? t("settings.openaiAccounts.codexDesktopStatusExpired")
                    : t("settings.openaiAccounts.codexDesktopStatusMissing");
                return (
                  <option key={account.id} value={account.id} disabled={!eligible}>
                    {eligible
                      ? baseLabel
                      : t("settings.openaiAccounts.codexDesktopOptionUnavailable", { label: baseLabel, status: statusLabel })}
                  </option>
                );
              })}
            </CustomSelect>
            {!desktopSyncState?.accountId && desktopSyncState?.backup ? (
              <button
                type="button"
                className="codex-action-secondary codex-desktop-restart-inline"
                disabled={desktopSyncLoading || desktopRestarting}
                onClick={() => void handleRestoreCodexDesktopBackup()}
              >
                {desktopSyncLoading ? <Loader2 size={13} className="mcp-spin" /> : <RotateCcw size={13} />}
                {t("settings.openaiAccounts.codexDesktopRestoreButton")}
              </button>
            ) : null}
            {desktopSyncState?.accountId ? (
              <button
                type="button"
                className="codex-action-secondary codex-desktop-restart-inline"
                disabled={desktopSyncLoading || desktopRestarting}
                onClick={() => void handleRestartCodexDesktop()}
              >
                {desktopRestarting ? <Loader2 size={13} className="mcp-spin" /> : <RotateCw size={13} />}
                {t(desktopRestarting
                  ? "settings.openaiAccounts.codexDesktopRestarting"
                  : "settings.openaiAccounts.codexDesktopRestartButton")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {snapshot !== undefined ? (
        <>
          <div className="codex-accounts-toolbar account-login-summary">
            <span>{t("settings.openaiAccounts.accountCount", { count: loginCounts.all })}</span>
            <span>{t("settings.openaiAccounts.webSignedInCount", { total: loginCounts.webIn })}</span>
            <span>{t("settings.openaiAccounts.cliSignedInCount", { total: loginCounts.cliIn })}</span>
          </div>

          <AccountListFilterControls
            value={statusFilter}
            options={ACCOUNT_LOGIN_FILTERS.map(({ value, labelKey }) => ({ value, label: t(labelKey), count: loginCounts[value] }))}
            onChange={setStatusFilter}
            search={searchQuery}
            onSearchChange={setSearchQuery}
          />
        </>
      ) : null}

      {snapshot === undefined ? loadError ? (
        <div className="codex-empty-state" role="alert">
          <strong>{t("settings.openaiAccounts.listLoadFailed")}</strong>
          <p>{loadError}</p>
          <button type="button" className="settings-primary-button" onClick={() => void refresh()}>{t("common.retry")}</button>
        </div>
      ) : (
        <div className="codex-empty-state" role="status" aria-busy="true">{t("common.loading")}</div>
      ) : filteredAccounts.length === 0 ? (
        <div className="codex-empty-state">
          {searchQuery || accounts.length > 0 ? (
            <>
              <Search size={24} />
              <strong>{searchQuery ? t("settings.openaiAccounts.noMatch") : t("settings.openaiAccounts.filterEmpty")}</strong>
            </>
          ) : (
            <>
              <UserRound size={24} />
              <strong>{t("settings.openaiAccounts.noAccounts")}</strong>
              <p>{t("settings.openaiAccounts.noAccountsHint")}</p>
              <button
                type="button"
                className="settings-primary-button"
                disabled={busy}
                onClick={() => {
                  setModalEditId(null);
                  setModalName(t("settings.openaiAccounts.defaultAccountName", { index: 1 }));
                  setModalProxy("");
                  setModalAuthJson("");
                  setModalEmail("");
                  setModalPassword("");
                  setModalPickupUrl("");
                  setModalTwoFactorSecret("");
                  setModalMode("login");
                  setModalOpen(true);
                }}
              >
                <Plus size={15} />
                {t("settings.openaiAccounts.addAccount")}
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="codex-account-list">
          {filteredAccounts.map((account, accountIndex) => {
            const isQuotaLoading = (quotaLoading && canUseOpenAIAccountCredentials(account)) || quotaLoadingId === account.id;
            return (
              <OpenAIAccountCard
                key={account.id}
                account={account}
                accountIndex={accountIndex}
                locale={locale}
                busy={busy}
                isDragging={draggedAccountId === account.id}
                dropPosition={accountDropTarget?.id === account.id ? accountDropTarget.position : null}
                openStatusMenuKind={statusMenu?.accountId === account.id ? statusMenu.kind : null}
                isActionMenuOpen={menuOpenId === account.id}
                isLoggingIn={loggingInId === account.id}
                anyLoggingIn={loggingInId !== null}
                isQuotaLoading={isQuotaLoading}
                quotaError={account.quotaRefresh?.error ?? quotaErrors[account.id]?.message}
                statusMenuRef={statusMenuRef}
                onToggleStatusMenu={handleToggleStatusMenu}
                onCloseStatusMenu={handleCloseStatusMenu}
                onToggleActionMenu={handleToggleActionMenu}
                onOpenChatGPT={handleOpenChatGPT}
                onConfigureCloak={handleConfigureCloak}
                onOpenAssistant={handleOpenAssistant}
                onLogin={handleLogin}
                onExternalLogin={handleExternalLogin}
                onOpenTerminal={eco?.platform === "darwin" || eco?.platform === "linux" ? setTerminalAccount : undefined}
                onShare={handleShareAccount}
                onOpenEdit={openEdit}
                onDragStart={handleCardDragStart}
                onDragOver={handleCardDragOver}
                onDragLeave={handleCardDragLeave}
                onDrop={handleCardDrop}
                onDragEnd={clearAccountDrag}
                onKeyboardReorder={handleCardKeyboardReorder}
              />
            );
          })}
        </div>
      )}

      {(() => {
        const menuAccount = menuOpenId ? accounts.find((candidate) => candidate.id === menuOpenId) : undefined;
        if (!menuAccount || menuAccount.sharedSource) return null;
        return createPortal(
          <div
            ref={menuRef}
            className="account-action-menu codex-account-action-menu"
            role="menu"
            aria-label={t("settings.openaiAccounts.accountActionsAria")}
            style={{
              position: "fixed",
              top: menuPos.top,
              left: menuPos.left,
            }}
          >
            <button
              type="button"
              role="menuitem"
              className="account-action-item"
              onClick={() => {
                setMenuOpenId(null);
                void openEdit(menuAccount.id);
              }}
              disabled={busy}
            >
              <Pencil size={14} />
              {t("common.edit")}
            </button>
            <button
              type="button"
              role="menuitem"
              className="account-action-item"
              disabled={busy || loggingInId === menuAccount.id}
              onClick={() => {
                setMenuOpenId(null);
                setClearBrowserAccount(menuAccount);
              }}
            >
              <Eraser size={14} />
              {t("settings.openaiAccounts.clearBrowserCache")}
            </button>
            <button
              type="button"
              role="menuitem"
              className="account-action-item"
              onClick={async () => {
                setMenuOpenId(null);
                if (!eco) return;
                setQuotaLoadingId(menuAccount.id);
                try {
                  await refreshAccountQuota(menuAccount.id);
                  await refresh();
                } finally {
                  setQuotaLoadingId(null);
                }
              }}
              disabled={
                !canUseOpenAIAccountCredentials(menuAccount) || quotaLoading || quotaLoadingId !== null
              }
            >
              <RefreshCw size={14} />
              {t("settings.openaiAccounts.refreshQuota")}
            </button>
            {(["resetCredits", "subscription"] as const).map((kind) => {
              const loading = metadataLoading[`${menuAccount.id}:${kind}`];
              return (
                <button
                  key={kind}
                  type="button"
                  role="menuitem"
                  className="account-action-item"
                  onClick={() => void refreshAccountMetadata(menuAccount.id, kind)}
                  disabled={loading || !canUseOpenAIAccountCredentials(menuAccount)}
                >
                  {loading ? <Loader2 size={14} className="mcp-spin" /> : <RefreshCw size={14} />}
                  {t(kind === "resetCredits" ? "settings.openaiAccounts.refreshResetCredits" : "settings.openaiAccounts.refreshSubscription")}
                </button>
              );
            })}
            <button
              type="button"
              role="menuitem"
              className="account-action-item"
              disabled={busy || !canUseOpenAIAccountCredentials(menuAccount) || loggingInId !== null}
              title={t("settings.openaiAccounts.wakeHint")}
              onClick={() => {
                menuTriggerRef.current?.focus();
                setMenuOpenId(null);
                setWakeStatus((previous) => {
                  const next = { ...previous };
                  delete next[menuAccount.id];
                  return next;
                });
                setWakeDialogAccountId(menuAccount.id);
              }}
            >
              <Zap size={14} />
              {t("settings.openaiAccounts.wake")}
            </button>
            <button
              type="button"
              role="menuitem"
              className="account-action-item danger"
              onClick={() => {
                setMenuOpenId(null);
                void handleDelete(menuAccount.id);
              }}
              disabled={busy}
            >
              <Trash2 size={14} />
              {t("common.delete")}
            </button>
          </div>,
          document.body,
        );
      })()}

      {sharingAccountId !== undefined ? <CodexAccountSharingDialog accounts={accounts} initialAccountId={sharingAccountId}
        onClose={() => setSharingAccountId(undefined)} onOpenConnection={onOpenConnection} /> : null}
      {desktopToast ? createPortal(
        <div
          className={`codex-desktop-toast is-${desktopToast.tone}`}
          role={desktopToast.tone === "error" ? "alert" : "status"}
          aria-live={desktopToast.tone === "error" ? "assertive" : "polite"}
          onMouseEnter={() => setDesktopToastPaused(true)}
          onMouseLeave={() => setDesktopToastPaused(false)}
        >
          <div className="codex-desktop-toast-body">
            <span className="codex-desktop-toast-message">{desktopToast.message}</span>
            {desktopToast.detail ? (
              <span className="codex-desktop-toast-detail">{desktopToast.detail}</span>
            ) : null}
          </div>
          <div className="codex-desktop-toast-actions">
            {desktopToast.showRestart ? (
              <button
                type="button"
                className="codex-desktop-toast-restart"
                disabled={desktopRestarting}
                onClick={() => void handleRestartCodexDesktop()}
              >
                {desktopRestarting ? <Loader2 size={13} className="mcp-spin" /> : <RotateCw size={13} />}
                {t(desktopRestarting
                  ? "settings.openaiAccounts.codexDesktopRestarting"
                  : "settings.openaiAccounts.codexDesktopRestartButton")}
              </button>
            ) : null}
            <button
              type="button"
              className="codex-desktop-toast-close"
              aria-label={t("common.close")}
              onClick={() => setDesktopToast(null)}
            >
              <X size={14} />
            </button>
          </div>
        </div>,
        document.body,
      ) : null}
      {clearBrowserAccount && <ClearAccountBrowserCacheDialog provider="codex" account={clearBrowserAccount}
        onClose={() => setClearBrowserAccount(undefined)} />}
      {cloakSetup && (
        <CloakBrowserSetupDialog
          provider="codex"
          account={cloakSetup.account}
          onClose={() => setCloakSetup(undefined)}
          onReadyToOpen={
            cloakSetup.openAfter ? () => cloakSetup.target === "codex"
              ? startCodexLogin(cloakSetup.account.id, "cloakbrowser")
              : handleOpenChatGPT(cloakSetup.account.id, "cloakbrowser") : undefined
          }
        />
      )}
      {terminalAccount ? (
        <AccountTerminalDialog
          provider="codex"
          account={terminalAccount}
          projects={projects}
          currentProjectPath={currentProjectPath}
          onClose={() => setTerminalAccount(undefined)}
        />
      ) : null}
      {externalLoginId ? <CodexExternalLoginDialog accountId={externalLoginId} onClose={() => setExternalLoginId(null)} /> : null}

      {/* Manual auth inline editor */}
      {manualAuthId && (
        <div className="manual-auth-panel">
          <div className="manual-auth-header">
            <span>{t("settings.openaiAccounts.manualAuth")}</span>
            <button type="button" onClick={() => setManualAuthId(null)}>
              <X size={14} />
            </button>
          </div>
          <textarea
            className="mcp-field-input mcp-field-textarea"
            value={manualAuthContent}
            placeholder='{"auth_mode":"chatgpt","tokens":{"access_token":"..."}}'
            onChange={(e) => setManualAuthContent(e.target.value)}
            disabled={busy}
            rows={4}
          />
          <div className="manual-auth-actions">
            <button
              type="button"
              className="mcp-save-button"
              onClick={() => void handleManualAuth()}
              disabled={busy || !manualAuthContent.trim()}
            >
              {t("common.save")}
            </button>
          </div>
        </div>
      )}

      <AccountWakeDialog
        open={Boolean(wakeDialogAccountId)}
        accountName={wakeAccount?.name ?? ""}
        canWake={Boolean(wakeAccount && canUseOpenAIAccountCredentials(wakeAccount))}
        busy={busy}
        wakeModel={wakeModel}
        wakeModelReady={wakeModelReady}
        wakeModelSaving={wakeModelSaving}
        wakeModelError={wakeModelError}
        wakeModels={wakeModels}
        defaultWakeModel={defaultWakeModel}
        status={currentWakeStatus}
        onModelChange={handleWakeModelChange}
        onWake={() => {
          if (wakeDialogAccountId) return handleWake(wakeDialogAccountId);
        }}
        onClose={() => setWakeDialogAccountId(null)}
      />

      {importOpen ? (
        <div className="settings-modal-backdrop">
          <button type="button" className="settings-modal-backdrop-close" aria-label={t("common.close")} disabled={busy} onClick={() => setImportOpen(false)} tabIndex={-1} />
          <div className="settings-modal settings-modal-provider-editor codex-import-modal" role="dialog" aria-modal="true" aria-labelledby="openai-account-import-title">
            <header className="settings-modal-header">
              <h2 className="settings-modal-title" id="openai-account-import-title">{t("settings.openaiAccounts.bulkImportTitle")}</h2>
              <button type="button" className="mcp-icon-button" aria-label={t("common.close")} disabled={busy} onClick={() => setImportOpen(false)}><X size={18} /></button>
            </header>
            <div className="settings-modal-body">
              <div className="codex-import-intro"><div className="codex-import-icon"><FileUp size={22} /></div><div><strong>{t("settings.openaiAccounts.bulkImportIntro")}</strong><p>{t("settings.openaiAccounts.bulkImportIntroHint")}</p></div></div>
              <div className="codex-import-format">
                <span>{t("settings.openaiAccounts.emailField")}</span><i>----</i>
                <span>{t("settings.openaiAccounts.passwordField")}</span><i>----</i>
                <span>{t("settings.openaiAccounts.pickupAddressField")}</span><i>----</i>
                <span>{t("settings.openaiAccounts.twoFactorField")}</span>
              </div>
              <textarea
                className="mcp-field-input mcp-field-textarea codex-import-textarea"
                value={importText}
                onChange={(event) => setImportText(event.target.value)}
                placeholder={'name@example.com----password----https://example.com/pickup?id=123----JBSWY3DPEHPK3PXP'}
                rows={8}
                disabled={busy}
              />
              <div className="codex-import-help">
                <span>{t("settings.openaiAccounts.bulkImportHelp")}</span>
                <span>{t("settings.openaiAccounts.bulkImportPendingLines", { count: importText.split(/\r?\n/u).filter((line) => line.trim()).length })}</span>
              </div>
              {importMessage ? <div className="openai-import-result">{importMessage}</div> : null}
            </div>
            <footer className="settings-modal-footer">
              <button type="button" className="settings-modal-cancel" disabled={busy} onClick={() => setImportOpen(false)}>{t("common.close")}</button>
              <div className="settings-modal-footer-actions">
                <button type="button" className="plan-button primary" disabled={busy || !importText.trim()} onClick={() => void handleImport()}>
                  {busy ? t("settings.openaiAccounts.validating") : t("settings.openaiAccounts.validateAndImport")}
                </button>
              </div>
            </footer>
          </div>
        </div>
      ) : null}

      {modalOpen && (
        <LoginAccountEditor
          editing={Boolean(modalEditId)}
          name={modalName}
          onNameChange={setModalName}
          mode={modalProxyMode}
          proxyUrl={modalProxy}
          onModeChange={setModalProxyMode}
          onProxyUrlChange={setModalProxy}
          busy={busy}
          error={operationError}
          onClose={() => setModalOpen(false)}
          profileFields={
            <LoginAccountProfileFields
              email={modalEmail}
              pickupUrl={modalPickupUrl}
              secrets={{ password: modalPassword, twoFactorSecret: modalTwoFactorSecret, instanceKey: modalEditId ?? "new",
                onPasswordChange: setModalPassword, onTwoFactorSecretChange: setModalTwoFactorSecret }}
              onEmailChange={setModalEmail}
              onPickupUrlChange={setModalPickupUrl}
            />
          }
          actions={
            <>
              <button
                type="button"
                className="settings-modal-cancel"
                onClick={() => void handleCreate(true)}
                disabled={busy || !modalName.trim() || (modalProxyMode === "manual" && !modalProxy.trim())}
              >
                {busy ? t("settings.openaiAccounts.saving") : t("settings.openaiAccounts.saveProfileOnly")}
              </button>
              {!modalEditId ? (
                <button
                  type="button"
                  className="plan-button primary"
                  onClick={() => void handleCreate(false)}
                  disabled={
                    busy ||
                    !modalName.trim() ||
                    (modalProxyMode === "manual" && !modalProxy.trim()) ||
                    (modalMode === "manual" && !modalAuthJson.trim())
                  }
                >
                  {busy ? <Loader2 size={14} className="mcp-spin" /> : null}
                  {modalMode === "external" ? t("settings.openaiAccounts.externalCreate") : modalMode === "login"
                    ? modalEditId
                      ? t("common.save")
                      : t("settings.openaiAccounts.createAndLogin")
                      : t("settings.openaiAccounts.createWithAuth")}
                </button>
              ) : modalMode === "manual" && modalAuthJson.trim() ? (
                <button type="button" className="plan-button primary" onClick={() => void handleCreate(false)} disabled={busy}>
                  {busy ? t("settings.openaiAccounts.saving") : t("settings.openaiAccounts.saveAccountAndAuth")}
                </button>
              ) : null}
            </>
          }
        >
          {/* Mode toggle */}
          <div className="modal-mode-toggle">
            <button
              type="button"
              className={
                modalMode === "login"
                  ? "modal-mode-btn active"
                  : "modal-mode-btn"
              }
              onClick={() => setModalMode("login")}
            >
              <LogIn size={14} />
              {t("settings.openaiAccounts.loginMode")}
            </button>
            <button type="button" className={modalMode === "external" ? "modal-mode-btn active" : "modal-mode-btn"} onClick={() => setModalMode("external")}>
              <Globe2 size={14} />
              {t("settings.openaiAccounts.externalLogin")}
            </button>
            <button
              type="button"
              className={
                modalMode === "manual"
                  ? "modal-mode-btn active"
                  : "modal-mode-btn"
              }
              onClick={() => setModalMode("manual")}
            >
              <FileUp size={14} />
              {t("settings.openaiAccounts.manualMode")}
            </button>
          </div>

          {!modalEditId && modalMode === "login" ? (
            <label className="mcp-field">
              <span className="mcp-field-label">{t("settings.chatgptAccounts.authorizationBrowser")}</span>
              <CustomSelect className="mcp-field-input" value={modalLoginEngine} disabled={busy} onChange={event => {
                if (isAccountWebBrowserEngine(event.target.value)) setModalLoginEngine(event.target.value);
              }}>
                <option value="builtin">{t("settings.chatgptAccounts.builtinBrowser")}</option>
                <option value="cloakbrowser">CloakBrowser</option>
              </CustomSelect>
            </label>
          ) : null}

          {modalMode === "manual" && (
            <label className="mcp-field">
              <span className="mcp-field-label">auth.json</span>
              <textarea
                className="mcp-field-input mcp-field-textarea"
                value={modalAuthJson}
                placeholder='{"auth_mode":"chatgpt","tokens":{"access_token":"..."}}'
                onChange={(e) => setModalAuthJson(e.target.value)}
                rows={5}
              />
            </label>
          )}
        </LoginAccountEditor>
      )}
    </section>
  );
}
