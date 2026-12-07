import type { AccountBrowserProvider } from "./ipc";

export type AccountWebBrowserEngine = "builtin" | "cloakbrowser";

export const ACCOUNT_WEB_BROWSER_ENGINES = ["builtin", "cloakbrowser"] as const;

export function isAccountWebBrowserEngine(value: unknown): value is AccountWebBrowserEngine {
  return value === "builtin" || value === "cloakbrowser";
}

export type CloakBrowserInstallPhase =
  | "not_installed"
  | "downloading"
  | "extracting"
  | "installed"
  | "broken";

export interface CloakBrowserInstallProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes?: number | undefined;
  stage: "fetching-release" | "downloading" | "extracting" | "verifying";
}

export interface CloakBrowserActiveWindow {
  provider: AccountBrowserProvider;
  accountId: string;
  accountName: string;
}

export interface CloakBrowserStatus {
  phase: CloakBrowserInstallPhase;
  version?: string | undefined;
  binaryPath?: string | undefined;
  source?: "managed" | "cache" | "custom" | undefined;
  customBinaryPath?: string | undefined;
  hasGlobalLicenseKey: boolean;
  licenseKeyPreview?: string | undefined;
  progress?: CloakBrowserInstallProgress | undefined;
  error?: string | undefined;
  activeWindows: CloakBrowserActiveWindow[];
}

export interface AccountWebBrowserPreference {
  engine: AccountWebBrowserEngine;
  hasCustomLicenseKey: boolean;
  customLicenseKeyPreview?: string | undefined;
}

export type AccountWebBrowserPreferencesMap = Record<string, AccountWebBrowserPreference>;

export function accountWebBrowserPreferenceKey(
  provider: AccountBrowserProvider,
  accountId: string,
): string {
  return `${provider}:${accountId}`;
}

export function maskLicenseKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}****`;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}
