export const VOICE_SETTINGS_TABS = [
  { id: "input", label: "asr.title" },
  { id: "generation", label: "settings.tts.title" },
  { id: "readAloud", label: "readAloud.online" },
] as const;

export type VoiceSettingsTab = (typeof VOICE_SETTINGS_TABS)[number]["id"];
export type VoiceSettingsDestination = VoiceSettingsTab | "asr" | "tts";

/** Keep old internal settings destinations valid without displaying duplicate sidebar sections. */
export function voiceSettingsTabForDestination(destination: VoiceSettingsDestination): VoiceSettingsTab {
  if (destination === "asr") return "input";
  if (destination === "tts") return "generation";
  return destination;
}

const searchable = {
  input: {
    labels: ["asr.integrationTitle", "asr.inputDevice", "asr.contextPrompt"],
    words: [
      "ASR",
      "STT",
      "speech to text",
      "speech-to-text",
      "transcription",
      "dictation",
      "mic",
      "语音输入",
      "语音识别",
      "麦克风",
      "录音",
      "识别",
      "转写",
    ],
  },
  generation: {
    labels: ["settings.tts.generationModel"],
    words: [
      "TTS",
      "text to speech",
      "text-to-speech",
      "voice generation",
      "synthesis",
      "语音合成",
      "合成",
      "生成语音",
      "Gemini",
      "OpenRouter",
    ],
  },
  readAloud: {
    labels: ["readAloud.model"],
    words: [
      "read aloud",
      "readaloud",
      "speaker",
      "playback",
      "online tts",
      "在线朗读",
      "朗读",
      "在线语音",
      "扬声器",
      "播报",
    ],
  },
} satisfies Record<VoiceSettingsTab, { labels: string[]; words: string[] }>;

type Translate = (key: string) => string;

function terms(tab: (typeof VOICE_SETTINGS_TABS)[number], t: Translate): string[] {
  const definition = searchable[tab.id];
  return [t(tab.label), ...definition.labels.map((key) => t(key)), ...definition.words];
}

export function voiceSettingsSearchKeywords(t: Translate): string[] {
  return ["voice", "speech", "语音", ...VOICE_SETTINGS_TABS.flatMap((tab) => terms(tab, t))];
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

/** Choose a tab only for an unambiguous search; generic "语音" retains the current tab. */
export function voiceSettingsTabForSearch(query: string, t: Translate): VoiceSettingsTab | undefined {
  const needle = normalize(query);
  if (!needle) return undefined;
  const matches = VOICE_SETTINGS_TABS.map((tab) => ({
    id: tab.id,
    rank: Math.max(
      0,
      ...terms(tab, t).map((keyword) => {
        const term = normalize(keyword);
        return term === needle ? 2 : term.includes(needle) ? 1 : 0;
      }),
    ),
  }));
  const highest = Math.max(0, ...matches.map((match) => match.rank));
  const best = highest ? matches.filter((match) => match.rank === highest) : [];
  return best.length === 1 ? best[0]?.id : undefined;
}
