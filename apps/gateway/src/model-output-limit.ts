import {
  contextInputReserve,
  DYNAMIC_OUTPUT_FALLBACK_TOKENS,
  InputTokenCountUnsupportedError,
  isInputTokenCountTransportError,
  isInputTokenCountUpstreamError,
  inputTokenCountUpstreamErrorResponse,
} from "@eco/shared";
import { coalesceResponsesCompactionInput } from "./compaction-input.js";
import { bindUpstreamProxy } from "./upstream-proxy.js";
import { bindRequestSignal } from "./upstream/request-signal.js";
import type { GatewayLogFn } from "./server.js";
import type { GatewayConfig, ResolvedProviderRoute } from "./types.js";

/** Enforce the product's output ceiling, including after thinking-budget rectification. */
export function applyModelOutputLimit(
  body: Record<string, unknown>,
  route: ResolvedProviderRoute,
  field: "max_tokens" | "max_output_tokens" | "max_completion_tokens",
): void {
  const limit = route.provider.modelMaxOutputTokens?.[route.upstreamModelId];
  if (limit === undefined) return;
  applyOutputLimit(body, field, limit);
}

function applyOutputLimit(
  body: Record<string, unknown>,
  field: "max_tokens" | "max_output_tokens" | "max_completion_tokens",
  limit: number,
  preserveRequested = true,
): void {
  const requested = body[field];
  const applied =
    preserveRequested && typeof requested === "number" && Number.isFinite(requested) && requested > 0
      ? Math.min(requested, limit)
      : limit;
  body[field] = applied;
  if (field !== "max_tokens" || !body.thinking || typeof body.thinking !== "object") return;
  const thinking = body.thinking as Record<string, unknown>;
  if (thinking.type === "enabled" && typeof thinking.budget_tokens === "number") {
    thinking.budget_tokens = Math.min(thinking.budget_tokens, applied - 1);
  }
}

function applyRequestOutputLimit(body: Record<string, unknown>, route: ResolvedProviderRoute, limit: number) {
  const field =
    route.upstreamKind === "anthropic-messages"
      ? "max_tokens"
      : route.upstreamKind === "openai-chat"
        ? body.max_completion_tokens !== undefined
          ? "max_completion_tokens"
          : "max_tokens"
        : "max_output_tokens";
  // Dynamic mode and its fixed replacement own the budget, including SDK defaults.
  applyOutputLimit(body, field, limit, false);
  if (field === "max_completion_tokens" && body.max_tokens !== undefined) {
    applyOutputLimit(body, "max_tokens", limit, false);
  }
  return field;
}

/** Budget the actual upstream wire body, including rectified/retried requests. */
export function withDynamicOutputBudget(
  fetcher: typeof fetch,
  route: ResolvedProviderRoute,
  config: GatewayConfig,
  signal: AbortSignal,
  onLog: GatewayLogFn,
): typeof fetch {
  // Generation, any retry/rectifier, and the dynamic counter use the same
  // resolved account/provider transport. Never choose a proxy by target URL.
  fetcher = bindUpstreamProxy(fetcher, route.provider.upstreamProxyUrl);
  // The ChatGPT subscription Responses preview rejects max_output_tokens. The
  // Responses and Messages→Responses routes strip that field before calling
  // this fetcher, so there is no output budget for this wrapper to enforce.
  if (route.provider.authMethod === "chatgpt_subscription" || route.provider.modelContextTokens === undefined) {
    return bindRequestSignal(fetcher, signal);
  }
  const budgeted = (async (url, init) => {
    const requestSignal = init?.signal ?? signal;
    try {
      requestSignal.throwIfAborted();
      const boundLimits = await config.resolveModelLimits?.(route);
      requestSignal.throwIfAborted();
      const configuredWindow = route.provider.modelContextTokens?.[route.upstreamModelId];
      const window =
        boundLimits?.compactionContextTokens ??
        (configuredWindow === undefined
          ? undefined
          : Math.min(configuredWindow, boundLimits?.contextTokens ?? configuredWindow));
      if (window === undefined || !Number.isSafeInteger(window) || window < 2) {
        throw new Error(
          `Dynamic max output requires a resolved context window for ${route.upstreamModelId}.`,
        );
      }
      if (typeof init?.body !== "string")
        throw new Error("Dynamic max output requires the final JSON request body.");
      const body = JSON.parse(init.body) as Record<string, unknown>;
      if (boundLimits?.compactionContextTokens !== undefined && route.upstreamKind === "responses") {
        coalesceResponsesCompactionInput(body);
      }
      let count: Awaited<ReturnType<NonNullable<GatewayConfig["countInputTokens"]>>>;
      try {
        if (!config.countInputTokens) {
          throw new InputTokenCountUnsupportedError("Dynamic max output requires an input token counter.");
        }
        count = await config.countInputTokens({
          route,
          upstreamUrl: url instanceof Request ? url.url : String(url),
          body,
          headers: new Headers(init.headers),
          fetcher: bindRequestSignal(fetcher, requestSignal),
          signal: requestSignal,
        });
        if (!Number.isSafeInteger(count.tokens) || count.tokens < 0) {
          throw new Error("Dynamic max output requires a valid current input token count.");
        }
        if (count.precision !== "provider_exact" && count.precision !== "tokenizer_exact") {
          throw new InputTokenCountUnsupportedError("动态输出不支持本地估算，改用固定输出上限。");
        }
      } catch (error) {
        // Counting is optional preflight. Auth/HTTP/transport/invalid-result
        // failures here must not prevent a generation endpoint from working.
        requestSignal.throwIfAborted();
        const limit = Math.min(
          DYNAMIC_OUTPUT_FALLBACK_TOKENS,
          route.provider.modelMaxOutputTokens?.[route.upstreamModelId] ?? DYNAMIC_OUTPUT_FALLBACK_TOKENS,
          boundLimits?.maxOutputTokens ?? DYNAMIC_OUTPUT_FALLBACK_TOKENS,
        );
        const field = applyRequestOutputLimit(body, route, limit);
        const reason = error instanceof Error ? error.message : String(error);
        onLog(
          `dynamic output count unavailable provider=${route.provider.id} model=${route.upstreamModelId} fixed=${body[field]} reason=${reason}`,
        );
        requestSignal.throwIfAborted();
        return fetcher(url, { ...init, body: JSON.stringify(body) });
      }
      requestSignal.throwIfAborted();
      const reserve = contextInputReserve(window, count.precision);
      const remaining = window - count.tokens - reserve;
      if (remaining < 1) {
        onLog(
          `local context budget rejected provider=${route.provider.id} model=${route.upstreamModelId} window=${window} input=${count.tokens} precision=${count.precision} reserve=${reserve}`,
        );
        return Response.json(
          {
            error: {
              message: `Context window exhausted: window=${window}, input=${count.tokens}, reserve=${reserve}. Compact the input before retrying.`,
              type: "invalid_request_error",
              code: "context_length_exceeded",
              origin: "eco.context_budget",
              context_budget: { window, input: count.tokens, reserve, precision: count.precision },
            },
          },
          { status: 400, headers: { "x-eco-error-origin": "eco.context_budget" } },
        );
      }
      const limit = Math.min(
        remaining,
        route.provider.modelMaxOutputTokens?.[route.upstreamModelId] ?? remaining,
        boundLimits?.maxOutputTokens ?? remaining,
      );
      const field = applyRequestOutputLimit(body, route, limit);
      const thinking = body.thinking as Record<string, unknown> | undefined;
      if (field === "max_tokens" && thinking?.type === "enabled" && Number(thinking.budget_tokens) < 1_024) {
        onLog(
          `local context budget rejected provider=${route.provider.id} model=${route.upstreamModelId} remaining=${remaining} reason=minimum_thinking_budget`,
        );
        return Response.json(
          {
            error: {
              message: `Remaining output=${body[field]} cannot accommodate the minimum thinking budget of 1024 tokens. Compact the input before retrying.`,
              type: "invalid_request_error",
              code: "context_length_exceeded",
              origin: "eco.context_budget",
            },
          },
          { status: 400, headers: { "x-eco-error-origin": "eco.context_budget" } },
        );
      }
      onLog(
        `dynamic output provider=${route.provider.id} model=${route.upstreamModelId} window=${window} input=${count.tokens} precision=${count.precision} source=${count.source} reserve=${reserve} remaining=${remaining} applied=${body[field]}`,
      );
      requestSignal.throwIfAborted();
      return fetcher(url, { ...init, body: JSON.stringify(body) });
    } catch (error) {
      // Cancellation belongs to the caller, never to local budget validation.
      if (requestSignal.aborted) throw requestSignal.reason;
      const message = error instanceof Error ? error.message : String(error);
      onLog(`dynamic output rejected provider=${route.provider.id}: ${message}`);
      if (isInputTokenCountUpstreamError(error) || isInputTokenCountTransportError(error)) {
        return inputTokenCountUpstreamErrorResponse(error);
      }
      return Response.json(
        { error: { message, type: "input_token_count_error", code: "dynamic_output_budget_error" } },
        { status: 400 },
      );
    }
  }) as typeof fetch;
  return bindRequestSignal(budgeted, signal);
}
