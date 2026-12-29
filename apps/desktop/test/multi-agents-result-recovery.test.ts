import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeProjectStopEvidence, nativeProjectOutputRef } from "../src/main/multi-agents-native-receipts";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { MultiAgentsService } from "../src/main/multi-agents-service";
import { SessionMessageStore } from "../src/main/session-message-store";
import { SessionMessageBus } from "../src/main/session-message-bus";
import { normalizeThreadRuntimeConfig } from "../src/shared/thread-runtime-config";
import type { ThreadSummary } from "../src/shared/ipc";
import type { MultiAgentsRun } from "../src/shared/multi-agents";

const thread = (id: string, status: ThreadSummary["status"]): ThreadSummary => ({
  id,
  title: id,
  prompt: "fixture",
  workspacePath: "/fixture",
  coreKind: "codex",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  message: "",
  runtimeConfig: normalizeThreadRuntimeConfig({ sessionMode: "agent" }),
  status,
});
function seed(path: string) {
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE multi_agents_runs(id TEXT PRIMARY KEY,value_json TEXT NOT NULL)");
  const run: MultiAgentsRun = {
    id: "r",
    sourceThreadId: "main",
    config: { id: "t", name: "test", mode: "sessions", members: [], agentKeys: [], maxConcurrency: 4 },
    additionalMessage: "",
    status: "running",
    workspacePath: "/fixture",
    revision: 3,
    notifiedRevision: 0,
    createdAt: new Date().toISOString(),
    tasks: [
      {
        id: "m",
        memberId: "pi",
        title: "Check API",
        instructions: "v1",
        scope: [],
        dependsOn: [],
        acceptance: "evidence",
        status: "running",
        attempt: 1,
        threadId: "member",
        runtimeAttemptId: "attempt1",
        notifiedTerminalKey: "recovered_on_restart",
      },
    ],
  };
  db.prepare("INSERT INTO multi_agents_runs VALUES(?,?)").run(run.id, JSON.stringify(run));
  db.close();
}
const withDb = async (fn: (path: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "mori-ma-result-"));
  const path = join(dir, "state.sqlite");
  seed(path);
  try {
    await fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
test("legacy running restart never succeeds, result can be deferred on mute and consumed once without implicitly accepting", () =>
  withDb(async (path) => {
    const threads = new Map([
      ["main", thread("main", "idle")],
      ["member", thread("member", "idle")],
    ]);
    let clock = 1000,
      delivered = 0,
      goalConsumed = false,
      consumed = false;
    const attempts = new Map<string, { attemptId: string; status: string }>();
    const open = () => {
      const db = new DatabaseSync(path),
        store = new SessionMessageStore(db);
      const bus = new SessionMessageBus(
        store,
        {
          listThreads: () => [],
          getThread: (id) => ({ conversationId: id, title: id, workspacePath: "/fixture", updatedAt: "" }),
          getThreadLiveState: () => ({ busy: true, awaitingUser: false }),
          spawnThread: async () => {
            throw Error("no work replay");
          },
          deliverToThread: async req => {
            expect(req.meta?.kind==="multi_agents.member_lifecycle" || req.meta?.kind==="multi_agents.goal_revision").toBe(true);
            delivered++;
            return { status: "steered", v2MessageId: "native-accepted" };
          },
          notifyChanged: () => {},
        },
        { now: () => clock },
      );
      const service = new MultiAgentsService(new DatabaseSync(path), {
        thread: (id) => threads.get(id),
        busy: () => false,
        latestAttempt: (id) => attempts.get(id),
        cancel: async () => ({ state: "unknown" }),
        cancelNotifications: () => {},
        nativeAgentKeys: () => [],
        validateMember: () => {},
        resolveRecommended: async () => {
          throw Error("no fresh account");
        },
        changed: () => {},
        hasMemberReported: () => false,
        notifySourceThread: async ({ sourceThreadId, memberThreadId, clientCommandId, content, meta }) => {
          const r = await bus.sendLifecycleNotice(
            "eco-multi-agents",
            { toConversationId: sourceThreadId, clientCommandId, content, delivery: "steer", meta },
            memberThreadId,
          );
          return { status: r.status, busMessageId: r.busMessageId };
        },
        sendRevision: async r => {
          const sent = await bus.sendMemberRevision(r.sourceThreadId, {
            toConversationId:r.memberThreadId, delivery:"queue", clientCommandId:r.commandId, content:r.objective,
            meta:{kind:"multi_agents.goal_revision",runId:r.runId,taskId:r.taskId,revision:r.revision},
          });
          return {status:sent.status,busMessageId:sent.busMessageId};
        },
        notificationEvidence: id => store.getMessage(id)?.metaKind==="multi_agents.goal_revision"
          ? goalConsumed ? {state:"consumed",attemptId:"attempt2"} : {state:"accepted"}
          : {state:consumed?"consumed":"accepted"},
      });
      return {
        service,
        bus,
        db,
        close: () => {
          bus.dispose();
          service.close();
          db.close();
        },
      };
    };
    let h = open();
    expect(h.service.runs()[0]?.tasks[0]?.status).toBe("running"); // constructor alone did not rewrite prior data
    await h.service.tick();
    expect(h.service.runs()[0]?.tasks[0]).toMatchObject({ status: "blocked", executionState: "unknown" });
    expect(delivered).toBe(0);
    threads.set("member",thread("member","completed"));
    await h.service.tick();
    expect(h.service.runs()[0]!.tasks[0]!.executionState).toBe("unknown");
    expect(()=>h.service.assertCanStartAttempt("member")).toThrow("停止尚未核实");
    await expect(h.service.tool("main","multi_agents_update",{runId:"r",tasks:[{taskId:"m",status:"cancelled"}]})).rejects.toThrow("原生停止");
    h.bus.setMuted("main", true);
    attempts.set("member", { attemptId: "attempt1", status: "completed" });
    await h.service.tick();
    let task = h.service.runs()[0]!.tasks[0]!;
    expect(task.executionState).toBe("completed");
    expect(task.results).toHaveLength(1);
    expect(task.results![0]).toMatchObject({ wake: "deferred", review: "pending", specRevision: 1 });
    expect(delivered).toBe(0);
    const key = task.results![0]!.key,
      id = task.results![0]!.busMessageId!;
    // A new physical Main process sees the same evidence and existing controls.
    h.close();
    clock += 3000;
    h = open();
    await h.service.tick();
    expect(delivered).toBe(0);
    h.bus.setMuted("main", false);
    await h.service.resumeNotifications("main");
    await h.service.tick();
    expect(delivered).toBe(1);
    expect(h.service.runs()[0]!.tasks[0]!.results![0]).toMatchObject({
      wake: "accepted",
      review: "pending",
      busMessageId: id,
    });
    consumed = true;
    await h.service.tick();
    await h.service.tick();
    expect(delivered).toBe(1);
    expect(h.service.runs()[0]!.tasks[0]!.results![0]).toMatchObject({ wake: "consumed", review: "pending" });
    expect(h.db.prepare("SELECT count(*) n FROM session_messages").get()?.n).toBe(1);
    const revise = {runId:"r",tasks:[{taskId:"m",expectedSpecRevision:1,objective:"new requirement"}]};
    await h.service.tool("main", "multi_agents_update", revise);
    const revRun=h.service.runs()[0]!;
    expect(revRun.tasks[0]!.revisions?.[0]).toMatchObject({revision:2,state:"accepted"});
    await h.service.tool("main", "multi_agents_update", revise);
    expect(h.service.runs()[0]?.revision).toBe(revRun.revision);
    expect(delivered).toBe(2);
    await expect(
      h.service.tool("main", "multi_agents_update", {
        runId: "r",
        tasks: [
          {
            taskId: "m",
            expectedSpecRevision: 2,
            resultKey: key,
            decision: "accepted",
            evidence: "old checks",
          },
        ],
      }),
    ).rejects.toThrow("旧尝试");
    await expect(
      h.service.tool("main", "multi_agents_update", {
        runId: "r",
        tasks: [{ taskId: "m", expectedSpecRevision: 1, objective: "stale concurrent change" }],
      }),
    ).rejects.toThrow("已修订");
    attempts.set("member", { attemptId: "attempt2", status: "running" });
    threads.set("member",thread("member","running"));
    await h.service.memberAttemptStarted("member", "attempt2");
    await h.service.tick();
    expect(h.service.runs()[0]!.tasks[0]!.attemptSpecRevision).toBe(1);
    goalConsumed=true;
    await h.service.tick();
    expect(h.service.runs()[0]!.tasks[0]!.attemptSpecRevision).toBe(2);
    expect(h.service.runs()[0]!.tasks[0]!.revisions?.[0]).toMatchObject({state:"consumed",consumedByAttempt:"attempt2"});
    attempts.set("member", { attemptId: "attempt2", status: "completed" });
    threads.set("member",thread("member","completed"));
    await h.service.memberAttemptFinished("member", "attempt2");
    await h.service.tick();
    task = h.service.runs()[0]!.tasks[0]!;
    const current = task.results!.find((r) => r.specRevision === 2)!;
    expect(current.review).toBe("pending");
    const accept = {
      runId: "r",
      status: "completed",
      review: "checked latest CLI",
      tasks: [
        {
          taskId: "m",
          expectedSpecRevision: 2,
          resultKey: current.key,
          decision: "accepted",
          evidence: "CLI run 2",
        },
      ],
    };
    await h.service.tool("main", "multi_agents_update", accept);
    await h.service.tool("main", "multi_agents_update", accept);
    expect(h.service.runs()[0]!.tasks[0]!.results!.filter((r) => r.review === "accepted")).toHaveLength(1);
    expect(h.service.runs()[0]?.status).toBe("completed");
    expect(delivered).toBe(3);
    h.close();
  }));
test("a lost local cancel and a stale native terminal cannot free the target, including after restart", () =>
  withDb(async (path) => {
    let nativeAttempt = "old-attempt",
      requests = 0;
    const open = () =>
      new MultiAgentsService(new DatabaseSync(path), {
        thread: (id) => thread(id, "idle"),
        busy: () => false,
        latestAttempt: () => ({ attemptId: "attempt1", status: "cancelled" }),
        cancel: async () => {
          requests++;
          return { state: "requested" };
        },
        cancelNotifications: () => {},
        nativeAgentKeys: () => [],
        validateMember: () => {},
        resolveRecommended: async () => {
          throw Error("no implicit takeover");
        },
        changed: () => {},
        stopEvidence: (_id, attemptId) =>
          attemptId === nativeAttempt
            ? { state: "confirmed", evidence: "native exact terminal" }
            : { state: "unknown" },
      });
    let s = open();
    const res = await s.tool("main", "multi_agents_stop", { runId: "r" });
    expect(res).toMatchObject({ status: "stopping" });
    s.close();
    s = open();
    await s.tick();
    expect(s.runs()[0]?.status).toBe("stopping");
    await s.tool("main", "multi_agents_stop", { runId: "r" });
    expect(requests).toBe(1);
    expect(() => s.assertCanStartAttempt("member")).toThrow("停止尚未核实");
    expect(() => s.assertCanStartAttempt("main")).not.toThrow();
    nativeAttempt = "attempt1";
    await s.tick();
    expect(s.runs()[0]).toMatchObject({ status: "cancelled", tasks: [{ executionState: "cancelled" }] });
    s.close();
  }));

test("a restored project Bus accepts only the exact native input target and attempt; an uncertain callback cannot overwrite consumption",()=>withDb(async path=>{
  let db=new DatabaseSync(path),store=new SessionMessageStore(db);
  const m=store.createMessage({busMessageId:"pm1",fromConversationId:"main",toConversationId:"member",fromTitle:"Main",toTitle:"Member",
    status:"accepted",countsForWake:true,body:"synthetic",delivery:"steer",createdAtMs:100});
  expect(store.nativeInput(m.busMessageId,"member")).toBeUndefined();
  expect(store.recordNativeInput(m.busMessageId,"other","a","consumed","ref-a")).toBe(false);
  expect(store.recordNativeInput(m.busMessageId,"member","a","unknown")).toBe(true);
  expect(store.recordNativeInput(m.busMessageId,"member","b","consumed","ref-b")).toBe(false);
  expect(store.recordNativeInput(m.busMessageId,"member","a","consumed","ref-a")).toBe(true);
  db.close();db=new DatabaseSync(path);store=new SessionMessageStore(db);
  expect(store.nativeInput(m.busMessageId,"member")).toEqual({state:"consumed",attemptId:"a"});
  expect(store.recordNativeInput(m.busMessageId,"member","a","unknown")).toBe(false);
  expect(store.recordNativeInput(m.busMessageId,"member","a","consumed","different")).toBe(false);
  db.close();
}));


test("a V2-only project release requires the provider's exact original main turn, not local cancellation, another attempt, or a child",()=>{
  const db=new DatabaseSync(":memory:");
  new ConversationV2Store(db).initialize();
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name='thread_run_events'").get()).toBeUndefined();
  const stmt=db.prepare("INSERT INTO conversation_provider_inputs_v2(conversation_id,input_id,first_seq,version_seq,source_json) VALUES(?,?,1,1,?)");
  const put=(id:string,attempt:string,scope:string,metadata:unknown)=>stmt.run("thread",id,JSON.stringify({
    id,threadId:"thread",eventType:"request.cancelled",scope,runAttemptId:attempt,metadata}));
  const terminal={codexMethod:"turn/completed",turnId:"turn-1",status:"interrupted"};
  put("local","a","main",{status:"interrupted",origin:"local_abort"});
  put("child","a","agent",terminal);
  put("child-tagged","a","both",{...terminal,subagentChildTurn:true});
  put("late","other","main",terminal);
  expect(nativeProjectStopEvidence(db,"thread","a").state).toBe("unknown");
  put("native","a","main",terminal);
  expect(nativeProjectStopEvidence(db,"thread","a")).toEqual({state:"confirmed",evidence:"native"});
  expect(nativeProjectStopEvidence(db,"other-thread","a").state).toBe("unknown");
  const m=db.prepare(`INSERT INTO conversation_messages_v2(message_id,conversation_id,turn_id,run_id,role,channel,created_seq,version_seq,status,agent_id) VALUES(?,'thread','turn-1',?,'assistant','answer',?,?,?,?)`);
  m.run("own","a",1,1,"final",null);m.run("child","a",2,2,"final","sub");m.run("other","b",3,3,"final",null);
  m.run("stream","a",4,4,"streaming",null);
  expect(nativeProjectOutputRef(db,"thread","a")).toEqual({messageId:"own",turnId:"turn-1"});
  expect(nativeProjectOutputRef(db,"other-thread","a")).toBeUndefined();
  db.close();
});
