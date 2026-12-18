import {
  buildUpstreamUrl,
  createUpstreamFetchController,
  GATEWAY_PROVIDER_ID_HEADER,
  GATEWAY_UPSTREAM_KIND_HEADER,
  pickAnthropicClientHeaders,
  stripManagedClaudeLocalHeaders,
  withAnthropicBetaQuery,
  type GatewayConfig,
  type GatewayProvider,
} from "@eco/gateway";
import {
  type AnthropicRequest,
  anthropicToResponses,
  responsesInputTokensToAnthropicCount,
  responsesToChatCompletionsRequest,
} from "@eco/openai-anthropic-bridge";
import {
  InputTokenCountTransportError,
  InputTokenCountUnsupportedError,
  InputTokenCountUpstreamError,
} from "@eco/shared";
import type { UpstreamApiCompat } from "../shared/api-compat";
import { normalizeProviderTokenCountMode, type ProviderTokenCountMode } from "../shared/provider-token-count";
import { stripSemanticCompactionDirectives } from "./bridge-upstream";
import { ensureGlobalEcoGateway, handleGlobalEcoGatewayRequest } from "./eco-gateway-lifecycle";
import {
  buildProviderRequestBaseUrl,
  buildResponsesInputTokensUrl,
  resolveRequestPathForApiCompat,
} from "./provider-models";
import type { ProviderConfigSecret } from "./provider-store";
import { buildProviderDirectUpstreamHeaders } from "./upstream-request-headers";

const DEFAULT_TOKEN_COUNT_TIMEOUT_MS = 30_000;

/** Dispatch-time counting uses the actual native body, never a lossy protocol round trip. */
export const countGatewayInputTokens: NonNullable<GatewayConfig["countInputTokens"]> = async (input) => {
  const { route, body } = input;
  const mode = resolveNativeTokenCountMode(route.provider.tokenCountMode, route.upstreamKind);

  const transport = {
    provider: route.provider,
    fetcher: input.fetcher,
    ...(input.signal && { signal: input.signal }),
    headers: input.headers,
  };
  if (mode === "anthropic_messages") {
    if (route.upstreamKind !== "anthropic-messages") {
      throw new InputTokenCountUnsupportedError(
        "anthropic_messages 精确计数需要 Messages 上游；不能用协议转换后的计数冒充原生请求输入。",
      );
    }
    const url = withAnthropicBetaQuery(`${buildUpstreamUrl(route.provider, "anthropic-messages")}/count_tokens`, input.upstreamUrl);
    const raw = await postJsonForTokenCount(
      transport,
      url,
      pickFields(body, [
        "model",
        "system",
        "messages",
        "tools",
        "tool_choice",
        "thinking",
        "output_config",
        "cache_control",
      ]),
      "anthropic",
    );
    return {
      tokens: parseInputTokens(raw, "Anthropic count_tokens"),
      precision: "provider_exact",
      source: url,
    };
  }
  if (mode === "openai_responses") {
    if (route.upstreamKind !== "responses" && route.upstreamKind !== "gateway-delegated") {
      throw new InputTokenCountUnsupportedError(
        "openai_responses 精确计数需要 Responses 上游；不能用协议转换后的计数冒充原生请求输入。",
      );
    }
    const url = `${buildUpstreamUrl(route.provider, route.upstreamKind)}/input_tokens`;
    const raw = await postJsonForTokenCount(
      transport,
      url,
      pickResponsesInputTokenFields(body),
      "openai_responses",
    );
    return {
      tokens: parseInputTokens(raw, "Responses input_tokens"),
      precision: "provider_exact",
      source: url,
    };
  }
  if (route.upstreamKind !== "openai-chat") {
    throw new InputTokenCountUnsupportedError("llama_tokenize 动态输出计数需要原生 Chat Completions 上游。");
  }
  if (
    (Array.isArray(body.tools) && body.tools.length > 0) ||
    (Array.isArray(body.functions) && body.functions.length > 0) ||
    body.response_format
  ) {
    throw new InputTokenCountUnsupportedError(
      "llama_tokenize 无法精确计入 tools/functions/response_format；请配置支持这些输入的服务端计数接口。",
    );
  }
  if (!Array.isArray(body.messages)) throw new Error("llama_tokenize 最终请求缺少 chat messages。");
  if (
    body.messages.some((message) => {
      if (!message || typeof message !== "object") return false;
      const content = (message as Record<string, unknown>).content;
      return (
        Array.isArray(content) &&
        content.some(
          (part) => part && typeof part === "object" && (part as Record<string, unknown>).type !== "text",
        )
      );
    })
  ) {
    throw new InputTokenCountUnsupportedError(
      "llama_tokenize 无法通过文本模板精确计入图片、音频或文件输入。",
    );
  }
  const url = buildUpstreamUrl(route.provider, "openai-chat").replace(
    /\/(?:v[^/]+\/)?chat\/completions$/,
    "",
  );
  const template = await postJsonForTokenCount(
    transport,
    `${url}/apply-template`,
    { messages: body.messages },
    "openai_chat_completions",
  );
  const tokenized = await postJsonForTokenCount(
    transport,
    `${url}/tokenize`,
    {
      content: readPrompt(template),
      add_special: false,
      parse_special: true,
      with_pieces: false,
    },
    "openai_chat_completions",
  );
  return {
    tokens: readTokenArray(tokenized).length,
    precision: "tokenizer_exact",
    source: `${url}/apply-template -> ${url}/tokenize`,
  };
};

/** Select by the actual wire protocol, never by model name or a converted approximation. */
function resolveNativeTokenCountMode(value: unknown, protocol: string): ProviderTokenCountMode {
  const mode = normalizeProviderTokenCountMode(value);
  if (mode !== "provider_native") return mode;
  if (protocol === "anthropic-messages" || protocol === "anthropic") return "anthropic_messages";
  if (protocol === "responses" || protocol === "gateway-delegated" || protocol === "openai_responses") {
    return "openai_responses";
  }
  throw new InputTokenCountUnsupportedError(
    "当前上游协议没有统一的输入 token 计数接口。Chat Completions 动态输出需要配置可用的服务端 tokenizer，或使用支持原生计数的 Responses / Messages 上游；不会使用本地估算。",
  );
}

function pickFields(body: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(fields.filter((key) => body[key] !== undefined).map((key) => [key, body[key]]));
}

export type ProviderTokenCountPrecision = "provider_exact" | "tokenizer_exact" | "heuristic";

export interface ProviderTokenCountResult {
  tokens: number;
  precision: ProviderTokenCountPrecision;
  source: string;
}

export interface CountProviderInputTokensRequest {
  gatewayProvider?: GatewayProvider;
  mode: ProviderTokenCountMode;
  provider: ProviderConfigSecret;
  /** Route override, when it differs from the provider's default wire protocol. */
  apiCompat?: UpstreamApiCompat;
  modelId: string;
  anthropicBody: Record<string, unknown>;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  upstreamUserAgent?: string;
  /** SDK count requests must retain the same protocol headers and UA policy as generation. */
  clientHeaders?: Headers;
  requestUrl?: string;
  timeoutMs?: number;
}

/**
 * Token counting product modes.
 * Per plan 4A: exact count via protocol conversion + Bridge is required for
 * anthropic_messages; other modes may use specialized provider endpoints.
 */
export async function countProviderInputTokens(
  input: CountProviderInputTokensRequest,
): Promise<ProviderTokenCountResult> {
  const mode = resolveNativeTokenCountMode(input.mode, input.apiCompat ?? input.provider.apiCompat);
  const request = normalizeAnthropicCountRequest(input.anthropicBody, input.modelId);
  if (mode === "anthropic_messages") return countViaEcoBridgeAnthropic(input, request);

  const count = (fetcher: typeof fetch) => {
    const counted = { ...input, fetcher };
    return mode === "openai_responses"
      ? countViaOpenAIResponses(counted, request)
      : countViaLlamaTokenizer(counted, request);
  };
  if (input.fetcher) return count(input.fetcher);

  // The specialized endpoints do not traverse Gateway. Pin the same route's
  // transport explicitly, with no ambient proxy or retry-to-direct fallback.
  const transport = createUpstreamFetchController(
    input.gatewayProvider ? input.gatewayProvider.upstreamProxyUrl : input.provider.upstreamProxyUrl,
  );
  try {
    return await count(transport.fetch);
  } finally {
    transport.close();
  }
}

/** 4A exact Anthropic count: embedded Gateway count_tokens (not public Bridge, avoids Claude prep re-entry). */
async function countViaEcoBridgeAnthropic(
  input: CountProviderInputTokensRequest,
  request: AnthropicRequest,
): Promise<ProviderTokenCountResult> {
  const headers = new Headers({
    "content-type": "application/json",
    [GATEWAY_PROVIDER_ID_HEADER]: input.provider.id,
    [GATEWAY_UPSTREAM_KIND_HEADER]: "anthropic-messages",
  });
  // Exact managed counts use the same outbound metadata boundary as generation.
  const clientHeaders = new Headers(input.clientHeaders);
  const core = input.gatewayProvider?.managedClaudeRequest ? "claude" : clientHeaders.get("x-eco-agent-core");
  if (input.gatewayProvider?.managedClaudeRequest) stripManagedClaudeLocalHeaders(clientHeaders);
  for (const [name, value] of Object.entries(pickAnthropicClientHeaders(clientHeaders))) headers.set(name, value);
  if (core) headers.set("x-eco-agent-core", core);
  if (input.upstreamUserAgent?.trim()) {
    headers.set("user-agent", input.upstreamUserAgent.trim());
  }

  const countUrl = withAnthropicBetaQuery("http://127.0.0.1/v1/messages/count_tokens", input.requestUrl);
  // Optional custom fetcher: unit tests inject mock wire without lifecycle.
  if (input.fetcher) {
    const response = await input.fetcher(countUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(request),
      ...(input.signal && { signal: input.signal }),
    });
    if (!response.ok) {
      const text = await response.text();
      throw new InputTokenCountUpstreamError(response.status, text, response.headers, "eco-gateway:/v1/messages/count_tokens");
    }
    const raw = (await response.json()) as unknown;
    return {
      tokens: parseInputTokens(raw, "Anthropic count_tokens"),
      precision: "provider_exact",
      source: "eco-gateway:/v1/messages/count_tokens",
    };
  }

  await ensureGlobalEcoGateway({ requiredProviderIds: [input.provider.id] });
  const gatewayRequest = new Request(countUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(request),
    duplex: "half",
    ...(input.signal && { signal: input.signal }),
  } as RequestInit);
  const response = await handleGlobalEcoGatewayRequest(gatewayRequest, input.gatewayProvider);
  if (!response.ok) {
    const text = await response.text();
    throw new InputTokenCountUpstreamError(response.status, text, response.headers, "eco-gateway:/v1/messages/count_tokens");
  }
  const raw = (await response.json()) as unknown;
  return {
    tokens: parseInputTokens(raw, "Anthropic count_tokens via eco-gateway"),
    precision: "provider_exact",
    source: "eco-gateway:/v1/messages/count_tokens",
  };
}

async function countViaOpenAIResponses(
  input: CountProviderInputTokensRequest & { fetcher: typeof fetch },
  request: AnthropicRequest,
): Promise<ProviderTokenCountResult> {
  // Specialized provider endpoint (not Messages face). Conversion only, no bridge-upstream forward stack.
  const url = buildResponsesInputTokensUrl(
    input.provider.baseUrl,
    input.provider.requestPath,
    input.provider.version,
    input.gatewayProvider?.versionPolicy,
  );
  const responsesBody = anthropicToResponses(request) as unknown as Record<string, unknown>;
  const body = pickResponsesInputTokenFields(responsesBody);
  const raw = await postJsonForTokenCount(input, url, body, "openai_responses");
  return {
    tokens: responsesInputTokensToAnthropicCount(raw).input_tokens,
    precision: "provider_exact",
    source: url,
  };
}

async function countViaLlamaTokenizer(
  input: CountProviderInputTokensRequest & { fetcher: typeof fetch },
  request: AnthropicRequest,
): Promise<ProviderTokenCountResult> {
  const responsesBody = anthropicToResponses(request);
  const chatBody = responsesToChatCompletionsRequest(responsesBody) as unknown as Record<string, unknown>;
  if (Array.isArray(chatBody.tools) && chatBody.tools.length > 0) {
    throw new InputTokenCountUnsupportedError(
      "llama_tokenize 无法从 /apply-template 文档化接口精确计入 tools；请改用 llama.cpp 的 anthropic_messages 或 openai_responses 计数模式。",
    );
  }
  if (!Array.isArray(chatBody.messages)) {
    throw new Error("llama_tokenize 转换后缺少 chat messages。");
  }

  const requestPath = resolveRequestPathForApiCompat(input.provider.requestPath, "openai_chat_completions");
  const root = buildProviderRequestBaseUrl(input.provider.baseUrl, requestPath);
  const templateRaw = await postJsonForTokenCount(
    input,
    `${root}/apply-template`,
    { messages: chatBody.messages },
    "openai_chat_completions",
  );
  const prompt = readPrompt(templateRaw);
  const tokenizedRaw = await postJsonForTokenCount(
    input,
    `${root}/tokenize`,
    { content: prompt, add_special: false, parse_special: true, with_pieces: false },
    "openai_chat_completions",
  );
  const tokens = readTokenArray(tokenizedRaw);
  return {
    tokens: tokens.length,
    precision: "tokenizer_exact",
    source: `${root}/apply-template -> ${root}/tokenize`,
  };
}

function normalizeAnthropicCountRequest(body: Record<string, unknown>, modelId: string): AnthropicRequest {
  const cloned = structuredClone(body) as unknown as AnthropicRequest;
  cloned.model = modelId;
  delete (cloned as unknown as Record<string, unknown>).stream;
  return stripSemanticCompactionDirectives(cloned);
}

function pickResponsesInputTokenFields(body: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of [
    "model",
    "input",
    "instructions",
    "tools",
    "tool_choice",
    "reasoning",
    "text",
    "previous_response_id",
    "conversation",
    "parallel_tool_calls",
    "truncation",
    "personality",
  ] as const) {
    if (body[key] !== undefined) {
      result[key] = body[key];
    }
  }
  return result;
}

async function postJsonForTokenCount(
  input: Pick<CountProviderInputTokensRequest, "signal" | "upstreamUserAgent" | "timeoutMs" | "gatewayProvider"> & {
    fetcher: typeof fetch;
    provider: Pick<ProviderConfigSecret, "apiKey">;
    headers?: HeadersInit;
  },
  url: string,
  body: Record<string, unknown>,
  apiCompat: UpstreamApiCompat,
): Promise<unknown> {
  const fetcher = input.fetcher;
  const controller = new AbortController();
  let timedOut = false;
  let transportComplete = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, input.timeoutMs ?? DEFAULT_TOKEN_COUNT_TIMEOUT_MS);
  const abortFromParent = () => controller.abort();
  if (input.signal?.aborted) {
    controller.abort();
  } else {
    input.signal?.addEventListener("abort", abortFromParent, { once: true });
  }
  try {
    const headers = new Headers(
      input.headers ??
        buildProviderDirectUpstreamHeaders({
          apiKey: input.provider.apiKey,
          apiCompat,
          ...(input.upstreamUserAgent && { upstreamUserAgent: input.upstreamUserAgent }),
        }),
    );
    headers.set("accept", "application/json");
    const response = await fetcher(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      ...(input.gatewayProvider?.managedClaudeRequest && { redirect: "error" }),
    });
    const text = await response.text();
    transportComplete = true;
    if (!response.ok) {
      const message = `token count 上游请求失败：HTTP ${response.status}${text.trim() ? `；${text.trim()}` : ""}`;
      if ([404, 405, 501].includes(response.status)) throw new InputTokenCountUnsupportedError(message);
      throw new InputTokenCountUpstreamError(response.status, text, response.headers, url);
    }
    if (!text.trim()) {
      throw new Error("token count 上游返回空响应。");
    }
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`token count 上游返回无效 JSON：${detail}`);
    }
  } catch (error) {
    if (input.signal?.aborted) {
      throw input.signal.reason;
    }
    if (!transportComplete) {
      throw new InputTokenCountTransportError(
        url,
        error,
        timedOut ? input.timeoutMs ?? DEFAULT_TOKEN_COUNT_TIMEOUT_MS : undefined,
      );
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", abortFromParent);
  }
}

function parseInputTokens(raw: unknown, label: string): number {
  if (typeof raw !== "object" || raw === null) {
    throw new Error(`${label} 响应不是对象。`);
  }
  const value = (raw as Record<string, unknown>).input_tokens;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} 响应缺少有效 input_tokens。`);
  }
  return value;
}

function readPrompt(raw: unknown): string {
  if (
    typeof raw !== "object" ||
    raw === null ||
    typeof (raw as Record<string, unknown>).prompt !== "string"
  ) {
    throw new Error("llama.cpp /apply-template 响应缺少 prompt。");
  }
  return (raw as { prompt: string }).prompt;
}

function readTokenArray(raw: unknown): unknown[] {
  if (typeof raw !== "object" || raw === null || !Array.isArray((raw as Record<string, unknown>).tokens)) {
    throw new Error("llama.cpp /tokenize 响应缺少 tokens 数组。");
  }
  return (raw as { tokens: unknown[] }).tokens;
}
