import type { AsrApiMode } from "./ipc";

export const ASR_API_MODES = ["chat_completions", "audio_transcriptions", "doubao"] as const;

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
