import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { CodexDesktopAuthBackupInfo, CodexDesktopRestartResult } from "../shared/openai-account";

const execFileAsync = promisify(execFile);

export const OFFICIAL_CODEX_MAC_BUNDLE_ID = "com.openai.codex";
export const OFFICIAL_CODEX_WIN_PACKAGE_NAME = "OpenAI.Codex";

/**
 * Official codex-rs proactively refreshes when `last_refresh` is >= 8 days old
 * or when `access_token` expires within 5 minutes. Mori refreshes earlier so
 * the official desktop app never hits its own refresh path with an empty token.
 */
const PROACTIVE_REFRESH_LAST_REFRESH_AGE_MS = 6 * 24 * 60 * 60 * 1_000;
const PROACTIVE_REFRESH_ACCESS_TOKEN_MARGIN_MS = 24 * 60 * 60 * 1_000;

export type OfficialCodexCredentialsStoreMode = "file" | "keyring" | "auto" | "ephemeral" | (string & {});

export interface OfficialCodexCredentialsStoreInfo {
  mode: OfficialCodexCredentialsStoreMode;
  explicit: boolean;
  configPath: string;
}

export interface CodexDesktopCommandResult {
  stdout: string;
  stderr: string;
}

export interface CodexDesktopRestartDeps {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  execCommand?: (file: string, args: string[], options?: { timeout?: number }) => Promise<CodexDesktopCommandResult>;
  pathExists?: (targetPath: string) => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
}

function defaultExecCommand(
  file: string,
  args: string[],
  options?: { timeout?: number },
): Promise<CodexDesktopCommandResult> {
  return execFileAsync(file, args, {
    encoding: "utf8",
    timeout: options?.timeout ?? 10_000,
    windowsHide: true,
  });
}

async function defaultPathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isInsideDirectory(candidate: string, parentDir: string): boolean {
  const relative = path.relative(path.resolve(parentDir), path.resolve(candidate));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function resolveOfficialCodexHomeDir(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
  moriUserDataDir?: string,
): string {
  const envCodexHome = env.CODEX_HOME?.trim();
  if (envCodexHome) {
    const resolved = path.resolve(envCodexHome);
    if (!moriUserDataDir || !isInsideDirectory(resolved, moriUserDataDir)) {
      return resolved;
    }
  }
  return path.join(homeDir, ".codex");
}

function stripTomlInlineComment(line: string): string {
  let quote: "\"" | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === "\"") {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        quote = null;
      }
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === "\"" || ch === "'") {
      quote = ch;
    } else if (ch === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

export function parseCodexCredentialsStoreFromToml(content: string): OfficialCodexCredentialsStoreMode | undefined {
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = stripTomlInlineComment(rawLine).trim();
    if (!line) continue;
    // `cli_auth_credentials_store` is a top-level setting in config.toml.
    if (line.startsWith("[")) break;
    const match = line.match(/^cli_auth_credentials_store\s*=\s*(?:"([^"]+)"|'([^']+)')\s*$/u);
    if (match) {
      return (match[1] ?? match[2] ?? "").trim();
    }
  }
  return undefined;
}

export async function inspectOfficialCodexCredentialsStore(
  codexHomeDir: string,
): Promise<OfficialCodexCredentialsStoreInfo> {
  const configPath = path.join(codexHomeDir, "config.toml");
  let content: string;
  try {
    content = await fs.readFile(configPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { mode: "file", explicit: false, configPath };
    }
    throw error;
  }
  const configured = parseCodexCredentialsStoreFromToml(content);
  if (!configured) {
    return { mode: "file", explicit: false, configPath };
  }
  return { mode: configured, explicit: true, configPath };
}

export function describeCredentialsStoreIssue(info: OfficialCodexCredentialsStoreInfo): {
  blockingError?: string;
  warning?: string;
} {
  if (!info.explicit || info.mode === "file") return {};
  if (info.mode === "keyring" || info.mode === "ephemeral") {
    return {
      blockingError: `检测到官方 Codex 配置（${info.configPath}）已将 cli_auth_credentials_store 设为 "${info.mode}"，官方客户端不会读取 auth.json。请先将其改为 "file" 或移除该项后再切换。`,
    };
  }
  if (info.mode === "auto") {
    return {
      warning: `检测到官方 Codex 配置中 cli_auth_credentials_store = "auto"；若系统钥匙串中保留了旧凭据，官方客户端可能会优先读取钥匙串而非 auth.json。建议在 ${info.configPath} 中改为 "file"。`,
    };
  }
  return {
    warning: `检测到官方 Codex 配置中 cli_auth_credentials_store = "${info.mode}"，请确认官方客户端会读取 ${path.join(path.dirname(info.configPath), "auth.json")}。`,
  };
}

function decodeJwtPayload(token: string): Record<string, unknown> | undefined {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1]) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export function summarizeOfficialCodexAuthJson(
  content: string,
  backedUpAt: string,
): CodexDesktopAuthBackupInfo {
  const info: CodexDesktopAuthBackupInfo = { backedUpAt };
  try {
    const parsed = JSON.parse(content) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return info;
    const auth = parsed as Record<string, unknown>;
    if (typeof auth.auth_mode === "string" && auth.auth_mode.trim()) {
      info.authMode = auth.auth_mode.trim();
    } else if (typeof auth.OPENAI_API_KEY === "string" && auth.OPENAI_API_KEY.trim()) {
      info.authMode = "apikey";
    }
    const tokens =
      typeof auth.tokens === "object" && auth.tokens !== null && !Array.isArray(auth.tokens)
        ? (auth.tokens as Record<string, unknown>)
        : undefined;
    const accountId = tokens?.account_id ?? auth.account_id;
    if (typeof accountId === "string" && accountId.trim()) {
      info.accountId = accountId.trim();
    }
    const idToken = tokens?.id_token ?? auth.id_token;
    const accessToken = tokens?.access_token ?? auth.access_token;
    for (const candidate of [idToken, accessToken]) {
      if (typeof candidate !== "string") continue;
      const payload = decodeJwtPayload(candidate);
      if (!payload) continue;
      const profile =
        typeof payload["https://api.openai.com/profile"] === "object" &&
        payload["https://api.openai.com/profile"] !== null
          ? (payload["https://api.openai.com/profile"] as Record<string, unknown>)
          : undefined;
      const email = typeof payload.email === "string" ? payload.email : profile?.email;
      if (typeof email === "string" && email.trim()) {
        info.email = email.trim();
        break;
      }
    }
  } catch {
    // Non-JSON or partially formatted original auth.json is still backed up verbatim.
  }
  return info;
}

export async function readOfficialCodexAuthJson(codexHomeDir: string): Promise<string | null> {
  const targetPath = path.join(codexHomeDir, "auth.json");
  try {
    return await fs.readFile(targetPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function needsProactiveDesktopRefresh(sourceAuthJson: string, nowMs = Date.now()): boolean {
  let parsed: Record<string, unknown>;
  try {
    const candidate = JSON.parse(sourceAuthJson) as unknown;
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return false;
    parsed = candidate as Record<string, unknown>;
  } catch {
    return false;
  }
  const tokens =
    typeof parsed.tokens === "object" && parsed.tokens !== null && !Array.isArray(parsed.tokens)
      ? (parsed.tokens as Record<string, unknown>)
      : undefined;
  const refreshToken = tokens?.refresh_token ?? parsed.refresh_token;
  if (typeof refreshToken !== "string" || !refreshToken.trim()) return false;

  const accessToken = tokens?.access_token ?? parsed.access_token;
  if (typeof accessToken === "string" && accessToken.trim()) {
    const payload = decodeJwtPayload(accessToken);
    if (typeof payload?.exp === "number" && Number.isFinite(payload.exp)) {
      if (payload.exp * 1_000 - nowMs <= PROACTIVE_REFRESH_ACCESS_TOKEN_MARGIN_MS) {
        return true;
      }
    }
  }

  if (typeof parsed.last_refresh === "string" && parsed.last_refresh.trim()) {
    const lastRefreshMs = Date.parse(parsed.last_refresh);
    if (!Number.isNaN(lastRefreshMs) && nowMs - lastRefreshMs >= PROACTIVE_REFRESH_LAST_REFRESH_AGE_MS) {
      return true;
    }
  }
  return false;
}

/**
 * Build an official `$CODEX_HOME/auth.json` payload that contains `access_token`,
 * `id_token`, `account_id`, and `last_refresh`, with `refresh_token` explicitly
 * cleared to `""`.
 *
 * Official `codex-rs` requires the `refresh_token` and `id_token` fields to exist
 * during serde deserialization, so omitting `refresh_token` fails to parse, while
 * `refresh_token: ""` parses cleanly and prevents official Codex from rotating
 * Mori's single-use refresh token.
 */
export function buildAccessOnlyCodexAuthJson(sourceAuthJson: string, now = new Date()): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(sourceAuthJson);
  } catch {
    throw new Error("账号凭据 JSON 格式无效，无法同步到官方 Codex 桌面端。");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("账号凭据格式无效，无法同步到官方 Codex 桌面端。");
  }
  const auth = parsed as Record<string, unknown>;
  const tokens =
    typeof auth.tokens === "object" && auth.tokens !== null && !Array.isArray(auth.tokens)
      ? (auth.tokens as Record<string, unknown>)
      : undefined;

  const accessToken = tokens?.access_token ?? auth.access_token;
  const idToken = tokens?.id_token ?? auth.id_token;
  const accountId = tokens?.account_id ?? auth.account_id;

  if (typeof accessToken !== "string" || !accessToken.trim()) {
    throw new Error("该账号凭据缺少 access_token，请先登录该账号。");
  }
  if (typeof accountId !== "string" || !accountId.trim()) {
    throw new Error("该账号凭据缺少 account_id，请先重新登录该账号。");
  }
  if (typeof idToken !== "string" || !idToken.trim() || !decodeJwtPayload(idToken)) {
    throw new Error("该账号凭据缺少有效的 id_token，官方 Codex 桌面端需要 id_token 才能识别登录状态，请重新登录该账号后再试。");
  }

  const rawLastRefresh = typeof auth.last_refresh === "string" && auth.last_refresh.trim()
    ? auth.last_refresh.trim()
    : undefined;
  const lastRefresh =
    rawLastRefresh && !Number.isNaN(Date.parse(rawLastRefresh))
      ? rawLastRefresh
      : now.toISOString();

  const payload = {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: {
      id_token: idToken,
      access_token: accessToken,
      refresh_token: "",
      account_id: accountId,
    },
    last_refresh: lastRefresh,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export async function writeOfficialCodexAuthJson(codexHomeDir: string, content: string): Promise<string> {
  await fs.mkdir(codexHomeDir, { recursive: true, mode: 0o700 });
  const targetPath = path.join(codexHomeDir, "auth.json");
  const tempPath = path.join(
    codexHomeDir,
    `.auth.json.mori-${process.pid}-${Date.now()}-${randomBytes(4).toString("hex")}.tmp`,
  );
  try {
    await fs.writeFile(tempPath, content, { encoding: "utf8", mode: 0o600 });
    if (process.platform !== "win32") {
      await fs.chmod(tempPath, 0o600);
    }
    await fs.rename(tempPath, targetPath);
    return targetPath;
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function resolveMacCodexAppPath(
  homeDir: string,
  pathExists: (targetPath: string) => Promise<boolean>,
  execCommand: NonNullable<CodexDesktopRestartDeps["execCommand"]>,
): Promise<string | null> {
  const candidates = [
    "/Applications/Codex.app",
    path.join(homeDir, "Applications", "Codex.app"),
  ];
  for (const candidate of candidates) {
    if (await pathExists(candidate)) return candidate;
  }
  try {
    const { stdout } = await execCommand("mdfind", [
      `kMDItemCFBundleIdentifier == '${OFFICIAL_CODEX_MAC_BUNDLE_ID}'`,
    ]);
    for (const line of stdout.split(/\r?\n/u)) {
      const candidate = line.trim();
      if (candidate.endsWith(".app") && (await pathExists(candidate))) {
        return candidate;
      }
    }
  } catch {
    // Spotlight may be disabled; fall through to the explicit not-found error.
  }
  return null;
}

async function isMacCodexRunning(
  execCommand: NonNullable<CodexDesktopRestartDeps["execCommand"]>,
): Promise<boolean> {
  const { stdout } = await execCommand("osascript", [
    "-e",
    `application id "${OFFICIAL_CODEX_MAC_BUNDLE_ID}" is running`,
  ]);
  return stdout.trim().toLowerCase() === "true";
}

async function restartMacCodexDesktopApp(
  homeDir: string,
  pathExists: (targetPath: string) => Promise<boolean>,
  execCommand: NonNullable<CodexDesktopRestartDeps["execCommand"]>,
  sleep: (ms: number) => Promise<void>,
): Promise<CodexDesktopRestartResult> {
  const appPath = await resolveMacCodexAppPath(homeDir, pathExists, execCommand);
  if (!appPath) {
    throw new Error("未检测到官方 Codex 桌面端（Codex.app），请先安装或手动重启。");
  }

  let wasRunning = false;
  try {
    wasRunning = await isMacCodexRunning(execCommand);
  } catch {
    wasRunning = false;
  }

  if (wasRunning) {
    await execCommand("osascript", [
      "-e",
      `tell application id "${OFFICIAL_CODEX_MAC_BUNDLE_ID}" to quit`,
    ]);
    const deadline = Date.now() + 6_000;
    let stillRunning = true;
    while (Date.now() < deadline) {
      await sleep(250);
      try {
        stillRunning = await isMacCodexRunning(execCommand);
      } catch {
        stillRunning = false;
      }
      if (!stillRunning) break;
    }
    if (stillRunning) {
      throw new Error("官方 Codex 桌面端未能在预期时间内退出，请手动退出并重新打开应用。");
    }
    // Give bundled app-server child processes a brief moment to release locks/sockets.
    await sleep(300);
  }

  await execCommand("open", ["-a", appPath]);
  return { restarted: true, wasRunning, appPath };
}

async function restartWindowsCodexDesktopApp(
  env: NodeJS.ProcessEnv,
  pathExists: (targetPath: string) => Promise<boolean>,
  execCommand: NonNullable<CodexDesktopRestartDeps["execCommand"]>,
  sleep: (ms: number) => Promise<void>,
): Promise<CodexDesktopRestartResult> {
  let packageFamilyName = "";
  try {
    const { stdout } = await execCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-AppxPackage -Name '${OFFICIAL_CODEX_WIN_PACKAGE_NAME}' | Select-Object -First 1 -ExpandProperty PackageFamilyName)`,
    ]);
    packageFamilyName = stdout.trim();
  } catch {
    packageFamilyName = "";
  }

  const localExeCandidate = env.LOCALAPPDATA
    ? path.join(env.LOCALAPPDATA, "Programs", "Codex", "Codex.exe")
    : "";
  const hasLocalExe = localExeCandidate ? await pathExists(localExeCandidate) : false;

  if (!packageFamilyName && !hasLocalExe) {
    throw new Error("未检测到官方 Codex 桌面端，请先安装或手动重启。");
  }

  let wasRunning = false;
  try {
    const { stdout } = await execCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "if (Get-Process -Name 'Codex' -ErrorAction SilentlyContinue) { 'true' } else { 'false' }",
    ]);
    wasRunning = stdout.trim().toLowerCase() === "true";
  } catch {
    wasRunning = false;
  }

  if (wasRunning) {
    await execCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Stop-Process -Name 'Codex' -ErrorAction SilentlyContinue",
    ]);
    const deadline = Date.now() + 6_000;
    let stillRunning = true;
    while (Date.now() < deadline) {
      await sleep(250);
      try {
        const { stdout } = await execCommand("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "if (Get-Process -Name 'Codex' -ErrorAction SilentlyContinue) { 'true' } else { 'false' }",
        ]);
        stillRunning = stdout.trim().toLowerCase() === "true";
      } catch {
        stillRunning = false;
      }
      if (!stillRunning) break;
    }
    if (stillRunning) {
      throw new Error("官方 Codex 桌面端未能在预期时间内退出，请手动退出并重新打开应用。");
    }
    await sleep(300);
  }

  if (packageFamilyName) {
    const appTarget = `shell:AppsFolder\\${packageFamilyName}!App`;
    await execCommand("explorer.exe", [appTarget]);
    return { restarted: true, wasRunning, appPath: appTarget };
  }

  await execCommand("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `Start-Process -FilePath '${localExeCandidate.replaceAll("'", "''")}'`,
  ]);
  return { restarted: true, wasRunning, appPath: localExeCandidate };
}

export async function restartOfficialCodexDesktopApp(
  deps: CodexDesktopRestartDeps = {},
): Promise<CodexDesktopRestartResult> {
  const platform = deps.platform ?? process.platform;
  const homeDir = deps.homeDir ?? os.homedir();
  const env = deps.env ?? process.env;
  const execCommand = deps.execCommand ?? defaultExecCommand;
  const pathExists = deps.pathExists ?? defaultPathExists;
  const sleep = deps.sleep ?? defaultSleep;

  if (platform === "darwin") {
    return restartMacCodexDesktopApp(homeDir, pathExists, execCommand, sleep);
  }
  if (platform === "win32") {
    return restartWindowsCodexDesktopApp(env, pathExists, execCommand, sleep);
  }
  throw new Error("当前操作系统暂不支持自动重启官方 Codex 桌面端，请手动重启应用以完成切换。");
}
