import { createHash } from "node:crypto";
import { lstat, mkdir, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const SAFE_DIRECT_DIR_RE = /^[A-Za-z0-9._-]+$/u;
const UNSAFE_ACCOUNT_ID_RE = /[/\\\0\x00-\x1f]/u;

function toSafeGrokAccountDirName(accountId: string): string {
  const trimmed = accountId.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || UNSAFE_ACCOUNT_ID_RE.test(trimmed)) {
    throw new Error(`Invalid Grok account ID for isolated home: ${JSON.stringify(accountId)}`);
  }
  if (SAFE_DIRECT_DIR_RE.test(trimmed)) {
    return trimmed;
  }
  // Legacy / cloud-synced Cursor/Grok IDs (e.g. `cursor:key:<hex>`) contain `:` which is
  // illegal in Windows path segments; map deterministically to a safe, collision-free folder name.
  const stem = trimmed
    .replace(/[^A-Za-z0-9._-]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 40) || "acct";
  const hash = createHash("sha256").update(trimmed).digest("hex").slice(0, 16);
  return `id_${stem}_${hash}`;
}

export interface GrokAccountHomePaths {
  /** Per-account GROK_HOME root under Mori userData. */
  grokHome: string;
  /** Non-existent sentinel path so hosted credentials never fall back to host ~/.grok/auth.json. */
  isolatedNoAuthPath: string;
}

export interface PrepareGrokAccountHomeOptions {
  /** Host ~/.grok directory to share the unpacked `runtime/` bundle from (via symlink/junction). */
  hostGrokHome?: string;
}

export function resolveGrokAccountHome(userDataDir: string, accountId: string): string {
  const dirName = toSafeGrokAccountDirName(accountId);
  const root = path.resolve(userDataDir, "grok-accounts");
  const target = path.resolve(root, dirName);
  if (path.dirname(target) !== root || path.basename(target) !== dirName) {
    throw new Error(`Invalid Grok account path: ${JSON.stringify(accountId)}`);
  }
  return target;
}

function defaultHostGrokHome(): string {
  const configured = process.env.GROK_HOME?.trim();
  if (configured) return path.resolve(configured);
  const home = process.env.HOME?.trim() || process.env.USERPROFILE?.trim() || os.homedir();
  return path.join(home, ".grok");
}

/**
 * Ensure an isolated per-account `GROK_HOME` exists.
 *
 * Links the host's unpacked `~/.grok/runtime` (when present) into `<grokHome>/runtime`
 * so each account keeps isolated sessions/config/logs/daemon state without duplicating
 * the ~300 MiB embedded runtime payload on disk.
 */
export async function prepareGrokAccountHome(
  userDataDir: string,
  accountId: string,
  options: PrepareGrokAccountHomeOptions = {},
): Promise<GrokAccountHomePaths> {
  const grokHome = resolveGrokAccountHome(userDataDir, accountId);
  await mkdir(grokHome, { recursive: true, mode: 0o700 });

  const hostGrokHome = path.resolve(options.hostGrokHome ?? defaultHostGrokHome());
  const hostRuntime = path.join(hostGrokHome, "runtime");
  const localRuntime = path.join(grokHome, "runtime");

  if (path.resolve(hostGrokHome) !== path.resolve(grokHome)) {
    const hostHasRuntime = await lstat(hostRuntime)
      .then((stat) => stat.isDirectory() && !stat.isSymbolicLink())
      .catch(() => false);
    if (hostHasRuntime) {
      const localExists = await lstat(localRuntime)
        .then(() => true)
        .catch(() => false);
      if (!localExists) {
        try {
          await symlink(hostRuntime, localRuntime, process.platform === "win32" ? "junction" : "dir");
        } catch (error) {
          // Concurrent startup can create the symlink first; ignore EEXIST.
          if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) {
            throw error;
          }
        }
      }
    }
  }

  return {
    grokHome,
    isolatedNoAuthPath: path.join(grokHome, ".mori-noauth.json"),
  };
}

/**
 * Remove an account's isolated `GROK_HOME` directory.
 * Node's `rm(..., { recursive: true })` unlinks symlinks without following them,
 * so the shared host `~/.grok/runtime` directory is never modified.
 */
export async function removeGrokAccountHome(userDataDir: string, accountId: string): Promise<void> {
  const grokHome = resolveGrokAccountHome(userDataDir, accountId);
  await rm(grokHome, { recursive: true, force: true });
}

export type GrokIsolatedCredential =
  | { kind: "apiKey"; value: string }
  | { kind: "oauth"; accessToken: string };

/**
 * Build isolated process env for one Grok account:
 * - Pins `GROK_HOME` to the account's directory (isolates sessions, config, logs, sockets)
 * - Forces `GROK_SHARED_DAEMON="0"` so concurrent accounts never share a leader/daemon or proxy
 * - Sets `GROK_AUTH_PATH` to a non-existent sentinel inside `GROK_HOME` and
 *   `AGENT_CLI_CREDENTIAL_STORE="memory"` so host `~/.grok/auth.json` never hijacks the account
 * - Mutually excludes `XAI_API_KEY`, `CURSOR_API_KEY`, `CURSOR_AUTH_TOKEN`, `GROK_BUILD_API_KEY`
 */
export function buildGrokIsolatedAccountEnv(input: {
  proxyEnv: NodeJS.ProcessEnv;
  paths: GrokAccountHomePaths;
  credential: GrokIsolatedCredential;
}): NodeJS.ProcessEnv {
  const base: NodeJS.ProcessEnv = {
    ...input.proxyEnv,
    GROK_HOME: input.paths.grokHome,
    GROK_SHARED_DAEMON: "0",
    GROK_AUTH_PATH: input.paths.isolatedNoAuthPath,
    AGENT_CLI_CREDENTIAL_STORE: "memory",
    GROK_BUILD_API_KEY: undefined,
  };

  if (input.credential.kind === "apiKey") {
    const key = input.credential.value.trim();
    const isXaiKey = key.startsWith("xai-");
    return {
      ...base,
      XAI_API_KEY: isXaiKey ? key : undefined,
      CURSOR_API_KEY: isXaiKey ? undefined : key,
      CURSOR_AUTH_TOKEN: undefined,
    };
  }

  return {
    ...base,
    XAI_API_KEY: undefined,
    CURSOR_API_KEY: undefined,
    CURSOR_AUTH_TOKEN: input.credential.accessToken,
  };
}
