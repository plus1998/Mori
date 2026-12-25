import { expect, test } from "bun:test";
import { createElement } from "react";
import { DefaultAgentSettingsPanel } from "../src/renderer/DefaultAgentSettingsPanel";
import { renderLocalized } from "./i18n-test";

test("default Agent settings renders Claude Code and Codex choices", () => {
  const markup = renderLocalized(
    createElement(DefaultAgentSettingsPanel, {
      defaultCoreKind: "claude",
      codexAvailable: true,
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("Harness");
  expect(markup).toContain("深度集成以获得更佳体验");
  expect(markup).toContain("Claude Code");
  expect(markup).toContain("Codex");
  expect(markup).toContain(
    "Claude Code 是 Anthropic 推出的代理型终端 AI 编程工具，能自主读写代码、执行命令完成开发任务。",
  );
  expect(markup).toContain("ChatGPT 中的 Codex 是 Agent 编程的指挥中心。");
  expect(markup).toContain("Pi 是一套极简的 Harness。");
  expect(markup).not.toContain("新会话默认使用");
  expect(markup).not.toContain("按会话注入");
  expect(markup).toContain('role="radiogroup"');
  expect(markup).toContain('checked="" value="claude"');
  expect(markup).toContain('src="./agent-icons/claude-code.ico"');
  expect(markup).toContain('src="./agent-icons/codex.ico"');
});

test("unavailable Codex is disabled with its explicit reason", () => {
  const markup = renderLocalized(
    createElement(DefaultAgentSettingsPanel, {
      defaultCoreKind: "claude",
      codexAvailable: false,
      codexUnavailableReason: "未安装 Codex CLI",
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("未安装 Codex CLI");
  expect(markup).toContain("disabled");
});

test("ACP section is a core list without an enable checkbox", () => {
  const markup = renderLocalized(
    createElement(DefaultAgentSettingsPanel, {
      defaultCoreKind: "claude",
      codexAvailable: true,
      grokAvailable: true,
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("Harness");
  expect(markup).toContain("ACP");
  expect(markup).not.toContain("目前仅 Grok");
  expect(markup).not.toContain("仅限 Grok");
  expect(markup).toContain("Grok");
  expect(markup).toContain("Grok 是 Agent 编程助手，能理解项目代码并协助编写与修改。");
  expect(markup).toContain("./agent-icons/grok.ico");
  expect(markup).toContain("sidebar-core-acp-tag");
  expect(markup).toContain('value="acp"');
  expect(markup).not.toContain("启用 Grok");
  expect(markup).not.toContain('type="checkbox"');
  expect(markup).not.toContain("default-agent-acp-card");
  expect(markup).not.toContain("<select");
  expect(markup).not.toContain("外置");
  expect(markup).not.toMatch(/disabled="" name="default-agent" value="acp"/);
  expect(markup).not.toContain("模型设置");
});

test("Antigravity has its own ACP selection and all five Harness versions are visible", () => {
  const versions = {
    claude: "2.1.101",
    codex: "0.128.1",
    pi: "0.73.1",
    grok: "2.0.21",
    antigravity: "1.5.20",
  };
  const markup = renderLocalized(createElement(DefaultAgentSettingsPanel, {
    defaultCoreKind: "acp",
    defaultAcpAgentId: "antigravity",
    antigravityAvailable: true,
    codexAvailable: true,
    versions: { ...versions, claude: `${versions.claude} (Claude Code)`, codex: `codex-cli ${versions.codex}` },
    onChange: () => undefined,
  }), "zh-CN");
  for (const version of Object.values(versions)) {
    expect(markup).toContain(`class="default-agent-version">${version}</span>`);
  }
  expect(markup).toContain('checked="" value="antigravity"');
  expect(markup).not.toContain('checked="" value="acp"');
  expect(markup).toContain("管理 Antigravity 账号");
  expect(markup).not.toContain("模型设置");
});

test("selecting Grok as default shows account management without model settings", () => {
  const markup = renderLocalized(
    createElement(DefaultAgentSettingsPanel, {
      defaultCoreKind: "acp",
      codexAvailable: true,
      grokAvailable: true,
      onChange: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).not.toContain("模型设置");
  expect(markup).toContain("Grok 账号");
  expect(markup).toContain("default-agent-model-entry");
  expect(markup).not.toContain("<select");
  expect(markup).not.toContain("default-agent-grok-model");
});

test("ACP row stays selectable while probe is running or last check failed", () => {
  const probing = renderLocalized(
    createElement(DefaultAgentSettingsPanel, {
      defaultCoreKind: "claude",
      codexAvailable: true,
      grokAvailable: false,
      grokProbeLoading: true,
      grokUnavailableReason: "Grok ACP 探测失败，无法启用。",
      onChange: () => undefined,
    }),
    "zh-CN",
  );
  expect(probing).toContain("正在检测 Grok CLI…");
  expect(probing).not.toContain("Grok ACP 探测失败，无法启用。");
  expect(probing).not.toMatch(/disabled="" name="default-agent" value="acp"/);

  const failed = renderLocalized(
    createElement(DefaultAgentSettingsPanel, {
      defaultCoreKind: "claude",
      codexAvailable: true,
      grokAvailable: false,
      grokUnavailableReason: "未找到 Grok Agent CLI。",
      onChange: () => undefined,
    }),
    "zh-CN",
  );
  expect(failed).toContain("未找到 Grok Agent CLI。");
  expect(failed).not.toMatch(/disabled="" name="default-agent" value="acp"/);
});
