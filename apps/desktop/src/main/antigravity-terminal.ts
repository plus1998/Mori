import path from "node:path";
import type { AntigravityTerminalCommandResult, ExternalTerminalId } from "../shared/ipc";
import {
  assertSafeShellValue,
  assertValidWorkspaceDirectory,
  launchMacExternalTerminal,
  posixSingleQuote,
  type ExternalTerminalDeps,
} from "./external-terminal";
import { pathDirectories } from "./resolve-command-executable";

export { listInstalledExternalTerminals as listInstalledAntigravityTerminals } from "./external-terminal";

const PROXY_ENV_KEYS_TO_CLEAR = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "WS_PROXY",
  "WSS_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "ws_proxy",
  "wss_proxy",
  "NO_PROXY",
  "no_proxy",
] as const;

const PROXY_ENV_KEY_SET = new Set<string>(PROXY_ENV_KEYS_TO_CLEAR);
export interface AntigravityTerminalScriptInput {
  executable: string;
  accountDir: string;
  workspacePath: string;
  proxyEnv: NodeJS.ProcessEnv;
  pathEnv: string;
}

export function isSocksProxyUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol.startsWith("socks");
  } catch {
    return false;
  }
}

function extractProxyExports(proxyEnv: NodeJS.ProcessEnv): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const key of PROXY_ENV_KEYS_TO_CLEAR) {
    const value = proxyEnv[key];
    if (typeof value === "string" && value.length > 0) {
      assertSafeShellValue(value, `Environment variable ${key}`);
      entries.push([key, value]);
    }
  }
  for (const [key, value] of Object.entries(proxyEnv)) {
    if (PROXY_ENV_KEY_SET.has(key) || typeof value !== "string" || !value) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(key)) continue;
    assertSafeShellValue(value, `Environment variable ${key}`);
    entries.push([key, value]);
  }
  return entries;
}

export function buildAntigravityTerminalLaunchScript(input: AntigravityTerminalScriptInput): string {
  const executable = assertSafeShellValue(input.executable.trim(), "Antigravity executable");
  const accountDir = assertSafeShellValue(input.accountDir.trim(), "Antigravity account directory");
  const workspacePath = assertSafeShellValue(input.workspacePath.trim(), "Workspace path");
  const pathEnv = assertSafeShellValue(input.pathEnv.trim(), "PATH");
  if (!executable || !accountDir || !workspacePath) {
    throw new Error("Antigravity terminal launch parameters are incomplete.");
  }

  const lines: string[] = [
    "#!/bin/sh",
    'rm -f "$0"',
    `cd ${posixSingleQuote(workspacePath)} || exit 1`,
  ];
  if (pathEnv) {
    lines.push(`export PATH=${posixSingleQuote(pathEnv)}`);
  }
  lines.push("export AGY_CLI_FORCE_FILE_TOKEN_STORAGE='1'");
  lines.push(`unset ${PROXY_ENV_KEYS_TO_CLEAR.join(" ")}`);
  for (const [key, value] of extractProxyExports(input.proxyEnv)) {
    lines.push(`export ${key}=${posixSingleQuote(value)}`);
  }
  lines.push(
    `exec ${posixSingleQuote(executable)} --gemini_dir ${posixSingleQuote(accountDir)} --app_data_dir 'antigravity-cli'`,
  );
  return `${lines.join("\n")}\n`;
}

function powerShellSingleQuote(value: string): string {
  assertSafeShellValue(value, "Shell argument");
  return `'${value.replace(/'/g, "''")}'`;
}

export function buildAntigravityTerminalCopyCommand(
  input: Omit<AntigravityTerminalScriptInput, "pathEnv"> & { platform?: NodeJS.Platform },
): string {
  const executable = assertSafeShellValue(input.executable.trim(), "Antigravity executable");
  const accountDir = assertSafeShellValue(input.accountDir.trim(), "Antigravity account directory");
  const workspacePath = assertSafeShellValue(input.workspacePath.trim(), "Workspace path");
  if (!executable || !accountDir || !workspacePath) {
    throw new Error("Antigravity terminal command parameters are incomplete.");
  }

  const platform = input.platform ?? process.platform;
  if (platform === "win32") {
    const clearList = PROXY_ENV_KEYS_TO_CLEAR.map((key) => `Env:${key}`).join(",");
    const statements: string[] = [
      `Set-Location -LiteralPath ${powerShellSingleQuote(workspacePath)}`,
      `Remove-Item ${clearList} -ErrorAction SilentlyContinue`,
      "$env:AGY_CLI_FORCE_FILE_TOKEN_STORAGE='1'",
    ];
    for (const [key, value] of extractProxyExports(input.proxyEnv)) {
      statements.push(`$env:${key}=${powerShellSingleQuote(value)}`);
    }
    statements.push(
      `& ${powerShellSingleQuote(executable)} --gemini_dir ${powerShellSingleQuote(accountDir)} --app_data_dir 'antigravity-cli'`,
    );
    return statements.join("; ");
  }

  const envParts: string[] = ["env"];
  for (const key of PROXY_ENV_KEYS_TO_CLEAR) {
    envParts.push("-u", key);
  }
  envParts.push("AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1");
  for (const [key, value] of extractProxyExports(input.proxyEnv)) {
    envParts.push(`${key}=${posixSingleQuote(value)}`);
  }
  envParts.push(
    posixSingleQuote(executable),
    "--gemini_dir",
    posixSingleQuote(accountDir),
    "--app_data_dir",
    "antigravity-cli",
  );
  return `cd ${posixSingleQuote(workspacePath)} && ${envParts.join(" ")}`;
}

export async function launchAntigravityExternalTerminal(
  input: {
    terminalId: ExternalTerminalId;
    executable: string;
    accountDir: string;
    workspacePath: string;
    proxyEnv: NodeJS.ProcessEnv;
    usesMoriProxyBridge: boolean;
  },
  deps: ExternalTerminalDeps = {},
): Promise<{ usesMoriProxyBridge: boolean }> {
  const platform = deps.platform ?? process.platform;
  if (platform !== "darwin") {
    throw new Error("Launching Antigravity CLI in an external terminal is only supported on macOS.");
  }

  const workspacePath = await assertValidWorkspaceDirectory(input.workspacePath);
  const pathEnv = pathDirectories(deps.env ?? process.env).join(path.delimiter);
  const scriptContent = buildAntigravityTerminalLaunchScript({
    executable: input.executable,
    accountDir: input.accountDir,
    workspacePath,
    proxyEnv: input.proxyEnv,
    pathEnv,
  });

  await launchMacExternalTerminal({
    terminalId: input.terminalId,
    workspacePath,
    scriptContent,
    scriptDirectory: "mori-agy-terminal",
  }, deps);
  return { usesMoriProxyBridge: input.usesMoriProxyBridge };
}

export async function prepareAntigravityTerminalCommand(input: {
  executable: string;
  accountDir: string;
  workspacePath: string;
  proxyEnv: NodeJS.ProcessEnv;
  usesMoriProxyBridge: boolean;
}): Promise<AntigravityTerminalCommandResult> {
  const workspacePath = await assertValidWorkspaceDirectory(input.workspacePath);
  const command = buildAntigravityTerminalCopyCommand({
    executable: input.executable,
    accountDir: input.accountDir,
    workspacePath,
    proxyEnv: input.proxyEnv,
  });
  return { command, usesMoriProxyBridge: input.usesMoriProxyBridge };
}
