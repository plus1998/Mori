import { test, expect } from "bun:test";
import { currentAssistantSettingsInput, currentPolicyInput } from "../src/main/mori-retired-settings";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";
import { DEFAULT_OPERATOR_POLICY_BUNDLE } from "../src/shared/im-operator";
test("desktop settings edits retain pre-existing worker and router records without allowing second live configuration", () => {
  const original = { ...DEFAULT_MORI_ASSISTANT_SETTINGS, routingMode: "triage" as const };
  const saved = currentAssistantSettingsInput({ name: "新的助理名称" }, original) as any;
  expect(saved.name).toBe("新的助理名称");
  expect(saved.routingMode).toBe("triage");
  expect(() => currentAssistantSettingsInput({ routingMode: "direct" }, original)).toThrow();
  expect(() => currentAssistantSettingsInput({ subtaskLimit: 8 }, original)).toThrow();
  expect(() => currentAssistantSettingsInput({ subtaskProfiles: [{ name: "hidden" }] }, original)).toThrow();
  const policy = DEFAULT_OPERATOR_POLICY_BUNDLE;
  expect((currentPolicyInput({ triageModel: null }, policy) as any).llmPrompt).toEqual(policy.llmPrompt);
  expect(() =>
    currentPolicyInput({ thresholds: { ...policy.thresholds, fastDispatchMinConfidence: 0.1 } }, policy),
  ).toThrow();
});
