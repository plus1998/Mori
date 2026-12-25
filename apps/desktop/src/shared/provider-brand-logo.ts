export type ProviderBrandId =
  | "grok"
  | "google"
  | "openai"
  | "anthropic"
  | "deepseek"
  | "doubao"
  | "bailian"
  | "kimi"
  | "minimax"
  | "hunyuan"
  | "xiaomi"
  | "opencode"
  | "openrouter"
  | "system-one";

export const PROVIDER_BRAND_IDS: readonly ProviderBrandId[] = [
  "grok",
  "google",
  "openai",
  "anthropic",
  "deepseek",
  "doubao",
  "bailian",
  "kimi",
  "minimax",
  "hunyuan",
  "xiaomi",
  "opencode",
  "openrouter",
  "system-one",
];

/** Brand marks already shipped with the desktop app. */
export const PROVIDER_BRAND_LOGOS: Record<ProviderBrandId, string> = {
  grok: "./agent-icons/grok.ico",
  google: "./agent-icons/gemini.png",
  openai: "./provider-icons/openai.svg",
  anthropic: "./provider-icons/claude.ico",
  deepseek: "./provider-icons/deepseek.ico",
  doubao: "./provider-icons/doubao.png",
  bailian: "./provider-icons/bailian.png",
  kimi: "./provider-icons/kimi.ico",
  minimax: "./provider-icons/minimax.ico",
  hunyuan: "./provider-icons/tencent-hunyuan.png",
  xiaomi: "./provider-icons/xiaomi-mimo.ico",
  opencode: "./provider-icons/opencode-zen.ico",
  openrouter: "./provider-icons/openrouter.ico",
  "system-one": "./provider-icons/system-one.png",
};

/** Ordered matchers: the first hit wins, so keep specific brands above generic ones. */
const PROVIDER_BRAND_PATTERNS: readonly { brand: ProviderBrandId; pattern: RegExp }[] = [
  { brand: "grok", pattern: /grok|xai|x-ai/ },
  { brand: "google", pattern: /google|gemini|gemma|imagen|nano-?banana|deepmind|veo/ },
  { brand: "anthropic", pattern: /anthropic|claude|sonnet|opus|haiku/ },
  { brand: "deepseek", pattern: /deepseek|深度求索/ },
  { brand: "doubao", pattern: /doubao|豆包|volcengine|方舟|openspeech\.bytedance\.com|seed-?asr|volc\.(?:seed|big)asr/ },
  { brand: "bailian", pattern: /bailian|百炼|dashscope|qwen|通义|tongyi|aliyun|alibaba/ },
  { brand: "kimi", pattern: /kimi|moonshot|月之暗面/ },
  { brand: "minimax", pattern: /minimax|abab|海螺/ },
  { brand: "hunyuan", pattern: /hunyuan|混元|tencent/ },
  { brand: "xiaomi", pattern: /xiaomi|mimo|小米/ },
  { brand: "opencode", pattern: /opencode/ },
  { brand: "openrouter", pattern: /openrouter/ },
  { brand: "system-one", pattern: /typesafe|system[-_]?one/ },
  { brand: "openai", pattern: /openai|chatgpt|\bgpt|dall-?e|sora|(^|[^a-z0-9])o[1-4]([^a-z0-9]|$)/ },
];

const OFFICIAL_PROVIDER_HOST_BRANDS: Record<string, ProviderBrandId> = {
  "api.typesafe.ai": "system-one",
  "api.openai.com": "openai",
  "api.anthropic.com": "anthropic",
  "generativelanguage.googleapis.com": "google",
  "api.deepseek.com": "deepseek",
  "api.minimax.io": "minimax",
  "api.minimaxi.com": "minimax",
  "api.moonshot.cn": "kimi",
  "api.moonshot.ai": "kimi",
  "dashscope.aliyuncs.com": "bailian",
  "tokenhub.tencentmaas.com": "hunyuan",
  "api.xiaomimimo.com": "xiaomi",
  "opencode.ai": "opencode",
  "openrouter.ai": "openrouter",
  "api.x.ai": "grok",
  "openspeech.bytedance.com": "doubao",
  "voice.cn-beijing.volces.com": "doubao",
  "ark.cn-beijing.volces.com": "doubao",
};

export interface ProviderBrandLogoInput {
  /** Vendor display name, e.g. "百炼 API". Highest priority. */
  name?: string | undefined;
  /** Model id, e.g. "gpt-image-2". Second priority. */
  model?: string | undefined;
  /** API protocol / provider kind, e.g. "openai_compatible". Third priority. */
  protocol?: string | undefined;
  /** Base URL, used as a last resort (e.g. "dashscope.aliyuncs.com"). */
  endpoint?: string | undefined;
}

export interface ConfiguredProviderBrandInput {
  name?: string | undefined;
  baseUrl?: string | undefined;
  apiCompat?: string | undefined;
}

export interface ProviderBrandLogo {
  brand: ProviderBrandId;
  iconSrc: string;
}

function matchBrand(text: string): ProviderBrandId | undefined {
  const haystack = text.trim().toLowerCase();
  if (!haystack) return undefined;
  return PROVIDER_BRAND_PATTERNS.find((entry) => entry.pattern.test(haystack))?.brand;
}

export function resolveOfficialProviderHostBrand(baseUrl?: string): ProviderBrandId | undefined {
  if (!baseUrl) return undefined;
  let hostname = "";
  try {
    hostname = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  const exact = OFFICIAL_PROVIDER_HOST_BRANDS[hostname];
  if (exact) return exact;
  if (hostname.endsWith(".openrouter.ai")) return "openrouter";
  if (hostname.endsWith(".dashscope.aliyuncs.com") || /^dashscope(?:-intl|-us)?\.aliyuncs\.com$/.test(hostname)) {
    return "bailian";
  }
  return undefined;
}

export function resolveProtocolBrand(apiCompat?: string): ProviderBrandId | undefined {
  if (!apiCompat) return undefined;
  if (apiCompat === "anthropic") return "anthropic";
  if (apiCompat === "system_one") return "system-one";
  if (apiCompat.startsWith("doubao_")) return "doubao";
  if (apiCompat.startsWith("gemini_")) return "google";
  if (
    apiCompat === "openai_responses" ||
    apiCompat === "openai_chat_completions" ||
    apiCompat === "openai_embeddings" ||
    apiCompat.startsWith("openai_")
  ) {
    return "openai";
  }
  return undefined;
}

/**
 * Resolve a vendor logo for a settings profile.
 * Order matters and mirrors how users name things: vendor name > model name > protocol > base URL.
 */
export function resolveProviderBrandLogo(input: ProviderBrandLogoInput): ProviderBrandLogo | undefined {
  const candidates = [input.name, input.model, input.protocol, input.endpoint];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const brand = matchBrand(candidate);
    if (brand) return { brand, iconSrc: PROVIDER_BRAND_LOGOS[brand] };
  }
  return undefined;
}

/**
 * Resolve a configured API provider's logo consistently across Settings and Model Pickers.
 * Priority: official provider host > protocol (`apiCompat`) > vendor name/endpoint fallback.
 */
export function resolveConfiguredProviderBrandLogo(
  input: ConfiguredProviderBrandInput,
): ProviderBrandLogo | undefined {
  const hostBrand = resolveOfficialProviderHostBrand(input.baseUrl);
  if (hostBrand) return { brand: hostBrand, iconSrc: PROVIDER_BRAND_LOGOS[hostBrand] };
  const protocolBrand = resolveProtocolBrand(input.apiCompat);
  if (protocolBrand) return { brand: protocolBrand, iconSrc: PROVIDER_BRAND_LOGOS[protocolBrand] };
  return resolveProviderBrandLogo({ name: input.name, endpoint: input.baseUrl });
}
