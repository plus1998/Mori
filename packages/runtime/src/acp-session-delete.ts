import { ChildStdinError, watchChildStdin } from "./child-stdin";
import { lstat, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { AcpClient } from "./acp-client.js";
import { grokAcpSpawnError, killChildProcessTree, spawnGrokAcpProcess } from "./acp-grok-agent.js";
import { AcpJsonRpcPeer } from "./acp-jsonrpc.js";

export const ACP_SESSION_ID_INVALID = "ACP 会话 id 非法，拒绝删除本地目录。";
export const ACP_SESSION_DIR_SYMLINK = "ACP 会话目录是符号链接，拒绝删除。";
export const ACP_SESSION_PATH_NOT_DIR = "ACP 会话路径不是目录，拒绝删除。";
export const ACP_SESSION_HOME_MISSING = "ACP 会话目录无法解析：缺少 HOME / USERPROFILE。";

const SESSION_ID_RE = /^[A-Za-z0-9._-]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function agentSupportsSessionDelete(initializeResult: {
  agentCapabilities?: { sessionCapabilities?: unknown };
}): boolean {
  const caps = initializeResult.agentCapabilities?.sessionCapabilities;
  return isRecord(caps) && isRecord(caps.delete);
}

export function acpSessionIdToDelete(
  session:
    | {
        coreKind?: string;
        externalSessionId?: string;
      }
    | undefined,
): string | undefined {
  if (session?.coreKind !== "acp") return undefined;
  const id = session.externalSessionId?.trim();
  return id ? id : undefined;
}

export function resolveGrokAcpSessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.GROK_HOME?.trim()) return path.join(env.GROK_HOME.trim(), "acp-sessions");
  const home = env.USERPROFILE?.trim() || env.HOME?.trim();
  if (!home) {
    throw new Error(ACP_SESSION_HOME_MISSING);
  }
  return path.join(home, ".grok", "acp-sessions");
}

export function resolveGrokAcpSessionDir(sessionId: string, env: NodeJS.ProcessEnv = process.env): string {
  const id = sessionId.trim();
  if (!SESSION_ID_RE.test(id) || id === "." || id === "..") {
    throw new Error(ACP_SESSION_ID_INVALID);
  }
  const sessionsDir = resolveGrokAcpSessionsDir(env);
  const dir = path.join(sessionsDir, id);
  if (path.basename(dir) !== id || path.dirname(dir) !== sessionsDir) {
    throw new Error(ACP_SESSION_ID_INVALID);
  }
  return dir;
}

export function resolveGrokSessionsDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const grokHome = env.GROK_HOME?.trim();
  if (grokHome) return path.join(grokHome, "sessions");
  const home = env.USERPROFILE?.trim() || env.HOME?.trim();
  return home ? path.join(home, ".grok", "sessions") : undefined;
}

async function removeGrokSessionDirs(sessionId: string, env: NodeJS.ProcessEnv): Promise<void> {
  const sessionsRoot = resolveGrokSessionsDir(env);
  if (!sessionsRoot) return;
  let cwdGroups: import("node:fs").Dirent[];
  try {
    cwdGroups = await readdir(sessionsRoot, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    return;
  }
  for (const group of cwdGroups) {
    if (!group.isDirectory() || group.isSymbolicLink()) continue;
    const candidate = path.join(sessionsRoot, String(group.name), sessionId);
    if (path.basename(candidate) !== sessionId) continue;
    let st;
    try {
      st = await lstat(candidate);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") continue;
      throw error;
    }
    if (st.isSymbolicLink()) {
      throw new Error(ACP_SESSION_DIR_SYMLINK);
    }
    if (!st.isDirectory()) {
      throw new Error(ACP_SESSION_PATH_NOT_DIR);
    }
    await rm(candidate, { recursive: true, force: true });
  }
}

export async function removeGrokAcpSessionDir(
  sessionId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const dir = resolveGrokAcpSessionDir(sessionId, env);
  const id = sessionId.trim();
  await removeGrokSessionDirs(id, env);
  let st;
  try {
    st = await lstat(dir);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  }
  if (st.isSymbolicLink()) {
    throw new Error(ACP_SESSION_DIR_SYMLINK);
  }
  if (!st.isDirectory()) {
    throw new Error(ACP_SESSION_PATH_NOT_DIR);
  }
  await rm(dir, { recursive: true, force: true });
}

export const ACP_SESSION_DELETE_FAILED_PREFIX = "ACP session/delete 失败：";
export const ACP_SESSION_DELETE_FALLBACK_LOG = "Grok ACP 未声明 session/delete，改删本地会话目录。";

export function isAcpSessionDeleteMethodNotFound(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /method not found/i.test(message);
}

async function defaultTryProtocolDelete(
  sessionId: string,
  env?: NodeJS.ProcessEnv,
): Promise<"deleted" | "unsupported"> {
  const child = spawnGrokAcpProcess({ ...(env ? { env } : {}) });
  const spawnFailure = grokAcpSpawnError(child);
  let peer: AcpJsonRpcPeer | undefined;
  let readlineClosed = false;
  try {
    if (!child.stdin || !child.stdout) {
      throw new Error("ACP process requires piped stdin/stdout");
    }
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    peer = new AcpJsonRpcPeer({
      write: (line) => {
        child.stdin!.write(line);
      },
      onLine: (cb) => {
        rl.on("line", cb);
      },
    });
    const closeRl = () => {
      if (readlineClosed) return;
      readlineClosed = true;
      rl.close();
    };
    watchChildStdin(child.stdin, "acp.delete", child.pid, error => peer?.dispose(error));
    child.once("exit", () => {
      peer?.dispose();
      closeRl();
    });
    const client = new AcpClient({
      peer,
      clientInfo: { name: "eco", version: "0.0.0" },
    });
    const handshake = (async () => {
      const init = await client.initialize();
      client.confInitialized();
      return init;
    })();
    // Same guard as grokAcpSpawnError: if spawn ENOENT wins the race,
    // finally peer.dispose() rejects in-flight initialize — must not become
    // an unhandledRejection. Attach before race so the losing branch is observed.
    handshake.catch(() => {});
    const init = await Promise.race([handshake, spawnFailure]);
    if (!agentSupportsSessionDelete(init)) {
      return "unsupported";
    }
    try {
      await client.deleteSession({ sessionId });
      return "deleted";
    } catch (error) {
      if (isAcpSessionDeleteMethodNotFound(error)) {
        return "unsupported";
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${ACP_SESSION_DELETE_FAILED_PREFIX}${message}`);
    }
  } catch (error) {
    if (isAcpSessionDeleteMethodNotFound(error)) {
      return "unsupported";
    }
    if (error instanceof ChildStdinError || (error instanceof Error && error.message.startsWith(ACP_SESSION_DELETE_FAILED_PREFIX))) {
      throw error;
    }
    return "unsupported";
  } finally {
    peer?.dispose();
    killChildProcessTree(child);
  }
}

export async function deleteGrokAcpSession(input: {
  sessionId: string;
  env?: NodeJS.ProcessEnv;
  tryProtocolDelete?: (sessionId: string) => Promise<"deleted" | "unsupported">;
  removeLocalSessionDir?: (sessionId: string) => Promise<void>;
  log?: (line: string) => void;
}): Promise<void> {
  const env = input.env;
  resolveGrokAcpSessionDir(input.sessionId, env);
  const tryProtocol = input.tryProtocolDelete ?? ((id) => defaultTryProtocolDelete(id, env));
  const removeDir = input.removeLocalSessionDir ?? ((id) => removeGrokAcpSessionDir(id, env));
  const log = input.log ?? ((line) => process.stderr.write(`[eco] ${line}\n`));

  let outcome: "deleted" | "unsupported";
  try {
    outcome = await tryProtocol(input.sessionId);
  } catch (error) {
    if (isAcpSessionDeleteMethodNotFound(error)) {
      outcome = "unsupported";
    } else {
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith(ACP_SESSION_DELETE_FAILED_PREFIX)) {
        throw error;
      }
      throw new Error(`${ACP_SESSION_DELETE_FAILED_PREFIX}${message}`);
    }
  }
  if (outcome === "deleted") {
    return;
  }
  log(ACP_SESSION_DELETE_FALLBACK_LOG);
  await removeDir(input.sessionId);
}

export interface BatchGrokSessionDeleteResult {
  deletedIds: string[];
  errors: Record<string, string>;
}

/**
 * Delete multiple Grok ACP sessions while reusing a single ACP process probe
 * and JSON-RPC connection instead of spawning one CLI process per conversation.
 */
export async function deleteGrokAcpSessionsBatch(input: {
  sessionIds: readonly string[];
  env?: NodeJS.ProcessEnv;
  removeLocalSessionDir?: (sessionId: string) => Promise<void>;
  log?: (line: string) => void;
  concurrency?: number;
}): Promise<BatchGrokSessionDeleteResult> {
  const uniqueIds = [...new Set(input.sessionIds.map((id) => id.trim()).filter(Boolean))];
  const deletedIds: string[] = [];
  const errors: Record<string, string> = {};
  if (uniqueIds.length === 0) {
    return { deletedIds, errors };
  }

  const env = input.env;
  const removeDir = input.removeLocalSessionDir ?? ((id) => removeGrokAcpSessionDir(id, env));
  const log = input.log ?? ((line) => process.stderr.write(`[eco] ${line}\n`));
  const validIds: string[] = [];
  for (const id of uniqueIds) {
    try {
      resolveGrokAcpSessionDir(id, env);
      validIds.push(id);
    } catch (error) {
      errors[id] = error instanceof Error ? error.message : String(error);
    }
  }
  if (validIds.length === 0) {
    return { deletedIds, errors };
  }

  // Probe protocol capability once with a single ACP process.
  const child = spawnGrokAcpProcess({ ...(env ? { env } : {}) });
  const spawnFailure = grokAcpSpawnError(child);
  let peer: AcpJsonRpcPeer | undefined;
  let readlineClosed = false;
  let protocolSupported = false;
  let fallbackIds: string[] = [];

  try {
    if (!child.stdin || !child.stdout) {
      throw new Error("ACP process requires piped stdin/stdout");
    }
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    peer = new AcpJsonRpcPeer({
      write: (line) => {
        child.stdin!.write(line);
      },
      onLine: (cb) => {
        rl.on("line", cb);
      },
    });
    const closeRl = () => {
      if (readlineClosed) return;
      readlineClosed = true;
      rl.close();
    };
    watchChildStdin(child.stdin, "acp.delete", child.pid, error => peer?.dispose(error));
    child.once("exit", () => {
      peer?.dispose();
      closeRl();
    });
    const client = new AcpClient({
      peer,
      clientInfo: { name: "eco", version: "0.0.0" },
    });
    const handshake = (async () => {
      const init = await client.initialize();
      client.confInitialized();
      return init;
    })();
    handshake.catch(() => {});
    const init = await Promise.race([handshake, spawnFailure]);
    protocolSupported = agentSupportsSessionDelete(init);
    if (!protocolSupported) {
      fallbackIds = [...validIds];
    } else {
      for (let index = 0; index < validIds.length; index += 1) {
        const sessionId = validIds[index]!;
        try {
          await client.deleteSession({ sessionId });
          deletedIds.push(sessionId);
        } catch (error) {
          if (isAcpSessionDeleteMethodNotFound(error)) {
            fallbackIds = validIds.slice(index);
            break;
          }
          const message = error instanceof Error ? error.message : String(error);
          errors[sessionId] = `${ACP_SESSION_DELETE_FAILED_PREFIX}${message}`;
        }
      }
    }
  } catch (error) {
    if (!(error instanceof ChildStdinError) && (isAcpSessionDeleteMethodNotFound(error) || !protocolSupported)) {
      fallbackIds = [...validIds];
    } else {
      const message = error instanceof Error ? error.message : String(error);
      for (const id of validIds) {
        if (!deletedIds.includes(id) && !(id in errors)) {
          errors[id] = message.startsWith(ACP_SESSION_DELETE_FAILED_PREFIX)
            ? message
            : `${ACP_SESSION_DELETE_FAILED_PREFIX}${message}`;
        }
      }
    }
  } finally {
    peer?.dispose();
    killChildProcessTree(child);
  }

  if (fallbackIds.length > 0) {
    log(ACP_SESSION_DELETE_FALLBACK_LOG);
    const maxConcurrency = Math.max(1, Math.min(16, input.concurrency ?? 8));
    let cursor = 0;
    const workers = Array.from({ length: Math.min(maxConcurrency, fallbackIds.length) }, async () => {
      while (cursor < fallbackIds.length) {
        const id = fallbackIds[cursor]!;
        cursor += 1;
        try {
          await removeDir(id);
          deletedIds.push(id);
        } catch (error) {
          errors[id] = error instanceof Error ? error.message : String(error);
        }
      }
    });
    await Promise.all(workers);
  }

  return { deletedIds, errors };
}
