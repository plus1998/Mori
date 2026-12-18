import { buildEcoMcpHubToolUsage } from "./mcp-hub-tool-usage";

export const ECO_TTS_MCP_SERVER = "mori_tts";
export const ECO_TTS_TOOL = "create_speech";
export const ECO_TTS_FULL_TOOL = `mcp__${ECO_TTS_MCP_SERVER}__${ECO_TTS_TOOL}`;
export const TTS_REQUEST_TIMEOUT_MS = 600_000;
export const TTS_MCP_TOOL_TIMEOUT_MS = 600_000;
export const TTS_CODEX_TOOL_TIMEOUT_SEC = 600;
export const TTS_TASK_TAB_PREFIX = "speech:";
export const TTS_PROVIDERS = ["gemini", "openai_compatible", "doubao"] as const;
export type TtsProvider = (typeof TTS_PROVIDERS)[number];
export type TtsApiCompat = "gemini_interactions" | "openai_audio_speech" | "doubao_tts_sse" | "doubao_tts_v3";

export function isTtsApiCompat(value: unknown): value is TtsApiCompat {
  return (
    value === "gemini_interactions" ||
    value === "openai_audio_speech" ||
    value === "doubao_tts_sse" ||
    value === "doubao_tts_v3"
  );
}

export function ttsProviderForApi(apiCompat: TtsApiCompat): TtsProvider {
  if (apiCompat === "gemini_interactions") return "gemini";
  if (apiCompat === "openai_audio_speech") return "openai_compatible";
  return "doubao";
}
export const DOUBAO_TTS_3_MODEL = "doubao-seed-tts-3.0";
export const DOUBAO_TTS_3_TEXT_LIMIT = 10_000;
const DOUBAO_TTS_LEGACY_ENDPOINT = "https://openspeech.bytedance.com";
const DOUBAO_TTS_3_ENDPOINT = "https://voice.cn-beijing.volces.com";
export const DOUBAO_TTS_3_VOICES = [
  { value: "multi_female_tuanzi_v3_uranus_bigtts", label: "团子 3.0" },
  { value: "multi_male_taocheng_v3_uranus_bigtts", label: "小天 3.0" },
  { value: "multi_male_m191_v3_uranus_bigtts", label: "云舟 3.0" },
  { value: "multi_female_xiaohe_taiwan_v3_uranus_bigtts", label: "小何 3.0" },
  { value: "multi_male_tim_v3_uranus_bigtts", label: "Tim 3.0" },
  { value: "multi_female_dacey_v3_uranus_bigtts", label: "Dacey 3.0" },
] as const;

export function ttsTaskTabId(id: string): string {
  return `${TTS_TASK_TAB_PREFIX}${id}`;
}
export function parseTtsTaskTabId(id: string): string | undefined {
  return id.startsWith(TTS_TASK_TAB_PREFIX) ? id.slice(TTS_TASK_TAB_PREFIX.length) || undefined : undefined;
}
export function isTtsProvider(value: unknown): value is TtsProvider {
  return typeof value === "string" && (TTS_PROVIDERS as readonly string[]).includes(value);
}
export function isDoubaoTts3(
  provider: TtsProvider | undefined,
  model: string | undefined,
  apiCompat?: TtsApiCompat,
): boolean {
  // Model-name inference is only for pre-catalog profiles and standalone legacy clients.
  return apiCompat
    ? apiCompat === "doubao_tts_v3"
    : provider === "doubao" && model?.trim() === DOUBAO_TTS_3_MODEL;
}

export function defaultTtsEndpoint(provider: TtsProvider, model = defaultTtsModel(provider)): string {
  if (provider === "gemini") return "https://generativelanguage.googleapis.com/v1beta";
  if (provider === "doubao") {
    return isDoubaoTts3(provider, model) ? DOUBAO_TTS_3_ENDPOINT : DOUBAO_TTS_LEGACY_ENDPOINT;
  }
  return "https://openrouter.ai/api/v1";
}
export function defaultTtsModel(provider: TtsProvider): string {
  if (provider === "gemini") return "gemini-3.8-flash-tts";
  if (provider === "doubao") return DOUBAO_TTS_3_MODEL;
  return "google/gemini-3.8-flash-tts";
}

export function resolveDoubaoTtsEndpoint(baseUrl: string, model: string): string {
  const url = baseUrl.trim().replace(/\/+$/, "");
  return url === DOUBAO_TTS_LEGACY_ENDPOINT || url === DOUBAO_TTS_3_ENDPOINT
    ? defaultTtsEndpoint("doubao", model)
    : baseUrl;
}

export function defaultReadAloudVoice(
  provider: TtsProvider,
  model = defaultTtsModel(provider),
  apiCompat?: TtsApiCompat,
): string {
  if (provider === "gemini") return "Kore";
  if (isDoubaoTts3(provider, model, apiCompat)) return DOUBAO_TTS_3_VOICES[0].value;
  if (provider === "doubao") return "zh_female_vv_uranus_bigtts";
  return "";
}

/** Custom voices remain valid. Block path tricks and known incompatible preset families. */
export function isTtsVoiceCompatible(voice: string, apiCompat?: TtsApiCompat): boolean {
  const id = voice.trim();
  if (!id || id.length > 256 || id === "." || id === ".." || /[\uD800-\uDFFF\r\n]/u.test(id)) return false;
  if (apiCompat === "doubao_tts_v3" || apiCompat === "doubao_tts_sse") {
    if (/^(Kore|Puck|Aoede|Charon|Fenrir|Leda|Orus|Zephyr)$/i.test(id)) return false;
    if (/_bigtts$/i.test(id)) return /_v3_/i.test(id) === (apiCompat === "doubao_tts_v3");
  }
  return apiCompat !== "gemini_interactions" || !/_bigtts$/i.test(id);
}
export const DEFAULT_READ_ALOUD_STYLE =
  "请像和熟悉的朋友面对面聊天一样说话。声音放松、温暖，带一点慵懒和随意感，音量适中偏轻，语速略慢但流畅；随语义自然起伏，短句和段落间留出自然停顿，句尾轻轻收住。避免播音腔、朗诵腔和夸张表演。逐字读出原文，不增删、改写内容，不额外添加语气词或笑声。";
export const CLEAR_READ_ALOUD_STYLE = "请用自然、清晰、平稳的语气朗读，语速适中，忠实朗读原文，不增删内容。";
export type ReadAloudEngine = "online" | "system";
export interface ReadAloudSettingsInput {
  profileId?: string;
  disconnect?: boolean;
  /** Independent of the active generation profile. Required for catalog-backed readers. */
  candidateModelId?: string;
  voice: string;
  style: string;
}
export interface ReadAloudSettingsSnapshot extends Omit<ReadAloudSettingsInput, "disconnect"> {
  profileId: string;
  profiles: (Pick<
    TtsProfileSnapshot,
    "id" | "name" | "provider" | "model" | "hasApiKey" | "candidateModelId" | "apiCompat"
  > & {
    voice?: string;
    style?: string;
  })[];
  apiCompat?: TtsApiCompat;
  model?: string;
  providerName?: string;
  unavailableReason?: string;
  requiresConfirmation?: boolean;
}
export interface ReadAloudStatus {
  available: boolean;
  reason?: string;
  profileId?: string;
  profileName?: string;
  voice?: string;
  style?: string;
}
export interface ReadAloudStartInput {
  requestId: string;
  threadId: string;
  entryId: string;
  sourceText: string;
}
export interface ReadAloudStartResult {
  requestId: string;
  segmentCount: number;
}
export interface ReadAloudSegmentInput {
  requestId: string;
  index: number;
}
export interface ReadAloudSegmentResult {
  mimeType: string;
  totalBytes: number;
}
export interface ReadAloudReadInput extends ReadAloudSegmentInput {
  offset: number;
  length: number;
}
export interface ReadAloudReadResult extends ReadAloudSegmentResult {
  offset: number;
  chunkBytes: number;
  dataBase64: string;
}

export interface TtsProfileSaveInput {
  id?: string;
  name: string;
  candidateModelId?: string;
  disconnect?: boolean;
  /** Legacy imports only. The desktop editor posts a name and candidate ID. */
  provider?: TtsProvider;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
}
export interface TtsProfileSnapshot extends Omit<TtsProfileSaveInput, "id" | "apiKey" | "disconnect"> {
  id: string;
  provider: TtsProvider;
  baseUrl: string;
  model: string;
  providerName?: string;
  apiCompat?: TtsApiCompat;
  unavailableReason?: string;
  migrationPending?: boolean;
  hasApiKey: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface TtsSettingsSnapshot {
  enabled: boolean;
  activeProfileId: string;
  profiles: TtsProfileSnapshot[];
  apiKeyEncryptionAvailable: boolean;
}
export interface TtsSettingsSaveInput {
  enabled: boolean;
}
export interface TtsToolInput {
  /** Verbatim transcript. Delivery instructions belong in style. */
  text: string;
  /** Voice ID supported by the active provider and model. */
  voice: string;
  /** Natural-language direction for emotion, tone, pacing, pitch and accent. */
  style: string;
  output_name?: string;
}
export interface GeneratedAudioFile {
  absolutePath: string;
  relativePath: string;
  mimeType: string;
  bytes: number;
}
export type TtsArtifactStatus = "running" | "completed" | "failed";
export interface TtsArtifact {
  id: string;
  threadId: string;
  toolUseId?: string;
  status: TtsArtifactStatus;
  text: string;
  parameters: Omit<TtsToolInput, "text">;
  provider: TtsProvider;
  profileName: string;
  model: string;
  workspacePath: string;
  generationRoot: string;
  audio: GeneratedAudioFile[];
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}
export interface TtsArtifactListRequest {
  threadId: string;
}
export interface TtsArtifactReadRequest {
  artifactId: string;
  audioIndex: number;
}
export interface TtsArtifactReadResult {
  dataBase64: string;
  mimeType: string;
  path: string;
}
export class TtsError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly providerStatus?: number,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "TtsError";
  }
}
export function isEcoTtsToolName(value: string | undefined): boolean {
  const name = value?.trim().toLowerCase() ?? "";
  return (
    name === ECO_TTS_TOOL || name === ECO_TTS_FULL_TOOL || name === `${ECO_TTS_MCP_SERVER}_${ECO_TTS_TOOL}`
  );
}
export function buildTtsPromptAppend(input: {
  provider: TtsProvider;
  profileName: string;
  model: string;
  apiCompat?: TtsApiCompat;
}): string {
  return [
    "Built-in Speech Generation (Mori): use create_speech to create playable voice artifacts only when the user requests spoken audio. Never use it to test a model or preview settings.",
    buildEcoMcpHubToolUsage({ server: ECO_TTS_MCP_SERVER }),
    `Active profile: ${input.profileName}; protocol=${input.apiCompat ?? input.provider}; model=${input.model}.`,
    "Choose the voice and style yourself to suit the content and user intent. style controls emotion, tone, pitch, pace, accent and delivery. text is the verbatim transcript: never put delivery instructions into text.",
    input.provider === "gemini"
      ? "Gemini voices include Kore (firm), Puck (upbeat), Aoede (breezy), Charon (informative), Fenrir (excitable), Leda (youthful), Orus (firm), Zephyr (bright). Inline vocal events such as <laugh>, <sigh> and <short pause> are supported by Gemini 3.8."
      : input.provider === "openai_compatible"
        ? "Use voice IDs supported by the selected Audio Speech model (e.g. alloy for native OpenAI voices); a compatible gateway may expose different voices."
        : isDoubaoTts3(input.provider, input.model, input.apiCompat)
          ? `Use Doubao TTS 3.0 voice IDs, such as ${DOUBAO_TTS_3_VOICES.map(({ value, label }) => `${value} (${label})`).join(", ")}. Use style for natural-language delivery instructions. A request accepts up to ${DOUBAO_TTS_3_TEXT_LIMIT} characters of text.`
          : "Doubao TTS 2.0 voice IDs include zh_female_vv_uranus_bigtts (Vivi 2.0), zh_female_xiaohe_uranus_bigtts, zh_male_m191_uranus_bigtts, zh_female_qingxinnvsheng_uranus_bigtts, en_male_tim_uranus_bigtts, and en_female_dacey_uranus_bigtts. Use style for natural-language delivery instructions such as “请用温柔、略慢的语气朗读”。",
    "Mori saves the audio and displays a player in Feed and artifact cards. Report provider errors accurately; do not silently change provider or model.",
  ].join("\n");
}
