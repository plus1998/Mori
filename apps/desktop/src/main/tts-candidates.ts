import { createHash } from "node:crypto";
import {
  isDoubaoTts3,
  isTtsApiCompat,
  type TtsApiCompat,
  type TtsProvider,
  ttsProviderForApi,
} from "../shared/tts";
import type { ResolvedMediaCandidate } from "./media-candidates";
import type { TtsClientConfig } from "./tts-store";

/** Only the legacy local format inferred the Doubao transport from a model ID. */
export function legacyTtsProtocol(provider: TtsProvider, model: string): TtsApiCompat {
  if (provider === "gemini") return "gemini_interactions";
  if (provider === "openai_compatible") return "openai_audio_speech";
  return isDoubaoTts3(provider, model) ? "doubao_tts_v3" : "doubao_tts_sse";
}

export function ttsCandidateConfig(
  route: ResolvedMediaCandidate,
  profile?: { id: string; name: string },
): TtsClientConfig & { candidateModelId: string; apiCompat: TtsApiCompat; providerName: string } {
  if (!isTtsApiCompat(route.apiCompat) || !route.capabilities.includes("tts")) {
    throw new Error("当前候选不支持语音合成，请在服务商设置中检查端点。");
  }
  if (!route.providerId || !route.candidateModelId || !route.modelId.trim() || !route.apiKey.trim()) {
    throw new Error("语音模型或服务商凭据不完整，请在服务商设置中检查。");
  }
  const provider = ttsProviderForApi(route.apiCompat);
  if (provider === "doubao" && !/^[A-Za-z0-9._-]{1,128}$/.test(route.modelId)) {
    throw new Error("豆包语音模型的资源 ID 无效，请在服务商设置中检查。");
  }
  return {
    profileId: profile?.id ?? route.candidateModelId,
    profileName: profile?.name ?? route.providerName,
    provider,
    providerId: route.providerId,
    providerName: route.providerName,
    candidateModelId: route.candidateModelId,
    apiCompat: route.apiCompat,
    baseUrl: normalizeTtsEndpoint(route.endpoint),
    model: route.modelId,
    apiKey: route.apiKey,
    ...(route.proxyUrl ? { proxyUrl: route.proxyUrl } : {}),
  };
}

/** Never include key material. A key rotation doesn't invalidate a user's choice of voice. */
export function ttsRouteFingerprint(config: TtsClientConfig): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        config.candidateModelId,
        config.providerId,
        config.apiCompat,
        config.baseUrl,
        config.model,
      ]),
    )
    .digest("hex");
}

export function normalizeTtsEndpoint(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) throw new Error("语音生成 Base URL 不能为空。");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("语音生成 Base URL 无效。");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("语音生成 Base URL 必须使用 HTTP 或 HTTPS。");
  }
  if (parsed.search || parsed.hash || parsed.username || parsed.password || /[?#]/.test(raw)) {
    throw new Error("语音生成 Base URL 不能包含查询参数、片段或账号密码。");
  }
  return parsed.toString().replace(/\/+$/, "");
}
