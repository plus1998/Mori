import type { MediaApiCompat, ModelCapability } from "./api-compat";

export type MediaCapability = Extract<ModelCapability, "asr" | "tts" | "video_generation" | "image_generation" | "image_edit">;
export function isMediaCapability(value: unknown): value is MediaCapability {
  return value === "video_generation" || value === "asr" || value === "tts" || value === "image_generation" || value === "image_edit";
}

/** Renderer DTO. No credential, provider secret object, proxy or auth header crosses the bridge. */
export interface MediaCandidateOption {
  candidateModelId: string;
  providerId: string;
  providerName: string;
  modelId: string;
  displayName?: string;
  endpointId: string;
  endpointName: string;
  apiCompat: MediaApiCompat;
  endpoint: string;
  capabilities: ModelCapability[];
}
