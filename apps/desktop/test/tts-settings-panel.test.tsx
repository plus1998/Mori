import { expect, test } from "bun:test";
import { createElement } from "react";
import { TtsSettingsPanel } from "../src/renderer/TtsSettingsPanel";
import type { TtsSettingsSnapshot } from "../src/shared/tts";
import { renderLocalized } from "./i18n-test";

const settings: TtsSettingsSnapshot = {
  enabled: false,
  activeProfileId: "current",
  apiKeyEncryptionAvailable: true,
  profiles: [
    {
      id: "current",
      name: "Unmigrated legacy provider profile",
      provider: "gemini",
      baseUrl: "https://example.com/v1beta",
      model: "",
      hasApiKey: false,
      migrationPending: true,
      createdAt: "",
      updatedAt: "",
    },
  ],
};

for (const [locale, generation, reader, obsolete] of [
  ["zh-CN", "语音合成", "在线朗读", "在线语音"],
  ["en-US", "Speech Generation", "Online Read Aloud", "Online TTS"],
] as const) {
  test(`speech settings tabs identify distinct panels in ${locale}`, () => {
    function render(tab: "generation" | "readAloud") {
      return renderLocalized(
        createElement(TtsSettingsPanel, { settings, tab, onChange() {}, onTabChange() {} }),
        locale,
      );
    }

    for (const tab of ["generation", "readAloud"] as const) {
      const markup = render(tab);
      expect(markup).not.toContain(obsolete);
      expect(markup).not.toContain("Unmigrated legacy provider profile");
      expect(markup).not.toContain("https://example.com");
      const labels = [...markup.matchAll(/role="tab"[^>]*>.*?<span>(.*?)<\/span><\/button>/g)].map(
        (match) => match[1],
      );
      expect(labels).toEqual([generation, reader]);
      const activeTab = markup.match(
        /id="([^"]+)"[^>]+role="tab"[^>]+tabindex="0"[^>]+aria-selected="true"[^>]+aria-controls="([^"]+)"/,
      );
      expect(activeTab).toBeTruthy();
      expect(markup).toContain(
        `id="${activeTab?.[2]}" role="tabpanel" aria-labelledby="${activeTab?.[1]}" tabindex="0">`,
      );
      expect(markup.match(/role="tabpanel"[^>]+hidden=""/g)).toHaveLength(1);
      expect(markup).toContain(
        locale === "zh-CN" ? "旧设置未能迁移" : "The old settings could not be migrated",
      );
    }
  });
}

test("ignores all previous speech profiles, including stale model references", () => {
  const markup = renderLocalized(
    createElement(TtsSettingsPanel, {
      settings: {
        ...settings,
        profiles: [
          ...settings.profiles,
          {
            ...settings.profiles[0]!,
            id: "old-linked",
            name: "Legacy linked voice",
            candidateModelId: "bound",
          },
          {
            ...settings.profiles[0]!,
            id: "old-unlinked",
            name: "Legacy unlinked voice",
          },
        ],
      },
      tab: "generation",
      onChange() {},
      onTabChange() {},
    }),
    "en-US",
  );
  expect(markup).not.toContain("Previous model bindings");
  expect(markup).not.toContain("Legacy linked voice");
  expect(markup).not.toContain("Legacy unlinked voice");
  expect(markup).not.toContain("Add profile");
});
