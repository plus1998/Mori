import { expect, test } from "bun:test";
import { upgradeLegacyGrokCore } from "../src/shared/upgrade-legacy-grok-core";

test("upgrades legacy coreKind cursor to acp + acpAgentId grok", () => {
  expect(upgradeLegacyGrokCore({ coreKind: "cursor" })).toEqual({
    coreKind: "acp",
    acpAgentId: "grok",
  });
});

test("preserves acp threads and fills default acpAgentId", () => {
  expect(upgradeLegacyGrokCore({ coreKind: "acp" })).toEqual({
    coreKind: "acp",
    acpAgentId: "grok",
  });
  expect(upgradeLegacyGrokCore({ coreKind: "acp", acpAgentId: "grok" })).toEqual({
    coreKind: "acp",
    acpAgentId: "grok",
  });
});

test("preserves the persisted Antigravity agent across reloads", () => {
  expect(upgradeLegacyGrokCore({ coreKind: "acp", acpAgentId: "antigravity" })).toEqual({
    coreKind: "acp",
    acpAgentId: "antigravity",
  });
});

test("passes through other core kinds without acpAgentId", () => {
  expect(upgradeLegacyGrokCore({ coreKind: "claude" })).toEqual({ coreKind: "claude" });
  expect(upgradeLegacyGrokCore({ coreKind: "codex" })).toEqual({ coreKind: "codex" });
  expect(upgradeLegacyGrokCore({ coreKind: "pi" })).toEqual({ coreKind: "pi" });
});

test("returns empty for unknown or missing core kinds", () => {
  expect(upgradeLegacyGrokCore({})).toEqual({});
  expect(upgradeLegacyGrokCore({ coreKind: null })).toEqual({});
  expect(upgradeLegacyGrokCore({ coreKind: "unknown" })).toEqual({});
});
