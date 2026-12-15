import fs from "node:fs/promises";
import path from "node:path";
import type { CursorTerminalCommandResult, ExternalTerminalId } from "../shared/ipc";
import { buildEphemeralGrokAuthJson } from "./cursor-account-quota";
import type { CursorOAuthTokens } from "./cursor-oauth-credentials";
import {
  assertSafeShellValue,
  assertValidWorkspaceDirectory,
  launchMacExternalTerminal,
  posixSingleQuote,
  type ExternalTerminalDeps,
} from "./external-terminal";
import { pathDirectories } from "./resolve-command-executable";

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

const GROK_AUTH_ENV_KEYS_TO_CLEAR = [
  "XAI_API_KEY",
  "CURSOR_API_KEY",
  "CURSOR_AUTH_TOKEN",
  "GROK_BUILD_API_KEY",
  "GROK_AUTH",
  "GROK_AUTH_PATH",
] as const;

const CLEARED_ENV_KEY_SET = new Set<string>([
  ...PROXY_ENV_KEYS_TO_CLEAR,
  ...GROK_AUTH_ENV_KEYS_TO_CLEAR,
  "GROK_HOME",
  "GROK_SHARED_DAEMON",
  "AGENT_CLI_CREDENTIAL_STORE",
]);

export type GrokTerminalAuth =
  | { kind: "oauth"; grokHome: string }
  | { kind: "apiKey"; grokHome: string; isolatedNoAuthPath: string; apiKey: string };

export interface GrokTerminalScriptInput {
  executable: string;
  auth: GrokTerminalAuth;
  workspacePath: string;
  proxyEnv: NodeJS.ProcessEnv;
  pathEnv: string;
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
    if (CLEARED_ENV_KEY_SET.has(key) || typeof value !== "string" || !value) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(key)) continue;
    assertSafeShellValue(value, `Environment variable ${key}`);
    entries.push([key, value]);
  }
  return entries;
}

function buildGrokAuthExports(auth: GrokTerminalAuth): Array<[string, string]> {
  const grokHome = assertSafeShellValue(auth.grokHome.trim(), "Grok account home");
  if (!grokHome) {
    throw new Error("Grok terminal account directory is incomplete.");
  }
  if (auth.kind === "oauth") {
    return [
      ["GROK_HOME", grokHome],
      ["GROK_SHARED_DAEMON", "0"],
      ["AGENT_CLI_CREDENTIAL_STORE", "file"],
    ];
  }
  const isolatedNoAuthPath = assertSafeShellValue(auth.isolatedNoAuthPath.trim(), "Grok isolated auth path");
  const apiKey = assertSafeShellValue(auth.apiKey.trim(), "Grok API key");
  if (!isolatedNoAuthPath || !apiKey) {
    throw new Error("Grok terminal API key parameters are incomplete.");
  }
  const keyVar = apiKey.startsWith("xai-") ? "XAI_API_KEY" : "CURSOR_API_KEY";
  return [
    ["GROK_HOME", grokHome],
    ["GROK_SHARED_DAEMON", "0"],
    ["GROK_AUTH_PATH", isolatedNoAuthPath],
    ["AGENT_CLI_CREDENTIAL_STORE", "memory"],
    [keyVar, apiKey],
  ];
}

function powerShellSingleQuote(value: string): string {
  assertSafeShellValue(value, "Shell argument");
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Persist fresh OAuth credentials (`auth.json` + `sign-in-page.json`, mode 0600)
 * inside the account's isolated `GROK_HOME` so interactive `grok` (and `/usage`)
 * runs without putting raw JWT tokens on the command line or clipboard.
 */
export async function writeGrokTerminalOAuthHome(
  grokHome: string,
  tokens: CursorOAuthTokens,
  expiresAt?: number,
): Promise<void> {
  await fs.mkdir(grokHome, { recursive: true, mode: 0o700 });
  await fs.writeFile(
    path.join(grokHome, "auth.json"),
    JSON.stringify(buildEphemeralGrokAuthJson(tokens, expiresAt)),
    { encoding: "utf8", mode: 0o600 },
  );
  await fs.writeFile(
    path.join(grokHome, "sign-in-page.json"),
    JSON.stringify({ page: "cursor" }),
    { encoding: "utf8", mode: 0o600 },
  );
}

export function buildGrokTerminalLaunchScript(input: GrokTerminalScriptInput): string {
  const executable = assertSafeShellValue(input.executable.trim(), "Grok executable");
  const workspacePath = assertSafeShellValue(input.workspacePath.trim(), "Workspace path");
  const pathEnv = assertSafeShellValue(input.pathEnv.trim(), "PATH");
  if (!executable || !workspacePath) {
    throw new Error("Grok terminal launch parameters are incomplete.");
  }

  const envToClear = [...PROXY_ENV_KEYS_TO_CLEAR, ...GROK_AUTH_ENV_KEYS_TO_CLEAR];
  const lines: string[] = [
    "#!/bin/sh",
    'rm -f "$0"',
    `cd ${posixSingleQuote(workspacePath)} || exit 1`,
  ];
  if (pathEnv) {
    lines.push(`export PATH=${posixSingleQuote(pathEnv)}`);
  }
  lines.push(`unset ${envToClear.join(" ")}`);
  for (const [key, value] of buildGrokAuthExports(input.auth)) {
    lines.push(`export ${key}=${posixSingleQuote(value)}`);
  }
  for (const [key, value] of extractProxyExports(input.proxyEnv)) {
    lines.push(`export ${key}=${posixSingleQuote(value)}`);
  }
  lines.push(`exec ${posixSingleQuote(executable)}`);
  return `${lines.join("\n")}\n`;
}

export function buildGrokTerminalCopyCommand(
  input: Omit<GrokTerminalScriptInput, "pathEnv"> & { platform?: NodeJS.Platform },
): string {
  const executable = assertSafeShellValue(input.executable.trim(), "Grok executable");
  const workspacePath = assertSafeShellValue(input.workspacePath.trim(), "Workspace path");
  if (!executable || !workspacePath) {
    throw new Error("Grok terminal command parameters are incomplete.");
  }

  const envToClear = [...PROXY_ENV_KEYS_TO_CLEAR, ...GROK_AUTH_ENV_KEYS_TO_CLEAR];
  const authExports = buildGrokAuthExports(input.auth);
  const proxyExports = extractProxyExports(input.proxyEnv);
  const platform = input.platform ?? process.platform;

  if (platform === "win32") {
    const clearList = envToClear.map((key) => `Env:${key}`).join(",");
    const statements: string[] = [
      `Set-Location -LiteralPath ${powerShellSingleQuote(workspacePath)}`,
      `Remove-Item ${clearList} -ErrorAction SilentlyContinue`,
    ];
    for (const [key, value] of [...authExports, ...proxyExports]) {
      statements.push(`$env:${key}=${powerShellSingleQuote(value)}`);
    }
    statements.push(`& ${powerShellSingleQuote(executable)}`);
    return statements.join("; ");
  }

  const envParts: string[] = ["env"];
  for (const key of envToClear) {
    envParts.push("-u", key);
  }
  for (const [key, value] of [...authExports, ...proxyExports]) {
    envParts.push(`${key}=${posixSingleQuote(value)}`);
  }
  envParts.push(posixSingleQuote(executable));
  return `cd ${posixSingleQuote(workspacePath)} && ${envParts.join(" ")}`;
}

export async function launchGrokExternalTerminal(
  input: {
    terminalId: ExternalTerminalId;
    executable: string;
    auth: GrokTerminalAuth;
    workspacePath: string;
    proxyEnv: NodeJS.ProcessEnv;
    usesMoriProxyBridge: boolean;
  },
  deps: ExternalTerminalDeps = {},
): Promise<{ usesMoriProxyBridge: boolean }> {
  const platform = deps.platform ?? process.platform;
  if (platform !== "darwin") {
    throw new Error("Launching Grok CLI in an external terminal is only supported on macOS.");
  }

  const workspacePath = await assertValidWorkspaceDirectory(input.workspacePath);
  const pathEnv = pathDirectories(deps.env ?? process.env).join(path.delimiter);
  const scriptContent = buildGrokTerminalLaunchScript({
    executable: input.executable,
    auth: input.auth,
    workspacePath,
    proxyEnv: input.proxyEnv,
    pathEnv,
  });

  await launchMacExternalTerminal(
    {
      terminalId: input.terminalId,
      workspacePath,
      scriptContent,
      scriptDirectory: "mori-grok-terminal",
    },
    deps,
  );
  return { usesMoriProxyBridge: input.usesMoriProxyBridge };
}

export async function prepareGrokTerminalCommand(input: {
  executable: string;
  auth: GrokTerminalAuth;
  workspacePath: string;
  proxyEnv: NodeJS.ProcessEnv;
  usesMoriProxyBridge: boolean;
}): Promise<CursorTerminalCommandResult> {
  const workspacePath = await assertValidWorkspaceDirectory(input.workspacePath);
  const command = buildGrokTerminalCopyCommand({
    executable: input.executable,
    auth: input.auth,
    workspacePath,
    proxyEnv: input.proxyEnv,
  });
  return { command, usesMoriProxyBridge: input.usesMoriProxyBridge };
}
