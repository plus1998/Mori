import { expect, test } from "bun:test";
import { ComposerSubagentRosterBody } from "../src/renderer/ComposerAgentModels";
import type { ComposerAgentModelLabel } from "../src/renderer/composer-agent-model-labels";
import { renderLocalized } from "./i18n-test";

const worker: ComposerAgentModelLabel = {
  role: "builtin.codex.native.worker", displayName: "worker", title: "Delivery role", main: false, nativeCodex: true,
};

test("a slow roster never renders All off or the old status", () => {
  const markup = renderLocalized(<ComposerSubagentRosterBody labels={[]} loading canEditSubagents={false}
    subagentSettings={null} />, "zh-CN");
  expect(markup).toContain("读取中…");
  expect(markup).not.toContain("未开启");
  expect(markup).not.toContain("不使用 SubAgents");
  expect(markup).not.toContain("没有可用的 SubAgents");
});

test("verified read-only roster shows count and model, not inline help or applied copy", () => {
  const markup = renderLocalized(<ComposerSubagentRosterBody labels={[worker]} enabledCount={1} readOnly
    canEditSubagents={false} subagentSettings={null}
    modelControls={{ coreKind: "codex", codexRosterReadOnly: true, canMention: true,
      enabled: { [worker.role]: true }, models: { [worker.role]: { providerId: "stub", modelId: "gpt-6.1-terra" }},
      codexApplication: { phase: "applied", canRestorePrevious: false }, onSelect: () => {} }}
    onBack={() => {}} onClose={() => {}} />, "zh-CN");
  expect(markup).toContain("1 个开启");
  expect(markup).toContain("只读");
  expect(markup).toContain("6.1 Terra");
  expect(markup).toContain("使用说明");
  expect(markup).not.toContain("当前会话只能查看角色");
  expect(markup).not.toContain("已在原会话应用");
  expect(markup).not.toContain('role="switch"');
});

test("all off is shown only after a real empty selection, and actual failures remain actionable", () => {
  const empty = renderLocalized(<ComposerSubagentRosterBody labels={[worker]} enabledCount={0} readOnly
    canEditSubagents={false} subagentSettings={null} />, "en-US");
  expect(empty).toContain("All off");
  expect(empty).toContain("Read-only");
  expect(empty).toContain("worker");
  const error = renderLocalized(<ComposerSubagentRosterBody labels={[]} error="Failed to read"
    onReload={() => {}} canEditSubagents={false} subagentSettings={null} />, "en-US");
  expect(error).toContain("Failed to read");
  expect(error).toContain("Reload");
  expect(error).not.toContain("All off");
});
