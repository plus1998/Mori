import { expect, test } from "bun:test";
import { AntigravityAccountScopeControl, MultiAgentsChoices } from "../src/renderer/MultiAgentsPanel";
import { MoriAvatarSettings } from "../src/renderer/MoriAvatarSettings";
import type { MultiAgentsConfig, MultiAgentsMember } from "../src/shared/multi-agents";
import { normalizeThreadRuntimeConfig } from "../src/shared/thread-runtime-config";
import { renderLocalized } from "./i18n-test";

test("Multi-Agents choices localize native member counts and unavailable states", () => {
  const config: MultiAgentsConfig = {
    id: "native",
    name: "Review team",
    mode: "subagents",
    members: [],
    agentKeys: ["reviewer"],
    maxConcurrency: 1,
  };
  const choices = (
    <MultiAgentsChoices
      configs={[config]}
      agents={[]}
      disabled={false}
      onSelect={() => {}}
      onConfigure={() => {}}
    />
  );
  const en = renderLocalized(choices, "en-US");
  expect(en).toContain("Native SubAgents: 1");
  expect(en).toContain("Members unavailable in this session");
  expect(en).toContain("Manage Multi-Agents configurations");
  expect(en).toMatch(/<button[^>]*disabled/);
  expect(en).not.toMatch(/[\u3400-\u9fff]|multiAgents\./u);
  const zh = renderLocalized(choices, "zh-CN");
  expect(zh).toContain("原生 SubAgents 1");
  expect(zh).toContain("当前会话缺少成员");
});

test("avatar frame and animation labels follow the selected locale", () => {
  const avatar = (
    <MoriAvatarSettings
      value={{ petKey: "builtin:mori", animation: "idle", frame: 0, zoom: 1.2 }}
      onChange={() => {}}
    />
  );
  const en = renderLocalized(avatar, "en-US");
  expect(en).toContain("Idle (recommended)");
  expect(en).toContain("Frame 1");
  expect(en).toContain("Face zoom · 1.2×");
  expect(en).not.toMatch(/[\u3400-\u9fff]|moriAvatar\./u);
  const zh = renderLocalized(avatar, "zh-CN");
  expect(zh).toContain("待机（推荐）");
  expect(zh).toContain("第 1 帧");
});

test("Multi-Agents Antigravity account scope renders connected and unavailable accounts in zh-CN and en-US", () => {
  const member: MultiAgentsMember = {
    id: "coder",
    name: "Coder1",
    responsibility: "开发",
    coreKind: "acp",
    autoSelectAntigravityAccount: true,
    antigravityAccountIds: [
      "agy_11111111-1111-4111-8111-111111111111",
      "agy_99999999-9999-4999-8999-999999999999",
    ],
    runtimeConfig: normalizeThreadRuntimeConfig({
      antigravityModelId: "gemini-helium",
      sessionMode: "agent",
    }),
  };
  const accounts = [
    {
      id: "agy_11111111-1111-4111-8111-111111111111",
      name: "Work AGY",
      proxyMode: "direct" as const,
      connected: true,
      loginGeneration: "g1",
    },
    {
      id: "agy_22222222-2222-4222-8222-222222222222",
      name: "Backup AGY",
      proxyMode: "direct" as const,
      connected: true,
      loginGeneration: "g2",
    },
  ];
  const control = (
    <AntigravityAccountScopeControl
      member={member}
      accounts={accounts}
      onChange={() => {}}
    />
  );
  const zh = renderLocalized(control, "zh-CN");
  expect(zh).toContain("清空限定");
  expect(zh).toContain("Work AGY");
  expect(zh).toContain("Backup AGY");
  expect(zh).toContain("agy_99999999-9999-4999-8999-999999999999");
  expect(zh).toContain("不可用");

  const en = renderLocalized(control, "en-US");
  expect(en).toContain("Clear scope");
  expect(en).toContain("Unavailable");
  expect(en).not.toMatch(/[\u3400-\u9fff]|multiAgents\./u);
});
