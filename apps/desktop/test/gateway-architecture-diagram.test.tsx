import { expect, test } from "bun:test";
import { createElement } from "react";
import { GatewayArchitectureDiagram } from "../src/renderer/GatewayArchitectureDiagram";
import { AboutMoriSettingsPanel } from "../src/renderer/AboutMoriSettingsPanel";
import { ProxySettingsPanel } from "../src/renderer/ProxySettingsPanel";
import {
  ABOUT_MORI_ANCHORS,
  aboutMoriLocationForHash,
  aboutMoriLocationForSearch,
  aboutMoriNavSection,
} from "../src/renderer/settings-about-mori";
import { i18nCatalogs } from "../src/shared/i18n-catalogs";
import { renderLocalized } from "./i18n-test";

test("the diagram keeps the three branded Harnesses with accurate protocol labels", () => {
  const markup = renderLocalized(createElement(GatewayArchitectureDiagram), "zh-CN");
  expect(markup).toContain('src="./agent-icons/pi.svg"');
  expect(markup).toContain('src="./agent-icons/codex.ico"');
  expect(markup).toContain('src="./agent-icons/claude-code.ico"');
  expect(markup).toContain("随模型协议");
  expect(markup).toContain("/v1/responses");
  expect(markup).toContain("/v1/messages");
});

test("the diagram shows protocol endpoints without exposing a live address", () => {
  const markup = renderLocalized(createElement(GatewayArchitectureDiagram), "en-US");
  expect(markup).toContain("Loopback only");
  expect(markup).toContain("/v1/responses");
  expect(markup).toContain("/v1/messages");
  expect(markup).toContain("/v1/chat/completions");
  expect(markup).not.toMatch(/127\.0\.0\.1|localhost|:\d{4,5}/u);
});

test("the gateway diagram puts credentials, proxy, and headers on the outbound leg", () => {
  const markup = renderLocalized(createElement(GatewayArchitectureDiagram), "zh-CN");
  expect(markup).toContain("出站代理（可选）");
  expect(markup).toContain("网关出站时也可应用请求头设置");
  expect(markup).toContain("提供商凭据（如 API Key）· ChatGPT OAuth");
  expect(markup).toContain("上游 API");
  expect(markup).toContain("不经过代理");
  expect(markup).toContain("不经过 Mori 网关");
  expect(markup).toContain("ChatGPT Responses");
});

test("gateway opens the proxy by default and contains only editable proxy / header tabs", () => {
  const markup = renderLocalized(
    createElement(ProxySettingsPanel, { settings: {}, onSave: () => {} }),
    "zh-CN",
  );
  expect(markup.match(/role="tab"/g)?.length).toBe(2);
  expect(markup).toContain("出站代理");
  expect(markup).toContain("请求头");
  const activeTab = markup.match(/<button[^>]*aria-selected="true"[^>]*>/)?.[0] ?? "";
  expect(activeTab).toContain('id="gateway-tab-proxy"');
  expect(markup).not.toContain("gateway-arch");
});

test("gateway headers preserve one field per Harness plus the fallback, and only one save action", () => {
  const markup = renderLocalized(
    createElement(ProxySettingsPanel, {
      settings: { upstreamUserAgents: { codex: "fixture-ua/1" } },
      onSave: () => {},
      initialTab: "headers",
    }),
    "zh-CN",
  );
  expect(markup).toContain('src="./agent-icons/codex.ico"');
  expect(markup).toContain('src="./agent-icons/claude-code.ico"');
  expect(markup).toContain('src="./agent-icons/pi.svg"');
  expect(markup.match(/gateway-ua-input/g)?.length).toBe(4);
  expect(markup).toContain('aria-label="Codex User-Agent"');
  expect(markup).toContain('aria-label="Claude Code User-Agent"');
  expect(markup).toContain('aria-label="PI User-Agent"');
  expect(markup).toContain("fixture-ua/1");
  expect(markup).toContain("留空则透传 SDK 自己的 User-Agent");
  expect(markup).not.toContain("启用出站代理");
  expect(markup).not.toContain("gateway-arch");
  expect(markup.match(/mcp-save-button/g)?.length).toBe(1);
});

test("About Mori is bilingual and explains ACP client, agent, transport, permissions and limits", () => {
  const zh = renderLocalized(createElement(AboutMoriSettingsPanel), "zh-CN");
  const en = renderLocalized(createElement(AboutMoriSettingsPanel), "en-US");
  expect(zh).toContain("关于 Mori");
  expect(zh).toContain("Mori 能做什么");
  expect(zh).toContain("本机网关不等于本地推理");
  expect(en).toContain("About Mori");
  expect(en).toContain("How ACP works");
  expect(en).toContain("It is not a model API");
  expect(en).toContain("Mori is the client");
  expect(en).toContain("Grok or Antigravity runs as the agent");
  expect(en).toContain("JSON-RPC over standard input and output");
  expect(en).toContain("session/new");
  expect(en).toContain("session/load");
  expect(en).toContain("session/update");
  expect(en).toContain("session/request_permission");
  expect(en).toContain("not an operating-system sandbox");
  expect(en).not.toMatch(/[\u3400-\u9fff]|settings\.aboutMori\./u);
  expect(en).toContain('href="https://agentclientprotocol.com/protocol/v1/overview"');
  expect(en).toMatch(/<details[^>]*id="gateway-tabpanel-architecture"/);
  expect(en).not.toMatch(/<details[^>]+\bopen\b/);
  expect(en.match(/class="gateway-arch"/g)).toHaveLength(1);
});

test("About Mori can be found by its title, ACP terms, architecture and legacy gateway anchors", () => {
  const t = (key: keyof (typeof i18nCatalogs)["zh-CN"]["translation"]) =>
    i18nCatalogs["zh-CN"].translation[key];
  const navigation = aboutMoriNavSection(t);
  expect(navigation.id).toBe("aboutMori");
  expect(navigation.label).toBe("关于 Mori");
  for (const key of ["ACP", "Agent Client Protocol", "架构", "关于Mori"]) {
    expect(navigation.keywords.some((keyword) => keyword.toLowerCase() === key.toLowerCase())).toBe(true);
  }
  expect(aboutMoriLocationForSearch("Agent Client Protocol")).toEqual({ chapter: "acp" });
  expect(aboutMoriLocationForSearch("网关架构")).toEqual({ chapter: "architecture", expandGateway: true });
  expect(aboutMoriLocationForHash("#gateway-tab-architecture")).toEqual({
    chapter: "architecture",
    expandGateway: true,
  });
  expect(aboutMoriLocationForHash("#gateway-tabpanel-architecture")).toEqual({
    chapter: "architecture",
    expandGateway: true,
  });
  expect(aboutMoriLocationForHash(`#${ABOUT_MORI_ANCHORS.acp}`)).toEqual({ chapter: "acp" });
  expect(aboutMoriLocationForHash("#unrelated")).toBeUndefined();
});
