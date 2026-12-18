import { describe, expect, test } from "bun:test";
import { assertCodexLoginSubagentPolicy, isCodexLoginProvider } from "../src/shared/codex-login-subagent-policy";
import type { AgentInstanceConfig } from "../src/shared/agent-orchestration";
import type { RuntimeRoleRouteConfig } from "../src/shared/ipc";

const login = (providerId: string) => providerId === "openai";
const agent = (providerId: string, enabled = true): AgentInstanceConfig => ({
  agentKey: "reviewer", displayName: "审查员", templateId: "reviewer",
  enabled, modelRef: { providerId, modelId: "model" },
  tools: { allowed: [], disallowed: [] }, mcpServers: [], skills: [],
});
const route = (role: string, providerId: string): RuntimeRoleRouteConfig => ({ role, providerId, modelId: "model" });
const validate = (coreKind: string, main: string, subagent = agent("openai"), isCodexLoginProvider = login) =>
  assertCodexLoginSubagentPolicy({ coreKind, snapshot: { agents: [subagent] }, routes: [route("main", main), route("reviewer", subagent.modelRef.providerId)], isCodexLoginProvider });

describe("Codex Login subagent policy", () => {
  test("distinguishes built-in Login from a custom OpenAI API key provider", () => {
    expect(isCodexLoginProvider("openai", [])).toBe(true);
    expect(isCodexLoginProvider("eco-coding-chatgpt", [])).toBe(false);
    const provider = { id: "openai", authMethod: "api_key", hasApiKey: true } as import("../src/shared/ipc").ProviderConfigView;
    expect(isCodexLoginProvider("openai", [provider])).toBe(false);
    expect(isCodexLoginProvider("openai", [{ ...provider, authMethod: "auth_json", hasApiKey: false }])).toBe(true);
  });
  test("only a Codex Login main may use a Login subagent", () => {
    expect(() => validate("codex", "openai")).not.toThrow();
    for (const [core, main] of [["codex", "api"], ["codex", "eco-coding-chatgpt"], ["claude", "api"]]) {
      expect(() => validate(core!, main!)).toThrow("审查员");
    }
  });
  test("rejects a Codex Login main model on Claude and Pi even without Login subagents", () => {
    for (const core of ["claude", "pi"]) {
      expect(() => validate(core, "openai", agent("api"))).toThrow("当前 Harness 无法使用 Codex Login");
      expect(() => validate(core, "openai", agent("api"), () => false)).not.toThrow();
    }
  });
  test("allows disabled Login agents and ordinary providers", () => {
    expect(() => validate("pi", "api", agent("openai", false))).not.toThrow();
    expect(() => validate("pi", "api", agent("eco-coding-chatgpt"))).not.toThrow();
    expect(() => validate("pi", "api", agent("openai"), () => false)).not.toThrow();
  });
  test("checks effective routes instead of only snapshot model refs", () => {
    expect(() => assertCodexLoginSubagentPolicy({ coreKind: "codex", snapshot: { agents: [agent("openai")] }, routes: [route("main", "api"), route("reviewer", "openai")], isCodexLoginProvider: login })).toThrow("Codex Login");
    expect(() => assertCodexLoginSubagentPolicy({ coreKind: "pi", snapshot: { agents: [agent("api")] }, routes: [route("main", "api"), route("reviewer", "openai")], isCodexLoginProvider: login })).toThrow("Codex Login");
  });
});

test("Codex Login rejects native subagents on API, OAuth, or a different account, without affecting other mains", () => {
  for (const other of ["api", "eco-coding-chatgpt"]) {
    expect(() => validate("codex", "openai", agent(other))).toThrow("不能使用其他提供商");
    expect(() => validate("codex", "openai", agent(other, false))).not.toThrow();
    expect(() => validate("claude", "api", agent(other))).not.toThrow();
  }
  const check = (subAccount: string) => assertCodexLoginSubagentPolicy({ coreKind: "codex",
    snapshot: { agents: [agent("openai")] }, isCodexLoginProvider: login,
    routes: [{ ...route("main", "openai"), accountId: "fixture-a" },
      { ...route("reviewer", "openai"), accountId: subAccount }],
  });
  expect(() => check("fixture-a")).not.toThrow();
  expect(() => check("fixture-b")).toThrow("必须使用主会话账号");
});
