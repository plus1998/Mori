import type { AccountWakeResult } from "./account-wake-batch";

export interface OpenAIAccountProfile {
  email?: string;
  password?: string;
  pickupUrl?: string;
  twoFactorSecret?: string;
}

export type OpenAIAccountProxyMode = "system" | "direct" | "manual";

export interface OpenAIAccountCreateInput extends OpenAIAccountProfile {
  initialBrowser?: import("./cloakbrowser").AccountWebBrowserEngine;
  name: string;
  proxyMode?: OpenAIAccountProxyMode;
  proxyUrl?: string;
}

export interface OpenAIAccountUpdateInput extends OpenAIAccountProfile {
  accountId: string;
  name: string;
  proxyMode?: OpenAIAccountProxyMode;
  proxyUrl?: string;
}

export interface OpenAIAccountProxyConfig {
  mode: OpenAIAccountProxyMode;
  proxyUrl?: string;
}

export interface OpenAIAccountQuotaWindow {
  usedPercent: number;
  limitWindowSeconds: number;
  resetAfterSeconds: number;
  resetAt: number;
}

export interface OpenAIAccountResetCredit {
  id: string;
  /** Unix seconds; null explicitly means this credit does not expire. */
  expiresAt: number | null;
}

export interface OpenAIAccountResetCredits {
  availableCount: number;
  credits: OpenAIAccountResetCredit[];
}

export interface OpenAIAccountQuota {
  planType: string;
  email: string;
  rateLimit: {
    allowed: boolean;
    limitReached: boolean;
    primaryWindow: OpenAIAccountQuotaWindow | null;
    secondaryWindow: OpenAIAccountQuotaWindow | null;
  };
  /** Legacy cached quota snapshots can include reset-credit data. */
  resetCreditsAvailable?: number;
  resetCredits?: OpenAIAccountResetCredit[] | null;
  /** Time of the last successful quota query or native quota update, in Unix milliseconds. */
  fetchedAt: number;
}

/** Last query outcome, separate from the last successful quota snapshot. */
export interface OpenAIAccountQuotaRefreshState {
  attemptedAt: number;
  retryAt?: number;
  error?: string;
  authRequired?: boolean;
}

export type CodexQuotaResetOutcome = "reset" | "alreadyRedeemed" | "nothingToReset" | "noCredit";

export type OpenAIAccountWakeResult = AccountWakeResult;

/** The image_gen balance queried by chatgpt2api, not a verified Codex-only balance. */
export interface OpenAIAccountImageQuota {
  source: "chatgpt_image_gen";
  status: "available" | "error";
  fetchedAt: number;
  remaining?: number;
  resetAt?: string;
  error?: string;
}

export type OpenAIAccountSubscription =
  | { status: "available"; activeUntil: string; willRenew?: boolean }
  | { status: "unavailable" }
  | { status: "error"; httpStatus?: number };

export type OpenAIAccountAuthState =
  | "missing"
  | "configured"
  | "expired"
  | "refreshable"
  | "refreshing"
  | "reauthorization_required";

/** Local eligibility to attempt use; refreshable credentials are not yet verified. */
export function canUseOpenAIAccountCredentials(account: {
  isLoggedIn: boolean;
  authState?: OpenAIAccountAuthState;
}): boolean {
  return (
    account.authState === "refreshable" ||
    account.authState === "refreshing" ||
    (account.isLoggedIn && (account.authState === undefined || account.authState === "configured"))
  );
}

/** Web authorization is independent of Codex OAuth. */
export interface OpenAIAccountWebAuth {
  accessToken: string;
  accountId: string;
  email?: string;
  expiresAt: number;
  /** Browser engine that owns the ChatGPT Web session cookies for this token. */
  engine?: import("./cloakbrowser").AccountWebBrowserEngine;
}

export function canUseOpenAIAccountWebCredentials(account: {
  webAuthState?: "missing" | "configured" | "refreshable" | "reauthorization_required";
}): boolean {
  return account.webAuthState === "configured" || account.webAuthState === "refreshable";
}

export interface OpenAIAccount {
  subscription?: OpenAIAccountSubscription;
  resetCredits?: OpenAIAccountResetCredits;
  sharedSource?: import("./codex-account-sharing").SharedCodexAccountSource;
  sharedWithDeviceCount?: number;
  webAuthState?: "missing" | "configured" | "refreshable" | "reauthorization_required";
  webAuthError?: string;
  webAuthEngine?: import("./cloakbrowser").AccountWebBrowserEngine;
  imageGenerationEnabled?: boolean;
  imageQuota?: OpenAIAccountImageQuota;
  id: string;
  name: string;
  email?: string;
  proxyMode: OpenAIAccountProxyMode;
  proxyUrl?: string;
  /** Whether this account has usable, non-expired Codex credentials. */
  isLoggedIn: boolean;
  authState: OpenAIAccountAuthState;
  lastLogin?: string;
  createdAt: string;
  /** The list API exposes profile presence, not the profile secrets themselves. */
  hasProfileData: boolean;
  profileFields?: { email: boolean; password: boolean; pickupUrl: boolean; twoFactorSecret: boolean };
  quota?: OpenAIAccountQuota;
  quotaRefresh?: OpenAIAccountQuotaRefreshState;
}

export const openAIAccountAssistantTargets = ["web", "codex", "claude", "antigravity"] as const;
export type OpenAIAccountAssistantTarget = typeof openAIAccountAssistantTargets[number];

export function isOpenAIAccountAssistantTarget(value: unknown): value is OpenAIAccountAssistantTarget {
  return openAIAccountAssistantTargets.some(target => target === value);
}

export const openAIAccountAssistantTitleKeys = {
  web: "assistant.webWindowTitle",
  codex: "assistant.codexWindowTitle",
  claude: "settings.claudeLogin.assistantTitle",
  antigravity: "assistant.antigravityWindowTitle",
} as const;

export interface OpenAIAccountAssistantState {
  target: OpenAIAccountAssistantTarget;
  provider?: "claude" | "antigravity";
  copyOnly?: boolean;
  accountId: string;
  name: string;
  email?: string;
  hasPassword: boolean;
  hasPickupUrl: boolean;
  pickupHost?: string;
  hasTwoFactorSecret: boolean;
  code?: string;
  remainingSeconds?: number;
  /** Seconds remaining before the active login expires. */
  loginRemainingSeconds?: number;
  codeError?: string;
  canFill: boolean;
  hasLoginWindow: boolean;
  pinned: boolean;
}

export type OpenAIAccountAssistantAction =
  | { type: "copy" | "fill"; field: "email" | "password" | "code" }
  | { type: "openPickup" }
  | { type: "togglePin" }
  | { type: "revealPassword" };

export interface OpenAIAccountAssistantActionResult {
  message: string;
  value?: string;
}

export interface OpenAIAccountDetails extends OpenAIAccountProfile {
  subscription?: OpenAIAccountSubscription;
  resetCredits?: OpenAIAccountResetCredits;
  webAuth?: OpenAIAccountWebAuth;
  webAuthError?: string;
  imageGenerationEnabled?: boolean;
  imageQuota?: OpenAIAccountImageQuota;
  id: string;
  name: string;
  proxyMode: OpenAIAccountProxyMode;
  proxyUrl?: string;
  createdAt: string;
  updatedAt: string;
  authJson: string | null;
  quota?: OpenAIAccountQuota;
  quotaRefresh?: OpenAIAccountQuotaRefreshState;
}



export interface OpenAIAccountImportResult {
  added: number;
  updated: number;
}

export interface CodexDesktopAuthBackupInfo {
  backedUpAt: string;
  authMode?: string;
  email?: string;
  accountId?: string;
}

export interface CodexDesktopExternalChange {
  kind: "modified" | "deleted";
  authMode?: string;
  email?: string;
  accountId?: string;
}

export interface CodexDesktopAccountSyncState {
  accountId: string | null;
  authPath: string;
  backup?: CodexDesktopAuthBackupInfo;
  externalChange?: CodexDesktopExternalChange;
  credentialsStoreWarning?: string;
  lastSyncedAt?: string;
  lastSyncError?: string;
}

export interface CodexDesktopAccountSyncResult {
  accountId: string | null;
  accountName?: string;
  authPath: string;
  backedUpOriginal?: boolean;
  restoredBackup?: boolean;
  warning?: string;
  syncedAt?: string;
}

export interface CodexDesktopRestartResult {
  restarted: boolean;
  wasRunning: boolean;
  appPath?: string;
}
