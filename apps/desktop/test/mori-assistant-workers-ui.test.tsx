import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantAgentSettings, useAssistantAgentSettings } from "../src/renderer/AssistantAgentSettings";
import { AssistantSubtasks, canDirect, latestDelivery } from "../src/renderer/AssistantSubtasks";
import type { SubtaskView } from "../src/shared/assistant-subtask";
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
  return renderToStaticMarkup(
    <AssistantSubtasks
      tasks={tasks}
      targetRunId={undefined}
      onTarget={() => {}}
      control={async () => {}}
      enabled
    />,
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
  const html = panel(Array.from({ length: 15 }, (_, i) => task("任务-" + i + "-", { status: "completed" })));
  expect(html).toContain("15 条记录");
  expect(html).toContain("查看更多记录");
  expect(html).toContain("任务-14-");
  expect(html).not.toContain("任务-0-");
});
function Settings() {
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
test("初次配置直接展示本体、自动派发和并发选项，独立配置编辑器默认收起", () => {
  const html = renderToStaticMarkup(<Settings />);
  expect(html).toContain("本体 Agent");
  expect(html).toContain("允许自动派发后台分身");
  expect(html).toContain("3 个分身");
  expect(html).toContain("新增配置");
  expect(html).not.toContain("配置名称");
});
