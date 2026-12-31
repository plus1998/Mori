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
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { AcpAgentDriver } from "@eco/runtime/acp-agent-driver";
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
      expect(resources.hasUnconfirmedSubject(req)).toBeTrue();
      expect(resources.hasUnconfirmedSubject({...req,subjectId:"other-item"})).toBeFalse();
      expect(resources.hasUnconfirmedSubject({...req,scopeId:"other-scope"})).toBeFalse();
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
      expect(resources.hasUnconfirmedSubject(req)).toBeTrue(); // stopped writer, unknown external effect
      expect(resources.canAcquire(one.resourceKey)).toBe(false);
      expect(() => resources.claim(next)).toThrow("效果待核对");
      resources.reconcileEffect(one, { ...e, state: "applied", evidence: { externalReceipt: "fixture-10" } });
      expect(resources.hasUnconfirmedSubject(req)).toBeFalse();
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

// Drive the original ACP JSON-RPC client through the same restricted SessionMessageBus
// delivery boundary. No fake return value for driver.steer(), no live provider/account.
test("ACP closing after the Bus capability probe preserves the original command for one native turn; a lost RPC is never retried",()=>fixture(async path=>{
  const stdin=new PassThrough(),stdout=new PassThrough(),stderr=new PassThrough();
  const child=new EventEmitter() as ChildProcess;
  Object.assign(child,{stdin,stdout,stderr,killed:false,kill:()=>{Object.assign(child,{killed:true});child.emit("exit",0,null);return true;}});
  const wire: Array<{id:number;method?:string;params?:{sessionId?:string;prompt?:Array<{type:string;text?:string}>}}>=[];
  let buffer="";
  stdin.on("data",chunk=>{
    buffer+=String(chunk);
    while(buffer.includes("\n")){
      const end=buffer.indexOf("\n"),line=buffer.slice(0,end);buffer=buffer.slice(end+1);
      if(line.trim())wire.push(JSON.parse(line));
    }
  });
  const requests=(method:string)=>wire.filter(m=>m.method===method);
  const emit=(r:object)=>stdout.write(JSON.stringify(r)+"\n");
  const respond=(r:(typeof wire)[number],result:object)=>emit({jsonrpc:"2.0",id:r.id,result});
  const waitFor=async(predicate:()=>boolean)=>{
    const deadline=Date.now()+4000;
    while(!predicate()){
      if(Date.now()>deadline)throw Error("ACP fixture timed out while waiting for native request");
      await new Promise(r=>setTimeout(r,2));
    }
  };
  const driver=new AcpAgentDriver({spawnFn:()=>child});
  const thread="agy";
  const run=(body:string)=>Array.fromAsync(driver.run({threadId:thread,prompt:body,workspacePath:"/tmp/mori-acp-fixture",
    acpAgentId:"antigravity",prepareAntigravity:async()=>({executable:"agy-fixture",args:["acp"],env:{},verifyStorage:async()=>{}})}));
  let now=1000,closing=true,maybe=false,explicitReject=false;
  const original=run("original active task");
  let originalSettled=false;
  void original.then(()=>{originalSettled=true;},()=>{originalSettled=true;});
  const sawModes:string[]=[],nativeRejections:string[]=[],consumedPromptIds:number[]=[];
  const retry=command("append",thread,"acp-finalization-race"),
    refused=command("append",thread,"acp-positive-rpc-refusal"),
    uncertain=command("append",thread,"acp-connection-lost");
  refused.body="native explicitly rejected adjustment";uncertain.body="uncertain mutation";
  const adapter=endpoint({
    probe:()=>({busy:driver.hasInFlightTurn(thread),canSteer:driver.isMidTurnAccepting(thread),awaitingUser:false}),
    deliver:async(c,attempt)=>{
      sawModes.push(attempt.mode);
      if(attempt.mode==="steer"){
        if(closing){
          closing=false;
          // This is the race: the live capability probe passed, then the original
          // native prompt reaches its actual terminal before entry to driver.steer.
          expect(driver.isMidTurnAccepting(thread)).toBe(true);
          respond(requests("session/prompt")[0]!,{stopReason:"end_turn"});
          await original;
          expect(originalSettled).toBe(true);
        }
        const before=requests("session/prompt").length;
        const steer=driver.steer(thread,c.body);
        if(explicitReject){
          await waitFor(()=>requests("session/prompt").length===before+1);
          const declined=requests("session/prompt")[before]!;
          emit({jsonrpc:"2.0",id:declined.id,error:{code:-32603,message:"Failed to send user message: backend busy"}});
        }
        if(maybe){
          await waitFor(()=>requests("session/prompt").length===before+1);
          // The native provider may already have acted; only the connection was lost.
          child.emit("exit",1,null);
        }
        const ack=await steer;
        if(ack.ok)return {state:"accepted"};
        nativeRejections.push(ack.reason);
        expect(ack.retriable).toBe(!maybe);
        expect(ack.deliveryUnknown).toBe(maybe);
        return {state:ack.deliveryUnknown?"unknown":"not_delivered",detail:ack.reason};
      }
      const count=requests("session/prompt").length;
      const result=run(c.body);
      await waitFor(()=>requests("session/prompt").length===count+1);
      const native=requests("session/prompt")[count]!;
      expect(native.params?.prompt).toEqual([{type:"text",text:c.body}]);
      // Do not report consumption from the write to stdin; wait for native terminal
      // of the precisely correlated prompt request.
      expect(h.store.getEndpoint("bud",attempt.busMessageId)?.receipt.state).toBe("unknown");
      respond(native,{stopReason:"end_turn"});
      const events=await result;
      const terminal=events.find(e=>e.type==="run.terminal");
      if(terminal?.payload && (terminal.payload as {status?:string}).status==="completed"){
        consumedPromptIds.push(native.id);return {state:"consumed",nativeId:"agy-fixture-session:"+native.id};
      }
      return {state:"unknown"};
    },
  });
  let h=open(path,adapter,()=>now);
  try{
    await waitFor(()=>requests("initialize").length===1);
    respond(requests("initialize")[0]!,{protocolVersion:1,agentCapabilities:{loadSession:true},authMethods:[]});
    await waitFor(()=>requests("session/new").length===1);
    respond(requests("session/new")[0]!,{sessionId:"agy-fixture-session"});
    await waitFor(()=>requests("session/prompt").length===1 && driver.isMidTurnAccepting(thread));
    const first=await h.bus.dispatchEndpoint(retry);
    expect(first.state).toBe("queued");
    expect(nativeRejections[0]).toMatch(/No live Antigravity ACP turn is accepting|no longer accepting mid-turn input/);
    expect(requests("session/prompt")).toHaveLength(1); // original revision never reached ACP
    h.close();h=open(path,adapter,()=>now);now+=5000;
    const duplicate=await h.bus.dispatchEndpoint(retry);
    expect(duplicate.busMessageId).toBe(first.busMessageId);expect(duplicate.state).toBe("queued");
    await h.bus.drainEndpoints("bud");
    const delivered=await h.bus.dispatchEndpoint(retry);
    expect(delivered.busMessageId).toBe(first.busMessageId);expect(delivered.state).toBe("consumed");
    expect(sawModes).toEqual(["steer","next_turn"]);
    expect(requests("session/prompt").filter(r=>r.params?.prompt?.some(p=>p.text===retry.body))).toHaveLength(1);
    expect(h.store.getEndpoint("bud",first.busMessageId)?.command).toMatchObject(retry);

    // Also exercise a real native JSON-RPC error response while the prior segment
    // is live: unlike a disconnect, it proves the steering action was rejected.
    now+=6000;
    const other=run("another independent prompt");
    await waitFor(()=>requests("session/prompt").length===3 && driver.isMidTurnAccepting(thread));
    explicitReject=true;
    const rejected=await h.bus.dispatchEndpoint(refused);explicitReject=false;
    expect(rejected.state).toBe("queued");
    expect(nativeRejections[1]).toContain("backend busy");
    respond(requests("session/prompt")[2]!,{stopReason:"end_turn"});await other;
    h.close();h=open(path,adapter,()=>now);now+=5000;
    await h.bus.drainEndpoints("bud");
    const resumed=await h.bus.dispatchEndpoint(refused);
    expect(resumed.busMessageId).toBe(rejected.busMessageId);expect(resumed.state).toBe("consumed");
    const matched=requests("session/prompt").filter(r=>r.params?.prompt?.some(p=>p.text===refused.body));
    expect(matched).toHaveLength(2); // one explicit native refusal, one real completion
    expect(matched.filter(r=>consumedPromptIds.includes(r.id))).toHaveLength(1);

    now+=6000;
    const active=run("an independent prompt with a late disconnect");
    await waitFor(()=>requests("session/prompt").length===6 && driver.isMidTurnAccepting(thread));
    maybe=true;
    const lost=await h.bus.dispatchEndpoint(uncertain);
    expect(lost.state).toBe("unknown");
    await active;
    expect(requests("session/prompt").filter(r=>r.params?.prompt?.some(p=>p.text===uncertain.body))).toHaveLength(1);
    expect(sawModes).toEqual(["steer","next_turn","steer","next_turn","steer"]);
    h.close();h=open(path,adapter,()=>now);now+=60000;
    for(let i=0;i<4;i++)await h.bus.drainEndpoints("bud");
    const persisted=await h.bus.dispatchEndpoint(uncertain);
    expect(persisted.busMessageId).toBe(lost.busMessageId);expect(persisted.state).toBe("unknown");
    expect(sawModes).toEqual(["steer","next_turn","steer","next_turn","steer"]);
    expect(requests("session/prompt")).toHaveLength(7);
  }finally{h.close();driver.disposeAll();}
}),15000);

test("host fresh business check does not block an exact durable retry or reserve a rejected new action",()=>fixture(async(path)=>{
  let closed=false,checks=0,deliveries=0;
  const h=open(path,endpoint({
    validateFresh:()=>{checks++;if(closed)throw new Error("review before new execution");},
    deliver:async()=>{deliveries++;return {state:"accepted",nativeId:"native-start",turnId:"actual-start"};},
  }));
  try{
    const start=command("start","codex","one");
    const first=await h.bus.dispatchEndpoint(start);
    expect(first.state).toBe("accepted");
    closed=true;
    expect(await h.bus.dispatchEndpoint(start)).toEqual(first);
    expect(checks).toBe(1);
    await expect(h.bus.dispatchEndpoint({...start,actionKey:"new"})).rejects.toThrow("review before new execution");
    expect(h.db.prepare("SELECT count(*) AS n FROM session_messages").get()!.n).toBe(1);
    expect(deliveries).toBe(1);
    await expect(h.bus.dispatchEndpoint({...start,body:"different"})).rejects.toThrow("冲突");
    expect(checks).toBe(2);
  }finally{h.close();}
}));

test("project locators allow independent attempts on same item/path and across worktrees; exact unknown effect survives old records",()=>
  fixture(async path=>{
    let db=new DatabaseSync(path),r=new SessionExecutionResources(db);
    const req={resourceKey:"mori-project:/isolated/project",workRef:"same-item",assistantId:"shell",scopeId:"scope",subjectId:"item",
      permissionKey:"auth",attemptId:"old",actual:{provider:"fixture",harness:"codex",model:"model",effort:"max"},
      accountId:"a",authorizedAccounts:["a"]};
    const original=r.claim(req),unknown={actionKey:"original-action",payload:{synthetic:"write-effect"}};
    expect(r.beginEffect(original,unknown)).toEqual({disposition:"execute"});
    r.requestStop(original);
    const old=db.prepare("SELECT state,proof,token FROM session_execution_claims WHERE token=?").get(original.token);
    db.close();db=new DatabaseSync(path);r=new SessionExecutionResources(db);
    try{
      expect(r.canAcquire(req.resourceKey)).toBeTrue();
      const independent=r.claim({...req,attemptId:"new-same-path",actual:{...req.actual,model:"another-model"}});
      const second={actionKey:"independent-action",payload:{synthetic:"another-write"}};
      expect(r.beginEffect(independent,second)).toEqual({disposition:"execute"});
      const checkout=r.claim({...req,attemptId:"new-worktree",resourceKey:"mori-worktree-intent:/isolated/project:item"});
      expect(r.beginEffect(checkout,{actionKey:"worktree-action",payload:{synthetic:true}})).toEqual({disposition:"execute"});
      // New action IDs can have independent bindings; the original unknown
      // logical action can never be replayed under a different attempt or path.
      expect(r.beginEffect(checkout,unknown)).toEqual({disposition:"unknown"});
      expect(()=>r.beginEffect(independent,unknown)).toThrow("原动作");
      expect(()=>r.settleEffect(original,{...unknown,state:"applied",evidence:"unverified late writer"})).toThrow();
      r.settleEffect(independent,{...second,state:"applied",evidence:{syntheticReceipt:true}});
      r.confirmStopped(independent,{kind:"native_terminal",reference:"actual new terminal"});
      expect(db.prepare("SELECT state,proof,token FROM session_execution_claims WHERE token=?").get(original.token)).toEqual(old);
      expect(db.prepare("SELECT state,evidence FROM session_execution_effects WHERE token=?").get(original.token)).toEqual({state:"unknown",evidence:null});
      expect(r.unconfirmedProjectActions({assistantId:"shell",scopeId:"scope",subjectId:"item"})).toMatchObject({unknownEffectCount:2,unconfirmedStopCount:1});
      expect(r.unconfirmedProjectActions({assistantId:"another",scopeId:"scope",subjectId:"item"})).toEqual({unknownEffectCount:0,unconfirmedStopCount:0});
    }finally{db.close();}
  }));
