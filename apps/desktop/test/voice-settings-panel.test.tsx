import { expect, test } from "bun:test";
import { createElement } from "react";
import { VoiceSettingsPanel } from "../src/renderer/VoiceSettingsPanel";
import {
  type VoiceSettingsTab,
  voiceSettingsSearchKeywords,
  voiceSettingsTabForDestination,
  voiceSettingsTabForSearch,
} from "../src/renderer/voice-settings-navigation";
import { i18nCatalogs } from "../src/shared/i18n-catalogs";
import { renderLocalized } from "./i18n-test";

const fixtures = {
  inputSettings: {
    snapshot: {
      activeProfileId: "current",
      apiKeyEncryptionAvailable: true,
      inputDeviceId: "mic",
      profiles: [
        {
          id: "current",
          name: "Input",
          endpoint: "",
          apiMode: "chat_completions" as const,
          model: "",
          systemPrompt: "Original voice input prompt",
          hasApiKey: false,
          createdAt: "",
          updatedAt: "",
        },
      ],
    },
    async onSave() {
      throw new Error("Settings rendering must never save");
    },
    async onInputDeviceChange() {
      throw new Error("Settings rendering must never change the microphone");
    },
  },
  generationSettings: {
    settings: { enabled: false, activeProfileId: "", profiles: [], apiKeyEncryptionAvailable: true },
    onChange() {
      throw new Error("Settings rendering must never save");
    },
  },
  onTabChange() {},
};

for (const [locale, title, input, generation, reader] of [
  ["zh-CN", "语音设置", "语音输入", "语音合成", "在线朗读"],
  ["en-US", "Speech Settings", "Voice Input", "Speech Generation", "Online Read Aloud"],
] as const) {
  test("voice settings use one accessible heading and three mutually isolated tabs in " + locale, () => {
    const tabs: VoiceSettingsTab[] = ["input", "generation", "readAloud"];
    for (const [index, tab] of tabs.entries()) {
      const markup = renderLocalized(createElement(VoiceSettingsPanel, { ...fixtures, tab }), locale);
      expect(markup.match(/<h1>.*?<\/h1>/g)).toEqual(["<h1>" + title + "</h1>"]);
      expect(
        [...markup.matchAll(/role="tab"[^>]*>.*?<span>(.*?)<\/span><\/button>/g)].map((match) => match[1]),
      ).toEqual([input, generation, reader]);
      const selected = [...markup.matchAll(/role="tab"[^>]*aria-selected="(true|false)"/g)];
      expect(selected.map((match) => match[1])).toEqual(tabs.map((_, i) => String(index === i)));
      expect(markup.match(/role="tabpanel"[^>]+hidden=""/g)).toHaveLength(2);
      expect(markup.includes("Original voice input prompt")).toBe(tab === "input");
      expect(markup.includes(i18nCatalogs[locale].translation["readAloud.loading"])).toBe(tab === "readAloud");
    }
  });
}

test("old voice routes and localized search preserve the intended facility without a second sidebar entry", () => {
  expect(voiceSettingsTabForDestination("asr")).toBe("input");
  expect(voiceSettingsTabForDestination("tts")).toBe("generation");
  expect(voiceSettingsTabForDestination("readAloud")).toBe("readAloud");
  for (const locale of ["zh-CN", "en-US"] as const) {
    const t = (key: string) =>
      i18nCatalogs[locale].translation[key as keyof (typeof i18nCatalogs)["zh-CN"]["translation"]] ?? key;
    for (const [query, target] of [
      [" ASR ", "input"],
      ["语音输入", "input"],
      ["麦克风", "input"],
      ["Speech to text", "input"],
      ["语音合成", "generation"],
      ["TTS", "generation"],
      ["OpenRouter", "generation"],
      ["在线朗读", "readAloud"],
      ["扬声器", "readAloud"],
      ["read   aloud", "readAloud"],
    ] as const) {
      expect(voiceSettingsTabForSearch(query, t)).toBe(target);
    }
    expect(voiceSettingsTabForSearch("语音", t)).toBeUndefined();
    expect(voiceSettingsTabForSearch("", t)).toBeUndefined();
    expect(voiceSettingsSearchKeywords(t)).toContain(t("asr.title"));
    expect(voiceSettingsSearchKeywords(t)).toContain(t("settings.tts.title"));
    expect(voiceSettingsSearchKeywords(t)).toContain(t("readAloud.online"));
  }
});
