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

export type CloakBrowserPlatformTag =
  | "darwin-arm64"
  | "darwin-x64"
  | "windows-x64"
  | "linux-x64"
  | "linux-arm64";

export interface CloakBrowserFreeReleaseGuide {
  platformTag: CloakBrowserPlatformTag;
  tag: string;
  assetName: string;
  releaseUrl: string;
  examplePath: string;
}

const CLOAKBROWSER_GITHUB_RELEASES_BASE = "https://github.com/CloakHQ/CloakBrowser/releases/tag";

/**
 * Last keyless (non-Pro) GitHub binary releases published per platform before
 * CloakBrowser switched binary distribution to licensed builds (v148+ `-pro`).
 */
export const CLOAKBROWSER_LAST_FREE_RELEASES: Readonly<Record<CloakBrowserPlatformTag, CloakBrowserFreeReleaseGuide>> = {
  "darwin-arm64": {
    platformTag: "darwin-arm64",
    tag: "chromium-v145.0.7632.109.2",
    assetName: "cloakbrowser-darwin-arm64.tar.gz",
    releaseUrl: `${CLOAKBROWSER_GITHUB_RELEASES_BASE}/chromium-v145.0.7632.109.2`,
    examplePath: "/Applications/Chromium.app",
  },
  "darwin-x64": {
    platformTag: "darwin-x64",
    tag: "chromium-v145.0.7632.109.2",
    assetName: "cloakbrowser-darwin-x64.tar.gz",
    releaseUrl: `${CLOAKBROWSER_GITHUB_RELEASES_BASE}/chromium-v145.0.7632.109.2`,
    examplePath: "/Applications/Chromium.app",
  },
  "windows-x64": {
    platformTag: "windows-x64",
    tag: "chromium-v146.0.7680.177.5",
    assetName: "cloakbrowser-windows-x64.zip",
    releaseUrl: `${CLOAKBROWSER_GITHUB_RELEASES_BASE}/chromium-v146.0.7680.177.5`,
    examplePath: "C:\\cloakbrowser\\chrome.exe",
  },
  "linux-x64": {
    platformTag: "linux-x64",
    tag: "chromium-v146.0.7680.177.5",
    assetName: "cloakbrowser-linux-x64.tar.gz",
    releaseUrl: `${CLOAKBROWSER_GITHUB_RELEASES_BASE}/chromium-v146.0.7680.177.5`,
    examplePath: "/opt/cloakbrowser/chrome",
  },
  "linux-arm64": {
    platformTag: "linux-arm64",
    tag: "chromium-v146.0.7680.177.4",
    assetName: "cloakbrowser-linux-arm64.tar.gz",
    releaseUrl: `${CLOAKBROWSER_GITHUB_RELEASES_BASE}/chromium-v146.0.7680.177.4`,
    examplePath: "/opt/cloakbrowser/chrome",
  },
};

export function getCloakBrowserFreeReleaseGuide(
  platformTag: CloakBrowserPlatformTag | undefined,
): CloakBrowserFreeReleaseGuide | undefined {
  return platformTag ? CLOAKBROWSER_LAST_FREE_RELEASES[platformTag] : undefined;
}

export type CloakBrowserBuildSelection = "default" | "local" | "licensed";

export const CLOAKBROWSER_BUILD_SELECTIONS = ["default", "local", "licensed"] as const;

export function isCloakBrowserBuildSelection(value: unknown): value is CloakBrowserBuildSelection {
  return value === "default" || value === "local" || value === "licensed";
}

export interface CloakBrowserBuildStatus {
  phase: CloakBrowserInstallPhase;
  version?: string | undefined;
  binaryPath?: string | undefined;
  source?: "managed" | "cache" | "custom" | undefined;
  error?: string | undefined;
}

export interface CloakBrowserProfileVersionInfo {
  chromeVersion?: string | undefined;
  chromeMajor?: number | undefined;
  webDataVersion?: number | undefined;
  webDataLastCompatibleVersion?: number | undefined;
  hasCookiesFile: boolean;
}

export interface CloakBrowserStatus {
  phase: CloakBrowserInstallPhase;
  platformTag?: CloakBrowserPlatformTag | undefined;
  version?: string | undefined;
  binaryPath?: string | undefined;
  source?: "managed" | "cache" | "custom" | undefined;
  customBinaryPath?: string | undefined;
  localBuild?: CloakBrowserBuildStatus | undefined;
  licensedBuild?: CloakBrowserBuildStatus | undefined;
  hasGlobalLicenseKey: boolean;
  licenseKeyPreview?: string | undefined;
  progress?: CloakBrowserInstallProgress | undefined;
  error?: string | undefined;
  activeWindows: CloakBrowserActiveWindow[];
}

export interface AccountWebBrowserPreference {
  engine: AccountWebBrowserEngine;
  build?: CloakBrowserBuildSelection | undefined;
  hasCustomLicenseKey: boolean;
  customLicenseKeyPreview?: string | undefined;
}

export type AccountWebBrowserPreferencesMap = Record<string, AccountWebBrowserPreference>;

export function parseChromiumMajorVersion(version: string | undefined): number | undefined {
  if (!version) return undefined;
  const match = /^v?(\d+)(?:\.|$)/iu.exec(version.trim());
  if (!match?.[1]) return undefined;
  const major = Number.parseInt(match[1], 10);
  return Number.isInteger(major) && major > 0 ? major : undefined;
}

export function resolveEffectiveCloakBuild(
  selection: CloakBrowserBuildSelection | undefined,
  status: CloakBrowserStatus | null,
): "local" | "licensed" {
  if (selection === "local" || selection === "licensed") return selection;
  if (status?.source === "custom" || status?.customBinaryPath) return "local";
  return "licensed";
}

export function accountWebBrowserPreferenceKey(
  provider: AccountBrowserProvider,
  accountId: string,
): string {
  // Existing account IDs must retain the same profile hash and browser preferences.
  const namespace = provider === "grok" && accountId.startsWith("cursor") ? "cursor" : provider;
  return `${namespace}:${accountId}`;
}

export function maskLicenseKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}****`;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}
