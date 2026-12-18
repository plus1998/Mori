import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { CodexLoginLifecycleStore, codexLoginIntentFingerprint } from "../src/main/codex-login-lifecycle-store";

function state(db: DatabaseSync) {
  const ledger = new CodexLoginLifecycleStore(db);
  ledger.initialize();
  const v2 = new ConversationV2Store(db);
  v2.initialize();
  return { ledger, v2 };
}
const attachment = { mediaType: "image/png", contentRef: `sha256:${"a".repeat(64)}`, byteLength: 67 };
function accept(v2: ConversationV2Store, threadId: string, requestId: string, first: boolean, role = "role-17", rollback = false) {
  const fingerprint = codexLoginIntentFingerprint([threadId, role, 1, "Synthetic request"]);
  return v2.sendMessage({
    principalId: "desktop-local", conversationId: threadId, clientCommandId: requestId,
    text: "Synthetic request", attachments: [attachment],
  }, { ...(first ? { inCurrentTransaction: true as const } : {}), localIntentFingerprint: fingerprint,
    onAccepted: (db, response) => {
      new CodexLoginLifecycleStore(db).accept({
        threadId, requestId, requestFingerprint: fingerprint, start: first, rosterRevision: 1,
        roleId: role, messageId: response.messageId,
      });
      if (rollback) throw new Error("injected write failure");
    },
  });
}

test("named continuation is accepted atomically with its image and its original role; duplicate does not accept again", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const { ledger, v2 } = state(db);
    expect(() => accept(v2, "A", "case-rollback", false, "role-17", true)).toThrow("injected write failure");
    expect(ledger.get("case-rollback")).toBeUndefined();
    const sent = accept(v2, "A", "case-rollback", false);
    expect(v2.getMessage("A", sent.messageId)?.attachments).toEqual([attachment]);
    expect(ledger.forMessage("A", sent.messageId)?.roleId).toBe("role-17");
    expect(ledger.forMessage("B", sent.messageId)).toBeUndefined();
    expect(accept(v2, "A", "case-rollback", false)).toEqual(sent);
    expect(() => accept(v2, "A", "case-rollback", false, "same-name-different-role")).toThrow();
    expect(ledger.interrupted()).toHaveLength(1);
  } finally { db.close(); }
});

test("real SQLite reopen distinguishes loss before RPC, after RPC, and after exact native acknowledgment", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "mori-codex-login-receipts-"));
  const file = path.join(tmp, "app.sqlite");
  let db = new DatabaseSync(file);
  try {
    let { ledger, v2 } = state(db);
    db.exec("BEGIN IMMEDIATE");
    const first = accept(v2, "A", "preflight", true);
    db.exec("COMMIT");
    const b = accept(v2, "B", "after-write", false);
    const c = accept(v2, "C", "after-ack", false);
    expect(ledger.attempt("after-write", "wrong-thread", 1, "role-17", "native-B")).toBeFalse();
    expect(ledger.attempt("after-write", "B", 2, "role-17", "native-B")).toBeFalse();
    expect(ledger.attempt("after-write", "B", 1, "wrong-role", "native-B")).toBeFalse();
    expect(ledger.attempt("after-write", "B", 1, "role-17", "native-B")).toBeTrue();
    expect(ledger.attempt("after-write", "B", 1, "role-17", "native-B")).toBeFalse();
    expect(ledger.attempt("after-ack", "C", 1, "role-17", "native-C")).toBeTrue();
    expect(ledger.confirm("after-ack", "C", "wrong-native", "turn-C")).toBeFalse();
    expect(ledger.confirm("after-ack", "C", "native-C", "turn-C")).toBeTrue();
    db.close();
    db = new DatabaseSync(file);
    ({ ledger, v2 } = state(db));
    expect(ledger.interrupted().map(x => x.requestId)).toEqual(["preflight", "after-write"]);
    expect(ledger.settleLocalFailure("preflight", "A")?.status).toBe("not_sent");
    expect(ledger.settleLocalFailure("after-write", "B")?.status).toBe("unknown");
    expect(ledger.settleLocalFailure("after-ack", "C")).toMatchObject({ status: "confirmed", nativeTurnId: "turn-C" });
    expect(ledger.confirmedUnfinalized()).toHaveLength(1);
    expect(ledger.interrupted()).toHaveLength(2); // another crash before V2 projection is also recoverable
    expect(v2.getMessage("A", first.messageId)?.attachments).toEqual([attachment]);
    expect(v2.getMessage("B", b.messageId)?.attachments).toEqual([attachment]);
    expect(v2.getMessage("C", c.messageId)?.attachments).toEqual([attachment]);
    expect(ledger.attempt("preflight", "A", 1, "role-17", "native-A")).toBeFalse();
    expect(ledger.attempt("after-write", "B", 1, "role-17", "native-B")).toBeFalse();
  } finally { db.close(); rmSync(tmp, { recursive: true, force: true }); }
});

test("cleanup evidence is scoped to the exact native thread, permanent deletion and prior proof; archive is untouched", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const { ledger } = state(db);
    db.exec("CREATE TABLE thread_delete_receipts_v2 (thread_id TEXT, status TEXT)");
    ledger.beginCleanup("A", "/workspace/project", "native-A");
    ledger.beginCleanup("B", "/workspace/project", "native-B");
    ledger.beginCleanup("C", "/workspace/project", "native-C");
    expect(ledger.proveCleanupClosed("A", "native-B")).toBeFalse();
    expect(ledger.proveCleanupClosed("A", "native-A")).toBeTrue();
    expect(ledger.finishCleanup("A")).toBeFalse();
    db.prepare("INSERT INTO thread_delete_receipts_v2 VALUES (?, 'completed')").run("A");
    const restart = new CodexLoginLifecycleStore(db);
    expect(restart.hasCompletedDeleteCommand("A")).toBeTrue();
    expect(restart.hasCompletedDeleteCommand("B")).toBeFalse();
    restart.markPermanent("A");
    restart.markPermanent("C");
    expect(restart.finishCleanup("A")).toBeFalse(); // pre-ledger close could miss a runtime holder
    restart.recordRosterTrackingEpoch({ host: "fixture", boot: "old" });
    expect(restart.markTrackedCleanupReady("A", { host: "fixture", boot: "new" })).toBeTrue();
    expect(restart.finishCleanup("A")).toBeTrue();
    expect(restart.finishCleanup("C")).toBeFalse(); // active or unknown
    expect(restart.cleanupReceipts()).toMatchObject([
      { thread_id: "B", permanent: 0, verified_closed: 0 },
      { thread_id: "C", permanent: 1, verified_closed: 0 },
    ]);
  } finally { db.close(); }
});

test("a deferred owned bundle can be retried after a transient filesystem failure without touching B, shared or user files", async () => {
  const { mkdir, readFile, symlink, unlink, writeFile } = await import("node:fs/promises");
  const { removeCodexSessionRoleBundles, resolveCodexSessionRoleBundleRoot } = await import("@eco/runtime");
  const home = mkdtempSync(path.join(tmpdir(), "mori-codex-cleanup-proof-"));
  const db = new DatabaseSync(":memory:");
  try {
    const { ledger } = state(db);
    const a = resolveCodexSessionRoleBundleRoot(home, "A"), b = resolveCodexSessionRoleBundleRoot(home, "B");
    const shared = path.join(home, "eco-agent-bundles"), user = path.join(home, "agents");
    await Promise.all([b, shared, user].map(dir => mkdir(dir, { recursive: true })));
    await Promise.all([b, shared, user].map(dir => writeFile(path.join(dir, "coder.toml"), "synthetic fixture")));
    await symlink(user, a, "dir");
    ledger.registerRosterScope("A", "/synthetic/project", true);
    ledger.beginCleanup("A", "/synthetic/project", "native-A");
    ledger.markPermanent("A");
    expect(ledger.markTrackedCleanupReady("A")).toBeTrue();
    await expect(removeCodexSessionRoleBundles(home, "A")).rejects.toThrow();
    expect(ledger.cleanupReceipts()).toHaveLength(1);
    // Simulate the next cleanup using a safe, complete A directory.
    await unlink(a);
    await mkdir(a);
    await writeFile(path.join(a, "coder.toml"), "synthetic private A");
    const restarted = new CodexLoginLifecycleStore(db);
    expect(restarted.cleanupReceipts()[0]).toMatchObject({ permanent: 1, verified_closed: 1 });
    await removeCodexSessionRoleBundles(home, "A");
    expect(restarted.finishCleanup("A")).toBeTrue();
    for (const dir of [b, shared, user]) expect(await readFile(path.join(dir,"coder.toml"), "utf8")).toBe("synthetic fixture");
  } finally { db.close(); rmSync(home, { recursive: true, force: true }); }
});

test("gateway named messages keep the exact accepted binding across reboot and can never recover on another route", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "mori-codex-gateway-receipts-"));
  const file = path.join(tmp, "app.sqlite");
  let db = new DatabaseSync(file);
  try {
    const { ledger, v2 } = state(db);
    for (const route of ["API→API", "OAuth→OAuth", "OAuth→API"]) {
      const threadId = `thread-${route}`;
      const requestId = `request-${route}`;
      const routeProof = codexLoginIntentFingerprint(["main", route]);
      const sent = v2.sendMessage({
        principalId: "desktop-local", conversationId: threadId, clientCommandId: requestId, text: "@Coder review.",
        attachments: [attachment],
      }, { localIntentFingerprint: routeProof, onAccepted: (tx, reply) => {
        new CodexLoginLifecycleStore(tx).accept({
          threadId, requestId, requestFingerprint: routeProof, start: false, rosterRevision: 2,
          roleId: "coder-1", messageId: reply.messageId, mainBindingFingerprint: routeProof,
        });
      } });
      expect(ledger.forMessage(threadId, sent.messageId)?.mainBindingFingerprint).toBe(routeProof);
      expect(ledger.attempt(requestId, threadId, 2, "coder-1", "native", codexLoginIntentFingerprint(["wrong"]))).toBeFalse();
      if (route !== "API→API")
        expect(ledger.attempt(requestId, threadId, 2, "coder-1", "native", routeProof)).toBeTrue();
    }
    db.close();
    db = new DatabaseSync(file);
    const after = state(db);
    for (const receipt of after.ledger.interrupted()) {
      expect(after.ledger.forMessage(receipt.threadId, receipt.messageId!)?.roleId).toBe("coder-1");
      expect(after.v2.getMessage(receipt.threadId, receipt.messageId!)?.attachments).toEqual([attachment]);
      expect(after.ledger.settleLocalFailure(receipt.requestId, receipt.threadId)?.status)
        .toBe(receipt.status === "attempted" ? "unknown" : "not_sent");
      expect(after.ledger.attempt(receipt.requestId, receipt.threadId, 2, "coder-1", "native", receipt.mainBindingFingerprint))
        .toBeFalse();
    }
  } finally { db.close(); rmSync(tmp, { recursive: true, force: true }); }
});

test("a lost desktop acknowledgement replays the original Codex command without queuing or sending again", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const { ledger, v2 } = state(db);
    const request = { principalId: "desktop-local", conversationId: "replay", clientCommandId: "same-nonce",
      text: "Ordinary role task", attachments: [attachment] };
    const runtimeKey = codexLoginIntentFingerprint(["codex-login-continuation", request.conversationId,
      request.principalId, request.clientCommandId]);
    const roles = ["coder", "explorer"];
    const main = codexLoginIntentFingerprint(["main-fixture"]);
    const fingerprint = codexLoginIntentFingerprint([request.text, request.attachments,
      ["enabled-roster", roles, []], 3, main]);
    expect(v2.replayAcceptedSendMessage(request, fingerprint)).toBeUndefined();
    const accepted = v2.sendMessage(request, { localIntentFingerprint: fingerprint, onAccepted: (sqlite, result) =>
      new CodexLoginLifecycleStore(sqlite).accept({
        threadId: request.conversationId, requestId: runtimeKey, start: false, requestFingerprint: fingerprint,
        rosterRevision: 3, roleId: roles[0]!, roleIds: roles, mainBindingFingerprint: main, scope: "roster",
        messageId: result.messageId,
      }),
    });
    expect(ledger.attempt(runtimeKey, request.conversationId, 3, roles, "native", main, "roster")).toBeTrue();
    expect(ledger.confirm(runtimeKey, request.conversationId, "native", "active-native-turn")).toBeTrue();
    expect(v2.replayAcceptedSendMessage(request, ledger.get(runtimeKey)!.requestFingerprint)).toEqual(accepted);
    expect(() => v2.replayAcceptedSendMessage(request)).toThrow("clientCommandId was already used with a different request.");
    expect(() => v2.replayAcceptedSendMessage({ ...request, text: "Altered" }, fingerprint)).toThrow();
    expect(() => v2.replayAcceptedSendMessage({ ...request, attachments: [] }, fingerprint)).toThrow();
    expect(v2.replayAcceptedSendMessage({ ...request, principalId: "another-principal" }, fingerprint)).toBeUndefined();
    expect(v2.replayAcceptedSendMessage({ ...request, conversationId: "another" }, fingerprint)).toBeUndefined();
    const ordinaryQueue = { ...request, clientCommandId: "ordinary-queue", text: "Already queued without a native receipt" };
    expect(v2.replayAcceptedSendMessage(ordinaryQueue)).toBeUndefined();
    const queueAcceptance = v2.sendMessage(ordinaryQueue);
    expect(v2.replayAcceptedSendMessage(ordinaryQueue)).toEqual(queueAcceptance);
    expect(db.prepare("SELECT count(*) AS n FROM conversation_messages_v2").get()).toEqual({ n: 2 });
    expect(ledger.get(runtimeKey)).toMatchObject({ status: "confirmed", nativeTurnId: "active-native-turn" });
  } finally { db.close(); }
});
