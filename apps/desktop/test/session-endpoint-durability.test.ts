import { describe, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionMessageBus, type SessionMessageHost } from "../src/main/session-message-bus";
import { SessionMessageStore } from "../src/main/session-message-store";
import { sessionEndpointControlId, sessionCollaborationOwner } from "../src/main/session-endpoint-record";
import type {
  SessionEndpointCommand as Cmd,
  SessionEndpointAdapter,
  SessionEndpointAck,
} from "../src/main/session-endpoint";
import { SessionExecutionResources } from "../src/main/session-execution-resources";
const host: SessionMessageHost = {
  listThreads: () => [],
  getThread: (id) =>
    ["main", "worker"].includes(id)
      ? { conversationId: id, title: id, workspacePath: "/fixture", updatedAt: "" }
      : undefined,
  getThreadLiveState: () => ({ busy: false, awaitingUser: false }),
  spawnThread: async () => {
    throw Error("unused");
  },
  deliverToThread: async () => ({ status: "started_turn" }),
  notifyChanged: () => {},
};
const command = (op: Cmd["operation"] = "append", target = "codex", actionKey = "revise-codex"): Cmd => ({
  assistantId: "bud",
  scopeId: "private:A",
  subjectId: "alice",
  permissionKey: "acl1",
  sourceKey: "inbox:second",
  actionKey,
  from: { kind: "assistant", id: "topic/long-lived" },
  to: { kind: "subtask", id: target },
  revision: 2,
  operation: op,
  body: "also check the CLI",
  payload: { field: 2 },
});
const result = (actionKey = "result:attempt7:revision2"): Cmd => ({
  ...command("result", "ignored", actionKey),
  from: { kind: "subtask", id: "codex" },
  to: { kind: "assistant", id: "topic/long-lived" },
  body: "Work evidence, latest goal met.",
});
function fixture(fn: (path: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "mori-endpoint-fixture-"));
  return fn(join(dir, "fixture.sqlite")).finally(() => rmSync(dir, { recursive: true, force: true }));
}
function open(path: string, adapter: SessionEndpointAdapter, now: () => number = Date.now) {
  const db = new DatabaseSync(path),
    store = new SessionMessageStore(db);
  const bus = new SessionMessageBus(store, host, { now, circuitMaxExchanges: 50 });
  const unreg = bus.registerEndpointAdapter("bud", adapter);
  return {
    bus,
    store,
    db,
    close: () => {
      unreg();
      bus.dispose();
      db.close();
    },
  };
}
function endpoint(opts: Partial<SessionEndpointAdapter> = {}): SessionEndpointAdapter {
  return {
    authorize: (c) => c.subjectId === "alice" && c.scopeId === "private:A" && c.permissionKey === "acl1",
    probe: () => ({ busy: false, awaitingUser: false, canSteer: true }),
    deliver: async () => ({ state: "consumed" }),
    ...opts,
  };
}
describe("real SessionMessageBus restricted endpoints", () => {
  test("same trusted request, three targets, conflicting reuse, generation turnover, concurrent duplicate and private rows", () =>
    fixture(async (path) => {
      const seen: string[] = [];
      let generation = 1;
      const a = endpoint({
        deliver: async (c) => {
          seen.push(c.to.id + ":" + generation);
          return { state: "accepted", nativeId: "native-" + c.to.id, turnId: "1" };
        },
      });
      let h = open(path, a);
      const cmds = ["codex", "claude", "pi"].map((id) => command("start", id, "start:" + id));
      const receipts = await Promise.all([...cmds, cmds[0]!].map((c) => h.bus.dispatchEndpoint(c)));
      expect(seen.sort()).toEqual(["claude:1", "codex:1", "pi:1"]);
      expect(receipts[0]?.busMessageId).toBe(receipts[3]?.busMessageId);
      const id = receipts[0]!.busMessageId;
      expect(
        h.store.listMessages({ threadId: sessionEndpointControlId(cmds[0]!, cmds[0]!.to) }).items,
      ).toHaveLength(0);
      expect(h.db.prepare("SELECT count(*) as n FROM session_messages").get()?.n).toBe(3);
      await expect(h.bus.dispatchEndpoint({ ...cmds[0]!, to: cmds[1]!.to })).rejects.toThrow("冲突");
      await expect(h.bus.dispatchEndpoint({ ...cmds[0]!, body: "changed" })).rejects.toThrow("冲突");
      await expect(h.bus.dispatchEndpoint({ ...cmds[0]!, subjectId: "mallory" })).rejects.toThrow("无权");
      await expect(h.bus.dispatchEndpoint({ ...cmds[0]!, scopeId: "private:B" })).rejects.toThrow("无权");
      h.close();
      generation++;
      h = open(path, a);
      expect((await h.bus.dispatchEndpoint(cmds[0]!)).state).toBe("accepted");
      expect(h.bus.recordEndpointReceipt("bud",id,{state:"unknown",nativeId:"native-codex",turnId:"1"}).state).toBe("unknown");
      expect((await h.bus.dispatchEndpoint(cmds[0]!)).state).toBe("unknown");
      expect(() => h.bus.recordEndpointReceipt("bud", id, { state: "consumed", turnId: "bad" })).toThrow(
        "不符",
      );
      expect(
        h.bus.recordEndpointReceipt("bud", id, { state: "consumed", nativeId: "native-codex", turnId: "1" })
          .state,
      ).toBe("consumed");
      expect((await h.bus.dispatchEndpoint(cmds[0]!)).state).toBe("consumed");
      expect((await h.bus.dispatchEndpoint(cmds[0]!)).detail).toBeUndefined();
      expect(()=>h.bus.recordEndpointReceipt("bud",id,{state:"consumed",turnId:"unrelated"})).toThrow("标识不符");
      expect(()=>h.bus.recordEndpointReceipt("bud",id,{state:"not_delivered"})).toThrow("终态回执冲突");
      expect(seen.length).toBe(3);
      const project = await h.bus.sendMessage("main", {
        toConversationId: "worker",
        content: "normal project",
        delivery: "queue",
        clientCommandId: "cmd",
      });
      expect(project.status).toBe("started_turn");
      expect(h.db.prepare("SELECT count(*) as n FROM session_messages").get()?.n).toBe(4);
      h.close();
    }));
  test("capability and approval gates queue durably; true steer rejection reuses original command; unknown never blind retries", () =>
    fixture(async (path) => {
      let now = 1000,
        busy = true,
        awaiting = false,
        cap = false,
        allow = true;
      const deliveries: string[] = [];
      let ack: SessionEndpointAck = { state: "not_delivered", detail: "target turn ended" };
      const a = endpoint({
        authorize: () => allow,
        probe: () => ({ busy, awaitingUser: awaiting, canSteer: cap }),
        deliver: async (_, x) => {
          deliveries.push(x.mode);
          return ack;
        },
      });
      let h = open(path, a, () => now);
      const c = command();
      expect((await h.bus.dispatchEndpoint(c)).state).toBe("queued");
      expect(deliveries).toEqual([]);
      h.close();
      h = open(path, a, () => now);
      now += 2500;
      awaiting = true;
      busy = false;
      await h.bus.drainEndpoints("bud");
      expect(deliveries).toEqual([]);
      awaiting = false;
      now += 2500;
      ack = { state: "consumed" };
      await h.bus.drainEndpoints("bud");
      expect(deliveries).toEqual(["next_turn"]);
      const race = command("append", "pi", "race");
      busy = true;
      cap = true;
      ack = { state: "not_delivered" };
      const r = await h.bus.dispatchEndpoint(race);
      expect(r.state).toBe("queued");
      now += 2500;
      await h.bus.drainEndpoints("bud");
      expect(deliveries).toEqual(["next_turn", "steer"]);
      now += 2500;
      busy = false;
      ack = { state: "unknown" };
      await h.bus.drainEndpoints("bud");
      expect((await h.bus.dispatchEndpoint(race)).state).toBe("unknown");
      now += 100000;
      await h.bus.drainEndpoints("bud");
      expect(deliveries).toEqual(["next_turn", "steer", "next_turn"]);
      h.close();
      h = open(
        path,
        endpoint({ ...a, reconcile: async () => ({ state: "consumed", nativeId: "proven-by-native" }) }),
        () => now,
      );
      await h.bus.drainEndpoints("bud");
      expect((await h.bus.dispatchEndpoint(race)).state).toBe("consumed");
      busy = true;
      cap = false;
      const revoked = command("append", "pi", "revoked");
      const x = await h.bus.dispatchEndpoint(revoked);
      allow = false;
      now += 3000;
      busy = false;
      await h.bus.drainEndpoints("bud");
      expect(h.store.getEndpoint("bud", x.busMessageId)?.receipt.state).toBe("not_delivered");
      expect(deliveries).toHaveLength(3);
      h.close();
    }));
  test("mute, circuit, log-only, crash/reopen, three known failures and a real consumer do not lose a pending result", () =>
    fixture(async (path) => {
      let now = 1000,
        times = 0,
        fail = 0;
      const a = endpoint({
        deliver: async () => {
          times++;
          return fail-- > 0 ? { state: "not_delivered" } : { state: "accepted" };
        },
      });
      let h = open(path, a, () => now);
      const c = result(),
        to = sessionEndpointControlId(c, c.to),
        from = sessionEndpointControlId(c, c.from);
      h.bus.setMuted(to, true);
      const r = await h.bus.dispatchEndpoint(c);
      expect(r.state).toBe("deferred");
      expect(times).toBe(0);
      h.close();
      h = open(path, a, () => now);
      now += 3000;
      await h.bus.drainEndpoints("bud");
      expect(times).toBe(0);
      h.bus.setMuted(to, false);
      h.store.openPairCircuit({
        threadA: from,
        threadB: to,
        untilMs: now + 10000,
        reason: "paused",
        recentExchangeCount: 30,
        windowStartedAtMs: now,
        nowMs: now,
      });
      now += 3000;
      await h.bus.drainEndpoints("bud");
      expect(times).toBe(0);
      now += 12000;
      await h.bus.drainEndpoints("bud");
      expect(times).toBe(1);
      expect((await h.bus.dispatchEndpoint(c)).state).toBe("accepted");
      now += 20000;
      await h.bus.drainEndpoints("bud");
      expect(times).toBe(1);
      h.bus.recordEndpointReceipt("bud", r.busMessageId, { state: "consumed" });
      expect((await h.bus.dispatchEndpoint(c)).state).toBe("consumed");
      const log = { ...result("manual"), delivery: "log_only" as const };
      const manual = await h.bus.dispatchEndpoint(log);
      expect(manual.state).toBe("deferred");
      await h.bus.drainEndpoints("bud");
      expect(times).toBe(1);
      await h.bus.continueEndpoint("bud", manual.busMessageId);
      expect(times).toBe(2);
      fail = 3;
      const k = await h.bus.dispatchEndpoint(result("fails"));
      now += 3000;
      await h.bus.drainEndpoints("bud");
      now += 3000;
      await h.bus.drainEndpoints("bud");
      expect(times).toBe(5);
      now += 1_000_000;
      await h.bus.drainEndpoints("bud");
      expect(times).toBe(5);
      expect(h.store.getEndpoint("bud", k.busMessageId)?.receipt.state).toBe("deferred");
      await h.bus.continueEndpoint("bud", k.busMessageId);
      expect(times).toBe(6);
      expect(h.db.prepare("SELECT count(*) n FROM session_messages").get()?.n).toBe(3);
      h.close();
    }));
});
describe("native write fences and safe account handover", () => {
  test("old writer never gets released on local cancel or timer; resolved effects never reexecute", () =>
    fixture(async (path) => {
      let db = new DatabaseSync(path),
        resources = new SessionExecutionResources(db);
      const req = {
        resourceKey: "project:/fixture/shared",
        workRef: "item-A",
        assistantId: "bud",
        scopeId: "private:A",
        subjectId: "alice",
        permissionKey: "acl1",
        attemptId: "1",
        actual: { provider: "same-provider", harness: "acp", model: "model-x", effort: "max" },
        accountId: "a",
        authorizedAccounts: ["a", "b"],
      };
      const one = resources.claim(req),
        e = { actionKey: "upload", payload: { version: 1 } };
      expect(resources.beginEffect(one, e).disposition).toBe("execute");
      expect(resources.beginEffect(one, e).disposition).toBe("unknown");
      expect(resources.canAcquire(one.resourceKey)).toBe(false);
      expect(resources.canAcquire(one.resourceKey,one)).toBe(true);
      expect(resources.canAcquire("another-checkout",{...one,attemptId:"next"})).toBe(false);
      resources.requestStop(one);
      expect(resources.canAcquire(one.resourceKey,one)).toBe(false);
      expect(() => resources.assertWritable(one)).toThrow();
      const next = { ...req, accountId: "b", attemptId: "2" };
      expect(() => resources.claim(next)).toThrow("尚未证实停止");
      expect(() => resources.claim({...next,resourceKey:"separate-checkout"})).toThrow("尚未证实停止");
      db.close();
      db = new DatabaseSync(path);
      resources = new SessionExecutionResources(db);
      expect(() => resources.claim(next)).toThrow("尚未证实停止");
      expect(() => resources.settleEffect(one, { ...e, state: "applied", evidence: "late writer" })).toThrow(
        "停用",
      );
      resources.confirmStopped(one, { kind: "native_terminal", reference: "native turn 1 stopped" });
      expect(resources.canAcquire(one.resourceKey)).toBe(false);
      expect(() => resources.claim(next)).toThrow("效果待核对");
      resources.reconcileEffect(one, { ...e, state: "applied", evidence: { externalReceipt: "fixture-10" } });
      expect(() => resources.claim({ ...next, accountId: "c" })).toThrow("账号池");
      expect(() => resources.claim({ ...next, actual: { ...req.actual, model: "other" } })).toThrow("保持");
      expect(resources.canAcquire(one.resourceKey)).toBe(true);
      const two = resources.claim(next);
      expect(two.generation).toBe(one.generation + 1);
      expect(resources.beginEffect(two, e)).toEqual({
        disposition: "applied",
        receipt: { externalReceipt: "fixture-10" },
      });
      expect(() => resources.beginEffect(two, { ...e, payload: { version: 2 } })).toThrow("冲突");
      expect(resources.beginEffect(two, { actionKey: "verify", payload: "read" }).disposition).toBe(
        "execute",
      );
      expect(() => resources.claim({ ...next, scopeId: "other", attemptId: "3" })).toThrow("尚未证实停止");
      db.close();
    }));
});

test("cross-assistant collaboration shares the transport but cannot forge another owner, raw endpoint, target or native stop", () =>
  fixture(async (path) => {
    let valid = true,
      delivered = 0,
      busy = true;
    const h = open(path, endpoint());
    const source = "bud",
      target = "shell";
    const a = endpoint({
      authorize: (c) =>
        valid && c.scopeId === "group:G" && c.subjectId === "human:origin" && c.payload?.grant === "g1",
      probe: () => ({ busy, awaitingUser: busy, canSteer: false }),
      deliver: async () => {
        delivered++;
        return { state: "consumed" };
      },
    });
    const drop = h.bus.registerCollaborationAdapter(source, target, a);
    const owner = sessionCollaborationOwner(source, target);
    expect(() => h.bus.registerEndpointAdapter(owner, a)).toThrow("协作路由");
    const c = {
      ...command("append", target, "handoff"),
      scopeId: "group:G",
      subjectId: "human:origin",
      body: "approved summary",
      payload: { grant: "g1" },
    };
    const queued = await h.bus.dispatchCollaboration(source, target, c);
    expect(queued.state).toBe("queued");
    expect(delivered).toBe(0);
    await expect(h.bus.dispatchCollaboration(source, target, { ...c, operation: "cancel" })).rejects.toThrow(
      "无权",
    );
    await expect(
      h.bus.dispatchEndpoint({
        ...c,
        assistantId: owner,
        from: { kind: "assistant", id: source },
        to: { kind: "project", id: "private-thread" },
      }),
    ).rejects.toThrow("无权");
    await expect(h.bus.dispatchCollaboration(target, source, c)).rejects.toThrow("无权");
    busy = false;
    valid = false;
    drop();
    const drop2 = h.bus.registerCollaborationAdapter(source, target, a);
    await h.bus.drainEndpoints(owner);
    expect(h.store.getEndpoint(owner, queued.busMessageId)?.receipt.state).toBe("not_delivered");
    valid = true;
    const approved = await h.bus.dispatchCollaboration(source, target, { ...c, actionKey: "second-grant" });
    expect(approved.state).toBe("consumed");
    expect(delivered).toBe(1);
    drop2();
    h.close();
  }));


test("100 pending recipient commands survive reopen and two competing drainers, each consumed exactly once",()=>fixture(async path=>{
  let now=200,blocked=true;
  const seen=new Map<string,number>();
  const a=endpoint({probe:()=>({busy:blocked,awaitingUser:false,canSteer:false}),
    deliver:async c=>{await Promise.resolve();seen.set(c.actionKey,(seen.get(c.actionKey)??0)+1);return {state:"consumed",nativeId:c.to.id};}});
  const commands=Array.from({length:100},(_,i)=>command("append","worker:"+i,"fan:"+i));
  let h=open(path,a,()=>now);
  const receipts=await Promise.all(commands.map(c=>h.bus.dispatchEndpoint(c)));
  expect(receipts.every(r=>r.state==="queued")).toBe(true);
  expect(new Set(receipts.map(r=>r.busMessageId)).size).toBe(100);
  expect(seen.size).toBe(0);h.close();
  now+=3000;blocked=false;
  h=open(path,a,()=>now);const other=open(path,a,()=>now);
  try{
    await Promise.all([h.bus.drainEndpoints("bud"),other.bus.drainEndpoints("bud")]);
    await Promise.all([h.bus.drainEndpoints("bud"),other.bus.drainEndpoints("bud")]);
    const restored=await Promise.all(commands.map(c=>other.bus.dispatchEndpoint(c)));
    expect(restored.map(r=>r.busMessageId)).toEqual(receipts.map(r=>r.busMessageId));
    expect(restored.every(r=>r.state==="consumed")).toBe(true);
    expect(seen.size).toBe(100);expect([...seen.values()].every(n=>n===1)).toBe(true);
    expect(h.db.prepare("SELECT count(*) n FROM session_messages").get()?.n).toBe(100);
  }finally{other.close();h.close();}
}));


test("an old durable queue consumes today's target wake budget on actual dispatch, including a lost receipt",()=>fixture(async path=>{
  const db=new DatabaseSync(path),store=new SessionMessageStore(db);
  let now=0,busy=true,attempted=0;
  const bus=new SessionMessageBus(store,host,{now:()=>now,throttleSoftLimit:2,throttleWindowMs:5000,throttleCoalesceMs:1000,circuitMaxExchanges:50});
  bus.registerEndpointAdapter("bud",endpoint({probe:()=>({busy,canSteer:false,awaitingUser:false}),deliver:async()=>{
    attempted++;return attempted===1?{state:"unknown"}:{state:"consumed"};
  }}));
  try{
    const cmds=Array.from({length:5},(_,i)=>command("append","single","budget:"+i));
    await Promise.all(cmds.map(c=>bus.dispatchEndpoint(c)));expect(attempted).toBe(0);
    busy=false;now=20000;await bus.drainEndpoints("bud");expect(attempted).toBe(2);
    now+=2000;await bus.drainEndpoints("bud");expect(attempted).toBe(2);
    now+=4000;await bus.drainEndpoints("bud");expect(attempted).toBe(4);
    now+=6000;await bus.drainEndpoints("bud");expect(attempted).toBe(5);
    expect((await bus.dispatchEndpoint(cmds[0]!)).state).toBe("unknown");
  }finally{bus.dispose();db.close();}
}));
