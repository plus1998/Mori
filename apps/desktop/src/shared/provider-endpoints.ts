import {
  API_COMPAT_THEME,
  isChatApiCompat,
  isMediaApiCompat,
  MEDIA_PROTOCOLS,
  type MediaApiCompat,
  type UpstreamApiCompat,
} from "./api-compat";
import type { ProviderConfigInput, ProviderEndpoint } from "./ipc";

export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";
export const GEMINI_CHAT = {
  apiCompat: "openai_chat_completions", requestPath: "/v1beta", version: "openai",
} as const;
export const GEMINI_TTS = {
  apiCompat: "gemini_interactions", requestPath: "", version: "v1beta",
} as const;

export const GEMINI_VIDEO = {
  apiCompat: "gemini_interactions_video", requestPath: "", version: "v1beta",
} as const;

const protocols: UpstreamApiCompat[] = [
  "anthropic",
  "openai_responses",
  "openai_chat_completions",
  "openai_embeddings",
  "system_one",
  ...(Object.keys(MEDIA_PROTOCOLS) as MediaApiCompat[]),
];

type Connection = Pick<
  ProviderConfigInput,
  "baseUrl" | "requestPath" | "version" | "tokenCountMode" | "apiCompat" | "endpoints"
>;

// Built-in endpoints follow the supplier address/version without copying them into each candidate.
export function protocolEndpoint(provider: Connection, id: string): ProviderEndpoint | undefined {
  const apiCompat = protocols.find((protocol) => id === "protocol:" + protocol);
  if (!apiCompat) return undefined;
  // The official chat adapter adds /openai after the native API version.
  if (provider.baseUrl.trim().replace(/\/+$/, "") === GEMINI_BASE_URL) {
    const routes = [GEMINI_CHAT, GEMINI_TTS, GEMINI_VIDEO];
    const route = routes.find((entry) => entry.apiCompat === apiCompat);
    if (route && routes.some((entry) =>
      entry.requestPath === (provider.requestPath ?? "") && entry.version === provider.version
    )) {
      return {
        id,
        name: API_COMPAT_THEME[apiCompat].label,
        baseUrl: provider.baseUrl,
        ...route,
        ...(provider.tokenCountMode ? { tokenCountMode: provider.tokenCountMode } : {}),
      };
    }
  }
  if (apiCompat === "ark_seedance" && provider.baseUrl.trim().replace(/\/+$/, "") === "https://ark.cn-beijing.volces.com" &&
      ["", "/api", "/api/v3"].includes(provider.requestPath || "")) {
    return { id, apiCompat, name: API_COMPAT_THEME[apiCompat].label, baseUrl: provider.baseUrl,
      requestPath: "/api", version: "v3" };
  }
  let requestPath = provider.requestPath ?? "";
  if (apiCompat !== "anthropic" && requestPath === "/anthropic") requestPath = "";
  if (apiCompat !== "anthropic" && requestPath === "/apps/anthropic") requestPath = "/compatible-mode";
  return {
    id,
    apiCompat,
    name: API_COMPAT_THEME[apiCompat].label,
    baseUrl: provider.baseUrl,
    requestPath,
    version:
      apiCompat.startsWith("gemini_") && (!provider.version || provider.version === "v1")
        ? "v1beta"
        : provider.version || "v1",
    ...(apiCompat.startsWith("doubao_") ? { versionPolicy: "none" as const } : {}),
    ...(provider.tokenCountMode ? { tokenCountMode: provider.tokenCountMode } : {}),
  };
}

export function candidateEndpoints(provider: Connection, defaultName: string): ProviderEndpoint[] {
  const apiCompat = provider.apiCompat ?? "anthropic";
  const primary: ProviderEndpoint = {
    id: "default",
    name: defaultName,
    ...(apiCompat.startsWith("doubao_") ? { versionPolicy: "none" as const } : {}),
    apiCompat,
    baseUrl: provider.baseUrl,
    requestPath: provider.requestPath ?? "",
    version: provider.version || "v1",
    ...(provider.tokenCountMode ? { tokenCountMode: provider.tokenCountMode } : {}),
  };
  return [
    primary,
    ...protocols.map((protocol) => protocolEndpoint(provider, "protocol:" + protocol)!),
    ...(provider.endpoints ?? []).map((endpoint) => ({
      ...endpoint,
      baseUrl: endpoint.baseUrl || provider.baseUrl,
    })),
  ];
}

export function endpointGroup(
  apiCompat: UpstreamApiCompat,
): "chat" | "triage" | "asr" | "tts" | "video_generation" | "image_generation" {
  if (isChatApiCompat(apiCompat)) return "chat";
  if (isMediaApiCompat(apiCompat)) return MEDIA_PROTOCOLS[apiCompat].type;
  return "triage";
}

function endpointUrl(value: string): URL {
  const url = new URL(value.trim());
  if (!["http:", "https:"].includes(url.protocol) || url.password || url.username || url.search || url.hash) {
    throw new Error("服务地址必须是 HTTP(S)，不能包含凭据、查询参数或片段。");
  }
  return url;
}

/** Authorization belongs to an exact endpoint on this device, not to a model name or a template. */
export function assertEndpointCredentialOrigin(
  provider: { baseUrl: string; endpoints?: ProviderEndpoint[] },
  candidate: { endpointId?: string; baseUrl?: string },
): void {
  const source = endpointUrl(provider.baseUrl);
  const target = endpointUrl(candidate.baseUrl || provider.baseUrl);
  if (source.origin === target.origin) return;
  const endpoint = provider.endpoints?.find(({ id }) => id === candidate.endpointId);
  if (
    !endpoint?.baseUrl ||
    endpointUrl(endpoint.baseUrl).origin !== target.origin ||
    endpoint.credentialOrigin !== target.origin
  ) {
    throw new Error("未授权将此服务商的凭据发送到 " + target.origin + "，请在服务商的自定义端点设置中确认。");
  }
}

/** Return the API root accepted by the protocol client. Never infer a different gateway origin. */
export function mediaEndpointRoot(
  endpoint: Pick<ProviderEndpoint, "apiCompat" | "baseUrl" | "requestPath" | "version" | "versionPolicy">,
): string {
  if (!isMediaApiCompat(endpoint.apiCompat)) throw new Error("请选择多媒体端点。");
  const url = endpointUrl(endpoint.baseUrl || "");
  const path = endpoint.requestPath.trim().replace(/^\/+|\/+$/g, "");
  if (/[?#\\]/.test(path) || /(^|\/)\.{1,2}(\/|$)/.test(path)) throw new Error("端点路径无效。");
  const base = url.pathname.replace(/\/+$/, "");
  url.pathname = path && !base.endsWith("/" + path) ? base + "/" + path : base;
  if (
    endpoint.versionPolicy !== "none" &&
    !endpoint.apiCompat.startsWith("doubao_") &&
    !/\/v\d[\w.-]*$/i.test(url.pathname)
  ) {
    const version = endpoint.version.trim().replace(/^\/+|\/+$/g, "") || "v1";
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(version)) throw new Error("端点版本无效。");
    if (!url.pathname.endsWith("/" + version))
      url.pathname = url.pathname.replace(/\/+$/, "") + "/" + version;
  }
  return url.href.replace(/\/+$/, "");
}
