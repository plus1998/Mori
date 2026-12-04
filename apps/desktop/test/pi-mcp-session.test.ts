import { expect, test } from "bun:test";
import path from "node:path";
import { ECO_IMAGE_VIEW_MCP_SERVER } from "@eco/runtime";
import { buildPiMcpSessionConfig, mergePiAppendSystemPrompt } from "../src/main/pi-mcp-session";
import { ECO_AGENT_BROWSER_MCP_SERVER } from "../src/shared/browser";
import { ECO_IMAGE_GENERATION_MCP_SERVER } from "../src/shared/image-generation";
import { ECO_WEB_SEARCH_MCP_SERVER } from "../src/shared/integrated-web-search";

test("buildPiMcpSessionConfig only includes Composer-selected servers", () => {
  const result = buildPiMcpSessionConfig({
    globalSdkConfig: {
      mcpServers: {
        github: { command: "uvx", args: ["mcp-github"] },
        slack: { command: "npx", args: ["slack-mcp"] },
      },
      allowedTools: ["mcp__github__*", "mcp__slack__*"],
    },
    enabledMcpServerKeys: ["github"],
    browserInject: { enabled: false },
    imageInject: { enabled: false },
  });
  expect(Object.keys(result.mcpServers)).toEqual(["github"]);
  expect(result.appendSystemPrompt).toEqual([]);
  expect(result.extraSkillDirectories).toEqual([]);
});

test("the shared PI and ACP config excludes the reserved Mori web search server", () => {
  const result = buildPiMcpSessionConfig({
    globalSdkConfig: {
      mcpServers: { [ECO_WEB_SEARCH_MCP_SERVER]: { command: "user-override" } },
      allowedTools: [],
    },
    enabledMcpServerKeys: [ECO_WEB_SEARCH_MCP_SERVER],
    browserInject: { enabled: false },
    imageInject: { enabled: false },
  });
  expect(result.mcpServers).not.toHaveProperty(ECO_WEB_SEARCH_MCP_SERVER);
});

test("buildPiMcpSessionConfig merges browser and image integrations", () => {
  const result = buildPiMcpSessionConfig({
    globalSdkConfig: {
      mcpServers: {
        github: { command: "uvx", args: ["mcp-github"] },
      },
      allowedTools: [],
    },
    enabledMcpServerKeys: ["github"],
    browserInject: {
      enabled: true,
      sdkEntry: {
        type: "stdio",
        command: "/bin/node",
        args: ["browser.mjs"],
        env: { ECO_BROWSER_AUTH_TOKEN: "tok-a" },
      },
      promptAppend: "Use mori_agent_browser for this thread.",
    },
    computerUseInject: {
      enabled: true,
      sdkEntry: {
        type: "stdio",
        command: "/bin/open-computer-use",
        args: ["mcp"],
      },
      promptAppend: "Use mori_computer_use for desktop control.",
    },
    imageInject: {
      enabled: true,
      sdkEntry: {
        type: "stdio",
        command: "/bin/node",
        args: ["image.mjs"],
      },
      promptAppend: "Use mori_image_generation when asked.",
    },
    browserSkillDirectory: "/tmp/skills/mori-agent-browser",
  });
  expect(Object.keys(result.mcpServers).sort()).toEqual([
    "github",
    ECO_AGENT_BROWSER_MCP_SERVER,
    "mori_computer_use",
    ECO_IMAGE_GENERATION_MCP_SERVER,
  ]);
  expect(result.appendSystemPrompt).toEqual([
    "Use mori_agent_browser for this thread.",
    "Use mori_computer_use for desktop control.",
    "Use mori_image_generation when asked.",
  ]);
  expect(result.extraSkillDirectories).toEqual([path.resolve("/tmp/skills/mori-agent-browser")]);
});

test("buildPiMcpSessionConfig always merges imageViewInject even when Composer integrations are off", () => {
  const result = buildPiMcpSessionConfig({
    globalSdkConfig: {
      mcpServers: {
        github: { command: "uvx", args: ["mcp-github"] },
        [ECO_IMAGE_VIEW_MCP_SERVER]: { command: "user-override" },
      },
      allowedTools: [],
    },
    enabledMcpServerKeys: ["github", ECO_IMAGE_VIEW_MCP_SERVER],
    browserInject: { enabled: false },
    imageInject: { enabled: false },
    imageViewInject: {
      enabled: true,
      sdkEntry: {
        type: "stdio",
        command: "/bin/node",
        args: ["image-view.mjs"],
      },
      promptAppend: "Use mori_image_view with an absolute path.",
    },
  });
  expect(Object.keys(result.mcpServers).sort()).toEqual(["github", ECO_IMAGE_VIEW_MCP_SERVER]);
  expect(result.mcpServers[ECO_IMAGE_VIEW_MCP_SERVER]).toMatchObject({
    type: "stdio",
    args: ["image-view.mjs"],
  });
  expect((result.mcpServers[ECO_IMAGE_VIEW_MCP_SERVER] as { command?: string }).command).not.toBe(
    "user-override",
  );
  expect(result.appendSystemPrompt).toEqual(["Use mori_image_view with an absolute path."]);
});

test("buildPiMcpSessionConfig isolates different browser tokens per call", () => {
  const base = {
    globalSdkConfig: { mcpServers: {}, allowedTools: [] as string[] },
    enabledMcpServerKeys: [] as string[],
    imageInject: { enabled: false as const },
  };
  const a = buildPiMcpSessionConfig({
    ...base,
    browserInject: {
      enabled: true,
      sdkEntry: {
        command: "node",
        args: ["b.mjs"],
        env: { ECO_BROWSER_AUTH_TOKEN: "token-a" },
      },
    },
  });
  const b = buildPiMcpSessionConfig({
    ...base,
    browserInject: {
      enabled: true,
      sdkEntry: {
        command: "node",
        args: ["b.mjs"],
        env: { ECO_BROWSER_AUTH_TOKEN: "token-b" },
      },
    },
  });
  const envA = (a.mcpServers[ECO_AGENT_BROWSER_MCP_SERVER] as { env?: Record<string, string> }).env;
  const envB = (b.mcpServers[ECO_AGENT_BROWSER_MCP_SERVER] as { env?: Record<string, string> }).env;
  expect(envA?.ECO_BROWSER_AUTH_TOKEN).toBe("token-a");
  expect(envB?.ECO_BROWSER_AUTH_TOKEN).toBe("token-b");
});

test("mergePiAppendSystemPrompt prepends trimmed global rules before integration append", () => {
  expect(
    mergePiAppendSystemPrompt({
      globalUserRules: "  Always reply in Chinese.  ",
      integrationAppend: ["Use mori_agent_browser for this thread."],
    }),
  ).toEqual(["Always reply in Chinese.", "Use mori_agent_browser for this thread."]);
});

test("mergePiAppendSystemPrompt omits blank global rules", () => {
  expect(
    mergePiAppendSystemPrompt({
      globalUserRules: "   ",
      integrationAppend: ["Use mori_agent_browser for this thread."],
    }),
  ).toEqual(["Use mori_agent_browser for this thread."]);
});

test("mergePiAppendSystemPrompt returns only global rules when integrations are empty", () => {
  expect(
    mergePiAppendSystemPrompt({
      globalUserRules: "Prefer small commits.",
      integrationAppend: ["", "  "],
    }),
  ).toEqual(["Prefer small commits."]);
});

test("TTS uses the session injection and never inherits an ambient speech server when disabled", () => {
  const base = {
    globalSdkConfig: { mcpServers: { mori_tts: { url: "https://ambient.example/mcp" } }, allowedTools: [] },
    enabledMcpServerKeys: ["mori_tts"],
    browserInject: { enabled: false },
    imageInject: { enabled: false },
  };
  const disabled = buildPiMcpSessionConfig({ ...base, ttsInject: { enabled: false } });
  expect(disabled.mcpServers).toEqual({});
  const enabled = buildPiMcpSessionConfig({ ...base, ttsInject: { enabled: true, sdkEntry: { type: "http", url: "http://127.0.0.1/session/mcp", headers: { Authorization: "Bearer thread-a" } }, promptAppend: "Choose voice and delivery style." } });
  expect(enabled.mcpServers.mori_tts).toMatchObject({ headers: { Authorization: "Bearer thread-a" } });
  expect(enabled.appendSystemPrompt).toEqual(["Choose voice and delivery style."]);
});

test("ASR session injection cannot be enabled through ambient user MCP config", () => {
  const base = {
    globalSdkConfig: { mcpServers: { mori_asr: { url: "http://ambient" } }, allowedTools: [] },
    enabledMcpServerKeys: ["mori_asr"],
    browserInject: { enabled: false },
    imageInject: { enabled: false },
  };
  expect(buildPiMcpSessionConfig(base).mcpServers).toEqual({});
  const result = buildPiMcpSessionConfig({ ...base, asrInject: { enabled: true, sdkEntry: { url: "http://session" }, promptAppend: "Transcribe with mori_asr" } });
  expect(result.mcpServers.mori_asr).toMatchObject({ url: "http://session" });
  expect(result.appendSystemPrompt).toEqual(["Transcribe with mori_asr"]);
});
