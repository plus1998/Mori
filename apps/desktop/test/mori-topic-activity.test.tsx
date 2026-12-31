import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { OperatorStore } from "../src/main/operator-store";
import { listTopicActivity, actOnTopicItem, workActivityStage } from "../src/main/mori-topic-activity";
import { TopicActivityPanel } from "../src/renderer/AssistantTopicActivity";
import type { TopicAuthority, TopicWorkItem } from "../src/shared/mori-topic";
import type { TopicActivityCommand, TopicActivityRuntimeFacts } from "../src/shared/assistant-topic-activity";
import { validateTopicActivityCommand } from "../src/shared/assistant-topic-activity";
import { renderLocalized } from "./i18n-test";
import { DEFAULT_OPERATOR_POLICY_BUNDLE, MORI_OPERATOR_CHANNELS } from "../src/shared/im-operator";
import { validateOperatorPolicyBundle } from "../src/shared/im-operator-policy-validator";

function fixture() {
  const db = new DatabaseSync(":memory:");
  const store = new OperatorStore(db, {
    isAvailable: () => false,
    encrypt: () => {
      throw Error("unavailable");
    },
    decrypt: () => {
      throw Error("unavailable");
    },
  });
  const threadId = "selected-private-conversation";
  function scope(thread: string, principal = "owner") {
    const scope = store.topics.resolveScope({
      platform: "desktop",
      channelId: "desktop",
      chatId: thread,
      threadKey: thread,
      chatType: "local",
      principalId: principal,
      authorityVersion: "v1",
    });
    const auth: TopicAuthority = {
      scopeId: scope.id,
      principalId: principal,
      authorityVersion: "v1",
      contextFingerprint: principal + "-v1",
      isOwner: principal === "owner",
    };
    return { scope, auth };
  }
  const { auth } = scope(threadId);
  const topic = store.topics.createTopic({
    scopeId: auth.scopeId,
    title: "今年的旅行",
    summary: "整理行前事项",
    auth,
  });
  store.topics.bindSession({ topicId: topic.id, threadId, auth });
  const add = (title: string) => {
    const data = store.saveWorkItem({
      kind: "item",
      title,
      objective: title + "的要求",
      nextFollowUpAt: "2099-12-31T20:00:00.000Z",
    });
    return store.topics.bindWorkItem({ itemId: data.id, topicId: topic.id, auth });
  };
  const runtime = new Map<string, TopicActivityRuntimeFacts>();
  let known: TopicAuthority | undefined = auth;
  const commands: TopicActivityCommand[] = [];
  const service = {
    getDesktopTopicAuthority: (selected: string) => (selected === threadId ? known : undefined),
    getDesktopWorkItemControls: (_: string, __: string, id: string) => runtime.get(id) ?? { actions: [] },
    controlWorkItem: async (command: TopicActivityCommand) => {
      commands.push(command);
    },
  };
  return {
    db,
    store,
    threadId,
    topic,
    scope,
    auth,
    add,
    service,
    runtime,
    commands,
    setAuth: (a?: TopicAuthority) => {
      known = a;
    },
  };
}
test("T17 真实目录/执行回执和验收分开；UI 文本不泄露原生标识或模型", () => {
  const f = fixture();
  try {
    const a = f.add("预订住宿"),
      b = f.add("整理行程"),
      c = f.add("确认预算");
    const key = "native-not-for-display";
    f.store.topics.registerExecution({
      itemId: a.id,
      topicId: f.topic.id,
      specRevision: 1,
      attempt: "attempt-private",
      executionKey: key,
      execution: { key, subtaskId: "S-123456789abc", status: "queued" },
      auth: f.auth,
    });
    f.store.topics.recordExecution({
      itemId: a.id,
      topicId: f.topic.id,
      specRevision: 1,
      attempt: "attempt-private",
      executionKey: key,
      state: "running",
      auth: f.auth,
    });
    f.runtime.set(a.id, { actions: [], progress: "等待本体验收" });
    f.runtime.set(c.id, {
      actions: ["approve", "reject"],
      decision: {
        kind: "approval",
        token: "opaque-answer",
        prompt: "允许发送草稿吗？",
        detail: "发送至已授权联系人，附件版本二",
      },
    });
    let v = listTopicActivity(f.store, f.service, f.threadId);
    expect(v.topics[0]?.items.find((w) => w.id === a.id)?.stage).toBe("running");
    expect(v.topics[0]?.items.find((w) => w.id === a.id)?.progress).toBe("等待验收");
    expect(v.topics[0]?.items.find((w) => w.id === b.id)?.stage).toBe("received");
    expect(v.topics[0]?.items.find((w) => w.id === c.id)?.stage).toBe("decision");
    f.store.topics.recordExecution({
      itemId: a.id,
      topicId: f.topic.id,
      specRevision: 1,
      attempt: "attempt-private",
      executionKey: key,
      state: "succeeded",
      receipt: { confirmed: true },
      auth: f.auth,
    });
    // A leftover generic review action from an old runtime cannot become
    // human authority without an exact explicit handoff.
    f.runtime.set(a.id,{actions:["review"],progress:"真实执行完成"});
    v = listTopicActivity(f.store, f.service, f.threadId);
    expect(v.topics[0]?.items.find((w) => w.id === a.id)?.stage).toBe("review");
    expect(v.topics[0]?.items.find((w) => w.id === a.id)?.actions).not.toContain("review");
    const html = renderLocalized(
      <TopicActivityPanel view={v} submit={async () => {}} open onToggle={() => {}} />,
      "zh-CN",
    );
    for (const label of [
      "今年的旅行",
      "预订住宿",
      "整理行程",
      "确认预算",
      "附件版本二",
      "待确认",
      "助理验收中",
      "已收到",
      "拒绝此次操作",
    ])
      expect(html).toContain(label);
    for (const ref of [a.id, b.id, c.id, f.topic.id, key, "S-123456789abc", "分身", "本体", "opaque-answer"])
      expect(html).not.toContain(ref);
    f.store.topics.reviewWorkItem({
      topicId: f.topic.id,
      itemId: a.id,
      expectedSpecRevision: 1,
      state: "accepted",
      evidence: "住宿已核对",
      auth: f.auth,
    });
    expect(
      listTopicActivity(f.store, f.service, f.threadId).topics[0]?.items.find((w) => w.id === a.id)?.stage,
    ).toBe("done");
  } finally {
    f.db.close();
  }
});
test("T20/T24 更正归属与取消后续计划是作用域内 CAS；重投不搬历史/回报、不停止在办执行", async () => {
  const f = fixture();
  try {
    const item = f.add("检查行李");
    const s = f.store.topics;
    const other = s.createTopic({ scopeId: f.auth.scopeId, title: "机场准备", auth: f.auth });
    const x = f.scope("someone-else", "another");
    const hidden = s.createTopic({ scopeId: x.scope.id, title: "隐私材料", auth: x.auth });
    const sub = s.subscribeReply({
      topicId: f.topic.id,
      itemId: item.id,
      requestRef: "original",
      auth: f.auth,
      address: { platform: "desktop", channelId: "desktop", chatId: f.threadId, threadKey: f.threadId },
    });
    const cmd: TopicActivityCommand = {
      threadId: f.threadId,
      itemId: item.id,
      topicId: f.topic.id,
      expectedRevision: item.revision,
      expectedSpecRevision: item.specRevision,
      commandId: "move-command",
      action: "move",
      targetTopicId: other.id,
    };
    await expect(
      actOnTopicItem(f.store, f.service, { ...cmd, expectedSpecRevision: item.specRevision + 1 }),
    ).rejects.toThrow();
    await expect(actOnTopicItem(f.store, f.service, { ...cmd, targetTopicId: hidden.id })).rejects.toThrow();
    expect(listTopicActivity(f.store, f.service, "other")).toEqual({ topics: [] });
    expect(JSON.stringify(listTopicActivity(f.store, f.service, f.threadId))).not.toContain("隐私材料");
    await actOnTopicItem(f.store, f.service, cmd);
    await actOnTopicItem(f.store, f.service, cmd);
    const moved = s.listWorkItems(other.id, f.auth)[0]!;
    expect(moved.id).toBe(item.id);
    expect(s.getReplySubscription(sub.id, f.auth).address.threadKey).toBe(f.threadId);
    const cancel: TopicActivityCommand = {
      ...cmd,
      topicId: other.id,
      targetTopicId: undefined,
      expectedRevision: moved.revision,
      action: "cancel_future",
      commandId: "future-only",
    };
    await actOnTopicItem(f.store, f.service, cancel);
    await actOnTopicItem(f.store, f.service, cancel);
    expect(f.store.getWorkItem(item.id)?.nextFollowUpAt).toBeUndefined();
    expect(f.commands).toHaveLength(0);
    expect(s.listWorkItems(other.id, f.auth)[0]?.businessState).toBe("open");
    // Losing visibility cannot be bypassed by reusing the former item's id or providing auth in the request.
    f.setAuth(undefined);
    await expect(actOnTopicItem(f.store, f.service, { ...cancel, auth: f.auth })).rejects.toThrow();
  } finally {
    f.db.close();
  }
});
test("应用实际消息收件与未知/拒收/已停状态不混淆；审批真实 token 不可换", async () => {
  const f = fixture();
  try {
    const item = f.add("核对行程");
    expect(workActivityStage(item, ["queued"], { actions: [] })).toBe("queued");
    expect(workActivityStage(item, ["running"], { actions: [], stopPending: true })).toBe("stopping");
    expect(workActivityStage(item, ["unknown"], { actions: [] })).toBe("reconcile");
    expect(workActivityStage({...item,businessState:"accepted"},["unknown"],{actions:[]})).toBe("reconcile");
    expect(workActivityStage({...item,businessState:"changes_requested"},["succeeded"],{actions:[]})).toBe("changes");
    expect(workActivityStage({...item,businessState:"awaiting_review"},["succeeded","failed"],{actions:[]})).toBe("review");
    expect(workActivityStage({...item,businessState:"awaiting_review"},["succeeded","failed"],{actions:["review"],ownerReview:{token:"exact",prompt:"Human judgement"}})).toBe("user_review");
    expect(workActivityStage({...item,businessState:"awaiting_review"},["succeeded","running"],{actions:[]})).toBe("running");
    expect(workActivityStage(item,["failed"],{actions:[]})).toBe("blocked");

    expect(workActivityStage(item, ["cancelled"], { actions: [] })).toBe("stopped");
    expect(workActivityStage({ ...item, status: "done" }, [], { actions: [] })).not.toBe("done");
    expect(
      workActivityStage({ ...item, status: "done", businessState: "legacy_closed" }, [], { actions: [] }),
    ).toBe("historical");
    f.runtime.set(item.id, {
      actions: ["approve", "reject"],
      decision: { kind: "approval", token: "new", prompt: "请确认更新过的附件" },
    });
    const cmd = {
      threadId: f.threadId,
      itemId: item.id,
      topicId: f.topic.id,
      expectedRevision: item.revision,
      expectedSpecRevision: item.specRevision,
      commandId: "once",
      action: "approve",
      decisionToken: "previous",
    };
    await expect(actOnTopicItem(f.store, f.service, cmd)).rejects.toThrow();
    await actOnTopicItem(f.store, f.service, { ...cmd, decisionToken: "new" });
    expect(f.commands).toHaveLength(1);
    expect(() => validateTopicActivityCommand({ ...cmd, threadId: undefined, taskId: "forged" })).toThrow();
    expect(() => validateTopicActivityCommand({ ...cmd, action: "append", text: "   " })).toThrow();
  } finally {
    f.db.close();
  }
});
test("T18 日常 IPC/组件不保留直发和分身设置；可选服务无旧业务模板也不拦收件", () => {
  const dir = path.join(import.meta.dir, "../src");
  for (const file of [
    "preload/index.ts",
    "renderer/MoriAssistant.tsx",
    "renderer/MoriOperatorSetupWizard.tsx",
    "renderer/MoriPersonalSetupWizard.tsx",
    "renderer/AssistantAgentSettings.tsx",
  ]) {
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    expect(source).not.toMatch(
      /moriAssistantSubtask|\.subtaskProfiles|defaultSubtaskProfile|routingMode|WorkerProfiles|directFeishuSubtask|moriOperatorDryRunTriage|moriOperatorReplayTriageDiff/,
    );
  }
  expect(fs.existsSync(path.join(dir, "renderer/AssistantSubtasks.tsx"))).toBe(false);
  expect(fs.existsSync(path.join(dir, "renderer/MultiAgentsPanel.tsx"))).toBe(true);
  expect(MORI_OPERATOR_CHANNELS.classifyMessage).toBeTruthy();
  const { llmPrompt, systemOneQuestions, thresholds, ...light } = DEFAULT_OPERATOR_POLICY_BUNDLE;
  expect(validateOperatorPolicyBundle(light).ok).toBe(true);
});

test("F05 owner approval displays exact consent and group names; ambiguous, revoked, sent, unknown and failed do not offer a send", async () => {
  const {TopicShareRows}=await import("../src/renderer/TopicShareApprovalPanel");
  const base={candidateId:"opaque-candidate-never-displayed",sourceName:"周末项目",targetName:"出行群",sourceTopicName:"本周准备",
    targetTopicName:"周六行程",itemName:"行程核对",summary:"周六 09:30 集合。\n仅此一段。",state:"ready" as const};
  const render=(rows:import("../src/shared/assistant-topic-activity").TopicShareCandidate[], review?:typeof base)=>
    renderLocalized(<TopicShareRows rows={rows} review={review} setReview={()=>{}} busy={false} notice="" submit={()=>{}}/>,"zh-CN");
  const preview=render([base]);expect(preview).toContain("核对并分享摘要");expect(preview).not.toContain("确认分享此摘要");
  for(const text of [base.sourceName,base.targetName,base.summary,base.itemName])expect(preview).toContain(text);
  expect(preview).not.toContain(base.candidateId);
  expect(render([base],base)).toContain("确认分享此摘要");
  for(const changed of [{...base,summary:"其他正文"},{...base,targetName:"另一个群"},{...base,targetTopicName:"另一话题"}])
    expect(render([changed],base)).not.toContain("确认分享此摘要");
  for(const state of ["awaiting_target","ambiguous","sent","unknown","failed"] as const){
    const html=render([{...base,state}],base);expect(html).not.toContain("确认分享此摘要");expect(html).not.toContain("核对并分享摘要");
  }
  expect(render([],base)).toBe("");
});


test("legacy tracker lists real history and points new requests to chat without a creation form",async()=>{
  const {MoriOperatorWorkTrackerTab}=await import("../src/renderer/MoriOperatorWorkTrackerTab");
  const f=fixture();
  try {
    const item=f.store.saveWorkItem({title:"原有历史跟进记录",objective:"保留原文"});
    const html=renderLocalized(<MoriOperatorWorkTrackerTab
      snapshot={{members:[],workItems:[item]} as unknown as import("../src/shared/im-operator").OperatorSnapshot}
      assistantId="personal" onReload={async()=>{}} />,"zh-CN");
    expect(html).toContain(item.title);
    expect(html).toMatch(/新工作请在助理对话里提出|Start new work in a chat/);
    expect(html).not.toMatch(/新建(大目标|事项|跟进事项)|Create (goal|item)/);
    const source=fs.readFileSync(path.resolve(import.meta.dir,"../src/renderer/MoriOperatorWorkTrackerTab.tsx"),"utf8");
    expect(source).not.toContain("openCreateEditor");
    expect(source).toContain("id: editingItem.id");
  }finally{f.db.close();}
});
