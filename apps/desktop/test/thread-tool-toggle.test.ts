import { expect, test } from "bun:test";
import { applyToolToggle, changedThreadTools, parseToolToggle } from "../src/main/thread-tool-toggle";
import { buildAcpThreadRuntimeConfig } from "../src/shared/thread-runtime-config";

test("single tool edits merge onto the latest thread config instead of overwriting concurrent edits", () => {
  const before = buildAcpThreadRuntimeConfig({
    grokAccountId: "account",
    integrationsEnabled: { browser: true },
    mcpServersEnabled: { data: true },
    skillsEnabled: { custom: true },
  });
  const desktop = applyToolToggle(before, parseToolToggle({ kind: "mcp", key: "data", enabled: false }));
  const mobile = applyToolToggle(desktop, parseToolToggle({ kind: "integration", key: "tts", enabled: true }));
  expect(mobile).toEqual({
    ...before, integrationsEnabled: { browser: true, tts: true }, mcpServersEnabled: { data: false },
  });
  expect(changedThreadTools(before, mobile)).toEqual({
    integrations: ["tts"], changes: new Map([["mori_tts", true], ["data", false]]),
  });
  expect(changedThreadTools(mobile, mobile).changes.size).toBe(0);
});

test("all switchable integrations map to their own Hub target and never to reserved services", () => {
  const base = buildAcpThreadRuntimeConfig({});
  const on = {
    ...base,
    integrationsEnabled: {
      browser: true, computerUse: true, imageGeneration: true, asr: true, tts: true, videoGeneration: true,
    },
  };
  const names = [
    "mori_agent_browser", "mori_computer_use", "mori_image_generation",
    "mori_asr", "mori_tts", "mori_video_generation",
  ];
  expect(changedThreadTools(base, on).changes).toEqual(new Map(names.map(name => [name, true])));
  expect(changedThreadTools(on, base).changes).toEqual(new Map(names.map(name => [name, false])));
  for (const toggle of [
    { kind: "mcp", key: "mori_context", enabled: true },
    { kind: "integration", key: "mori_tts", enabled: true },
    { kind: "skills", key: "test", enabled: true },
    { kind: "mcp", key: "test", enabled: "true" },
  ]) expect(() => parseToolToggle(toggle)).toThrow();
});
