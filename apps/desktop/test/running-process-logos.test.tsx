import { expect, test } from "bun:test";
import { createElement } from "react";
import { HarnessProcessesSection, HarnessProcessRow } from "../src/renderer/HarnessProcessesSection";
import { renderLocalized } from "./i18n-test";

function visibleText(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

test("unified Harness process section merges Codex and ACP without idle-release hint", () => {
  const markup = renderLocalized(
    createElement(HarnessProcessesSection, {
      threads: [],
      onCountChange: () => undefined,
    }),
    "zh-CN",
  );
  const text = visibleText(markup);
  expect(text).toContain("Harness 进程");
  expect(text).not.toContain("空闲");
  expect(text).not.toContain("自动释放");
});

test("ACP process rows render Harness logo, subtle busy color, and icon tags without Harness name, PID, or status text", () => {
  const agyMarkup = renderLocalized(
    createElement(HarnessProcessRow, {
      item: {
        kind: "acp",
        process: {
          pid: 63056,
          threadId: "thr_agy",
          acpAgentId: "antigravity",
          executable: "agy",
          workspacePath: "/workspace/demo",
          busy: true,
          account: { id: "acc_1", name: "12-14-pro" },
          proxy: { mode: "manual", endpoint: "socks5://localhost:7890" },
        },
      },
      threads: [{ id: "thr_agy", title: "审查并执行代码计划" }],
      stoppingKey: undefined,
      onStop: () => undefined,
    }),
    "zh-CN",
  );
  const agyText = visibleText(agyMarkup);
  expect(agyMarkup).toContain('class="running-resources-harness-logo"');
  expect(agyMarkup).toContain('src="./agent-icons/gemini.png"');
  expect(agyMarkup).toContain('class="running-resources-row is-busy"');
  expect(agyMarkup).toContain('data-busy="true"');
  expect(agyMarkup).toContain('class="running-resources-process-account"');
  expect(agyMarkup).not.toContain('class="running-resources-process-tag is-account"');
  expect(agyMarkup).toContain('class="running-resources-process-tag is-proxy"');
  expect(agyText).toContain("审查并执行代码计划");
  expect(agyText).toContain("12-14-pro");
  expect(agyText).toContain("socks5://localhost:7890");
  expect(agyText).not.toContain("agy acp");
  expect(agyText).not.toContain("Antigravity");
  expect(agyText).not.toContain("PID");
  expect(agyText).not.toContain("63056");
  expect(agyText).not.toContain("使用中");
  expect(agyText).not.toContain("运行中");
  expect(agyText).not.toContain("账号");
  expect(agyText).not.toContain("代理");
  expect(agyText).not.toContain("手动代理");

  const grokMarkup = renderLocalized(
    createElement(HarnessProcessRow, {
      item: {
        kind: "acp",
        process: {
          pid: 63487,
          threadId: "thr_grok",
          acpAgentId: "grok",
          executable: "agent",
          workspacePath: "/workspace/demo",
          busy: false,
          account: null,
          proxy: null,
        },
      },
      threads: [{ id: "thr_grok", title: "Grok 会话" }],
      stoppingKey: undefined,
      onStop: () => undefined,
    }),
    "zh-CN",
  );
  const grokText = visibleText(grokMarkup);
  expect(grokMarkup).toContain('src="./agent-icons/grok.ico"');
  expect(grokMarkup).toContain('class="running-resources-row"');
  expect(grokMarkup).toContain('data-busy="false"');
  expect(grokText).toContain("Grok 会话");
  expect(grokText).not.toContain("grok acp");
  expect(grokText).not.toContain("PID");
  expect(grokText).not.toContain("63487");
});

test("Codex process rows render in the unified list with Codex logo, plain account text, and proxy tag", () => {
  const rowMarkup = renderLocalized(
    createElement(HarnessProcessRow, {
      item: {
        kind: "codex",
        process: {
          pid: 12345,
          busy: false,
          account: { id: "codex_1", status: "bound", name: "Plus", email: "user@example.com" },
          proxy: {
            mode: "system",
            endpoint: "http://127.0.0.1:7890",
            bridgeEndpoint: "http://127.0.0.1:49999",
          },
        },
      },
      threads: [],
      stoppingKey: undefined,
      onStop: () => undefined,
    }),
    "zh-CN",
  );
  const rowText = visibleText(rowMarkup);
  expect(rowMarkup).toContain('class="running-resources-harness-logo"');
  expect(rowMarkup).toContain('src="./agent-icons/codex.ico"');
  expect(rowMarkup).toContain('data-busy="false"');
  expect(rowMarkup).toContain('class="running-resources-process-account"');
  expect(rowMarkup).not.toContain('class="running-resources-process-tag is-account"');
  expect(rowMarkup).toContain('class="running-resources-process-tag is-proxy"');
  expect(rowMarkup).not.toContain('class="running-resources-process-tag is-bridge"');
  expect(rowText).toContain("Plus · user@example.com");
  expect(rowText).toContain("http://127.0.0.1:7890");
  expect(rowText).not.toContain("http://127.0.0.1:49999");
  expect(rowText).not.toContain("codex app-server");
  expect(rowText).not.toContain("Codex");
  expect(rowText).not.toContain("PID");
  expect(rowText).not.toContain("12345");
  expect(rowText).not.toContain("运行中");
  expect(rowText).not.toContain("使用中");
  expect(rowText).not.toContain("账号");
  expect(rowText).not.toContain("代理");
  expect(rowText).not.toContain("系统代理");
  expect(rowText).not.toContain("本地桥接");
});
