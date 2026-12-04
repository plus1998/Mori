import { describe, expect, test } from "bun:test";
import {
  defaultThinkingBudget,
  responsesToAnthropicRequest,
} from "../src/responses-to-anthropic-request.js";

function requestWithEffort(effort: string) {
  return responsesToAnthropicRequest({
    model: "qwen4-35b-a3b",
    input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "Ping" }] }],
    reasoning: { effort },
  });
}

describe("responses → anthropic reasoning effort passthrough", () => {
  test("passes xhigh through instead of rewriting to max", () => {
    const out = requestWithEffort("xhigh");
    expect(out.output_config).toEqual({ effort: "xhigh" });
    expect(out.thinking).toEqual({ type: "enabled", budget_tokens: 32768 });
  });

  test("passes max through unchanged", () => {
    const out = requestWithEffort("max");
    expect(out.output_config).toEqual({ effort: "max" });
    expect(out.thinking).toEqual({ type: "enabled", budget_tokens: 32768 });
  });

  test("passes low / medium / high through with matching budgets", () => {
    expect(requestWithEffort("low").output_config).toEqual({ effort: "low" });
    expect(requestWithEffort("low").thinking).toBeUndefined();
    expect(requestWithEffort("medium").output_config).toEqual({ effort: "medium" });
    expect(requestWithEffort("medium").thinking).toEqual({ type: "enabled", budget_tokens: 4096 });
    expect(requestWithEffort("high").output_config).toEqual({ effort: "high" });
    expect(requestWithEffort("high").thinking).toEqual({ type: "enabled", budget_tokens: 10240 });
  });

  test("disables thinking for off-class effort and omits output_config", () => {
    for (const effort of ["off", "none", "disabled"]) {
      const out = requestWithEffort(effort);
      expect(out.thinking).toEqual({ type: "disabled" });
      expect(out.output_config).toBeUndefined();
    }
  });

  test("defaultThinkingBudget keeps xhigh at the maximum budget", () => {
    expect(defaultThinkingBudget("low")).toBe(1024);
    expect(defaultThinkingBudget("medium")).toBe(4096);
    expect(defaultThinkingBudget("high")).toBe(10240);
    expect(defaultThinkingBudget("xhigh")).toBe(32768);
    expect(defaultThinkingBudget("max")).toBe(32768);
  });
});