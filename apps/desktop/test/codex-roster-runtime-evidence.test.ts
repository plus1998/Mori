import { expect, test } from "bun:test";
import path from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { removeCodexSessionRoleBundles, resolveCodexSessionRoleBundleRoot } from "@eco/runtime";
import { CodexLoginLifecycleStore } from "../src/main/codex-login-lifecycle-store";
import { CodexRosterRuntimeEvidence } from "../src/main/codex-roster-runtime-evidence";

const workspace = "/fixture/project";
const boot1 = { host: "fixture-host", boot: "one" };
const boot2 = { host: "fixture-host", boot: "two" };
const reopen = (db: DatabaseSync) => {
  const ledger = new CodexLoginLifecycleStore(db);
  ledger.initialize();
  return ledger;
};

test("restart then permanent delete: a proved exited owner retires only A's files and rows, archive/B never disappear", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "mori-roster-delete-reopen-"));
  const home = path.join(root, "codex");
  const file = path.join(root, "profile.sqlite");
  const directory = (id: string) => resolveCodexSessionRoleBundleRoot(home, id);
  let db = new DatabaseSync(file);
  try {
    let ledger = reopen(db);
    db.exec("CREATE TABLE roles(thread_id TEXT PRIMARY KEY); INSERT INTO roles VALUES ('Login-A'),('API-B'),('archive-C')");
    const runtime = new CodexRosterRuntimeEvidence<object>(ledger);
    runtime.recordBoot(boot1);
    const login = {}, api = {};
    for (const id of ["Login-A", "API-B", "archive-C"]) ledger.registerRosterScope(id, workspace, true);
    for (const dir of [directory("Login-A"), directory("API-B"), directory("archive-C"), path.join(home,"agents"), path.join(home,"eco-agent-bundles")]) {
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir,"fixture.toml"), "fixture");
    }
    runtime.begin("Login-A", workspace, login)("native-A");
    runtime.begin("API-B", workspace, api)("native-B");
    expect(runtime.onProcessExit(login, true)).toBe(true);
    db.close(); db = new DatabaseSync(file);
    ledger = reopen(db);
    ledger.beginCleanup("Login-A", workspace, "native-A"); // no call to reopen native thread
    ledger.beginCleanup("API-B", workspace, "native-B"); // this older holder is not proved gone
    expect(ledger.markTrackedCleanupReady("Login-A", boot1)).toBe(false); // no permanent tombstone yet
    ledger.markPermanent("Login-A");
    ledger.markPermanent("API-B");
    expect(ledger.markTrackedCleanupReady("Login-A", boot1)).toBe(true);
    expect(ledger.markTrackedCleanupReady("API-B", boot1)).toBe(false);
    await removeCodexSessionRoleBundles(home, "Login-A");
    expect(() => ledger.finishCleanup("Login-A", () => {
      db.exec("DELETE FROM roles WHERE thread_id='Login-A'");
      throw new Error("interrupted metadata cleanup");
    })).toThrow("interrupted metadata cleanup");
    expect(ledger.cleanupReceipts()).toHaveLength(2);
    expect(db.prepare("SELECT 1 FROM roles WHERE thread_id='Login-A'").get()).toBeDefined();
    db.close(); db = new DatabaseSync(file);
    ledger = reopen(db);
    await removeCodexSessionRoleBundles(home, "Login-A"); // crash between unlink and SQLite finalization
    expect(ledger.finishCleanup("Login-A", () => db.exec("DELETE FROM roles WHERE thread_id='Login-A'"))).toBe(true);
    expect(ledger.finishCleanup("Login-A")).toBe(false);
    expect(ledger.cleanupReceipts().map(item => item.thread_id)).toEqual(["API-B"]);
    expect(await readFile(path.join(directory("API-B"),"fixture.toml"),"utf8")).toBe("fixture");
    expect(await readFile(path.join(directory("archive-C"),"fixture.toml"),"utf8")).toBe("fixture");
    expect(await readFile(path.join(home,"agents/fixture.toml"),"utf8")).toBe("fixture");
    expect(await readFile(path.join(home,"eco-agent-bundles/fixture.toml"),"utf8")).toBe("fixture");
    expect(db.prepare("SELECT thread_id FROM roles ORDER BY thread_id").all()).toEqual([{thread_id:"API-B"},{thread_id:"archive-C"}]);
  } finally { db.close(); await rm(root, { force: true, recursive: true }); }
});

test("first send: no native ID is only safe if the known configuration was never exposed or its actual holder exited", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const ledger = reopen(db);
    const evidence = new CodexRosterRuntimeEvidence<object>(ledger);
    const runtime = {};
    for (const id of ["before-RPC", "lost-start-reply", "legacy-unknown"])
      ledger.registerRosterScope(id, workspace, id !== "legacy-unknown");
    evidence.begin("lost-start-reply", workspace, runtime); // crash/timeout before a native ID is returned
    for (const id of ["before-RPC", "lost-start-reply", "legacy-unknown"]) {
      ledger.beginCleanup(id, workspace);
      ledger.markPermanent(id);
    }
    expect(ledger.markTrackedCleanupReady("before-RPC")).toBe(true);
    expect(ledger.markTrackedCleanupReady("lost-start-reply")).toBe(false);
    expect(ledger.markTrackedCleanupReady("legacy-unknown")).toBe(false);
    expect(() => evidence.begin("before-RPC", workspace, {})).toThrow("正在永久删除");
    expect(evidence.onProcessExit({}, true)).toBe(false);
    expect(evidence.onProcessExit(runtime, true)).toBe(true);
    expect(ledger.markTrackedCleanupReady("lost-start-reply")).toBe(true);
  } finally { db.close(); }
});

test("untracked history, unknown native attempts, reused IDs and launcher loss never authorize guessing", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const ledger = reopen(db);
    const evidence = new CodexRosterRuntimeEvidence<object>(ledger);
    evidence.recordBoot(boot1);
    ledger.registerRosterScope("A", workspace, true);
    const client1 = {}, client2 = {};
    evidence.begin("A", workspace, client1, "native-A");
    evidence.begin("A", workspace, client2); // another runtime; this RPC may have created an unmapped root
    ledger.beginCleanup("A", workspace, "native-A");
    ledger.markPermanent("A");
    const [old, unknown] = ledger.rosterUses("A");
    expect(old?.native_thread_id).toBe("native-A");
    expect(unknown?.native_thread_id).toBeNull();
    ledger.releaseRosterUse("A", unknown!.runtime_id, "native-A");
    expect(ledger.rosterUses("A")).toHaveLength(2);
    ledger.releaseRosterUse("A", old!.runtime_id, "native-A");
    expect(ledger.markTrackedCleanupReady("A", boot1)).toBe(false);
    expect(evidence.onProcessExit(client2, false)).toBe(false); // only the wrapper exited
    ledger.releaseRosterUsesFromEarlierBoot("A", { host: "different-host", boot: "two" });
    expect(ledger.markTrackedCleanupReady("A", { host: "different-host", boot: "two" })).toBe(false);
    ledger.releaseRosterUsesFromEarlierBoot("A", boot2);
    expect(ledger.markTrackedCleanupReady("A", boot2)).toBe(true);

    ledger.beginCleanup("legacy", workspace, "old-native");
    ledger.markPermanent("legacy");
    expect(ledger.markTrackedCleanupReady("legacy", boot1)).toBe(false); // app restart only
    expect(ledger.markTrackedCleanupReady("legacy", { host: "different-host", boot: "two" })).toBe(false);
    expect(ledger.markTrackedCleanupReady("legacy", boot2)).toBe(true); // verified actual same-host reboot
  } finally { db.close(); }
});

test("known native reply binds a pending use atomically and a failed old deletion cannot erase live ownership", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const ledger = reopen(db);
    const runtime = new CodexRosterRuntimeEvidence<object>(ledger);
    ledger.registerRosterScope("A", workspace, true);
    const client = {};
    const confirm = runtime.begin("A", workspace, client);
    confirm("native-A"); confirm("native-A");
    const [use] = ledger.rosterUses("A");
    expect(ledger.rosterUses("A")).toHaveLength(1);
    expect(use).toMatchObject({ native_thread_id: "native-A", slot: "native:native-A" });
    expect(runtime.getExactClient(use!.runtime_id)).toBe(client);
    ledger.beginCleanup("A", workspace, "native-A");
    expect(ledger.proveCleanupClosed("A", "native-A")).toBe(true); // a pre-ledger receipt is not ownership proof
    ledger.markPermanent("A");
    expect(ledger.markTrackedCleanupReady("A")).toBe(false);
    expect(ledger.finishCleanup("A")).toBe(false);
    ledger.releaseRosterUse("A", use!.runtime_id, "native-A");
    expect(ledger.markTrackedCleanupReady("A")).toBe(true);
  } finally { db.close(); }
});

test("additive migration keeps the old tombstone but does not upgrade its old closure flag into current proof", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE codex_roster_cleanup (thread_id TEXT PRIMARY KEY, workspace_path TEXT NOT NULL,
      native_thread_id TEXT, verified_closed INTEGER NOT NULL, permanent INTEGER NOT NULL);
      INSERT INTO codex_roster_cleanup VALUES ('previous-release', '/fixture/project', 'old-native',1,1);`);
    const ledger = reopen(db);
    expect(ledger.cleanupReceipts()).toMatchObject([{ thread_id: "previous-release", permanent: 1,
      verified_closed: 1, ownership_proof: 0 }]);
    expect(ledger.finishCleanup("previous-release")).toBe(false);
    ledger.recordRosterTrackingEpoch(boot1);
    expect(ledger.markTrackedCleanupReady("previous-release", boot1)).toBe(false);
    expect(ledger.markTrackedCleanupReady("previous-release", boot2)).toBe(true);
    expect(ledger.finishCleanup("previous-release")).toBe(true);
  } finally { db.close(); }
});

test("a mismatched native resume is refused without forgetting either possible native holder", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const ledger = reopen(db);
    const runtime = new CodexRosterRuntimeEvidence<object>(ledger);
    ledger.registerRosterScope("A", workspace, true);
    const client = {};
    const bind = runtime.begin("A", workspace, client, "expected-native");
    expect(() => bind("unexpected-native")).toThrow("没有保留原会话身份");
    expect(ledger.rosterUses("A").map(use => use.native_thread_id)).toEqual(["expected-native", "unexpected-native"]);
    ledger.beginCleanup("A", workspace, "expected-native");
    ledger.markPermanent("A");
    ledger.releaseRosterUse("A", ledger.rosterUses("A")[0]!.runtime_id, "expected-native");
    expect(ledger.markTrackedCleanupReady("A")).toBe(false);
  } finally { db.close(); }
});
