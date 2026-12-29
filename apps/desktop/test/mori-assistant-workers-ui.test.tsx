import { expect, test } from "bun:test";
import { renderLocalized } from "./i18n-test";
import {
  AssistantAgentSettings,
  defaultWorkerDraft,
  useAssistantAgentSettings,
} from "../src/renderer/AssistantAgentSettings";
import {
  AssistantSubtasks,
  canDirect,
  hasCurrentSubtasks,
  latestDelivery,
} from "../src/renderer/AssistantSubtasks";
import type { SubtaskView } from "../src/shared/assistant-subtask";
import { OperatorDispatchEditor } from "../src/renderer/OperatorDispatchEditor";
import { RecommendedAccountsEditor } from "../src/renderer/RecommendedAccountsEditor";
import type { OperatorSnapshot } from "../src/shared/im-operator";
import { DEFAULT_RECOMMENDED_ACCOUNT_POLICY } from "../src/shared/recommended-accounts";
import { createDefaultWorkAssistantSettings, type MoriAssistantSnapshot } from "../src/shared/mori-assistant";

function task(id: string, properties: Partial<SubtaskView> = {}): SubtaskView {
  return {
    taskId: id,
    threadId: "t",
    runId: id,
    title: id,
    agent: "codex",
    status: "running",
    progress: "正在核对",
    inputs: [],
    ...properties,
  };
}
function panel(tasks: SubtaskView[]) {
  return renderLocalized(
    <AssistantSubtasks
      tasks={tasks}
      targetRunId={undefined}
      onTarget={() => {}}
      control={async () => {}}
      enabled
    />,
    "zh-CN",
  );
}

test("任务面板优先展示待审批项，正确分开进行中、验收和历史任务", () => {
  const html = panel([
    task("运行任务"),
    task("过往记录", { status: "completed", review: "accepted", result: "不应提前展开的长文本" }),
    task("已中断任务", { status: "interrupted" }),
    task("等待验收任务", { status: "completed", review: "pending" }),
    task("浏览器操作", {
      status: "question",
      approvalDetail: "核对真实参数",
      questionId: "q",
      question: "允许操作吗？",
    }),
  ]);
  expect(html).toContain("1 待审批");
  expect(html).toContain("2 进行中");
  expect(html.indexOf("浏览器操作")).toBeLessThan(html.indexOf("已中断任务"));
  expect(html.indexOf("已中断任务")).toBeLessThan(html.indexOf("运行任务"));
  expect(html).toContain("仅允许这次操作");
  expect(html).toContain("核对真实参数");
  expect(html).not.toContain("不应提前展开的长文本");
  expect(html).not.toContain("发送回答");
});
test("分身消息区分实时插话、待执行补充、未确认读取和送达未知", () => {
  expect(canDirect(task("1", { agent: "claude" }))).toBe(false);
  expect(canDirect(task("1", { agent: "claude", status: "waiting" }))).toBe(true);
  expect(canDirect(task("1", { status: "question" }))).toBe(false);
  expect(canDirect(task("1", { status: "completed" }))).toBe(false);
  expect(canDirect(task("1", { agent: "pi" }))).toBe(true);
  const input = { id: "1", text: "补充要求" };
  expect(latestDelivery(task("2", { inputs: [{ ...input, status: "accepted" }] }))).toContain("尚未确认读取");
  expect(latestDelivery(task("2", { inputs: [{ ...input, status: "unknown" }] }))).toContain("状态未知");
});
test("已完成任务按最近顺序显示，长历史按需展开", () => {
  const historyTasks = Array.from({ length: 15 }, (_, i) => task("任务-" + i + "-", { status: "completed" }));
  expect(hasCurrentSubtasks(historyTasks)).toBe(false);
  expect(hasCurrentSubtasks([...historyTasks, task("运行中")])).toBe(true);
  expect(hasCurrentSubtasks([...historyTasks, task("待审批", { status: "question", approvalDetail: "x" })])).toBe(true);
  expect(hasCurrentSubtasks([...historyTasks, task("等待验收", { status: "completed", review: "pending" })])).toBe(true);
  const html = panel(historyTasks);
  expect(html).toContain("15 条记录");
  expect(html).toContain("查看更多记录");
  expect(html).toContain("任务-14-");
  expect(html).not.toContain("任务-0-");
  const expandedHtml = renderLocalized(
    <AssistantSubtasks
      tasks={historyTasks}
      targetRunId={undefined}
      onTarget={() => {}}
      control={async () => {}}
      enabled
      defaultOpen
    />,
    "zh-CN",
  );
  expect(expandedHtml).toContain('aria-expanded="true"');
});
function Settings() {
  const settings = { ...createDefaultWorkAssistantSettings(), accountMode: "manual" as const };
  return (
    <AssistantAgentSettings
      settings={settings}
      patch={() => {}}
      snapshot={{ accounts: [], customProviders: [] } as unknown as MoriAssistantSnapshot}
      options={useAssistantAgentSettings(settings)}
    />
  );
}
test("初次配置直接展示本体、自动派发和并发选项，独立配置编辑器默认收起", () => {
  const html = renderLocalized(<Settings />, "zh-CN");
  expect(html).toContain("本体 Agent");
  expect(html).toContain("允许自动派发后台分身");
  expect(html).toContain("3 个分身");
  expect(html).toContain("新增配置");
  expect(html).not.toContain("配置名称");
});

test("默认启用推荐账号模式并支持混选排序，可切换回手动指定", () => {
  function RecommendedSettings() {
    const settings = createDefaultWorkAssistantSettings();
    return (
      <AssistantAgentSettings
        settings={settings}
        patch={() => {}}
        snapshot={{ accounts: [], customProviders: [] } as unknown as MoriAssistantSnapshot}
        options={useAssistantAgentSettings(settings)}
      />
    );
  }
  const html = renderLocalized(<RecommendedSettings />, "zh-CN");
  expect(html).toContain("推荐账号（默认）");
  expect(html).toContain("手动指定");
  expect(html).toContain("Codex (ChatGPT)");
  expect(html).toContain("Antigravity");
  expect(html).toContain("Grok");
  expect(html).toContain("管理额度池");
  expect(html).not.toContain("优先级 1");
  const draft = defaultWorkerDraft("codex", []);
  expect(draft.accountMode).toBe("recommended");
  expect(draft.modelSource).toBe("recommended");
  expect(draft.recommendedAccounts?.providers.map((p) => p.provider)).toEqual([
    "codex",
    "antigravity",
    "grok",
  ]);
});

function WorkerSettings({ agent }: { agent?: "codex" | "antigravity" }) {
  const settings = { ...createDefaultWorkAssistantSettings(), accountMode: "manual" as const };
  settings.agent = "antigravity";
  if (!agent) settings.subtaskAgent = "codex";
  const options = useAssistantAgentSettings(settings);
  if (agent) {
    options.editor = {
      mode: "default",
      draft: {
        ...defaultWorkerDraft(agent, []),
        accountMode: "manual",
        modelSource: agent === "codex" ? "chatgpt" : "acp",
      },
    };
  }
  return (
    <>
      <AssistantAgentSettings
        settings={settings}
        patch={() => {}}
        snapshot={{ accounts: [], customProviders: [] } as unknown as MoriAssistantSnapshot}
        options={options}
      />
      {options.needsModelSettings && <div>共享模型设置</div>}
    </>
  );
}

test("同为 Antigravity 的分身可以独立选账号和模型", () => {
  const html = renderLocalized(<WorkerSettings agent="antigravity" />, "zh-CN");
  expect(html).toContain("Antigravity 账号");
  expect(html).toContain("分身账号");
  expect(html).toContain("分身模型");
  expect(html).toContain("添加并设为默认");
  const first = defaultWorkerDraft("antigravity", []);
  expect(first.modelSource).toBe("recommended");
  expect(defaultWorkerDraft("antigravity", [first]).name).toBe("Antigravity 2");
});

test("单独配置 Codex 不展开本体共享模型设置，旧版共用配置仍可展示", () => {
  const html = renderLocalized(<WorkerSettings agent="codex" />, "zh-CN");
  expect(html).toContain("Antigravity 账号");
  expect(html).toContain("分身模型 ID");
  expect(html).not.toContain("共享模型设置");
  const legacy = renderLocalized(<WorkerSettings />, "zh-CN");
  expect(legacy).toContain("共用设置");
  expect(legacy).toContain("共享模型设置");
});

test("派发预设界面无未翻译乱码，拆分 Antigravity 与 Grok，并支持一键切回推荐账号", () => {
  const snapshot = {
    dispatchAccountOptions: [],
    dispatchModelOptions: [],
  } as unknown as OperatorSnapshot;
  const legacyHtml = renderLocalized(
    <OperatorDispatchEditor
      snapshot={snapshot}
      value={{ coreKind: "acp", bashReviewMode: "allow_all" }}
      onChange={() => {}}
    />,
    "zh-CN",
  );
  expect(legacyHtml).not.toContain("moriOperatorUiCopy");
  expect(legacyHtml).toContain("再按周额度刷新时间从早到晚、剩余额度从多到少排序");
  expect(legacyHtml).toContain("7 天内结束的 Codex 账号，包含自动续订账号");
  expect(legacyHtml).not.toContain("ACP (Antigravity / Grok)");
  expect(legacyHtml).toContain("推荐账号（默认）");
  expect(legacyHtml).toContain("手动指定候选");
  expect(legacyHtml).toContain("切换为推荐账号");
  expect(legacyHtml).toContain("Antigravity");
  expect(legacyHtml).toContain("Grok");

  const recHtml = renderLocalized(
    <OperatorDispatchEditor
      snapshot={snapshot}
      value={{
        coreKind: "codex",
        dispatchMode: "recommended",
        recommendedAccounts: DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
        bashReviewMode: "allow_all",
      }}
      onChange={() => {}}
    />,
    "zh-CN",
  );
  expect(recHtml).not.toContain("moriOperatorUiCopy");
  expect(recHtml).toContain("管理额度池");
  expect(recHtml).toContain("高级设置");
  expect(recHtml).not.toContain("优先级 1");
  expect(recHtml).toContain("Codex (ChatGPT)");
  expect(recHtml).toContain("Antigravity");
  expect(recHtml).toContain("Grok");
});

test("推荐账号编辑器复选框使用 mori-check 避免被全局 label 规则竖向堆叠", () => {
  const html = renderLocalized(
    <RecommendedAccountsEditor
      value={{ providers: [{ provider: "codex" }] }}
      onChange={() => {}}
    />,
    "zh-CN",
  );
  expect(html).toContain("mori-check mori-rec-provider");
  expect(html).not.toContain("moriOperatorUiCopy");
});
