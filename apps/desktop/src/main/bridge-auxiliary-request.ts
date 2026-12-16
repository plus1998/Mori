/**
 * Product auxiliary LLM calls (title, compact summary, git commit, approval).
 * Always go through the Eco SDK Bridge → embedded Gateway (1B).
 * Build the selected provider's native wire format; no cross-protocol conversion.
 */
import {
  GATEWAY_PROVIDER_ID_HEADER,
  GATEWAY_REQUESTED_MODEL_HEADER,
  GATEWAY_UPSTREAM_KIND_HEADER,
  mapApiCompatToUpstreamKind,
} from "@eco/gateway";
import { isCandidateModelId } from "@eco/shared";
import { resolveUpstreamApiCompat, type UpstreamApiCompat } from "../shared/api-compat";
import type { PromptImageAttachment } from "../shared/ipc";
import type { AnthropicProxyRoute } from "./anthropic-proxy";
import { OAUTH_ACCOUNT_ID_HEADER } from "./chatgpt-gateway-account";
import { ensureGlobalEcoGateway, getGlobalEcoBridgeBaseUrl } from "./eco-gateway-lifecycle";
import { applyProxyCchToAnthropicMessagesBody } from "./proxy-cch-audit";
import { fingerprintGitCommitRoute, GIT_COMMIT_ROUTE_LOCK_HEADER } from "./git-commit-route-lock";
import {
  classifyStatelessError,
  parseStatelessErrorBody,
  readStatelessModelReply,
  type StatelessModelFailure,
  StatelessModelResponseError,
} from "./stateless-model-response";
import { headersToLoggable, logUpstream, logUpstreamError, truncateForLog } from "./upstream-log";

type Fetcher = typeof fetch;

/** Product input, independent of every Harness and provider wire format. */
export interface StatelessModelPrompt {
  system?: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  images?: readonly PromptImageAttachment[];
  maxTokens?: number;
  temperature?: number;
  disableThinking?: boolean;
  jsonSchema?: Record<string, unknown>;
}

export async function readStatelessModelText(
  response: Response,
  protocol: UpstreamApiCompat,
  onTextDelta?: (delta: string, text: string) => void,
): Promise<string> {
  return (await readStatelessModelReply(response, protocol, onTextDelta)).text;
}

export function buildStatelessModelRequest(route: AnthropicProxyRoute, prompt: StatelessModelPrompt) {
  const protocol = resolveRouteApiCompat(route);
  const oauth = route.provider.authMethod === "chatgpt_subscription";
  if (oauth && protocol !== "openai_responses") throw new Error("ChatGPT OAuth 必须使用 Responses 协议。");
  const maxTokens = route.maxOutputTokens ?? prompt.maxTokens ?? 4096;
  const lastUserIndex = prompt.messages.findLastIndex((message) => message.role === "user");
  const images = prompt.images ?? [];
  if (protocol === "anthropic") {
    const body: Record<string, unknown> = {
      model: route.modelId,
      stream: false,
      max_tokens: maxTokens,
      ...(prompt.system ? { system: prompt.system } : {}),
      ...(prompt.temperature !== undefined ? { temperature: prompt.temperature } : {}),
      ...(prompt.disableThinking ? { thinking: { type: "disabled" } } : {}),
      ...(prompt.jsonSchema ? { output_format: { type: "json_schema", schema: prompt.jsonSchema } } : {}),
      messages: prompt.messages.map((message, index) => ({
        role: message.role,
        content:
          index === lastUserIndex && images.length
            ? [
                ...images.map((image) => ({
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: image.mediaType,
                    data: image.data,
                  },
                })),
                { type: "text", text: message.content },
              ]
            : message.content,
      })),
    };
    return { path: "/v1/messages", body: applyProxyCchToAnthropicMessagesBody(body) };
  }
  if (protocol === "openai_responses") {
    return {
      path: "/v1/responses",
      body: {
        model: route.modelId,
        stream: oauth,
        store: false,
        ...(prompt.system ? { instructions: prompt.system } : {}),
        ...(!oauth
          ? {
              max_output_tokens: maxTokens,
              ...(prompt.temperature !== undefined ? { temperature: prompt.temperature } : {}),
            }
          : {}),
        ...(prompt.jsonSchema
          ? {
              text: {
                format: {
                  type: "json_schema",
                  name: "result",
                  strict: true,
                  schema: prompt.jsonSchema,
                },
              },
            }
          : {}),
        input: prompt.messages.map((message, index) => ({
          type: "message",
          role: message.role,
          content: [
            { type: message.role === "assistant" ? "output_text" : "input_text", text: message.content },
            ...(index === lastUserIndex
              ? images.map((image) => ({
                  type: "input_image",
                  image_url: `data:${image.mediaType};base64,${image.data}`,
                }))
              : []),
          ],
        })),
      },
    };
  }
  return {
    path: "/v1/chat/completions",
    body: {
      model: route.modelId,
      stream: false,
      max_tokens: maxTokens,
      ...(prompt.temperature !== undefined ? { temperature: prompt.temperature } : {}),
      ...(prompt.jsonSchema
        ? {
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "result",
                strict: true,
                schema: prompt.jsonSchema,
              },
            },
          }
        : {}),
      messages: [
        ...(prompt.system ? [{ role: "system", content: prompt.system }] : []),
        ...prompt.messages.map((message, index) => ({
          role: message.role,
          content:
            index === lastUserIndex && images.length
              ? [
                  { type: "text", text: message.content },
                  ...images.map((image) => ({
                    type: "image_url",
                    image_url: {
                      url: `data:${image.mediaType};base64,${image.data}`,
                    },
                  })),
                ]
              : message.content,
        })),
      ],
    },
  };
}

export function resolveRouteApiCompat(route: AnthropicProxyRoute): UpstreamApiCompat {
  return resolveUpstreamApiCompat(route.apiCompat, route.provider.apiCompat);
}

export interface PostAuxiliaryBridgeRequestInput {
  route: AnthropicProxyRoute;
  prompt: StatelessModelPrompt;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Extra client headers forwarded on the Bridge request (e.g. structured-outputs beta). */
  anthropicExtraHeaders?: Record<string, string>;
  logEventPrefix: string;
  omitLogContent?: boolean;
  lockGitCommitCandidate?: boolean;
  fetcher?: Fetcher;
  onTextDelta?: (delta: string, text: string) => void;
}

export interface PostAuxiliaryBridgeRequestResult {
  ok: boolean;
  text?: string;
  failure?: StatelessModelFailure;
  upstreamError?: string;
  status?: number;
  error?: string;
}

export async function postAuxiliaryBridgeRequest(
  input: PostAuxiliaryBridgeRequestInput,
): Promise<PostAuxiliaryBridgeRequestResult> {
  const fetcher = input.fetcher ?? fetch;
  const apiCompat = resolveRouteApiCompat(input.route);
  const upstreamKind = mapApiCompatToUpstreamKind(
    apiCompat as "anthropic" | "openai_responses" | "openai_chat_completions",
  );

  const diagnostics = input.omitLogContent
    ? { apiCompat }
    : { apiCompat, role: input.route.role, provider: input.route.provider.name, modelId: input.route.modelId };
  const fail = (failure: StatelessModelFailure, status?: number, error?: string): PostAuxiliaryBridgeRequestResult => {
    if (failure !== "cancelled") {
      logUpstreamError(`${input.logEventPrefix}-failure`, {
        ...diagnostics, failure, ...(status === undefined ? {} : { status }),
        ...(!input.omitLogContent && error ? { error } : {}),
      });
    }
    return { ok: false, failure, ...(status === undefined ? {} : { status }), ...(!input.omitLogContent && error ? { error } : {}) };
  };

  try {
    input.signal?.throwIfAborted();
    let bridgeBaseUrl = "http://eco-bridge.test";
    try {
      await ensureGlobalEcoGateway({ requiredProviderIds: [input.route.provider.id] });
      bridgeBaseUrl = getGlobalEcoBridgeBaseUrl();
    } catch (error) {
      input.signal?.throwIfAborted();
      if (!input.fetcher) return fail("model_not_ready", undefined, error instanceof Error ? error.message : String(error));
    }
    input.signal?.throwIfAborted();
    if (input.route.provider.authMethod === "chatgpt_subscription" && !input.route.accountId?.trim()) {
      return fail("model_not_ready", undefined, "ChatGPT OAuth 模型尚未选择账号，请先选择账号和模型。");
    }
    const native = buildStatelessModelRequest(
      {
        ...input.route,
        modelId:
          input.route.candidateModelId && isCandidateModelId(input.route.candidateModelId)
            ? input.route.candidateModelId
            : input.route.modelId,
      },
      input.prompt,
    );
    const requestUrl = `${bridgeBaseUrl}${native.path}`;
    const headers: Record<string, string> = {
      ...input.headers,
      "content-type": "application/json",
      [GATEWAY_PROVIDER_ID_HEADER]: input.route.provider.id,
      [GATEWAY_UPSTREAM_KIND_HEADER]: upstreamKind,
      [GATEWAY_REQUESTED_MODEL_HEADER]: input.route.modelId,
      "x-eco-route-role": input.route.role,
      ...(input.omitLogContent ? { "x-eco-omit-log-content": "1" } : {}),
      ...(input.lockGitCommitCandidate && isCandidateModelId(input.route.candidateModelId)
        ? { [GIT_COMMIT_ROUTE_LOCK_HEADER]: fingerprintGitCommitRoute(input.route) }
        : {}),
      ...(input.route.accountId ? { [OAUTH_ACCOUNT_ID_HEADER]: input.route.accountId } : {}),
    };
    if (input.anthropicExtraHeaders) {
      for (const [key, value] of Object.entries(input.anthropicExtraHeaders)) {
        if (value.trim()) headers[key] = value;
      }
    }
    logUpstream(`${input.logEventPrefix}-request`, {
      ...diagnostics, via: "eco-bridge",
      ...(input.omitLogContent ? {} : { url: requestUrl, headers: headersToLoggable(headers), body: native.body }),
    });
    input.signal?.throwIfAborted();
    const response = await fetcher(requestUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(native.body),
      ...(input.signal && { signal: input.signal }),
    });
    input.signal?.throwIfAborted();
    if (!response.ok) {
      const raw = input.omitLogContent ? await readSmallErrorBody(response) : await response.text();
      const reason = classifyStatelessError(parseStatelessErrorBody(raw), response.status,
        response.headers.get("x-eco-error-origin") === "eco.context_budget");
      input.signal?.throwIfAborted();
      return fail(reason, response.status, input.omitLogContent ? undefined : truncateForLog(raw));
    }
    const reply = await readStatelessModelReply(response, apiCompat, input.onTextDelta);
    input.signal?.throwIfAborted();
    if (!reply.text) return fail(reply.reasoning ? "reasoning_only" : "no_text");
    logUpstream(`${input.logEventPrefix}-response`, {
      ...diagnostics, via: "eco-bridge", ...(input.omitLogContent ? {} : { text: reply.text }),
    });
    return { ok: true, text: reply.text };
  } catch (error) {
    const reason = input.signal?.aborted ? "cancelled"
      : error instanceof StatelessModelResponseError ? error.reason : "request_failed";
    return fail(reason, undefined, input.omitLogContent ? undefined : (error instanceof Error ? error.message : String(error)));
  }
}

async function readSmallErrorBody(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const limit = 16_384;
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (bytes < limit) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      const room = limit - bytes;
      text += decoder.decode(value.subarray(0, room), { stream: true });
      bytes += value.byteLength;
    }
    return text + decoder.decode();
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
