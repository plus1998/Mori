import { expect, test } from "bun:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createElement } from "react";
import { WebSocketServer } from "ws";
import {
  asrRequestPath,
  buildAsrRequestBody,
  buildAsrTranscriptionsFormData,
  buildDoubaoFileRequestBody,
  buildDoubaoRealtimeSessionCreate,
  orderDoubaoTranscriptItems,
  prepareDoubaoRealtimeAudio,
  resolveDoubaoRealtimeWsUrl,
  transcribeAsr,
} from "../src/main/asr-client";
import {
  DEFAULT_ASR_API_MODE,
  normalizeAsrApiMode,
  normalizeAsrEndpoint,
} from "../src/main/asr-settings-store";
import {
  DOUBAO_ASR_DEFAULT_ENDPOINT,
  DOUBAO_ASR_FILE_IDLE_MODEL,
  DOUBAO_ASR_FILE_STANDARD_MODEL,
  DOUBAO_ASR_FILE_TURBO_MODEL,
  DOUBAO_ASR_REALTIME_MODEL,
  resolveDoubaoAsrTransport,
} from "../src/shared/asr";
import {
  createAsrCleanupOnce,
  isAsrComposerConfigured,
  isAsrInputDeviceConstraintError,
  mapAsrAnalyserRmsToLevel,
  reportAsrError,
  resolveAsrErrorMessage,
  resolveAsrMediaRecorderError,
  shouldAnimateWaveform,
} from "../src/renderer/AsrRecorder";
import {
  AsrSettingsPanel,
  isAsrProfileDraftDirty,
  profileStatusLine,
  resolveAsrLoadErrorDetail,
} from "../src/renderer/AsrSettingsPanel";
import { isAsrAsyncTokenCurrent, nextAsrAsyncToken } from "../src/renderer/asr-async-token";
import { encodePcm16Wav, wavToBase64 } from "../src/renderer/asr-audio";
import { mergeAsrTextAtSelection } from "../src/renderer/asr-composer";
import {
  audioConstraintsForInputDevice,
  isAsrInputDeviceAvailable,
  toAsrInputDevices,
} from "../src/renderer/asr-input-devices";
import {
  ASR_WAV_DATA_URL_PREFIX,
  asrDataUrlByteLength,
  MAX_ASR_DATA_URL_BYTES,
} from "../src/shared/asr-limits";
import { i18nCatalogs } from "../src/shared/i18n-catalogs";
import {
  PROVIDER_BRAND_IDS,
  PROVIDER_BRAND_LOGOS,
  resolveProviderBrandLogo,
} from "../src/shared/provider-brand-logo";
import { renderLocalized } from "./i18n-test";

test("starts waveform animation only for an active non-busy recording", () => {
  expect(shouldAnimateWaveform(true, false, false)).toBe(true);
  expect(shouldAnimateWaveform(false, false, false)).toBe(false);
  expect(shouldAnimateWaveform(true, true, false)).toBe(false);
  expect(shouldAnimateWaveform(true, false, true)).toBe(false);
});

test("maps analyser RMS with graduated volume levels", () => {
  expect(mapAsrAnalyserRmsToLevel(0)).toBe(0);
  expect(mapAsrAnalyserRmsToLevel(-1)).toBe(0);
  const quiet = mapAsrAnalyserRmsToLevel(0.02);
  const normal = mapAsrAnalyserRmsToLevel(0.06);
  const loud = mapAsrAnalyserRmsToLevel(0.12);
  expect(quiet).toBeCloseTo(0.16, 5);
  expect(normal).toBeCloseTo(0.48, 5);
  expect(loud).toBeCloseTo(0.96, 5);
  expect(loud).toBeGreaterThan(normal);
  expect(normal).toBeGreaterThan(quiet);
  expect(mapAsrAnalyserRmsToLevel(0.2)).toBe(1);
});

test("reports the original ASR error message and falls back for unknown errors", () => {
  const messages: string[] = [];
  reportAsrError(messages.push.bind(messages), new Error("transcribe service unavailable"), "录音失败");
  reportAsrError(messages.push.bind(messages), { reason: "unknown" }, "录音失败");
  expect(messages).toEqual(["transcribe service unavailable", "录音失败"]);
  expect(resolveAsrErrorMessage(new Error(""), "录音失败")).toBe("录音失败");
});

test("invalidates stale async ASR sessions", () => {
  const firstToken = nextAsrAsyncToken(0);
  const secondToken = nextAsrAsyncToken(firstToken);
  expect(isAsrAsyncTokenCurrent(firstToken, secondToken)).toBe(false);
  expect(isAsrAsyncTokenCurrent(secondToken, secondToken)).toBe(true);
  expect(isAsrAsyncTokenCurrent(secondToken, secondToken, false)).toBe(false);
});

test("reports MediaRecorder error details and cleans up only once", () => {
  expect(resolveAsrMediaRecorderError({ error: new Error("encoder failed") }, "录音失败")).toBe(
    "encoder failed",
  );
  expect(resolveAsrMediaRecorderError({ error: null }, "录音失败")).toBe("录音失败");
  let cleanupCount = 0;
  const cleanupOnce = createAsrCleanupOnce(() => {
    cleanupCount += 1;
  });
  cleanupOnce();
  cleanupOnce();
  expect(cleanupCount).toBe(1);
});

test("contains all visible ASR settings catalog keys in both locales", () => {
  const zh = i18nCatalogs["zh-CN"].translation;
  const en = i18nCatalogs["en-US"].translation;
  for (const key of [
    "asr.baseUrl",
    "asr.apiMode",
    "asr.apiModeChat",
    "asr.apiModeTranscriptions",
    "asr.apiModeDoubao",
    "asr.pageSubtitle",
    "asr.subtitleChat",
    "asr.subtitleTranscriptions",
    "asr.subtitleDoubao",
    "asr.contextPromptNoteTranscriptions",
    "asr.contextPromptNoteDoubao",
    "asr.doubaoModelHint",
    "asr.loadError",
    "asr.loadErrorUnknown",
    "asr.saveError",
    "asr.profiles",
    "asr.profileName",
    "asr.addProfile",
    "asr.profileCount",
    "asr.profileCountActiveSuffix",
    "asr.emptyTitle",
    "asr.emptyHint",
    "asr.editorSubtitle",
    "asr.editProfileAction",
    "asr.inactive",
    "asr.saving",
    "asr.setActive",
    "asr.deleteConfirm",
    "asr.inputDevice",
    "asr.systemDefault",
    "asr.inputDeviceUnavailable",
    "asr.error.inputDeviceUnavailable",
  ]) {
    expect(zh[key]).toBeTruthy();
    expect(en[key]).toBeTruthy();
  }
});

test("uses Voice Input as the title and reserves transcription wording for the protocol name", () => {
  const zh = i18nCatalogs["zh-CN"].translation;
  const en = i18nCatalogs["en-US"].translation;
  expect(zh["asr.title"]).toBe("语音输入");
  expect(en["asr.title"]).toBe("Voice Input");
  for (const [key, value] of Object.entries(en)) {
    if (!key.startsWith("asr.")) continue;
    expect(value.replaceAll("Audio Transcriptions", "").toLowerCase()).not.toContain("transcription");
  }
});

test("shows the composer voice button only after a usable profile and an input device are configured", () => {
  const profile = { id: "profile-1", model: "qwen3-asr-flash", hasApiKey: true };
  const configured = { profiles: [profile], activeProfileId: "profile-1", inputDeviceId: "mic-1" };
  expect(isAsrComposerConfigured(configured)).toBe(true);
  expect(isAsrComposerConfigured({ ...configured, inputDeviceId: undefined })).toBe(false);
  expect(isAsrComposerConfigured({ ...configured, inputDeviceId: "" })).toBe(false);
  expect(isAsrComposerConfigured({ profiles: [], activeProfileId: "", inputDeviceId: "mic-1" })).toBe(false);
  expect(isAsrComposerConfigured({ ...configured, activeProfileId: "profile-missing" })).toBe(false);
  expect(isAsrComposerConfigured({ ...configured, profiles: [{ ...profile, hasApiKey: false }] })).toBe(
    false,
  );
  expect(isAsrComposerConfigured({ ...configured, profiles: [{ ...profile, model: "  " }] })).toBe(false);
});

test("resolves vendor brand logos from name, then model, then protocol", () => {
  expect(resolveProviderBrandLogo({ name: "OpenAI 官方", model: "whatever" })?.iconSrc).toBe(
    "./provider-icons/openai.svg",
  );
  expect(resolveProviderBrandLogo({ name: "", model: "gpt-image-2" })?.brand).toBe("openai");
  expect(resolveProviderBrandLogo({ model: "gemini-2.5-flash-image" })?.iconSrc).toBe(
    "./agent-icons/gemini.png",
  );
  expect(resolveProviderBrandLogo({ model: "grok-4-image" })?.iconSrc).toBe("./agent-icons/grok.ico");
  // Vendor name wins over the model when both match different brands.
  expect(resolveProviderBrandLogo({ name: "Google AI Studio", model: "gpt-image-2" })?.brand).toBe("google");
  // Protocol and base URL are the fallbacks.
  expect(resolveProviderBrandLogo({ protocol: "openai_compatible" })?.brand).toBe("openai");
  expect(
    resolveProviderBrandLogo({ endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1" })?.brand,
  ).toBe("bailian");
  expect(resolveProviderBrandLogo({ name: "百炼 API", model: "qwen3-asr-flash" })?.iconSrc).toBe(
    "./provider-icons/bailian.png",
  );
  expect(resolveProviderBrandLogo({ name: "DeepSeek" })?.iconSrc).toBe("./provider-icons/deepseek.ico");
  // Every advertised brand ships a real asset path.
  for (const brand of PROVIDER_BRAND_IDS) {
    expect(PROVIDER_BRAND_LOGOS[brand]).toMatch(/^\.\/(agent|provider)-icons\//);
  }
  // Unknown vendors stay unlabelled so the caller can keep its own icon.
  expect(resolveProviderBrandLogo({ name: "本地自建", model: "whisper-large" })).toBeUndefined();
  expect(resolveProviderBrandLogo({})).toBeUndefined();
});

test("renders an ASR settings load error detail or localized unknown fallback", () => {
  expect(resolveAsrLoadErrorDetail("database unavailable", "Unknown error")).toBe("database unavailable");
  expect(resolveAsrLoadErrorDetail("", "Unknown error")).toBe("Unknown error");
  expect(resolveAsrLoadErrorDetail(undefined, "Unknown error")).toBeUndefined();
});

test("detects dirty ASR drafts and builds compact profile status lines", () => {
  const work = {
    id: "profile-1",
    name: "Work",
    endpoint: "https://example.com/v1",
    apiMode: "chat_completions" as const,
    model: "custom-asr-model",
    systemPrompt: "",
    hasApiKey: true,
    createdAt: "2026-08-03T00:00:00.000Z",
    updatedAt: "2026-08-03T00:00:00.000Z",
  };
  expect(
    isAsrProfileDraftDirty(
      {
        id: work.id,
        name: work.name,
        endpoint: work.endpoint,
        apiMode: work.apiMode,
        model: work.model,
        systemPrompt: work.systemPrompt,
        apiKey: "",
      },
      work,
    ),
  ).toBe(false);
  expect(
    isAsrProfileDraftDirty(
      {
        id: work.id,
        name: "Office",
        endpoint: work.endpoint,
        apiMode: work.apiMode,
        model: work.model,
        systemPrompt: work.systemPrompt,
        apiKey: "",
      },
      work,
    ),
  ).toBe(true);
  expect(
    isAsrProfileDraftDirty(
      {
        name: "",
        endpoint: "",
        apiMode: "chat_completions",
        model: "",
        systemPrompt: "",
        apiKey: "",
      },
      undefined,
    ),
  ).toBe(false);
  expect(profileStatusLine(work, { notSet: "Not set" })).toBe("Chat Completions · custom-asr-model");
  expect(profileStatusLine({ apiMode: "chat_completions", model: "  " }, { notSet: "Not set" })).toBe(
    "Chat Completions · Not set",
  );
});

test("renders voice profiles with active metadata and disables editing while busy", () => {
  const props = {
    snapshot: {
      profiles: [
        {
          id: "profile-1",
          name: "Work",
          endpoint: "https://example.com/v1",
          apiMode: "chat_completions" as const,
          model: "custom-asr-model",
          systemPrompt: "",
          hasApiKey: true,
          createdAt: "2026-08-03T00:00:00.000Z",
          updatedAt: "2026-08-03T00:00:00.000Z",
        },
        {
          id: "profile-2",
          name: "百炼 API",
          endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1",
          apiMode: "chat_completions" as const,
          model: "qwen3-asr-flash",
          systemPrompt: "",
          hasApiKey: false,
          createdAt: "2026-08-03T01:00:00.000Z",
          updatedAt: "2026-08-03T01:00:00.000Z",
        },
      ],
      activeProfileId: "profile-1",
      apiKeyEncryptionAvailable: true,
    },
    onSave: async (input: { id?: string }) => ({
      ...input,
      id: input.id ?? "profile-1",
      name: "Work",
      endpoint: "https://example.com/v1",
      apiMode: "chat_completions" as const,
      model: "custom-asr-model",
      systemPrompt: "",
      hasApiKey: true,
      createdAt: "2026-08-03T00:00:00.000Z",
      updatedAt: "2026-08-03T00:00:00.000Z",
    }),
    onDelete: async () => {},
    onActivate: async () => {},
    onInputDeviceChange: async () => {},
  };
  const markup = renderLocalized(createElement(AsrSettingsPanel, props), "en-US");
  expect(markup).toContain("<h1>Voice Input</h1>");
  expect(markup).toContain("Choose a microphone and manage the service profiles used for recording.");
  expect(markup).toContain("Microphone");
  expect(markup).toContain("System default");
  expect(markup).toContain("Voice profiles");
  expect(markup).toContain("2 profiles · 1 active");
  expect(markup).toContain("Add profile");
  expect(markup).toContain("Work");
  expect(markup).toContain("Chat Completions · custom-asr-model");
  // A saved key is the normal case and stays out of the card; only a missing key is surfaced.
  expect(markup).not.toContain("Key saved");
  expect(markup).toContain("Active");
  expect(markup).toContain("Not active");
  expect(markup).toContain("Set active");
  // The state chip is the activation control: active profile is pressed + disabled,
  // inactive profile stays clickable. No separate "Set active" button exists.
  const stateButtons = markup.match(/<button\b[^>]*aria-pressed="(?:true|false)"[^>]*>/g) ?? [];
  expect(stateButtons).toHaveLength(2);
  expect(stateButtons[0]).toContain('aria-pressed="true"');
  expect(stateButtons[0]).toContain('disabled=""');
  expect(stateButtons[1]).toContain('aria-pressed="false"');
  expect(stateButtons[1]).not.toContain("disabled");
  expect(markup).toContain("Edit");
  expect(markup).toContain("Chat Completions · qwen3-asr-flash");
  expect(markup).toContain("No API key");
  // Brand marks come from the vendor name / model, not from a generic icon.
  expect(markup).toContain('src="./provider-icons/bailian.png"');
  // The editor moved into a modal, so its fields stay out of the page markup.
  expect(markup).not.toContain('placeholder="qwen3-asr-flash"');
  expect(markup).not.toContain("Audio Transcriptions");
  const busyMarkup = renderLocalized(createElement(AsrSettingsPanel, { ...props, busy: true }), "en-US");
  const busyButtons = busyMarkup.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  const editButtons = busyButtons.filter((button) => button.endsWith("Edit</button>"));
  expect(editButtons).toHaveLength(2);
  expect(editButtons.every((button) => /<button\b[^>]*disabled=""/.test(button))).toBe(true);
  const addButton = busyButtons.find((button) => button.endsWith("Add profile</button>"));
  expect(addButton).toBeDefined();
  expect(addButton).toMatch(/<button\b[^>]*disabled=""/);
  const busyStateButtons = busyButtons.filter((button) => button.includes("aria-pressed="));
  expect(busyStateButtons).toHaveLength(2);
  expect(busyStateButtons.every((button) => /<button\b[^>]*disabled=""/.test(button))).toBe(true);
});

test("builds exact input constraints and never treats a missing saved device as available", () => {
  expect(audioConstraintsForInputDevice("")).toBe(true);
  expect(audioConstraintsForInputDevice("usb-mic")).toEqual({
    deviceId: { exact: "usb-mic" },
  });
  const devices = [
    { deviceId: "usb-mic", kind: "audioinput" as const },
    { deviceId: "camera", kind: "videoinput" as const },
  ];
  expect(isAsrInputDeviceAvailable("", devices)).toBe(true);
  expect(isAsrInputDeviceAvailable("usb-mic", devices)).toBe(true);
  expect(isAsrInputDeviceAvailable("missing-mic", devices)).toBe(false);
});

test("marks a saved input device unavailable instead of falling back to system default", () => {
  const markup = renderLocalized(
    createElement(AsrSettingsPanel, {
      snapshot: {
        profiles: [],
        activeProfileId: "",
        inputDeviceId: "missing-mic",
        apiKeyEncryptionAvailable: true,
      },
      onSave: async () => {
        throw new Error("not used");
      },
      onDelete: async () => {},
      onActivate: async () => {},
      onInputDeviceChange: async () => {},
    }),
    "en-US",
  );
  expect(markup).toContain("Saved device (unavailable)");
  expect(markup).toContain("The saved recording device is unavailable.");
  expect(markup).toContain('data-value="missing-mic"');
  expect(markup).toContain('data-option-value="missing-mic" data-option-selected="true"');
});

test("filters and labels enumerated audio inputs without inventing device IDs", () => {
  expect(
    toAsrInputDevices(
      [
        { deviceId: "mic-1", kind: "audioinput" as const, label: "Desk Mic" },
        { deviceId: "mic-2", kind: "audioinput" as const, label: "" },
        { deviceId: "camera", kind: "videoinput" as const, label: "Camera" },
        { deviceId: "", kind: "audioinput" as const, label: "" },
      ],
      (index) => `Microphone ${index}`,
    ),
  ).toEqual([
    { deviceId: "mic-1", label: "Desk Mic" },
    { deviceId: "mic-2", label: "Microphone 2" },
  ]);
});

test("recognizes missing and overconstrained media device errors", () => {
  expect(isAsrInputDeviceConstraintError(new DOMException("", "NotFoundError"))).toBe(true);
  expect(isAsrInputDeviceConstraintError(new DOMException("", "OverconstrainedError"))).toBe(true);
  expect(isAsrInputDeviceConstraintError(new DOMException("", "NotAllowedError"))).toBe(false);
  expect(isAsrInputDeviceConstraintError(new Error("missing"))).toBe(false);
});

test("normalizes ASR base URLs and accepts HTTP or HTTPS", () => {
  expect(normalizeAsrEndpoint("https://example.com/v1/chat/completions")).toBe("https://example.com/v1");
  expect(normalizeAsrEndpoint("https://example.com/v1/chat/completions?x=1#y")).toBe(
    "https://example.com/v1",
  );
  expect(normalizeAsrEndpoint("https://example.com/v1/chat/completions/chat/completions/")).toBe(
    "https://example.com/v1",
  );
  expect(normalizeAsrEndpoint("https://example.com/v1/audio/transcriptions")).toBe("https://example.com/v1");
  expect(normalizeAsrEndpoint("https://example.com/v1/audio/transcriptions/")).toBe("https://example.com/v1");
  expect(normalizeAsrEndpoint("http://localhost:8080/v1")).toBe("http://localhost:8080/v1");
  expect(normalizeAsrEndpoint("http://example.com/v1")).toBe("http://example.com/v1");
  expect(normalizeAsrEndpoint("http://192.168.1.10:8080/v1")).toBe("http://192.168.1.10:8080/v1");
  expect(() => normalizeAsrEndpoint("ftp://example.com/v1")).toThrow("HTTP 或 HTTPS");
});

test("normalizes ASR apiMode with chat_completions as the default", () => {
  expect(normalizeAsrApiMode(undefined)).toBe(DEFAULT_ASR_API_MODE);
  expect(normalizeAsrApiMode("chat_completions")).toBe("chat_completions");
  expect(normalizeAsrApiMode("audio_transcriptions")).toBe("audio_transcriptions");
  expect(normalizeAsrApiMode("whisper")).toBe("chat_completions");
  expect(asrRequestPath("chat_completions")).toBe("/chat/completions");
  expect(asrRequestPath("audio_transcriptions")).toBe("/audio/transcriptions");
});

test("merges ASR text once at the active composer selection", () => {
  expect(mergeAsrTextAtSelection("say hello", " world", 4, 9)).toEqual({
    prompt: "say world",
    cursor: 9,
  });
});

test("merges ASR text without keeping an empty-composer newline", () => {
  expect(mergeAsrTextAtSelection("\n", "你好", 1, 1)).toEqual({
    prompt: "你好",
    cursor: 2,
  });
  expect(mergeAsrTextAtSelection("", "你好", 0, 0)).toEqual({
    prompt: "你好",
    cursor: 2,
  });
});

/** Official Qwen ASR docs base64 sample prefix (Data URL example). */
const OFFICIAL_ASR_BASE64_SAMPLE =
  "SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4LjI5LjEwMAAAAAAAAAAAAAAA//PAxABQ/BXRbMPe4IQAhl9";

test("builds ASR chat completion body with official system content[{text}] shape", () => {
  const withPrompt = buildAsrRequestBody(
    {
      endpoint: "https://example.com/v1",
      apiMode: "chat_completions",
      model: "custom-asr-model",
      systemPrompt: "Names",
      apiKey: "secret",
    },
    OFFICIAL_ASR_BASE64_SAMPLE,
  );
  expect(withPrompt).toEqual({
    model: "custom-asr-model",
    messages: [
      { role: "system", content: [{ text: "Names" }] },
      {
        role: "user",
        content: [
          {
            type: "input_audio",
            input_audio: { data: `${ASR_WAV_DATA_URL_PREFIX}${OFFICIAL_ASR_BASE64_SAMPLE}` },
          },
        ],
      },
    ],
    stream: false,
    asr_options: { enable_itn: false },
  });

  const withoutPrompt = buildAsrRequestBody(
    {
      endpoint: "https://example.com/v1",
      apiMode: "chat_completions",
      model: "qwen3-asr-flash",
      systemPrompt: "",
      apiKey: "secret",
    },
    OFFICIAL_ASR_BASE64_SAMPLE,
  );
  expect(withoutPrompt.messages).toEqual([
    {
      role: "user",
      content: [
        {
          type: "input_audio",
          input_audio: { data: `${ASR_WAV_DATA_URL_PREFIX}${OFFICIAL_ASR_BASE64_SAMPLE}` },
        },
      ],
    },
  ]);
});

test("transcribeAsr posts system prompt as content[{text}] with official base64 sample", async () => {
  let body: Record<string, unknown> | undefined;
  let url = "";
  const result = await transcribeAsr(
    {
      endpoint: "https://example.com/v1",
      apiMode: "chat_completions",
      model: "qwen3-asr-flash",
      systemPrompt: "热词：阿里云",
      apiKey: "secret",
    },
    { audioWavBase64: OFFICIAL_ASR_BASE64_SAMPLE },
    {
      fetch: async (input, init) => {
        url = String(input);
        body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ choices: [{ message: { content: "欢迎使用阿里云" } }] }), {
          status: 200,
        });
      },
    },
  );
  expect(result).toEqual({ text: "欢迎使用阿里云" });
  expect(url).toBe("https://example.com/v1/chat/completions");
  expect(body?.messages).toEqual([
    { role: "system", content: [{ text: "热词：阿里云" }] },
    {
      role: "user",
      content: [
        {
          type: "input_audio",
          input_audio: { data: `${ASR_WAV_DATA_URL_PREFIX}${OFFICIAL_ASR_BASE64_SAMPLE}` },
        },
      ],
    },
  ]);
});

test("transcribeAsr posts multipart to /audio/transcriptions and parses text", async () => {
  let url = "";
  let contentType = "";
  let auth = "";
  let body: BodyInit | null | undefined;
  const result = await transcribeAsr(
    {
      endpoint: "https://api.openai.com/v1",
      apiMode: "audio_transcriptions",
      model: "whisper-1",
      systemPrompt: "technical terms",
      apiKey: "sk-test",
    },
    { audioWavBase64: OFFICIAL_ASR_BASE64_SAMPLE },
    {
      fetch: async (input, init) => {
        url = String(input);
        const headers = new Headers(init?.headers as HeadersInit | undefined);
        contentType = headers.get("content-type") ?? "";
        auth = headers.get("authorization") ?? "";
        body = init?.body;
        return new Response(JSON.stringify({ text: " hello whisper " }), { status: 200 });
      },
    },
  );
  expect(result.text).toBe("hello whisper");
  expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
  expect(auth).toBe("Bearer sk-test");
  expect(contentType).not.toContain("application/json");
  expect(body).toBeInstanceOf(FormData);
  const form = body as FormData;
  expect(form.get("model")).toBe("whisper-1");
  expect(form.get("prompt")).toBe("technical terms");
  expect(form.get("file")).toBeTruthy();
});

test("builds transcriptions FormData without prompt when systemPrompt is empty", () => {
  const form = buildAsrTranscriptionsFormData(
    {
      endpoint: "https://api.openai.com/v1",
      apiMode: "audio_transcriptions",
      model: "whisper-1",
      systemPrompt: "",
      apiKey: "secret",
    },
    OFFICIAL_ASR_BASE64_SAMPLE,
  );
  expect(form.get("model")).toBe("whisper-1");
  expect(form.get("prompt")).toBeNull();
});

test("parses ASR response and hides credentials from request assertions", async () => {
  let request: Request | undefined;
  const result = await transcribeAsr(
    {
      endpoint: "https://example.com/v1",
      apiMode: "chat_completions",
      model: "qwen3-asr-flash",
      systemPrompt: "",
      apiKey: "secret",
    },
    { audioWavBase64: "AQID" },
    {
      fetch: async (_input, init) => {
        request = new Request("https://example.com", init);
        return new Response(JSON.stringify({ choices: [{ message: { content: "你好" } }] }), { status: 200 });
      },
    },
  );
  expect(result.text).toBe("你好");
  expect(request?.headers.get("authorization")).toBe("Bearer secret");
});

test("rejects a Data URL at the 10 MB boundary in main", async () => {
  const maxValidBase64Length = MAX_ASR_DATA_URL_BYTES - ASR_WAV_DATA_URL_PREFIX.length - 2;
  const base64 = "A".repeat(maxValidBase64Length);
  expect(asrDataUrlByteLength(base64)).toBeLessThanOrEqual(MAX_ASR_DATA_URL_BYTES);
  await expect(
    transcribeAsr(
      {
        endpoint: "https://example.com/v1",
        apiMode: "chat_completions",
        model: "qwen3-asr-flash",
        systemPrompt: "",
        apiKey: "secret",
      },
      { audioWavBase64: `${base64}AAAA` },
      {
        fetch: async () => {
          throw new Error("fetch must not run");
        },
      },
    ),
  ).rejects.toThrow("录音数据无效");
});

test("writes PCM16 mono WAV with a RIFF header", () => {
  const wav = encodePcm16Wav(new Float32Array([0, 1, -1]));
  expect(new TextDecoder().decode(wav.slice(0, 4))).toBe("RIFF");
  expect(wav.byteLength).toBe(50);
  expect(wavToBase64(wav)).toBeTruthy();
});

test("ASR cancellation preserves caller cancellation instead of reporting timeout", async () => {
  const controller = new AbortController();
  const reason = new Error("caller cancelled");
  controller.abort(reason);
  await expect(transcribeAsr(
    { endpoint: "https://asr.example/v1", model: "asr", apiKey: "secret", systemPrompt: "", apiMode: "audio_transcriptions" },
    { audioWavBase64: "YXVkaW8=" },
    { signal: controller.signal, fetch: (async (_url, init) => { init!.signal!.throwIfAborted(); throw new Error("unreachable"); }) as typeof fetch },
  )).rejects.toBe(reason);
});

test("normalizes Doubao ASR endpoints, models, brand icons, and status lines", () => {
  expect(normalizeAsrApiMode("doubao")).toBe("doubao");
  expect(normalizeAsrEndpoint("", "doubao")).toBe(DOUBAO_ASR_DEFAULT_ENDPOINT);
  expect(
    normalizeAsrEndpoint("wss://openspeech.bytedance.com/api/v3/speech-to-text/realtime", "doubao"),
  ).toBe(DOUBAO_ASR_DEFAULT_ENDPOINT);
  expect(
    normalizeAsrEndpoint("https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit", "doubao"),
  ).toBe(DOUBAO_ASR_DEFAULT_ENDPOINT);
  expect(
    normalizeAsrEndpoint("https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash/", "doubao"),
  ).toBe(DOUBAO_ASR_DEFAULT_ENDPOINT);
  expect(normalizeAsrEndpoint("ws://127.0.0.1:9000/api/v3/speech-to-text/realtime", "doubao")).toBe(
    "http://127.0.0.1:9000",
  );
  expect(resolveDoubaoRealtimeWsUrl("https://openspeech.bytedance.com")).toBe(
    "wss://openspeech.bytedance.com/api/v3/speech-to-text/realtime",
  );
  expect(resolveDoubaoRealtimeWsUrl("http://127.0.0.1:9000")).toBe(
    "ws://127.0.0.1:9000/api/v3/speech-to-text/realtime",
  );
  expect(resolveDoubaoAsrTransport(DOUBAO_ASR_REALTIME_MODEL)).toBe("realtime");
  expect(resolveDoubaoAsrTransport(DOUBAO_ASR_FILE_STANDARD_MODEL)).toBe("file_standard");
  expect(resolveDoubaoAsrTransport(DOUBAO_ASR_FILE_TURBO_MODEL)).toBe("file_flash");
  expect(resolveDoubaoAsrTransport(DOUBAO_ASR_FILE_IDLE_MODEL)).toBe("file_idle");
  expect(asrRequestPath("doubao", DOUBAO_ASR_REALTIME_MODEL)).toBe("/api/v3/speech-to-text/realtime");
  expect(asrRequestPath("doubao", DOUBAO_ASR_FILE_STANDARD_MODEL)).toBe("/api/v3/auc/bigmodel/submit");
  expect(asrRequestPath("doubao", DOUBAO_ASR_FILE_TURBO_MODEL)).toBe("/api/v3/auc/bigmodel/recognize/flash");
  expect(asrRequestPath("doubao", DOUBAO_ASR_FILE_IDLE_MODEL)).toBe("/api/v3/auc/bigmodel/idle/submit");
  expect(resolveProviderBrandLogo({ protocol: "doubao" })?.iconSrc).toBe("./provider-icons/doubao.png");
  expect(resolveProviderBrandLogo({ model: DOUBAO_ASR_REALTIME_MODEL })?.brand).toBe("doubao");
  expect(resolveProviderBrandLogo({ model: DOUBAO_ASR_FILE_STANDARD_MODEL })?.brand).toBe("doubao");
  expect(
    profileStatusLine(
      { apiMode: "doubao", model: DOUBAO_ASR_REALTIME_MODEL },
      { notSet: "Not set", doubao: "豆包语音" },
    ),
  ).toBe(`豆包语音 · ${DOUBAO_ASR_REALTIME_MODEL}`);
});

test("prepares Doubao realtime audio and orders out-of-order transcript items", () => {
  const wav = Buffer.from(encodePcm16Wav(new Float32Array(320), 16_000));
  const preparedWav = prepareDoubaoRealtimeAudio(wav, "audio/wav", "clip.wav");
  expect(preparedWav.formatType).toBe("pcm");
  expect(preparedWav.sampleRate).toBe(16_000);
  expect(preparedWav.payload.length).toBe(640);
  expect(preparedWav.chunkBytes).toBe(3_200);

  const preparedMp3 = prepareDoubaoRealtimeAudio(Buffer.from("mp3-bytes"), "audio/mpeg", "clip.mp3");
  expect(preparedMp3.formatType).toBe("mp3");
  expect(() => prepareDoubaoRealtimeAudio(Buffer.from("m4a"), "audio/mp4", "clip.m4a")).toThrow(
    "仅支持 PCM、WAV、MP3、OGG",
  );

  const ordered = orderDoubaoTranscriptItems([
    { id: "item_3", linked: true, previous: "item_2", partial: "", transcript: "第三句。", completed: true },
    { id: "item_1", linked: true, previous: null, partial: "", transcript: "第一句。", completed: true },
    { id: "item_2", linked: true, previous: "item_1", partial: "", transcript: "第二句。", completed: true },
  ]);
  expect(ordered.map((item) => item.id)).toEqual(["item_1", "item_2", "item_3"]);

  const create = buildDoubaoRealtimeSessionCreate(
    {
      endpoint: DOUBAO_ASR_DEFAULT_ENDPOINT,
      apiMode: "doubao",
      model: DOUBAO_ASR_REALTIME_MODEL,
      systemPrompt: "专有名词：Mori",
      apiKey: "secret",
    },
    { type: "pcm", rate: 16_000 },
  );
  expect(create.type).toBe("session.create");
  expect(create.session).toMatchObject({
    type: "transcription",
    audio: {
      input: {
        format: { type: "pcm", rate: 16_000 },
        transcription: { model: DOUBAO_ASR_REALTIME_MODEL, delay: "high" },
        turn_detection: { type: "server_vad", silence_duration_ms: 800 },
      },
    },
  });
  expect(create.extension).toEqual({
    request: {
      enable_itn: true,
      enable_punc: true,
      context: [{ role: "user", content: [{ type: "input_text", text: "专有名词：Mori" }] }],
    },
  });

  const fileBody = buildDoubaoFileRequestBody(
    {
      endpoint: DOUBAO_ASR_DEFAULT_ENDPOINT,
      apiMode: "doubao",
      model: DOUBAO_ASR_FILE_STANDARD_MODEL,
      systemPrompt: "会议术语",
      apiKey: "secret",
    },
    "AQID",
    "m4a",
  );
  expect(fileBody).toEqual({
    user: { uid: "eco-desktop" },
    audio: { format: "m4a", data: "AQID" },
    request: {
      model_name: "bigmodel",
      enable_itn: true,
      enable_punc: true,
      corpus: {
        context: JSON.stringify({
          context_type: "dialog_ctx",
          context_data: [{ text: "会议术语" }],
        }),
      },
    },
  });
});

test("transcribeAsr streams PCM audio over Doubao realtime WebSocket and assembles ordered text", async () => {
  const receivedTypes: string[] = [];
  let authHeader = "";
  let requestPath = "";
  let audioBytesReceived = 0;

  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>((resolve) => wss.once("listening", resolve));
  const port = (wss.address() as AddressInfo).port;

  wss.on("connection", (ws, req) => {
    authHeader = String(req.headers["x-api-key"] ?? "");
    requestPath = req.url ?? "";
    ws.on("message", (raw) => {
      const event = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      receivedTypes.push(String(event.type));
      if (event.type === "session.create") {
        ws.send(JSON.stringify({ type: "session.created", event_id: "srv_1", session: { id: "sess_1" } }));
      } else if (event.type === "input_audio_buffer.append") {
        audioBytesReceived += Buffer.from(String(event.audio), "base64").length;
      } else if (event.type === "session.close") {
        // Send second sentence committed/completed before first to verify previous_item_id ordering.
        ws.send(
          JSON.stringify({
            type: "input_audio_buffer.committed",
            item_id: "item_2",
            previous_item_id: "item_1",
          }),
        );
        ws.send(
          JSON.stringify({
            type: "conversation.item.input_audio_transcription.completed",
            item_id: "item_2",
            transcript: "世界！",
          }),
        );
        ws.send(
          JSON.stringify({
            type: "input_audio_buffer.committed",
            item_id: "item_1",
            previous_item_id: null,
          }),
        );
        ws.send(
          JSON.stringify({
            type: "conversation.item.input_audio_transcription.completed",
            item_id: "item_1",
            transcript: "你好，",
          }),
        );
        ws.send(JSON.stringify({ type: "session.closed", event_id: "srv_close" }));
      }
    });
  });

  try {
    const wav = Buffer.from(encodePcm16Wav(new Float32Array(2400), 16_000));
    const result = await transcribeAsr(
      {
        endpoint: `http://127.0.0.1:${port}`,
        apiMode: "doubao",
        model: DOUBAO_ASR_REALTIME_MODEL,
        systemPrompt: "问候",
        apiKey: "doubao-test-key",
      },
      { audioWavBase64: wav.toString("base64") },
    );
    expect(result).toEqual({ text: "你好，世界！" });
    expect(authHeader).toBe("doubao-test-key");
    expect(requestPath).toBe("/api/v3/speech-to-text/realtime");
    expect(receivedTypes[0]).toBe("session.create");
    expect(receivedTypes.at(-1)).toBe("session.close");
    expect(receivedTypes.filter((t) => t === "input_audio_buffer.append").length).toBe(2);
    expect(audioBytesReceived).toBe(4800);
  } finally {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  }
});

test("transcribeAsr surfaces Doubao realtime session.failed and handshake errors", async () => {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>((resolve) => wss.once("listening", resolve));
  const port = (wss.address() as AddressInfo).port;
  wss.on("connection", (ws) => {
    ws.on("message", () => {
      ws.send(
        JSON.stringify({
          type: "session.failed",
          error: { type: "authentication_error", code: "invalid_api_key", message: "API Key 无效" },
        }),
      );
    });
  });
  try {
    const wav = Buffer.from(encodePcm16Wav(new Float32Array(160), 16_000));
    await expect(
      transcribeAsr(
        {
          endpoint: `http://127.0.0.1:${port}`,
          apiMode: "doubao",
          model: DOUBAO_ASR_REALTIME_MODEL,
          systemPrompt: "",
          apiKey: "bad-key",
        },
        { audioWavBase64: wav.toString("base64") },
      ),
    ).rejects.toThrow("invalid_api_key");
  } finally {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  }

  // Non-101 HTTP upgrade rejection (e.g., 401 Unauthorized)
  const server = http.createServer((_req, res) => {
    res.writeHead(401, {
      "Content-Type": "application/json",
      "X-Tt-Logid": "logid-401-test",
    });
    res.end(JSON.stringify({ message: "Invalid X-Api-Key" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const httpPort = (server.address() as AddressInfo).port;
  try {
    const wav = Buffer.from(encodePcm16Wav(new Float32Array(160), 16_000));
    await expect(
      transcribeAsr(
        {
          endpoint: `http://127.0.0.1:${httpPort}`,
          apiMode: "doubao",
          model: DOUBAO_ASR_REALTIME_MODEL,
          systemPrompt: "",
          apiKey: "bad-key",
        },
        { audioWavBase64: wav.toString("base64") },
      ),
    ).rejects.toThrow("Invalid X-Api-Key [logid: logid-401-test]");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("renders Doubao ASR profile card with Doubao brand icon and localized protocol label", () => {
  const markup = renderLocalized(
    createElement(AsrSettingsPanel, {
      snapshot: {
        profiles: [
          {
            id: "profile-doubao",
            name: "火山实时识别",
            endpoint: DOUBAO_ASR_DEFAULT_ENDPOINT,
            apiMode: "doubao",
            model: DOUBAO_ASR_REALTIME_MODEL,
            systemPrompt: "",
            hasApiKey: true,
            createdAt: "2026-12-07T00:00:00.000Z",
            updatedAt: "2026-12-07T00:00:00.000Z",
          },
        ],
        activeProfileId: "profile-doubao",
        apiKeyEncryptionAvailable: true,
      },
      onSave: async () => {
        throw new Error("not used");
      },
      onDelete: async () => {},
      onActivate: async () => {},
      onInputDeviceChange: async () => {},
    }),
    "zh-CN",
  );
  expect(markup).toContain(`豆包语音 · ${DOUBAO_ASR_REALTIME_MODEL}`);
  expect(markup).toContain('src="./provider-icons/doubao.png"');
});

test("Doubao realtime and file polling preserve caller AbortSignal cancellation", async () => {
  const controller = new AbortController();
  const reason = new Error("doubao cancelled");
  controller.abort(reason);
  await expect(
    transcribeAsr(
      {
        endpoint: DOUBAO_ASR_DEFAULT_ENDPOINT,
        apiMode: "doubao",
        model: DOUBAO_ASR_REALTIME_MODEL,
        systemPrompt: "",
        apiKey: "secret",
      },
      { audioWavBase64: "YXVkaW8=" },
      { signal: controller.signal },
    ),
  ).rejects.toBe(reason);

  const pollController = new AbortController();
  const pollReason = new Error("poll cancelled");
  await expect(
    transcribeAsr(
      {
        endpoint: DOUBAO_ASR_DEFAULT_ENDPOINT,
        apiMode: "doubao",
        model: DOUBAO_ASR_FILE_STANDARD_MODEL,
        systemPrompt: "",
        apiKey: "secret",
      },
      { audioWavBase64: "YXVkaW8=" },
      {
        signal: pollController.signal,
        pollIntervalMs: 5_000,
        fetch: async () => {
          setTimeout(() => pollController.abort(pollReason), 10);
          return new Response("{}", {
            status: 200,
            headers: { "x-api-status-code": "20000000", "x-api-message": "OK" },
          });
        },
      },
    ),
  ).rejects.toBe(pollReason);
});

test("transcribeAsr supports Doubao recorded-file flash (turbo) and standard submit/query polling", async () => {
  // 1. Flash synchronous endpoint (volc.bigasr.auc_turbo)
  const flashCalls: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const flashResult = await transcribeAsr(
    {
      endpoint: DOUBAO_ASR_DEFAULT_ENDPOINT,
      apiMode: "doubao",
      model: DOUBAO_ASR_FILE_TURBO_MODEL,
      systemPrompt: "热词提示",
      apiKey: "flash-key",
    },
    { audioWavBase64: "YXVkaW8=", mimeType: "audio/mp4", filename: "meeting.m4a" },
    {
      fetch: async (input, init) => {
        flashCalls.push({
          url: String(input),
          headers: new Headers(init?.headers as HeadersInit | undefined),
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ result: { text: " 极速识别结果 " } }), {
          status: 200,
          headers: { "x-api-status-code": "20000000", "x-api-message": "OK" },
        });
      },
    },
  );
  expect(flashResult).toEqual({ text: "极速识别结果" });
  expect(flashCalls).toHaveLength(1);
  expect(flashCalls[0]?.url).toBe("https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash");
  expect(flashCalls[0]?.headers.get("x-api-key")).toBe("flash-key");
  expect(flashCalls[0]?.headers.get("x-api-resource-id")).toBe(DOUBAO_ASR_FILE_TURBO_MODEL);
  expect(flashCalls[0]?.headers.get("x-api-sequence")).toBe("-1");
  expect(flashCalls[0]?.body.audio).toEqual({ format: "m4a", data: "YXVkaW8=" });

  // 2. Standard async submit + query polling (volc.seedasr.auc)
  let queryCount = 0;
  let submittedRequestId = "";
  const standardResult = await transcribeAsr(
    {
      endpoint: DOUBAO_ASR_DEFAULT_ENDPOINT,
      apiMode: "doubao",
      model: DOUBAO_ASR_FILE_STANDARD_MODEL,
      systemPrompt: "",
      apiKey: "std-key",
    },
    { audioWavBase64: "YXVkaW8=", mimeType: "audio/mpeg", filename: "call.mp3" },
    {
      pollIntervalMs: 0,
      fetch: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers as HeadersInit | undefined);
        expect(headers.get("x-api-key")).toBe("std-key");
        expect(headers.get("x-api-resource-id")).toBe(DOUBAO_ASR_FILE_STANDARD_MODEL);
        if (url.endsWith("/api/v3/auc/bigmodel/submit")) {
          submittedRequestId = headers.get("x-api-request-id") ?? "";
          expect(submittedRequestId).toBeTruthy();
          expect(headers.get("x-api-sequence")).toBe("-1");
          return new Response("{}", {
            status: 200,
            headers: { "x-api-status-code": "20000000", "x-api-message": "OK" },
          });
        }
        expect(url).toBe("https://openspeech.bytedance.com/api/v3/auc/bigmodel/query");
        expect(headers.get("x-api-request-id")).toBe(submittedRequestId);
        queryCount += 1;
        if (queryCount === 1) {
          return new Response("{}", {
            status: 200,
            headers: { "x-api-status-code": "20000002", "x-api-message": "queued" },
          });
        }
        if (queryCount === 2) {
          return new Response("{}", {
            status: 200,
            headers: { "x-api-status-code": "20000001", "x-api-message": "processing" },
          });
        }
        return new Response(
          JSON.stringify({
            result: { utterances: [{ text: "第一段。" }, { text: "第二段。" }] },
          }),
          {
            status: 200,
            headers: { "x-api-status-code": "20000000", "x-api-message": "OK" },
          },
        );
      },
    },
  );
  expect(standardResult).toEqual({ text: "第一段。第二段。" });
  expect(queryCount).toBe(3);

  // 3. Silent audio (20000003) reports clear error
  await expect(
    transcribeAsr(
      {
        endpoint: DOUBAO_ASR_DEFAULT_ENDPOINT,
        apiMode: "doubao",
        model: DOUBAO_ASR_FILE_TURBO_MODEL,
        systemPrompt: "",
        apiKey: "flash-key",
      },
      { audioWavBase64: "YXVkaW8=" },
      {
        fetch: async () =>
          new Response("{}", {
            status: 200,
            headers: { "x-api-status-code": "20000003", "x-api-message": "silent audio" },
          }),
      },
    ),
  ).rejects.toThrow("静音音频");
});
