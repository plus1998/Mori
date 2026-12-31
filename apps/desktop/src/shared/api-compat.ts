/** Upstream API surface used for chat and connection tests. */
export type ChatApiCompat = "anthropic" | "openai_responses" | "openai_chat_completions";
export type ModelCapability =
  | "chat"
  | "triage"
  | "embedding"
  | "asr"
  | "tts"
  | "image_generation"
  | "video_generation"
  | "image_edit";

export const MEDIA_PROTOCOLS = {
  openai_audio_transcriptions: { label: "OpenAI Audio Transcriptions", type: "asr", transport: "multipart" },
  openai_chat_audio: { label: "Chat Completions · Audio", type: "asr", transport: "json" },
  doubao_asr_realtime: { label: "Doubao ASR · Realtime", type: "asr", transport: "ws" },
  doubao_asr_flash: { label: "Doubao ASR · Flash", type: "asr", transport: "json" },
  doubao_asr_file: { label: "Doubao ASR · File", type: "asr", transport: "poll" },
  doubao_asr_idle: { label: "Doubao ASR · Idle", type: "asr", transport: "poll" },
  openai_audio_speech: { label: "OpenAI Audio Speech", type: "tts", transport: "binary" },
  gemini_interactions: { label: "Gemini Interactions", type: "tts", transport: "json" },
  doubao_tts_sse: { label: "Doubao TTS · SSE", type: "tts", transport: "sse" },
  doubao_tts_v3: { label: "Doubao TTS · 3.0", type: "tts", transport: "stream" },
  gemini_interactions_video: { label: "Gemini Interactions · Omni", type: "video_generation", transport: "poll" },
  ark_seedance: { label: "Volcengine Ark · Seedance", type: "video_generation", transport: "poll" },
  openai_images: { label: "OpenAI Images", type: "image_generation", transport: "images" },
  openai_compatible_images: {
    label: "OpenAI Compatible · Images",
    type: "image_generation",
    transport: "images",
  },
  gemini_generate_content: { label: "Gemini GenerateContent", type: "image_generation", transport: "json" },
} as const;

export type MediaApiCompat = keyof typeof MEDIA_PROTOCOLS;
export type UpstreamApiCompat = ChatApiCompat | "system_one" | "openai_embeddings" | MediaApiCompat;

export function isMediaApiCompat(value: unknown): value is MediaApiCompat {
  return typeof value === "string" && Object.hasOwn(MEDIA_PROTOCOLS, value);
}

export function isChatApiCompat(value: unknown): value is ChatApiCompat {
  return value === "anthropic" || value === "openai_responses" || value === "openai_chat_completions";
}

export function capabilitiesForProtocol(value: UpstreamApiCompat): ModelCapability[] {
  if (isChatApiCompat(value)) return ["chat", "triage"];
  if (value === "openai_embeddings") return ["embedding"];
  if (value === "system_one") return ["triage"];
  if (!isMediaApiCompat(value)) throw new Error("未知的上游端点协议，请重新选择。");
  const capability = MEDIA_PROTOCOLS[value].type;
  return capability === "image_generation" ? ["image_generation", "image_edit"] : [capability];
}

/** Supported wire operations are not a declaration that an individual model implements them. */
export function normalizeModelCapabilities(
  apiCompat: UpstreamApiCompat,
  capabilities?: readonly ModelCapability[],
): ModelCapability[] {
  const supported = capabilitiesForProtocol(apiCompat);
  if (capabilities === undefined) return supported.filter((item) => item !== "image_edit");
  if (
    !Array.isArray(capabilities) ||
    !capabilities.length ||
    capabilities.some((item) => !supported.includes(item))
  ) {
    throw new Error("候选模型能力不符合端点协议，请重新选择。");
  }
  return supported.filter((item) => capabilities.includes(item));
}

export function supportsModelCapability(
  model: { apiCompat?: UpstreamApiCompat; capabilities?: readonly ModelCapability[] },
  capability: ModelCapability,
  fallback?: UpstreamApiCompat,
): boolean {
  const protocol = model.apiCompat ?? fallback;
  if (!protocol) return false;
  try {
    return normalizeModelCapabilities(protocol, model.capabilities).includes(capability);
  } catch {
    // A corrupt or newer declaration must not make a model eligible for an unrelated tool.
    return false;
  }
}

const mediaThemes = Object.fromEntries(
  Object.entries(MEDIA_PROTOCOLS).map(([key, info]) => [
    key,
    { label: info.label, color: { asr: "#167c91", tts: "#8856c7", image_generation: "#bd4c7d", video_generation: "#3272be" }[info.type] },
  ]),
) as Record<MediaApiCompat, { label: string; color: string }>;

export const API_COMPAT_THEME: Record<UpstreamApiCompat, { label: string; color: string }> = {
  ...mediaThemes,
  openai_embeddings: { label: "Embedding", color: "#0d9488" },
  system_one: { label: "SystemOne", color: "#7c3aed" },
  anthropic: {
    label: "Anthropic",
    color: "#cc785c",
  },
  openai_responses: {
    label: "OpenAI Responses",
    color: "#10a37f",
  },
  openai_chat_completions: {
    label: "OpenAI Chat",
    color: "#0d7ae8",
  },
};

export const UPSTREAM_API_COMPAT_CYCLE: UpstreamApiCompat[] = [
  "anthropic",
  "openai_responses",
  "openai_chat_completions",
  "system_one",
];

export function isOpenAICompat(apiCompat: UpstreamApiCompat): boolean {
  return apiCompat === "openai_responses" || apiCompat === "openai_chat_completions";
}

export function requestPathPlaceholderForApiCompat(apiCompat: UpstreamApiCompat): string {
  if (isMediaApiCompat(apiCompat)) return "/";
  switch (apiCompat) {
    case "openai_embeddings":
    case "system_one":
      return "/";
    case "openai_responses":
      return "/openai";
    case "openai_chat_completions":
      return "/";
    case "anthropic":
    default:
      return "/anthropic";
  }
}

export function toggleUpstreamApiCompat(value: UpstreamApiCompat): UpstreamApiCompat {
  const index = UPSTREAM_API_COMPAT_CYCLE.indexOf(value);
  const next = index < 0 ? 0 : (index + 1) % UPSTREAM_API_COMPAT_CYCLE.length;
  return UPSTREAM_API_COMPAT_CYCLE[next] ?? "anthropic";
}

export const UPSTREAM_API_COMPAT_OPTIONS: Array<{
  value: UpstreamApiCompat;
  label: string;
  hint: string;
}> = [
  { value: "system_one", label: "SystemOne", hint: "POST …/v1/systemone（Jev 等决策模型，用于 IM 分诊）" },
  {
    value: "anthropic",
    label: "Anthropic Messages",
    hint: "POST …/v1/messages（Anthropic 协议）",
  },
  {
    value: "openai_responses",
    label: "OpenAI Responses",
    hint: "POST …/v1/responses（Responses 枢纽，Codex / 官方 OpenAI 推荐）",
  },
  {
    value: "openai_chat_completions",
    label: "OpenAI Chat Completions",
    hint: "POST …/v1/chat/completions（DeepSeek / Kimi 等兼容上游）",
  },
];

/** Legacy stored value `openai` maps to Responses. */
export function normalizeUpstreamApiCompat(value?: string | null): UpstreamApiCompat {
  if (value === "openai_embeddings" || isMediaApiCompat(value)) return value;
  if (value === "system_one") {
    return "system_one";
  }
  if (value === "openai" || value === "openai_responses") {
    return "openai_responses";
  }
  if (value === "openai_chat_completions") {
    return "openai_chat_completions";
  }
  return "anthropic";
}

/** Path prefixes used only for Anthropic Messages (not OpenAI chat/responses). */
const MESSAGES_ONLY_REQUEST_PATHS = new Set(["/anthropic"]);

function normalizeRequestPathForCompat(path?: string): string {
  const trimmed = path?.trim() ?? "";
  if (!trimmed) {
    return "";
  }
  const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/\/+$/, "");
}

/** True when the provider path is Anthropic-messages-only (e.g. DeepSeek `/anthropic`). */
export function isMessagesOnlyRequestPath(path?: string): boolean {
  return MESSAGES_ONLY_REQUEST_PATHS.has(normalizeRequestPathForCompat(path));
}

/**
 * Resolve wire-protocol apiCompat for a route.
 * Route-level override wins when set; otherwise provider default.
 * Call `assertApiCompatCompatibleWithProviderPath` before issuing wire traffic —
 * do not silently rewrite OpenAI surfaces onto `/anthropic` hosts.
 */
export function resolveUpstreamApiCompat(
  routeCompat?: UpstreamApiCompat,
  providerCompat?: UpstreamApiCompat,
): ChatApiCompat {
  const resolved = normalizeUpstreamApiCompat(routeCompat ?? providerCompat);
  if (resolved === "openai_embeddings") throw new Error("Embedding 端点不支持聊天请求。");
  if (providerCompat === "system_one" || resolved === "system_one") {
    throw new Error("SystemOne 供应商可用于 IM 分诊，不支持聊天、辅助、审批或视觉模型。");
  }
  if (!isChatApiCompat(resolved)) throw new Error("多媒体端点不能用于聊天，请重新选择模型。");
  return resolved;
}

/** User-facing misconfiguration (route OpenAI surface on Anthropic-only path). */
export class IncompatibleApiCompatError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "IncompatibleApiCompatError";
  }
}

export function formatMessagesOnlyPathOpenAiConflict(input: {
  apiCompat: UpstreamApiCompat;
  providerRequestPath?: string;
  providerId?: string;
  providerName?: string;
}): string {
  const path = normalizeRequestPathForCompat(input.providerRequestPath) || "/anthropic";
  const who =
    (input.providerName?.trim() && input.providerId?.trim()
      ? `${input.providerName.trim()} (${input.providerId.trim()})`
      : input.providerId?.trim() || input.providerName?.trim()) || "provider";
  const surface =
    input.apiCompat === "openai_responses"
      ? "OpenAI Responses (…/v1/responses)"
      : input.apiCompat === "openai_chat_completions"
        ? "OpenAI Chat Completions (…/v1/chat/completions)"
        : String(input.apiCompat);
  return (
    `API 协议与供应商路径不兼容：${who} 的 requestPath 为 ${path}（仅 Anthropic Messages），` +
    `不能使用 ${surface}。请将主代理/路由的 API 兼容模式改为 Anthropic Messages，` +
    `或改用支持 OpenAI 端点且未占用 /anthropic 路径的供应商。不会静默去掉 ${path} 以免请求打到错误上游。`
  );
}

/**
 * Reject OpenAI wire protocols on Anthropic-only request paths.
 * Prefer hard failure over stripping `/anthropic` or rewriting to Messages.
 */
export function assertApiCompatCompatibleWithProviderPath(input: {
  apiCompat: UpstreamApiCompat;
  providerRequestPath?: string;
  providerId?: string;
  providerName?: string;
}): void {
  if (!isOpenAICompat(input.apiCompat)) {
    return;
  }
  if (!isMessagesOnlyRequestPath(input.providerRequestPath)) {
    return;
  }
  throw new IncompatibleApiCompatError(formatMessagesOnlyPathOpenAiConflict(input));
}
