import { expect, test } from "bun:test";
import { renderLocalized } from "./i18n-test";
import { AssistantAgentSettings, useAssistantAgentSettings } from "../src/renderer/AssistantAgentSettings";
import { OperatorDispatchEditor } from "../src/renderer/OperatorDispatchEditor";
import { RecommendedAccountsEditor } from "../src/renderer/RecommendedAccountsEditor";
import { DEFAULT_RECOMMENDED_ACCOUNT_POLICY } from "../src/shared/recommended-accounts";
import type { OperatorSnapshot } from "../src/shared/im-operator";
import { createDefaultWorkAssistantSettings } from "../src/shared/mori-assistant";

test("助理仍能独立选账号与执行环境，不再展示第二套工作身份或设置", () => {
  function Settings() {
    const settings = { ...createDefaultWorkAssistantSettings(), accountMode:"manual" as const };
    return <AssistantAgentSettings settings={settings} patch={()=>{}} options={useAssistantAgentSettings(settings)}/>;
  }
  const html=renderLocalized(<Settings/>, "zh-CN");
  expect(html).toContain("助理执行环境");
  expect(html).toContain("推荐账号");
  expect(html).not.toMatch(/分身|本体|允许自动派发|新增配置|默认分身|并发上限/);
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