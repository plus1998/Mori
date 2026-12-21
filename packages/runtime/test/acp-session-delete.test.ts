import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ACP_SESSION_DELETE_FAILED_PREFIX,
  ACP_SESSION_DELETE_FALLBACK_LOG,
  ACP_SESSION_DIR_SYMLINK,
  ACP_SESSION_HOME_MISSING,
  ACP_SESSION_ID_INVALID,
  ACP_SESSION_PATH_NOT_DIR,
  acpSessionIdToDelete,
  agentSupportsSessionDelete,
  deleteGrokAcpSession,
  deleteGrokAcpSessionsBatch,
  isAcpSessionDeleteMethodNotFound,
  removeGrokAcpSessionDir,
  resolveGrokAcpSessionDir,
  resolveGrokAcpSessionsDir,
} from "../src/acp-session-delete.js";

test("agentSupportsSessionDelete is true only for delete object", () => {
  expect(agentSupportsSessionDelete({ agentCapabilities: { sessionCapabilities: { delete: {} } } })).toBe(
    true,
  );
  expect(agentSupportsSessionDelete({ agentCapabilities: { sessionCapabilities: { list: {} } } })).toBe(
    false,
  );
  expect(agentSupportsSessionDelete({ agentCapabilities: { sessionCapabilities: { delete: null } } })).toBe(
    false,
  );
  expect(agentSupportsSessionDelete({ agentCapabilities: { sessionCapabilities: { delete: true } } })).toBe(
    false,
  );
  expect(agentSupportsSessionDelete({})).toBe(false);
});

test("acpSessionIdToDelete only returns trimmed ids for acp sessions", () => {
  expect(acpSessionIdToDelete({ coreKind: "acp", externalSessionId: " sess-1 " })).toBe("sess-1");
  expect(acpSessionIdToDelete({ coreKind: "claude", externalSessionId: "sess-1" })).toBeUndefined();
  expect(acpSessionIdToDelete({ coreKind: "acp", externalSessionId: "  " })).toBeUndefined();
  expect(acpSessionIdToDelete(undefined)).toBeUndefined();
});

test("resolveGrokAcpSessionsDir uses HOME on POSIX and USERPROFILE on Windows", () => {
  expect(resolveGrokAcpSessionsDir({ HOME: "/tmp/home" })).toBe(
    path.join("/tmp/home", ".grok", "acp-sessions"),
  );
  expect(resolveGrokAcpSessionsDir({ USERPROFILE: "C:\\Users\\a", HOME: "" })).toBe(
    path.join("C:\\Users\\a", ".grok", "acp-sessions"),
  );
  expect(() => resolveGrokAcpSessionsDir({})).toThrow(ACP_SESSION_HOME_MISSING);
});

test("resolveGrokAcpSessionDir rejects path traversal and illegal characters", () => {
  const env = { HOME: "/tmp/home" };
  expect(resolveGrokAcpSessionDir("  abc-123  ", env)).toBe(
    path.join("/tmp/home", ".grok", "acp-sessions", "abc-123"),
  );
  expect(() => resolveGrokAcpSessionDir("../x", env)).toThrow(ACP_SESSION_ID_INVALID);
  expect(() => resolveGrokAcpSessionDir("a/b", env)).toThrow(ACP_SESSION_ID_INVALID);
  expect(() => resolveGrokAcpSessionDir("a\\b", env)).toThrow(ACP_SESSION_ID_INVALID);
  expect(() => resolveGrokAcpSessionDir(".", env)).toThrow(ACP_SESSION_ID_INVALID);
  expect(() => resolveGrokAcpSessionDir("..", env)).toThrow(ACP_SESSION_ID_INVALID);
});

test("removeGrokAcpSessionDir deletes a real directory and treats missing as success", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "eco-acp-sess-"));
  const env = { HOME: root };
  const sessionId = "11111111-1111-1111-1111-111111111111";
  const dir = resolveGrokAcpSessionDir(sessionId, env);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "meta.json"), "{}");
  await removeGrokAcpSessionDir(sessionId, env);
  expect(await Bun.file(path.join(dir, "meta.json")).exists()).toBe(false);
  await removeGrokAcpSessionDir(sessionId, env);
});

test.skipIf(process.platform === "win32")("removeGrokAcpSessionDir refuses symlinks", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "eco-acp-sess-"));
  const env = { HOME: root };
  const sessions = resolveGrokAcpSessionsDir(env);
  await mkdir(sessions, { recursive: true });
  const linkId = "link-session-id";
  await symlink(sessions, path.join(sessions, linkId));
  await expect(removeGrokAcpSessionDir(linkId, env)).rejects.toThrow(ACP_SESSION_DIR_SYMLINK);
});

test("removeGrokAcpSessionDir refuses non-directories", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "eco-acp-sess-"));
  const env = { HOME: root };
  const sessions = resolveGrokAcpSessionsDir(env);
  await mkdir(sessions, { recursive: true });
  const fileId = "file-session-id";
  await writeFile(path.join(sessions, fileId), "nope");
  await expect(removeGrokAcpSessionDir(fileId, env)).rejects.toThrow(ACP_SESSION_PATH_NOT_DIR);
});

test("isAcpSessionDeleteMethodNotFound detects JSON-RPC method missing", () => {
  expect(isAcpSessionDeleteMethodNotFound(new Error('"Method not found": session/delete'))).toBe(true);
  expect(isAcpSessionDeleteMethodNotFound(new Error("Method not found"))).toBe(true);
  expect(isAcpSessionDeleteMethodNotFound(new Error("not authenticated"))).toBe(false);
});

test("deleteGrokAcpSession skips disk after protocol success", async () => {
  const removed: string[] = [];
  const logs: string[] = [];
  await deleteGrokAcpSession({
    sessionId: "sess-ok",
    tryProtocolDelete: async () => "deleted",
    removeLocalSessionDir: async (id) => {
      removed.push(id);
    },
    log: (line) => logs.push(line),
  });
  expect(removed).toEqual([]);
  expect(logs).toEqual([]);
});

test("deleteGrokAcpSession falls back to disk when protocol is unsupported", async () => {
  const removed: string[] = [];
  const logs: string[] = [];
  await deleteGrokAcpSession({
    sessionId: "sess-fb",
    tryProtocolDelete: async () => "unsupported",
    removeLocalSessionDir: async (id) => {
      removed.push(id);
    },
    log: (line) => logs.push(line),
  });
  expect(removed).toEqual(["sess-fb"]);
  expect(logs).toEqual([ACP_SESSION_DELETE_FALLBACK_LOG]);
});

test("deleteGrokAcpSession falls back when protocol throws method not found", async () => {
  const removed: string[] = [];
  await deleteGrokAcpSession({
    sessionId: "sess-32601",
    tryProtocolDelete: async () => {
      throw new Error('"Method not found": session/delete');
    },
    removeLocalSessionDir: async (id) => {
      removed.push(id);
    },
    log: () => {},
  });
  expect(removed).toEqual(["sess-32601"]);
});

test("deleteGrokAcpSession does not touch disk on other protocol errors", async () => {
  const removed: string[] = [];
  await expect(
    deleteGrokAcpSession({
      sessionId: "sess-auth",
      tryProtocolDelete: async () => {
        throw new Error("not authenticated");
      },
      removeLocalSessionDir: async (id) => {
        removed.push(id);
      },
    }),
  ).rejects.toThrow(`${ACP_SESSION_DELETE_FAILED_PREFIX}not authenticated`);
  expect(removed).toEqual([]);
});

test("deleteGrokAcpSession rejects illegal ids before protocol", async () => {
  let protocolCalled = false;
  await expect(
    deleteGrokAcpSession({
      sessionId: "../x",
      tryProtocolDelete: async () => {
        protocolCalled = true;
        return "deleted";
      },
      removeLocalSessionDir: async () => {},
    }),
  ).rejects.toThrow(ACP_SESSION_ID_INVALID);
  expect(protocolCalled).toBe(false);
});

test("deleteGrokAcpSession default spawn ENOENT falls back to disk without throw", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "eco-acp-sess-"));
  const sessionId = "22222222-2222-2222-2222-222222222222";
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: "",
    GROK_AGENT_EXECUTABLE: path.join(root, "no-such-agent"),
  };
  const dir = resolveGrokAcpSessionDir(sessionId, env);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "meta.json"), "{}");
  const logs: string[] = [];
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    await deleteGrokAcpSession({
      sessionId,
      env,
      log: (line) => logs.push(line),
    });
    await Bun.sleep(50);
    expect(existsSync(dir)).toBe(false);
    expect(logs).toEqual([ACP_SESSION_DELETE_FALLBACK_LOG]);
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("deleteGrokAcpSessionsBatch probes once on fallback and deletes valid dirs while reporting invalid ids", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "eco-acp-batch-"));
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: "",
    GROK_AGENT_EXECUTABLE: path.join(root, "no-such-agent"),
  };
  const validIds = ["sess-a", "sess-b", "sess-c"];
  for (const id of validIds) {
    const dir = resolveGrokAcpSessionDir(id, env);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "meta.json"), id);
  }
  const logs: string[] = [];
  const res = await deleteGrokAcpSessionsBatch({
    sessionIds: [...validIds, "../escape"],
    env,
    log: (line) => logs.push(line),
  });
  expect(res.deletedIds.sort()).toEqual(validIds);
  expect(res.errors["../escape"]).toBe(ACP_SESSION_ID_INVALID);
  expect(logs).toEqual([ACP_SESSION_DELETE_FALLBACK_LOG]);
  for (const id of validIds) {
    expect(existsSync(resolveGrokAcpSessionDir(id, env))).toBe(false);
  }
});
