import { describe, expect, test } from "bun:test";
import {
  parseProjectSubagentRoles,
  validateProjectSubagentRole,
  type ProjectSubagentModelRef,
  type ProjectSubagentResolution,
  type ProjectSubagentRole,
  type ProjectSubagentValidationContext,
} from "../src/shared/project-subagent-config";

const api: ProjectSubagentModelRef = {
  providerId: "provider-a", modelId: "gpt-example", candidateModelId: "c-a", endpointId: "ep-a",
};
const explicit = (model: ProjectSubagentModelRef = api): ProjectSubagentRole =>
  ({ roleId: "review", enabled: true, selection: { mode: "explicit", model } });
const follow: ProjectSubagentRole = { roleId: "review", enabled: true, selection: { mode: "follow-main" } };
const resolved = (model: ProjectSubagentModelRef, source: "api" | "login" | "oauth" = "api"): ProjectSubagentResolution =>
  ({ source, model });
function context(fields: Partial<ProjectSubagentValidationContext> = {}): ProjectSubagentValidationContext {
  return { harness: "pi", supportsExecution: true, main: resolved(api),
    resolve: (ref) => resolved(ref), checkCompatibility: () => "verified", ...fields };
}
const issue = (role: ProjectSubagentRole, options: Partial<ProjectSubagentValidationContext> = {}) =>
  validateProjectSubagentRole(role, context(options))?.code;

describe("project subagent configuration", () => {
  test("accepts empty and stable explicit binding and clones durable input", () => {
    const input = [explicit(), { ...follow, roleId: "test", enabled: false }];
    const parsed = parseProjectSubagentRoles(input);
    expect(parsed).toEqual(input);
    expect(parsed?.[0]).not.toBe(input[0]);
    expect(parseProjectSubagentRoles([])).toEqual([]);
  });
  test("rejects duplicated roles, invalid fields and persisted execution data", () => {
    expect(parseProjectSubagentRoles([explicit(), follow])).toBeUndefined();
    expect(parseProjectSubagentRoles([{ ...follow, enabled: "true" }])).toBeUndefined();
    expect(parseProjectSubagentRoles([{ ...follow, turn: "turn-1" }])).toBeUndefined();
    expect(parseProjectSubagentRoles([{ ...follow, roleId: "review\n1" }])).toBeUndefined();
    expect(parseProjectSubagentRoles([{ ...follow, selection: { mode: "follow-main", model: api } }])).toBeUndefined();
    const leaks = { ...api, baseUrl: "https://example.test" };
    expect(parseProjectSubagentRoles([explicit(leaks)])).toBeUndefined();
  });
  test("selected invalid model is never replaced by a matching name or the main model", () => {
    expect(issue(explicit(), { resolve: () => ({ issue: "candidate-missing" }) })).toBe("candidate-missing");
    expect(issue(explicit(), { resolve: () => resolved({ ...api, candidateModelId: "new" }) })).toBe("candidate-mismatch");
    expect(issue(explicit(), { resolve: () => resolved({ ...api, endpointId: "other" }) })).toBe("endpoint-mismatch");
    expect(issue(explicit(), { resolve: () => resolved({ ...api, providerId: "other" }) })).toBe("candidate-mismatch");
    expect(issue(follow, { resolve: () => { throw Error("not consulted for following"); } })).toBeUndefined();
  });
  test("a disabled role doesn't block; all unsupported native/ACP paths do", () => {
    expect(issue({ ...follow, enabled: false }, { supportsExecution: false, main: undefined })).toBeUndefined();
    expect(issue(follow, { harness: "acp" })).toBe("unsupported-harness");
    expect(issue(follow, { harness: "codex", supportsExecution: false })).toBe("unsupported-harness");
    expect(issue(follow, { harness: "other" })).toBe("unsupported-harness");
  });
  test("API parent cannot select Login or OAuth even if the host reports protocol compatibility", () => {
    const account = { providerId: "authorization", modelId: "gpt-example", accountId: "account-b" };
    expect(issue(explicit(account), { resolve: () => resolved(account, "oauth") })).toBe("api-main-account-role");
    expect(issue(explicit(account), { resolve: () => resolved(account, "login") })).toBe("api-main-account-role");
  });
  test("Login inherits only its own Codex identity; mixed route requires evidence", () => {
    const main = resolved({ providerId: "openai", modelId: "gpt-example", accountId: "a" }, "login");
    const native = { providerId: "openai", modelId: "gpt-example" };
    const codex = { harness: "codex", main };
    expect(issue(explicit(native), { ...codex, resolve: () => resolved({ ...native, accountId: "a" }, "login") })).toBeUndefined();
    expect(issue(explicit(native), { ...codex, resolve: () => resolved({ ...native, accountId: "b" }, "login") })).toBe("login-account-mismatch");
    expect(issue(explicit(), { ...codex, checkCompatibility: () => "unverified" })).toBe("unverified-route");
    expect(issue(explicit(), { ...codex, checkCompatibility: () => "incompatible" })).toBe("incompatible-route");
    expect(issue(explicit(), codex)).toBeUndefined();
  });
  test("OAuth can be matched only by exact account; explicit selection cannot attempt pool fallback", () => {
    const auth = { providerId: "oauth-provider", modelId: "gpt-example", accountId: "a" };
    const main = resolved(auth, "oauth");
    const b = { ...auth, accountId: "b" };
    expect(issue(explicit(b), { main, resolve: () => resolved(auth, "oauth") })).toBe("account-unavailable");
    expect(issue(explicit(b), { main, resolve: () => resolved(b, "oauth") })).toBeUndefined();
    expect(issue(explicit({ providerId: auth.providerId, modelId: auth.modelId }),
      { main, resolve: () => resolved(b, "oauth") })).toBe("account-missing");
  });
});

test("separate gateway effort round-trips without conflating Login or old generic thinking fields", () => {
  expect(parseProjectSubagentRoles([explicit({ ...api, codexGatewayReasoningEffort: "high" })]))
    .toEqual([explicit({ ...api, codexGatewayReasoningEffort: "high" })]);
  expect(parseProjectSubagentRoles([explicit({ ...api, thinkingEffort: "high" })]))
    .toEqual([explicit({ ...api, thinkingEffort: "high" })]);
  expect(parseProjectSubagentRoles([explicit({ ...api, codexGatewayReasoningEffort: "high", thinkingEffort: "off" })])).toBeUndefined();
  expect(parseProjectSubagentRoles([explicit({ providerId: "openai", modelId: "same", accountId: "a",
    codexGatewayReasoningEffort: "low" })])).toBeUndefined();
});
