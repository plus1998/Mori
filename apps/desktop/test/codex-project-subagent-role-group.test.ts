import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { CodexLiveQueueRosters } from "../src/main/codex-live-queue-roster";
import { tmpdir } from "node:os";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { CodexLoginLifecycleStore, codexDispatchRoleFingerprintPart, codexLoginIntentFingerprint } from "../src/main/codex-login-lifecycle-store";
import { parseConversationV2SendMessageRequest } from "../src/main/conversation-v2-request";
import { createCodexEnabledProjectSubagentGate, createProjectSubagentTurnGate } from "../src/main/project-subagent-turn-gate";
import { insertPickedSubagentDraft, matchExplicitProjectSubagents, readPickedSubagentsDraft } from "../src/shared/mori-subagent-mention";

const enabled = [
  { roleId: "coder", selectionId: "mori/coder", names: ["Coder"] },
  { roleId: "explorer", selectionId: "codex/native/explorer", names: ["explorer"] },
  { roleId: "tester", selectionId: "mori/tester", names: ["Tester"] },
];
const task = "让Coder和explorer分别去查一下今天广州和茂名的气温";

test("legacy explicit parser resolves exactly both custom names in the original instruction", () => {
  expect(matchExplicitProjectSubagents(task, enabled)).toEqual(["coder", "explorer"]);
  for (const text of ["请让 Coder、explorer 各自查询天气", "本轮，派 Coder 和 explorer 并行检查数据",
    "请用 SubAgents「Coder」、「explorer」：分别检查数据"])
    expect(matchExplicitProjectSubagents(text, enabled)).toEqual(["coder", "explorer"]);
  const gate = createProjectSubagentTurnGate({ userText: task, roles: enabled, allowMultiple: true });
  expect(gate.authorizedRoleIds).toEqual(["coder", "explorer"]);
  expect(gate.claim("tester").ok).toBe(false);
  expect(gate.claim("explorer").ok).toBe(true);
  expect(gate.claim("explorer").ok).toBe(false);
  expect(gate.claim("coder").ok).toBe(true);
  expect(gate.claim("coder").ok).toBe(false);
  gate.close();
  expect(createProjectSubagentTurnGate({ userText: "继续", roles: enabled, allowMultiple: true }).authorizedRoleIds).toEqual([]);
  expect(createProjectSubagentTurnGate({ userText: task, roles: enabled }).authorizedRoleIds).toEqual([]);
});

test("untrusted phrases, incomplete groups and aliases with more than one match grant nothing", () => {
  for (const text of [
    "Coder和explorer可以查气温吗？", '引用：「'+task+'」', "> " + task,
    task+"可以吗？", "不要"+task, task+"，但别让Coder执行", "例如 "+task,
    task+"。这只是示例", task+"\n不用派子代理", "让Coder和不存在的角色分别检查数据",
    "让Coder和Coder分别检查数据",
  ]) expect(matchExplicitProjectSubagents(text, enabled), text).toEqual([]);
  expect(matchExplicitProjectSubagents(task, enabled.filter(role => role.roleId !== "explorer"))).toEqual([]);
  expect(matchExplicitProjectSubagents(task, [...enabled, { roleId: "another_coder", names: ["Coder"] }])).toEqual([]);
});

test("multiple Codex chips survive roundtrip, keep the message readable and validate every stable identity", () => {
  const [coder, explore] = enabled;
  const cmd = "能分别检查广州和茂名的气温吗？";
  const first = insertPickedSubagentDraft({ id: coder!.selectionId, label: "Coder", detail: "" }, cmd, true, undefined, true)!;
  const raw = first.prompt + " @expl";
  const both = insertPickedSubagentDraft(
    { id: explore!.selectionId, label: "explorer", detail: "" }, raw, true, { start: raw.length - 5, end: raw.length }, true,
  )!;
  const resolved = readPickedSubagentsDraft(both.prompt);
  expect(resolved?.roles.map(role => role.id)).toEqual([coder!.selectionId, explore!.selectionId]);
  expect(resolved?.prompt.trim()).toBe("请用 SubAgents「Coder」、「explorer」：" + cmd);
  const picks = resolved!.roles.map(role => role.id);
  expect(matchExplicitProjectSubagents(resolved!.prompt, enabled, picks)).toEqual(["coder", "explorer"]);
  expect(matchExplicitProjectSubagents(resolved!.prompt, enabled, [...picks].reverse())).toEqual([]);
  expect(matchExplicitProjectSubagents(resolved!.prompt, enabled, picks.slice(0, 1))).toEqual([]);
  const duplicate = insertPickedSubagentDraft({ id: coder!.selectionId, label: "Coder", detail: "" }, both.prompt, true, undefined, true)!;
  expect(readPickedSubagentsDraft(duplicate.prompt)?.roles).toHaveLength(2);
  expect(readPickedSubagentsDraft(">" + both.prompt)).toBeUndefined();
  expect(matchExplicitProjectSubagents(resolved!.prompt, enabled.slice(0, 1), picks)).toEqual([]);
});

test("desktop IPC rejects forged or malformed mixtures of groups and the old single role identity", () => {
  const payload = { conversationId: "fixture", principalId: "desktop-local", clientCommandId: "first", text: task };
  const ids = ["mori/coder", "codex/native/explorer"];
  expect(parseConversationV2SendMessageRequest({ ...payload, projectSubagentPickedRoleIds: ids }).projectSubagentPickedRoleIds).toEqual(ids);
  expect(parseConversationV2SendMessageRequest({ ...payload, projectSubagentPickedRoleId: ids[0] }).projectSubagentPickedRoleId).toBe(ids[0]);
  for (const group of [[], [ids[0], ids[0]], ["bad\nrole"], "not an array", [null], Array.from({length:11}, (_,i)=>"id"+i)])
    expect(() => parseConversationV2SendMessageRequest({ ...payload, projectSubagentPickedRoleIds: group })).toThrow();
  expect(() => parseConversationV2SendMessageRequest({ ...payload, projectSubagentPickedRoleIds: ids, projectSubagentPickedRoleId: ids[0] })).toThrow();
});

test("new SQLite receipts retain all exact roles across restart without changing old single-role hashes", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mori-named-group-db-"));
  const file = path.join(dir, "test.sqlite");
  let db = new DatabaseSync(file);
  try {
    let ledger = new CodexLoginLifecycleStore(db);
    ledger.initialize();
    const ids = ["mori/coder", "codex/native/explorer"];
    const fingerprint = codexLoginIntentFingerprint([task, codexDispatchRoleFingerprintPart(ids)]);
    const request = { threadId: "thread", requestId: "both", start: true, requestFingerprint: fingerprint,
      rosterRevision: 4, roleId: ids[0]!, roleIds: ids };
    ledger.accept(request);
    db.close(); db = new DatabaseSync(file);
    ledger = new CodexLoginLifecycleStore(db); ledger.initialize();
    expect(ledger.get("both")).toMatchObject({ roleIds: ids, status: "accepted", requestFingerprint: fingerprint });
    expect(ledger.attempt("both", "thread", 4, ids[0]!, "native")).toBe(false);
    expect(ledger.attempt("both", "thread", 4, [ids[0]!, "Tester"], "native")).toBe(false);
    expect(ledger.attempt("both", "thread", 4, [...ids].reverse(), "native")).toBe(false);
    expect(ledger.attempt("both", "thread", 4, ids, "native")).toBe(true);
    expect(ledger.confirm("both", "thread", "different-native", "turn")).toBe(false);
    expect(ledger.confirm("both", "thread", "native", "turn")).toBe(true);
    expect(ledger.attempt("both", "thread", 4, ids, "native")).toBe(false);
    expect(codexDispatchRoleFingerprintPart([ids[0]!])).toBe(ids[0]);
    const legacy = { ...request, requestId: "legacy", roleIds: undefined };
    // Legacy-style callers record a singleton and still match its old SQL row.
    const { roleIds: _unused, ...single } = legacy;
    ledger.accept(single);
    expect(ledger.get("legacy")?.roleIds).toEqual([ids[0]!]);
    expect(ledger.attempt("legacy", "thread", 4, ids[0]!, "native2")).toBe(true);
  } finally { db.close(); rmSync(dir, { recursive:true, force:true }); }
});


test("ordinary Codex scopes let the native scheduler reuse an enabled role until this exact turn closes", () => {
  const controller = new AbortController();
  const gate = createCodexEnabledProjectSubagentGate({ roles: enabled.slice(0, 2), signal: controller.signal });
  expect(gate.authorizedRoleIds).toEqual(["coder", "explorer"]);
  expect(gate.claim("coder").ok).toBe(true);
  expect(gate.claim("explorer").ok).toBe(true);
  expect(gate.claim("coder").ok).toBe(true);
  expect(gate.claim("tester").ok).toBe(false);
  gate.close();
  expect(gate.claim("coder").ok).toBe(false);
  const fresh = createCodexEnabledProjectSubagentGate({ roles: [enabled[1]!], signal: controller.signal });
  expect(fresh.claim("coder").ok).toBe(false);
  expect(fresh.claim("explorer").ok).toBe(true);
  controller.abort();
  expect(fresh.claim("explorer").ok).toBe(false);
  expect(createCodexEnabledProjectSubagentGate({ roles: [] }).authorizedRoleIds).toEqual([]);
});

test("an ordinary send owns a complete roster receipt, distinct from old named-only records", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const ledger = new CodexLoginLifecycleStore(db);
    ledger.initialize();
    const ids = Array.from({length: 15}, (_,i) => "saved-role-" + i);
    const fp = codexLoginIntentFingerprint(["ordinary",ids]);
    ledger.accept({ threadId: "dialog", requestId: "normal", start:false, requestFingerprint:fp,
      rosterRevision:2, roleId:ids[0]!, roleIds:ids, scope:"roster" });
    expect(ledger.get("normal")).toMatchObject({ status:"accepted", roleIds:ids, scope:"roster" });
    expect(ledger.attempt("normal", "dialog", 2, ids, "native")).toBe(false);
    expect(ledger.attempt("normal", "dialog", 3, ids, "native", undefined, "roster")).toBe(false);
    expect(ledger.attempt("normal", "dialog", 2, ids.slice(0, 1), "native", undefined, "roster")).toBe(false);
    expect(ledger.attempt("normal", "dialog", 2, ids, "native", undefined, "roster")).toBe(true);
    expect(ledger.settleLocalFailure("normal", "dialog")?.status).toBe("unknown");
    expect(ledger.attempt("normal", "dialog", 2, ids, "native", undefined, "roster")).toBe(false);
  } finally { db.close(); }
});


test("only an original same-process Codex queue claim can request reusing its exact original roster", () => {
  const queue = new CodexLiveQueueRosters();
  const scope = { threadId:"a", revision:1, mainBindingFingerprint:"pinned", roleIds:["coder","explorer"] };
  queue.remember("one",scope);
  queue.remember("two",scope);
  expect(queue.take("b", ["one", "two"])).toBeUndefined();
  expect(queue.take("a", ["one", "two"])).toEqual(scope);
  expect(queue.take("a", ["one", "two"])).toBeUndefined();
  queue.remember("new",scope);
  queue.remember("other", {...scope,revision:2});
  expect(queue.take("a", ["new", "other"])).toBeUndefined();
  queue.remember("cancelled",scope);
  queue.forget("cancelled");
  expect(queue.take("a", ["cancelled"])).toBeUndefined();
  queue.remember("with-old",scope);
  expect(queue.take("a", ["with-old", "restored-from-another-process"])).toBeUndefined();
});
