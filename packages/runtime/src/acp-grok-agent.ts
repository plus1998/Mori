import {
  type ChildProcess,
  execFileSync,
  type SpawnOptions,
} from "node:child_process";
import { existsSync as defaultExistsSync } from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  disposeAllManagedProcesses,
  getManagedProcess,
  type ManagedProcess,
  type SpawnManagedProcessOptions,
  resetManagedProcessesForTests,
  spawnManagedProcess,
} from "./managed-process.js";

/** Grok ACP entry — never `--print` / stream-json. */
export const GROK_ACP_ARGS = ["acp"] as const;

export type ResolveGrokAgentExecutableOptions = {
  /** Test seam for HOME candidate probing. */
  existsSync?: (path: string) => boolean;
  env?: NodeJS.ProcessEnv;
  /** Test seam for PATH lookup (defaults to `where.exe` / `which`). */
  which?: (name: string, env: NodeJS.ProcessEnv) => string | undefined;
};

export type SpawnGrokAcpOptions = {
  executable?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** Test seam — defaults to `node:child_process.spawn`. */
  spawnFn?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
  /** Test seams for Job / process-group ownership. */
  managed?: Pick<
    SpawnManagedProcessOptions,
    "platform" | "createJob" | "killFn" | "execFileSyncFn" | "posixGraceMs" | "log"
  >;
};

const GROK_ACP_STDERR_LIMIT = 32 * 1024;
const SENSITIVE_STDERR_VALUE =
  /(authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|device[_-]?secret|client[_-]?secret|password)["']?\s*[:=]\s*["']?(?:bearer\s+)?([^\s,"';}]+)["']?/gi;
const SENSITIVE_URL_VALUE =
  /([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|secret|token)=)[^&#\s]+/gi;
const BEARER_STDERR_VALUE = /\bbearer\s+[^\s,;]+/gi;
const JWT_STDERR_VALUE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const COMMON_API_KEY_VALUE = /\b(?:sk|ck|key)-[A-Za-z0-9_-]{12,}\b/g;

export interface GrokAcpDiagnostics {
  readonly stderr: string;
  readonly exitCode?: number;
  readonly exitSignal?: NodeJS.Signals;
}

const grokAcpDiagnostics = new WeakMap<ChildProcess, GrokAcpDiagnostics>();

/** Bounded, redacted diagnostics captured from Grok ACP stderr and exit. */
export function getGrokAcpDiagnostics(child: ChildProcess): GrokAcpDiagnostics {
  return grokAcpDiagnostics.get(child) ?? { stderr: "" };
}

export function redactGrokAcpStderr(value: string): string {
  return value
    .replace(SENSITIVE_STDERR_VALUE, (_match, name: string) => `${name}=[REDACTED]`)
    .replace(SENSITIVE_URL_VALUE, "$1[REDACTED]")
    .replace(BEARER_STDERR_VALUE, "Bearer [REDACTED]")
    .replace(JWT_STDERR_VALUE, "[REDACTED_JWT]")
    .replace(COMMON_API_KEY_VALUE, "[REDACTED_API_KEY]");
}

export function captureGrokAcpDiagnostics(child: ChildProcess): void {
  let stderr = "";
  const decoder = new StringDecoder("utf8");
  const update = (next: Partial<GrokAcpDiagnostics>) => {
    grokAcpDiagnostics.set(child, {
      ...getGrokAcpDiagnostics(child),
      ...next,
    });
  };
  const append = (value: string) => {
    stderr = `${stderr}${value}`.slice(-GROK_ACP_STDERR_LIMIT);
    update({ stderr: redactGrokAcpStderr(stderr).trim() });
  };
  child.stderr?.on("data", (chunk: Buffer | string) => {
    append(typeof chunk === "string" ? chunk : decoder.write(chunk));
  });
  child.stderr?.once("end", () => {
    const remainder = decoder.end();
    if (remainder) append(remainder);
  });
  child.once("exit", (code, signal) => {
    update({
      ...(typeof code === "number" ? { exitCode: code } : {}),
      ...(signal ? { exitSignal: signal } : {}),
    });
  });
}

/**
 * Resolve a bare command name on PATH: `where.exe` on Windows, `which` elsewhere.
 * Returns the first hit (full path) or undefined. On Windows this is what finds
 * `.cmd` shims, which `spawn(name)` cannot resolve by itself (CreateProcess only
 * tries `.exe`).
 */
function defaultWhich(name: string, env: NodeJS.ProcessEnv): string | undefined {
  try {
    if (process.platform === "win32") {
      const out = execFileSync("where.exe", [name], {
        env,
        stdio: ["ignore", "pipe", "ignore"],
      });
      return out
        .toString()
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);
    }
    const out = execFileSync("which", [name], {
      env,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const first = out.toString().split("\n")[0]?.trim();
    return first || undefined;
  } catch {
    return undefined;
  }
}

/** True when the executable is a Windows .cmd/.bat/.com shim (not directly spawnable). */
export function isWindowsShellScript(executable: string): boolean {
  return process.platform === "win32" && /\.(cmd|bat|com)$/i.test(path.basename(executable));
}

function quoteWindowsCmdArg(arg: string): string {
  if (!arg) return '""';
  if (!/[\s"&|<>^%]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

/**
 * Spawns Windows `.cmd`/`.bat` shims via `cmd.exe /d /s /c`.
 *
 * Why not `shell: true`: Node's argument quoting escapes backslashes, and
 * cmd.exe then mangles Windows paths (e.g. `C:\x\y.cmd` → `C:xy.cmd`).
 * Verbatim args keep the command line untouched for cmd.
 * Plain executables pass through unchanged.
 */
export function wrapForWindowsShellScript(
  executable: string,
  args: readonly string[],
): {
  command: string;
  args: string[];
  windowsVerbatimArguments: boolean;
} {
  if (!isWindowsShellScript(executable)) {
    return { command: executable, args: [...args], windowsVerbatimArguments: false };
  }
  const formattedArgs = args.map(quoteWindowsCmdArg).join(" ");
  const commandLine = formattedArgs ? `"${executable}" ${formattedArgs}` : `"${executable}"`;
  return {
    command: "cmd.exe",
    args: ["/d", "/s", "/c", commandLine],
    windowsVerbatimArguments: true,
  };
}

export function resolveGrokAgentExecutable(
  explicit?: string,
  options: ResolveGrokAgentExecutableOptions = {},
): string {
  const env = options.env ?? process.env;
  const exists = options.existsSync ?? defaultExistsSync;
  const configured =
    explicit?.trim() || env.GROK_EXECUTABLE?.trim();
  if (configured) return configured;
  const home = env.HOME?.trim();
  const userProfile = env.USERPROFILE?.trim();
  const grokHome = env.GROK_HOME?.trim();
  const isWin = process.platform === "win32" || Boolean(env.LOCALAPPDATA && !home);
  const binary = isWin ? "grok.exe" : "grok";
  const candidates = [
    ...(grokHome ? [path.join(grokHome, "bin", binary)] : []),
    ...(userProfile ? [path.join(userProfile, ".grok", "bin", binary)] : []),
    ...(home ? [path.join(home, ".grok", "bin", binary), path.join(home, ".local", "bin", binary)] : []),
  ];
  for (const candidate of candidates) {
    if (candidate && exists(candidate)) return candidate;
  }
  const which = options.which ?? defaultWhich;
  const fromPath = which("grok", env);
  if (fromPath) return fromPath;
  return "grok";
}

export type KillProcessTreeOptions = {
  platform?: NodeJS.Platform;
  execFileSyncFn?: typeof execFileSync;
  killFn?: (pid: number, signal?: NodeJS.Signals | number) => boolean;
};

/**
 * @deprecated Prefer {@link killChildProcessTree} / ManagedProcess.dispose.
 * Kept for tests that assert taskkill / killpg argument shapes.
 */
export function killProcessTree(pid: number, options: KillProcessTreeOptions = {}): void {
  if (!Number.isInteger(pid) || pid <= 0) {
    return;
  }
  const platform = options.platform ?? process.platform;
  if (platform === "win32") {
    const exec = options.execFileSyncFn ?? execFileSync;
    try {
      exec("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {
      // Process may already be gone.
    }
    return;
  }
  const kill = options.killFn ?? ((target, signal) => process.kill(target, signal));
  try {
    kill(-pid, "SIGKILL");
  } catch {
    try {
      kill(pid, "SIGKILL");
    } catch {
      // Process may already be gone.
    }
  }
}

/**
 * Kill an ACP child and its full process tree (Job / process group / taskkill).
 * Uses the ManagedProcess registered at spawn when present.
 */
export function killChildProcessTree(
  child: ChildProcess,
  options: KillProcessTreeOptions = {},
): void {
  const managed = getManagedProcess(child);
  if (managed) {
    managed.dispose();
    return;
  }
  // Legacy / test fakes without ManagedProcess registration.
  const pid = child.pid;
  if (typeof pid === "number" && pid > 0) {
    killProcessTree(pid, options);
  }
  try {
    if (!child.killed) {
      child.kill("SIGKILL");
    }
  } catch {
    // process may already be gone
  }
}

/**
 * Dispose every Grok ACP tree this process still tracks (app quit).
 * Does not scan the machine for other programs' agents.
 */
export function killTrackedGrokAcpProcesses(_options: KillProcessTreeOptions = {}): number {
  return disposeAllManagedProcesses();
}

/** Test seam — reset tracked managed ACP processes between cases. */
export function resetTrackedGrokAcpPidsForTests(): void {
  resetManagedProcessesForTests();
}

export function spawnGrokAcpProcess(options: SpawnGrokAcpOptions = {}): ChildProcess {
  // options.env is a partial override (e.g. { CURSOR_API_KEY }); merge over
  // process.env so discovery keeps HOME/LOCALAPPDATA/PATH.
  const executable = resolveGrokAgentExecutable(options.executable, {
    env: { ...process.env, ...(options.env ?? {}) },
  });
  const target = wrapForWindowsShellScript(executable, GROK_ACP_ARGS);
  const managed = spawnManagedProcess({
    command: target.command,
    args: target.args,
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    env: { ...process.env, ...options.env },
    stdio: ["pipe", "pipe", "pipe"],
    ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    ...(options.spawnFn ? { spawnFn: options.spawnFn } : {}),
    log:
      options.managed?.log ??
      ((line) => {
        process.stderr.write(`${line}\n`);
      }),
    ...(options.managed?.platform !== undefined ? { platform: options.managed.platform } : {}),
    ...(options.managed?.createJob !== undefined ? { createJob: options.managed.createJob } : {}),
    ...(options.managed?.killFn ? { killFn: options.managed.killFn } : {}),
    ...(options.managed?.execFileSyncFn ? { execFileSyncFn: options.managed.execFileSyncFn } : {}),
    ...(options.managed?.posixGraceMs !== undefined
      ? { posixGraceMs: options.managed.posixGraceMs }
      : {}),
  });
  const child = managed.child;
  captureGrokAcpDiagnostics(child);
  // Spawn failures (e.g. ENOENT when Grok is not installed) surface as an
  // async `error` event; without at least one listener the Electron main
  // process dies with an uncaught exception. This listener makes the event
  // safe to consume later via grokAcpSpawnError().
  child.on("error", () => {});
  return child;
}

/** Return the ManagedProcess for an ACP child when spawn registered one. */
export function getGrokAcpManagedProcess(child: ChildProcess): ManagedProcess | undefined {
  return getManagedProcess(child);
}

/**
 * Rejects when the child process emits `error` (e.g. spawn ENOENT).
 * Stays pending if the child exits without an error.
 * Never produces an unhandled rejection, even if the caller stops awaiting.
 */
export function grokAcpSpawnError(child: ChildProcess): Promise<never> {
  const failed = new Promise<never>((_resolve, reject) => {
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onExit = () => {
      cleanup();
    };
    const cleanup = () => {
      child.removeListener("error", onError);
      child.removeListener("exit", onExit);
    };
    child.once("error", onError);
    child.once("exit", onExit);
  });
  // Guard: callers may race this against a handshake that finishes first, or
  // drop it entirely (run already ended) — keep it a no-op in those cases.
  failed.catch(() => {});
  return failed;
}
