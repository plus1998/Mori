import type { AsrApiMode } from "./ipc";

export const ASR_API_MODES = ["chat_completions", "audio_transcriptions", "doubao"] as const;

export function normalizeAsrSystemPrompt(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 8_000) : "";
}

export const DOUBAO_ASR_DEFAULT_ENDPOINT = "https://openspeech.bytedance.com";
export const DOUBAO_ASR_REALTIME_MODEL = "seed-asr-realtime-2.0";
export const DOUBAO_ASR_FILE_STANDARD_MODEL = "volc.seedasr.auc";
export const DOUBAO_ASR_FILE_TURBO_MODEL = "volc.bigasr.auc_turbo";
export const DOUBAO_ASR_FILE_LEGACY_MODEL = "volc.bigasr.auc";
export const DOUBAO_ASR_FILE_IDLE_MODEL = "volc.bigasr.auc_idle";

export const DOUBAO_ASR_MODELS = [
  { value: DOUBAO_ASR_REALTIME_MODEL },
  { value: DOUBAO_ASR_FILE_STANDARD_MODEL },
  { value: DOUBAO_ASR_FILE_TURBO_MODEL },
  { value: DOUBAO_ASR_FILE_LEGACY_MODEL },
] as const;

export type DoubaoAsrTransport = "realtime" | "file_standard" | "file_flash" | "file_idle";

export function isAsrApiMode(value: unknown): value is AsrApiMode {
  return typeof value === "string" && (ASR_API_MODES as readonly string[]).includes(value);
}

/**
 * Resolve which Volcengine Doubao Voice ASR protocol to use for a given model / resource ID:
 * - `seed-asr-realtime-*`: Realtime WebSocket (`/api/v3/speech-to-text/realtime`)
 * - `*auc_turbo*`: Recorded-file Flash synchronous HTTP (`/api/v3/auc/bigmodel/recognize/flash`)
 * - `*auc_idle*`: Recorded-file Idle async HTTP (`/api/v3/auc/bigmodel/idle/submit` + `/query`)
 * - Otherwise (`volc.seedasr.auc`, `volc.bigasr.auc`, etc.): Recorded-file Standard async HTTP
 *   (`/api/v3/auc/bigmodel/submit` + `/query`)
 */
export function resolveDoubaoAsrTransport(model: string): DoubaoAsrTransport {
  const normalized = model.trim().toLowerCase();
  if (normalized.startsWith("seed-asr-realtime")) return "realtime";
  if (normalized.includes("auc_turbo")) return "file_flash";
  if (normalized.includes("auc_idle")) return "file_idle";
  return "file_standard";
}

export function isDoubaoAsrRealtimeModel(model: string): boolean {
  return resolveDoubaoAsrTransport(model) === "realtime";
}

/** Candidate protocols are explicit. Model spelling only informs one-time legacy conversion. */
const ASR_PROTOCOLS = {
  openai_audio_transcriptions: { apiMode: "audio_transcriptions" },
  openai_chat_audio: { apiMode: "chat_completions" },
  doubao_asr_realtime: { apiMode: "doubao", transport: "realtime" },
  doubao_asr_flash: { apiMode: "doubao", transport: "file_flash" },
  doubao_asr_file: { apiMode: "doubao", transport: "file_standard" },
  doubao_asr_idle: { apiMode: "doubao", transport: "file_idle" },
} as const satisfies Record<string, { apiMode: AsrApiMode; transport?: DoubaoAsrTransport }>;

export type AsrCandidateProtocol = keyof typeof ASR_PROTOCOLS;

export function asrProtocol(apiCompat: string) {
  if (!Object.hasOwn(ASR_PROTOCOLS, apiCompat)) {
    throw new Error("候选模型不支持语音识别，请在服务商中检查端点协议。");
  }
  const protocol = apiCompat as AsrCandidateProtocol;
  return { apiCompat: protocol, ...ASR_PROTOCOLS[protocol] };
}

export function legacyAsrProtocol(apiMode: AsrApiMode, model: string): AsrCandidateProtocol {
  if (apiMode === "audio_transcriptions") return "openai_audio_transcriptions";
  if (apiMode === "chat_completions") return "openai_chat_audio";
  if (apiMode !== "doubao") throw new Error("无法迁移未知的语音识别协议。");
  switch (resolveDoubaoAsrTransport(model)) {
    case "realtime":
      return "doubao_asr_realtime";
    case "file_flash":
      return "doubao_asr_flash";
    case "file_idle":
      return "doubao_asr_idle";
    case "file_standard":
      return "doubao_asr_file";
  }
}
