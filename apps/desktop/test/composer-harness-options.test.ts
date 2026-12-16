import { expect, test } from "bun:test";
import { buildComposerHarnessChoices, composerHarnessId } from "../src/renderer/composer-harness-options";
import { matchesPreparedHarnessModel } from "../src/shared/thread-context-handoff";
import type { CoreAvailabilitySnapshot } from "../src/shared/ipc";
import { i18nCatalogs } from "../src/shared/i18n-catalogs";

const availability: CoreAvailabilitySnapshot = {
  codex: { available: true },
  claude: { available: true },
  pi: { available: false, reason: "Fixture Pi unavailable" },
  cursor: { available: true },
  antigravity: { available: true },
};
const t = (key: keyof (typeof i18nCatalogs)["en-US"]["translation"]) =>
  i18nCatalogs["en-US"].translation[key];

test("the picker reuses the brand catalog and requires a prepared harness and compatible account", () => {
  const rows = buildComposerHarnessChoices({
    availability,
    loading: false,
    hasGrokAccount: false,
    hasAntigravityAccount: true,
    hasAntigravityModel: false,
    hasConfiguredModel: (core) => core === "codex",
    t,
  });
  expect(rows.map(({ label, iconSrc }) => [label, iconSrc])).toEqual([
    ["Codex", "./agent-icons/codex.ico"],
    ["Claude Code", "./agent-icons/claude-code.ico"],
    ["π", "./agent-icons/pi.svg"],
    ["Grok", "./agent-icons/grok.ico"],
    ["Antigravity", "./agent-icons/gemini.png"],
  ]);
  expect(rows.map(({ unavailableReason }) => unavailableReason)).toEqual([
    undefined,
    "Set up a compatible main model for this harness first.",
    "Fixture Pi unavailable",
    "Connect a usable Grok account first.",
    "Load this account's model list in Antigravity first.",
  ]);
  expect(composerHarnessId("acp", "cursor")).toBe("acp");
  expect(composerHarnessId("acp", "antigravity")).toBe("antigravity");
  expect(composerHarnessId("codex")).toBe("codex");
  expect(
    buildComposerHarnessChoices({
      availability: undefined,
      loading: true,
      hasGrokAccount: true,
      hasAntigravityAccount: true,
      hasAntigravityModel: true,
      hasConfiguredModel: () => true,
      t,
    }).every((row) => row.unavailableReason === "Checking which harnesses are available…"),
  ).toBe(true);
});

test("a prepared handoff cannot substitute another route, candidate or account", () => {
  const exact = {
    providerId: "local",
    modelId: "same-model",
    accountId: "account-a",
    candidateModelId: "item-a",
  };
  expect(matchesPreparedHarnessModel(exact, exact)).toBe(true);
  expect(matchesPreparedHarnessModel(exact, undefined)).toBe(false);
  expect(matchesPreparedHarnessModel(exact, { ...exact, providerId: "unrelated" })).toBe(false);
  expect(matchesPreparedHarnessModel(exact, { ...exact, modelId: "different-model" })).toBe(false);
  expect(matchesPreparedHarnessModel(exact, { ...exact, candidateModelId: "item-b" })).toBe(false);
  expect(matchesPreparedHarnessModel(exact, { ...exact, accountId: "account-b" })).toBe(false);
  const { candidateModelId: _candidate, ...legacyUnique } = exact;
  expect(matchesPreparedHarnessModel(legacyUnique, exact)).toBe(true);
});
