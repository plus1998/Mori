import { createHash, randomUUID } from "node:crypto";
import { type GatewayProvider, mapApiCompatToUpstreamKind, type ResolvedProviderRoute, type UpstreamKind } from "@eco/gateway";
import {
  CLAUDE_NATIVE_SUBAGENTS,
  applyThinkingToMessagesBody,
  type GlobalMaxOutputTokens,
  type ParsedUsage,
  resolveAppliedMaxOutputTokens, sdkAgentKeyForOrchestrationAgent,
} from "@eco/runtime";
import {
  containsImageInput,
  isInputTokenCountUpstreamError,
  isInputTokenCountTransportError,
  inputTokenCountUpstreamErrorResponse,
} from "@eco/shared";
import {
  assertApiCompatCompatibleWithProviderPath,
  IncompatibleApiCompatError,
  resolveUpstreamApiCompat,
  type UpstreamApiCompat,
} from "../shared/api-compat";
import type {
  AgentRole,
  ModelsDevMapping,
  PromptImageAttachment,
  RouteManualSpec,
  RuntimeAgentRole,
  ThinkingEffort,
} from "../shared/ipc";
import type { UpstreamModelOption } from "../shared/models";
import { normalizeProviderTokenCountMode } from "../shared/provider-token-count";
import {
  type ClaudeBridgeBinding,
  type ClaudeBridgeBindingRoute,
  type ManagedClaudeBridgeRouting,
  type ClaudeBridgeMessagesRequestResult,
  extractClaudeBridgeCredential,
  globalClaudeBridgeBindingRegistry,
  readClaudeBridgeMessagesRequestLogicalId,
  unauthorizedClaudeBridgeResponse,
} from "./claude-bridge-binding";
import { ensureGlobalEcoGateway, getGlobalEcoBridgeBaseUrl } from "./eco-gateway-lifecycle";
import type { CandidateModelRequestRoute } from "./candidate-model-request-route";
import { projectSubagentEndpointFingerprint } from "./project-subagent-runtime";
import { ManagedClaudeRouteAuthority, ManagedClaudeRouteError, type ManagedClaudeRequestOwner } from "./managed-claude-route-authority";
import type { BridgeRouteResolution } from "./eco-sdk-bridge";
import { dedupeUpstreamModels, fetchUpstreamModelsFromCredentials } from "./provider-models";
import type { ProviderConfigSecret } from "./provider-store";
import { countProviderInputTokens } from "./provider-token-counter";
import { applyProxyCchToAnthropicMessagesBody, isProxyCchAuditEnabled } from "./proxy-cch-audit";
import {
  buildModelsListResponse as buildModelsListResponseImpl,
  estimateInputTokensFromAnthropicBody as estimateInputTokensFromAnthropicBodyImpl,
  injectImagesIntoMessagesBody as injectImagesIntoMessagesBodyImpl,
} from "./runtime-route";

export {
  createStreamingUsageTracker,
  extractUsageFromResponseBody,
} from "./anthropic-usage";

export {
  ECO_BRIDGE_BINDING_ID_HEADER,
  ECO_BRIDGE_RUN_ATTEMPT_ID_HEADER,
  LOCAL_PROXY_API_KEY,
  redactClaudeBridgeSecret,
} from "./claude-bridge-binding";

/** Resolved Claude messages route metadata returned with Bridge prepare/forward. */
export interface ClaudeMessagesRouteEntry {
  role: RuntimeAgentRole;
  providerId: string;
  providerApiKey: string;
  providerBaseUrl: string;
  providerName: string;
  modelId: string;
  aliasModelId: string;
  apiCompat: UpstreamApiCompat;
  thinkingEffort?: ThinkingEffort;
  /** ChatGPT Login speed preference; standard explicitly clears a previous Fast turn. */
  serviceTier?: "fast" | "ultrafast" | "default";
  maxOutputTokens?: number;
  bindingId: string;
}
export interface AnthropicProxyRoute {
  candidateModelId?: string;
  endpointFingerprint?: string;
  modelsDevMapping?: ModelsDevMapping;
  manualSpec?: RouteManualSpec;
  accountId?: string;
  role: RuntimeAgentRole;
  provider: ProviderConfigSecret;
  modelId: string;
  apiCompat?: UpstreamApiCompat;
  thinkingEffort?: ThinkingEffort;
  /** ChatGPT Login speed preference; standard explicitly clears a previous Fast turn. */
  serviceTier?: "fast" | "ultrafast" | "default";
  /** From RouteManualSpec; injected as Anthropic max_tokens on forwarded messages requests. */
  maxOutputTokens?: number;
  /** Resolved catalog/manual context window; drives SDK `[1m]` alias suffix when >= 1M. */
  contextTokens?: number;
  contextTokensResolved?: boolean;
  compactionContextTokens?: number;
  supportsImageInput?: boolean;
}

export interface RuntimeRouteProxySource {
  candidateModelId?: string;
  accountId?: string;
  role: RuntimeAgentRole;
  provider: ProviderConfigSecret;
  modelId: string;
  apiCompat?: UpstreamApiCompat;
  thinkingEffort?: ThinkingEffort;
  /** ChatGPT Login speed preference; standard explicitly clears a previous Fast turn. */
  serviceTier?: "fast" | "ultrafast" | "default";
  modelsDevMapping?: ModelsDevMapping;
  manualSpec?: RouteManualSpec;
}

function rejectDisabledImageInput(
  route: AnthropicProxyRoute,
  body: Record<string, unknown>,
  hasPendingImages = false,
): Response | undefined {
  if (route.supportsImageInput !== false || (!hasPendingImages && !containsImageInput(body))) {
    return undefined;
  }
  return Response.json(
    {
      error: {
        type: "invalid_request_error",
        code: "image_input_disabled",
        message: `模型 ${route.modelId} 已关闭视觉，禁止直接读取图片。请在提供商的模型设置中启用视觉，或选择支持图片的视觉模型。`,
      },
    },
    { status: 400 },
  );
}

export function resolveRouteMaxOutputTokens(manualSpec?: RouteManualSpec): number | undefined {
  const tokens = manualSpec?.maxOutputTokens;
  return tokens !== undefined && tokens > 0 ? tokens : undefined;
}

export interface RuntimeRouteToProxyOptions {
  globalMaxOutputTokens?: GlobalMaxOutputTokens;
  contextTokens?: number;
  contextTokensResolved?: boolean;
  compactionContextTokens?: number;
  catalogMaxOutputTokens?: number;
}

export function runtimeRouteToProxyRoute(
  route: RuntimeRouteProxySource,
  options?: RuntimeRouteToProxyOptions,
): AnthropicProxyRoute {
  resolveUpstreamApiCompat(route.apiCompat, route.provider.apiCompat);
  const modelMax =
    resolveRouteMaxOutputTokens(route.manualSpec) ??
    (options?.catalogMaxOutputTokens !== undefined && options.catalogMaxOutputTokens > 0
      ? Math.floor(options.catalogMaxOutputTokens)
      : undefined);
  const maxOutputTokens = resolveAppliedMaxOutputTokens({
    ...(modelMax !== undefined && { modelMaxOutputTokens: modelMax }),
    ...(options?.globalMaxOutputTokens !== undefined && {
      globalMaxOutputTokens: options.globalMaxOutputTokens,
    }),
    ...(options?.contextTokens !== undefined && { contextTokens: options.contextTokens }),
    ...(options?.contextTokensResolved !== undefined && {
      contextTokensResolved: options.contextTokensResolved,
    }),
  });
  return {
    role: route.role,
    ...(route.accountId ? { accountId: route.accountId } : {}),
    provider: route.provider,
    modelId: route.modelId,
    ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
    ...(route.apiCompat && { apiCompat: route.apiCompat }),
    ...(route.thinkingEffort && { thinkingEffort: route.thinkingEffort }),
    ...(route.serviceTier ? { serviceTier: route.serviceTier } : {}),
    maxOutputTokens,
    ...(route.manualSpec?.supportsImageInput !== undefined && {
      supportsImageInput: route.manualSpec.supportsImageInput,
    }),
    ...(route.manualSpec ? { manualSpec: route.manualSpec } : {}),
    ...(route.modelsDevMapping ? { modelsDevMapping: route.modelsDevMapping } : {}),
    ...(options?.contextTokens !== undefined && { contextTokens: options.contextTokens }),
    ...(options?.compactionContextTokens !== undefined && {
      compactionContextTokens: options.compactionContextTokens,
    }),
  };
}

/** Apply configured per-role output cap before bridge/upstream conversion. */
export function applyRouteMaxOutputTokens(body: Record<string, unknown>, maxOutputTokens?: number): void {
  if (maxOutputTokens === undefined || maxOutputTokens <= 0) {
    return;
  }
  const requested = body.max_tokens;
  body.max_tokens =
    typeof requested === "number" && Number.isFinite(requested) && requested > 0
      ? Math.min(requested, maxOutputTokens)
      : maxOutputTokens;
}

/** Preserve product-declared role limits without treating the SDK's default as a model limit. */
export function resolveGatewayBindingModelLimits(route: ResolvedProviderRoute):
  | {
      contextTokens?: number;
      maxOutputTokens?: number;
      compactionContextTokens?: number;
    }
  | undefined {
  if (!route.bridgeBindingId) return undefined;
  const binding = globalClaudeBridgeBindingRegistry.getByBindingId(route.bridgeBindingId);
  if (!binding) throw new Error(`Missing model-limit binding for ${route.requestedModel}.`);
  const snapshot = route.logicalRequestId ? binding.requestRoutes.get(route.logicalRequestId) : undefined;
  if ((binding.managedClaude || route.requestedModel.startsWith("cand-")) && !snapshot)
    throw new Error(`Missing request model-limit snapshot for ${route.requestedModel}.`);
  const boundRoute = snapshot ?? resolveProxyRoute(binding.routes, route.requestedModel);
  if (
    !boundRoute ||
    boundRoute.provider.id !== route.provider.id ||
    boundRoute.modelId !== route.upstreamModelId
  ) {
    throw new Error(`Model-limit binding does not match ${route.requestedModel}.`);
  }
  const compact = Boolean(
    route.logicalRequestId && binding.compactionLogicalRequestIds.has(route.logicalRequestId),
  );
  if (
    compact &&
    (!Number.isSafeInteger(boundRoute.compactionContextTokens) ||
      (boundRoute.compactionContextTokens ?? 0) < 2)
  ) {
    throw new Error(`Compaction requires a resolved model context capacity for ${route.upstreamModelId}.`);
  }
  return {
    ...(boundRoute.contextTokens !== undefined && { contextTokens: boundRoute.contextTokens }),
    ...(boundRoute.maxOutputTokens !== undefined && { maxOutputTokens: boundRoute.maxOutputTokens }),
    ...(compact && { compactionContextTokens: boundRoute.compactionContextTokens }),
  };
}

export interface AnthropicProxyMessagesRequestInfo {
  role: RuntimeAgentRole;
  modelId: string;
  requestHeaders?: Headers;
  managedOwner?: ManagedClaudeRequestOwner;
}

export type AnthropicProxyMessagesRequestResult = ClaudeBridgeMessagesRequestResult;

export interface AnthropicProxyUsageInfo {
  managedProviderUsage?: true;
  managedBillingRoutes?: readonly ClaudeBridgeBindingRoute[];
  candidateModelId?: string;
  endpointFingerprint?: string;
  role: RuntimeAgentRole;
  providerId: string;
  providerName: string;
  providerBaseUrl: string;
  modelId: string;
  responseReportedModelId?: string;
  apiCompat: UpstreamApiCompat;
  requestedModel?: string;
  aliasModelId?: string;
  requestId?: string;
  /** Bridge logical request id — joins feed spans to the ledger rows of the same turn. */
  logicalRequestId?: string;
  /** Gateway-measured time to first upstream response chunk (ms), new-api TTFT. */
  ttftMs?: number;
  /** Gateway-measured first-chunk → stream-end window (ms), new-api generationMs. */
  generationMs?: number;
  /** Gateway-measured network RTT estimate (ms): upstream start → first headers. */
  firstHeadersMs?: number;
  /** Gateway-measured time to first text token delta (ms): upstream start → first token. */
  firstTokenMs?: number;
  downstreamMessageId?: string;
  usage: ParsedUsage;
  stampedAgentId?: string;
  stampedBillingRole?: RuntimeAgentRole;
  stampedParentToolUseId?: string;
  stampedRunAttemptId?: string;
}

export type AnthropicProxyUsageHandler = (info: AnthropicProxyUsageInfo) => void | Promise<unknown>;

export interface AnthropicProxyStartOptions {
  authorizeRequest?: ClaudeBridgeBinding["callbacks"]["authorizeRequest"];
  resolveManagedClaudeCandidate?: ManagedClaudeBridgeRouting["resolveCandidate"];
  managedClaudeDynamicOutput?: boolean;
  threadId?: string;
  runAttemptId?: string;
  resolveRequestRole?: (headers: Headers) => RuntimeAgentRole | undefined;
  pendingImages?: readonly PromptImageAttachment[];
  resolveCountTokensInput?: (input: {
    role: RuntimeAgentRole;
    body: Record<string, unknown>;
  }) => number | undefined;
  upstreamUserAgent?: string;
  onMessagesRequest?: (info: AnthropicProxyMessagesRequestInfo) => AnthropicProxyMessagesRequestResult | void;
  onUsage?: AnthropicProxyUsageHandler;
}

export interface AnthropicProxyResolvedRoute extends AnthropicProxyRoute {
  aliasModelId: string;
  apiCompat: UpstreamApiCompat;
}

export interface StartedAnthropicProxy {
  managedClaudeRouting?: ManagedClaudeRouteAuthority;
  apiKey: string;
  baseUrl: string;
  routes: AnthropicProxyResolvedRoute[];
  bindingId: string;
  close(): Promise<void>;
}

/**
 * Register Claude routes as an isolated bridge binding (no shared active session).
 * ANTHROPIC_BASE_URL points at Bridge; each run gets a unique 256-bit credential.
 */
export async function startAnthropicModelProxy(
  routes: readonly AnthropicProxyRoute[],
  options?: AnthropicProxyStartOptions,
): Promise<StartedAnthropicProxy> {
  await ensureGlobalEcoGateway();
  return registerAnthropicModelBinding(getGlobalEcoBridgeBaseUrl(), routes, options);
}

/** The gateway transport and the authority share exactly this binding. */
export function registerAnthropicModelBinding(
  baseUrl: string, routes: readonly AnthropicProxyRoute[], options?: AnthropicProxyStartOptions,
): StartedAnthropicProxy {
  const resolveManaged = options?.resolveManagedClaudeCandidate;
  const managedClaude = resolveManaged ? {
    authority: new ManagedClaudeRouteAuthority(), resolveCandidate: resolveManaged,
    ...(options?.managedClaudeDynamicOutput && { dynamicOutputBudget: true }),
  } : undefined;
  if (managedClaude && (!routes.some(route => route.role === "main") ||
      routes.some(route => !route.candidateModelId || !route.endpointFingerprint || route.accountId ||
        (route.provider.authMethod !== undefined && route.provider.authMethod !== "api_key")) ||
      new Set(routes.map(route => route.role === "main" ? "main" : sdkAgentKeyForOrchestrationAgent(route.role))).size !== routes.length)) {
    throw new Error("Claude 多服务商需要每个角色绑定唯一且已验证的 API 候选。没有启动请求。");
  }
  const resolvedRoutes: AnthropicProxyResolvedRoute[] = routes.map((route) => ({
    role: route.role,
    ...(route.accountId ? { accountId: route.accountId } : {}),
    provider: route.provider,
    modelId: route.modelId,
    ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
    ...(route.endpointFingerprint ? { endpointFingerprint: route.endpointFingerprint } : {}),
    ...(route.modelsDevMapping ? { modelsDevMapping: route.modelsDevMapping } : {}),
    ...(route.manualSpec ? { manualSpec: route.manualSpec } : {}),
    apiCompat: resolveUpstreamApiCompat(route.apiCompat, route.provider.apiCompat),
    aliasModelId: toSdkModelAlias(
      managedClaude ? "eco-claude-" + createHash("sha256")
        .update(JSON.stringify([route.role, route.candidateModelId, route.endpointFingerprint])).digest("hex").slice(0, 24)
        : route.candidateModelId || createModelAlias(route.role, route.provider.id, route.modelId),
      route.contextTokens,
    ),
    ...(route.thinkingEffort && { thinkingEffort: route.thinkingEffort }),
    ...(route.serviceTier ? { serviceTier: route.serviceTier } : {}),
    ...(route.maxOutputTokens !== undefined && { maxOutputTokens: route.maxOutputTokens }),
    ...(route.contextTokens !== undefined && { contextTokens: route.contextTokens }),
    ...(route.contextTokensResolved !== undefined && { contextTokensResolved: route.contextTokensResolved }),
    ...(route.compactionContextTokens !== undefined && {
      compactionContextTokens: route.compactionContextTokens,
    }),
    ...(route.supportsImageInput !== undefined && { supportsImageInput: route.supportsImageInput }),
  }));

  const bindingRoutes: ClaudeBridgeBindingRoute[] = resolvedRoutes.map((route) => ({
    role: route.role,
    ...(route.accountId ? { accountId: route.accountId } : {}),
    provider: route.provider,
    modelId: route.modelId,
    ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
    aliasModelId: route.aliasModelId,
    ...(route.endpointFingerprint ? { endpointFingerprint: route.endpointFingerprint } : {}),
    ...(route.modelsDevMapping ? { modelsDevMapping: route.modelsDevMapping } : {}),
    ...(route.manualSpec ? { manualSpec: route.manualSpec } : {}),
    apiCompat: route.apiCompat,
    ...(route.thinkingEffort ? { thinkingEffort: route.thinkingEffort } : {}),
    ...(route.serviceTier ? { serviceTier: route.serviceTier } : {}),
    ...(route.maxOutputTokens !== undefined ? { maxOutputTokens: route.maxOutputTokens } : {}),
    ...(route.contextTokens !== undefined ? { contextTokens: route.contextTokens } : {}),
    ...(route.compactionContextTokens !== undefined
      ? { compactionContextTokens: route.compactionContextTokens }
      : {}),
    ...(route.supportsImageInput !== undefined ? { supportsImageInput: route.supportsImageInput } : {}),
  }));

  const binding = globalClaudeBridgeBindingRegistry.create({
    ...(managedClaude && { managedClaude }),
    routes: bindingRoutes,
    pendingImages: normalizePendingImages(options?.pendingImages),
    ...(options?.threadId?.trim() ? { threadId: options.threadId.trim() } : {}),
    ...(options?.runAttemptId?.trim() ? { runAttemptId: options.runAttemptId.trim() } : {}),
    callbacks: {
      ...(options?.authorizeRequest ? { authorizeRequest: options.authorizeRequest } : {}),
      ...(options?.resolveRequestRole ? { resolveRequestRole: options.resolveRequestRole } : {}),
      ...(options?.resolveCountTokensInput
        ? { resolveCountTokensInput: options.resolveCountTokensInput }
        : {}),
      ...(options?.onMessagesRequest ? { onMessagesRequest: options.onMessagesRequest } : {}),
      ...(options?.onUsage ? { onUsage: options.onUsage } : {}),
    },
  });

  let closed = false;
  return {
    ...(managedClaude && { managedClaudeRouting: managedClaude.authority }),
    apiKey: binding.credential,
    baseUrl,
    routes: resolvedRoutes,
    bindingId: binding.bindingId,
    close: async () => {
      if (closed) {
        return;
      }
      closed = true;
      await globalClaudeBridgeBindingRegistry.close(binding.bindingId);
    },
  };
}

/** Product-layer: list SDK-visible Claude model aliases. */
export function buildModelsListResponse(routes: readonly AnthropicProxyResolvedRoute[]): {
  data: Array<{ id: string; display_name: string; type: string }>;
  has_more: boolean;
  first_id: string;
  last_id: string;
} {
  return buildModelsListResponseImpl(routes);
}

export function estimateInputTokensFromAnthropicBody(body: Record<string, unknown>): number {
  return estimateInputTokensFromAnthropicBodyImpl(body);
}

export function injectImagesIntoMessagesBody(
  body: Record<string, unknown>,
  images: readonly PromptImageAttachment[],
): void {
  injectImagesIntoMessagesBodyImpl(body, images);
}

export function normalizeThinkingEffortFields(body: Record<string, unknown>): void {
  const thinking = body.thinking;
  if (!isRecord(thinking) || thinking.type !== "disabled") {
    return;
  }

  delete body.reasoning_effort;
  delete body.effort;
  const outputConfig = body.output_config;
  if (isRecord(outputConfig)) {
    delete outputConfig.effort;
  }
}

/**
 * Product prepare for Claude Messages face on Bridge.
 * Credential → unique binding; unknown/missing/revoked credentials return 401.
 */
export async function prepareClaudeBridgeMessagesRequest(input: {
  path: string;
  requestUrl?: string;
  signal?: AbortSignal;
  body: Record<string, unknown>;
  requestedModel: string | undefined;
  headers?: Headers;
  candidateRoute?: CandidateModelRequestRoute | undefined;
}): Promise<
  | { kind: "response"; response: Response }
  | {
      kind: "forward";
      resolution: BridgeRouteResolution;
      clientModel: string;
      role: RuntimeAgentRole;
      accountId?: string;
      entry: ClaudeMessagesRouteEntry;
      managedGatewayProvider?: GatewayProvider;
      managedCandidateId?: string;
      logicalRequestId?: string;
      /** Eco thread for gateway prompt_cache_key (PI / Claude multi-tool turns). */
      threadId?: string;
      bridgeBindingId: string;
      runAttemptId?: string;
      releaseLease: () => void;
    }
  | { kind: "miss" }
> {
  const credential = extractClaudeBridgeCredential(input.headers ?? new Headers());
  const binding = globalClaudeBridgeBindingRegistry.getByCredential(credential);
  if (!binding) {
    return {
      kind: "response",
      response: unauthorizedClaudeBridgeResponse(
        credential
          ? "Unknown or revoked Claude bridge credential."
          : "Missing Claude bridge credential (x-api-key / Authorization).",
      ),
    };
  }

  if (!globalClaudeBridgeBindingRegistry.acquire(binding)) {
    return {
      kind: "response",
      response: unauthorizedClaudeBridgeResponse("Claude bridge binding is closing."),
    };
  }

  const releaseLease = (() => {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      globalClaudeBridgeBindingRegistry.release(binding);
    };
  })();

  try {
    if(!admitScopedSdkRequest(binding,{face:input.path==="/v1/models"?"models":"messages",
      ...(input.requestedModel?{requestedModel:input.requestedModel}:{}),
      ...(input.candidateRoute?{candidateRoute:input.candidateRoute}:{})})){
      releaseLease();return {kind:"response",response:scopedSdkDenied()};
    }
    return await prepareAgainstBinding(
      binding,
      {
        path: input.path,
        ...(input.requestUrl ? { requestUrl: input.requestUrl } : {}),
        ...(input.signal ? { signal: input.signal } : {}),
        body: input.body,
        requestedModel: input.requestedModel,
        ...(input.candidateRoute ? { candidateRoute: input.candidateRoute } : {}),
        ...(input.headers ? { headers: input.headers } : {}),
      },
      releaseLease,
    );
  } catch (error) {
    releaseLease();
    throw error;
  }
}

/**
 * Binding-credential forward for Responses / Chat Completions faces.
 * Resolves provider via explicit binding routes (never guesses from model alone).
 * Messages face continues to use prepareClaudeBridgeMessagesRequest (images/thinking).
 */
export async function prepareGatewayBindingForwardRequest(input: {
  face: "responses" | "chat_completions";
  body: Record<string, unknown>;
  requestedModel: string | undefined;
  headers?: Headers;
  candidateRoute?: CandidateModelRequestRoute | undefined;
}): Promise<
  | { kind: "response"; response: Response }
  | {
      kind: "forward";
      resolution: BridgeRouteResolution;
      clientModel: string;
      role: RuntimeAgentRole;
      accountId?: string;
      threadId?: string;
      bridgeBindingId: string;
      runAttemptId?: string;
      logicalRequestId?: string;
      releaseLease: () => void;
    }
  | { kind: "miss" }
> {
  const credential = extractClaudeBridgeCredential(input.headers ?? new Headers());
  if (!credential) {
    return { kind: "miss" };
  }
  const binding = globalClaudeBridgeBindingRegistry.getByCredential(credential);
  if (!binding) {
    return {
      kind: "response",
      response: unauthorizedClaudeBridgeResponse("Unknown or revoked Gateway bridge credential."),
    };
  }
  if (binding.managedClaude) {
    return { kind: "response", response: managedClaudeError(
      "claude_route_face_unsupported", "Claude 托管会话只接受 Messages 请求。", 400,
    ) };
  }
  if (!globalClaudeBridgeBindingRegistry.acquire(binding)) {
    return {
      kind: "response",
      response: unauthorizedClaudeBridgeResponse("Gateway bridge binding is closing."),
    };
  }
  const releaseLease = (() => {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      globalClaudeBridgeBindingRegistry.release(binding);
    };
  })();

  try {
    if(!admitScopedSdkRequest(binding,{face:input.face,...(input.requestedModel?{requestedModel:input.requestedModel}:{}),
      ...(input.candidateRoute?{candidateRoute:input.candidateRoute}:{})})){
      releaseLease();return {kind:"response",response:scopedSdkDenied()};
    }
    const sessionRoutes = binding.routes as AnthropicProxyResolvedRoute[];
    const boundRoute = resolveRequestBindingRoute(
      binding,
      sessionRoutes,
      input.requestedModel,
      input.headers,
    );
    const route = boundRoute ? refreshCandidateBindingRoute(boundRoute, input.candidateRoute) : undefined;
    if (!route) {
      releaseLease();
      return {
        kind: "response",
        response: Response.json(
          {
            error: `No provider route configured for model ${input.requestedModel ?? "<missing>"}.`,
            available_models: [...new Set(sessionRoutes.map((entry) => entry.aliasModelId))],
          },
          { status: 400 },
        ),
      };
    }

    const imageRejection = rejectDisabledImageInput(route, input.body);
    if (imageRejection) {
      releaseLease();
      return { kind: "response", response: imageRejection };
    }

    // Responses is the conversion hub: the gateway can convert Responses IR to
    // openai_responses, openai_chat_completions, or anthropic upstream wire formats.
    // Chat Completions is passthrough-only and must match openai_chat_completions.
    if (input.face === "chat_completions" && route.apiCompat !== "openai_chat_completions") {
      releaseLease();
      return {
        kind: "response",
        response: Response.json(
          {
            error: {
              message:
                `Binding route apiCompat=${route.apiCompat} is incompatible with face=${input.face}. ` +
                `Expected openai_chat_completions.`,
            },
          },
          { status: 400 },
        ),
      };
    }

    const clientModel =
      (typeof input.requestedModel === "string" && input.requestedModel.trim()) || route.aliasModelId;
    const onMessagesRequest = binding.callbacks.onMessagesRequest;
    let logicalRequestId: string | undefined;
    if (onMessagesRequest) {
      const result = onMessagesRequest({
        role: route.role,
        modelId: route.modelId,
        ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
        ...(input.headers ? { requestHeaders: input.headers } : {}),
      });
      logicalRequestId = readClaudeBridgeMessagesRequestLogicalId(result);
    }

    if (input.candidateRoute || route.candidateModelId) logicalRequestId ??= `request_${randomUUID()}`;
    if (logicalRequestId) binding.requestRoutes.set(logicalRequestId, route);
    return {
      kind: "forward",
      resolution: {
        providerId: route.provider.id,
        upstreamModelId: route.modelId,
        upstreamKind: mapApiCompatToUpstreamKind(
          resolveUpstreamApiCompat(route.apiCompat, route.provider.apiCompat),
        ),
      },
      clientModel,
      role: route.role,
      ...(route.accountId ? { accountId: route.accountId } : {}),
      bridgeBindingId: binding.bindingId,
      ...(binding.threadId.trim() ? { threadId: binding.threadId } : {}),
      ...(binding.runAttemptId ? { runAttemptId: binding.runAttemptId } : {}),
      ...(logicalRequestId ? { logicalRequestId } : {}),
      releaseLease,
    };
  } catch (error) {
    releaseLease();
    throw error;
  }
}

function admitScopedSdkRequest(binding:ClaudeBridgeBinding,input:Parameters<NonNullable<ClaudeBridgeBinding["callbacks"]["authorizeRequest"]>>[0]):boolean {
  try{return binding.callbacks.authorizeRequest?.(input)??true;}catch{return false;}
}
function scopedSdkDenied():Response{
  return Response.json({error:{type:"permission_error",code:"sdk_binding_denied",message:"SDK 会话授权或绑定模型已失效。未发起上游请求。"}},{status:403});
}

async function prepareAgainstBinding(
  binding: ClaudeBridgeBinding,
  input: {
    path: string;
    requestUrl?: string;
    signal?: AbortSignal;
    body: Record<string, unknown>;
    requestedModel: string | undefined;
    headers?: Headers;
    candidateRoute?: CandidateModelRequestRoute | undefined;
  },
  releaseLease: () => void,
): Promise<
  | { kind: "response"; response: Response }
  | {
      kind: "forward";
      resolution: BridgeRouteResolution;
      clientModel: string;
      role: RuntimeAgentRole;
      accountId?: string;
      entry: ClaudeMessagesRouteEntry;
      managedGatewayProvider?: GatewayProvider;
      managedCandidateId?: string;
      logicalRequestId?: string;
      threadId?: string;
      bridgeBindingId: string;
      runAttemptId?: string;
      releaseLease: () => void;
    }
> {
  const sessionRoutes = binding.routes as AnthropicProxyResolvedRoute[];

  if (input.path === "/v1/models") {
    const response = Response.json(buildModelsListResponse(sessionRoutes));
    releaseLease();
    return { kind: "response", response };
  }

  let owner: ManagedClaudeRequestOwner | undefined;
  let fresh = input.candidateRoute;
  let route: AnthropicProxyResolvedRoute | undefined;
  if (binding.managedClaude) {
    // Only this binding's aliases are accepted. An SDK model override or a
    // display/model-name match must never select the main provider by fallback.
    const slot = sessionRoutes.find(entry => entry.aliasModelId === input.requestedModel ||
      stripExtendedContextModelSuffix(entry.aliasModelId) === input.requestedModel);
    if (!slot?.candidateModelId || !slot.endpointFingerprint) {
      releaseLease();
      return { kind: "response", response: managedClaudeError(
        "claude_route_unknown_alias", "Claude 请求的模型未绑定到当前会话；没有回退到其他模型。", 400,
      ) };
    }
    try {
      // SDK built-ins inherit the main alias. Attribute only proven native
      // children on the very same endpoint, never a custom role or another model.
      const parent = slot;
      const inherited = new Map<string, AnthropicProxyResolvedRoute>();
      if (parent.role === "main") for (const native of CLAUDE_NATIVE_SUBAGENTS) {
        const child = sessionRoutes.find(entry => entry.role === native.key);
        if (child && child.candidateModelId === parent.candidateModelId && child.provider.id === parent.provider.id &&
            child.modelId === parent.modelId && child.endpointFingerprint === parent.endpointFingerprint)
          inherited.set(native.name, child);
      }
      owner = await binding.managedClaude.authority.admit(input.headers ?? new Headers(),
        slot.role === "main" ? undefined : sdkAgentKeyForOrchestrationAgent(slot.role), input.signal, [...inherited.keys()]);
      if (owner.inheritedRole) route = { ...parent, role: inherited.get(owner.inheritedRole)!.role };
      input.signal?.throwIfAborted();
    } catch (error) {
      releaseLease();
      const denied = error instanceof ManagedClaudeRouteError ? error : new ManagedClaudeRouteError("claude_route_session_closed");
      return { kind: "response", response: managedClaudeError(denied.code, denied.message, 409) };
    }
    try {
      fresh = binding.managedClaude.resolveCandidate(slot.candidateModelId);
      if (!fresh.provider.enabled || (fresh.provider.authMethod && fresh.provider.authMethod !== "api_key") ||
          fresh.candidate.id !== slot.candidateModelId || fresh.provider.id !== slot.provider.id ||
          fresh.candidate.modelId !== slot.modelId || projectSubagentEndpointFingerprint(fresh.candidate) !== slot.endpointFingerprint) {
        throw new Error("candidate changed");
      }
      route = refreshCandidateBindingRoute(route ?? slot, fresh);
      const gatewayProvider: GatewayProvider = {
        ...fresh.gatewayProvider,
        managedClaudeRequest: true,
        ...(fresh.candidate.versionPolicy && { versionPolicy: fresh.candidate.versionPolicy }),
        ...(route.maxOutputTokens !== undefined && { modelMaxOutputTokens: { [route.modelId]: route.maxOutputTokens } }),
        ...(binding.managedClaude.dynamicOutputBudget && route.contextTokens !== undefined && {
          modelContextTokens: { [route.modelId]: route.contextTokens },
        }),
      };
      fresh = { ...fresh, gatewayProvider };
    } catch {
      releaseLease();
      return { kind: "response", response: managedClaudeError(
        "claude_route_candidate_unavailable",
        "已选服务商或候选端点已变更、停用或无法读取。请重新选择；没有回退到其他服务商。",
        409,
      ) };
    }
  } else {
    const bound = resolveRequestBindingRoute(binding, sessionRoutes, input.requestedModel, input.headers);
    route = bound ? refreshCandidateBindingRoute(bound, fresh) : undefined;
  }
  if (!route) {
    releaseLease();
    return {
      kind: "response",
      response: Response.json(
        {
          error: `No provider route configured for model ${input.requestedModel ?? "<missing>"}.`,
          available_models: [...new Set(sessionRoutes.map((entry) => entry.aliasModelId))],
        },
        { status: 400 },
      ),
    };
  }

  const body = input.body;
  const countTokens = input.path.includes("count_tokens");
  // Native gateway hint, authenticated by this binding; never infer from prompt text
  // or a session-wide "compacting" flag (background requests can overlap turns).
  const compact = owner ? owner.requestClass === "compaction" :
    input.headers?.get("x-claude-code-request-class") === "compaction";
  const canInjectMainImages = !owner || (route.role === "main" && owner.requestClass === "main");

  const imageRejection = rejectDisabledImageInput(
    route,
    body,
    canInjectMainImages && binding.pendingImages.length > 0 && !binding.imagesInjected,
  );
  if (imageRejection) {
    releaseLease();
    return { kind: "response", response: imageRejection };
  }

  if (canInjectMainImages && binding.pendingImages.length > 0 && !binding.imagesInjected) {
    // count_tokens may run before the real messages call — inject a view of the
    // pending images into this request body only; do not consume pending state.
    injectImagesIntoMessagesBody(body, binding.pendingImages);
    if (!countTokens) {
      binding.imagesInjected = true;
      binding.pendingImages = [];
    }
  }

  if (!countTokens) {
    applyThinkingToMessagesBody(body, route.thinkingEffort);
    normalizeThinkingEffortFields(body);
    applyRouteMaxOutputTokens(body, route.maxOutputTokens);
  }

  const afterCch = applyProxyCchToAnthropicMessagesBody(body, {
    ...(isProxyCchAuditEnabled()
      ? {
          onAudit: (phase, audit) => {
            if (audit.hitCount > 0 || phase === "sdk") {
              process.stderr.write(
                `[eco-bridge] proxy-cch-audit phase=${phase} role=${route.role} hits=${audit.hitCount} uniqueCch=${audit.uniqueCchValues.join(",") || "(none)"}\n`,
              );
            }
          },
        }
      : {}),
  });
  if (afterCch !== body) {
    for (const key of Object.keys(body)) {
      delete body[key];
    }
    Object.assign(body, afterCch);
  }

  if (countTokens) {
    try {
      const override = resolveCountTokensOverride(
        body,
        route.role,
        binding.callbacks.resolveCountTokensInput,
      );
      const tokenCount =
        override !== undefined
          ? {
              tokens: override,
              precision: "heuristic" as const,
              source: "eco:resolveCountTokensInput_override",
            }
          : await countProviderInputTokens({
              mode: normalizeProviderTokenCountMode(route.provider.tokenCountMode),
              provider: route.provider,
              apiCompat: resolveUpstreamApiCompat(route.apiCompat, route.provider.apiCompat),
              modelId: route.modelId,
              ...(fresh ? { gatewayProvider: fresh.gatewayProvider } : {}),
              anthropicBody: body,
              ...(input.signal ? { signal: input.signal } : {}),
              ...(input.requestUrl ? { requestUrl: input.requestUrl } : {}),
              ...(input.headers ? { clientHeaders: input.headers } : {}),
            });
      return {
        kind: "response",
        response: Response.json({ input_tokens: tokenCount.tokens }),
      };
    } catch (error) {
      if (isInputTokenCountUpstreamError(error) || isInputTokenCountTransportError(error)) {
        return { kind: "response", response: inputTokenCountUpstreamErrorResponse(error) };
      }
      throw error;
    } finally {
      releaseLease();
    }
  }

  let logicalRequestId: string | undefined;
  if (binding.callbacks.onMessagesRequest) {
    const result = binding.callbacks.onMessagesRequest({
      role: route.role,
      modelId: route.modelId,
      ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
      ...(!owner && input.headers ? { requestHeaders: input.headers } : {}),
      ...(owner && { managedOwner: owner }),
    });
    logicalRequestId = readClaudeBridgeMessagesRequestLogicalId(result);
  }

  try {
    assertApiCompatCompatibleWithProviderPath({
      apiCompat: resolveUpstreamApiCompat(route.apiCompat, route.provider.apiCompat),
      providerRequestPath: route.provider.requestPath,
      providerId: route.provider.id,
      providerName: route.provider.name,
    });
  } catch (error) {
    if (error instanceof IncompatibleApiCompatError) {
      releaseLease();
      return {
        kind: "response",
        response: Response.json(
          {
            type: "error",
            error: {
              type: "invalid_request_error",
              message: error.message,
            },
          },
          { status: error.status },
        ),
      };
    }
    throw error;
  }

  const upstreamKind = mapApiCompatToUpstreamKind(
    resolveUpstreamApiCompat(route.apiCompat, route.provider.apiCompat) as
      | "anthropic"
      | "openai_responses"
      | "openai_chat_completions",
  ) as UpstreamKind;

  body.model = route.modelId;
  if (compact) {
    logicalRequestId ??= `compact_${randomUUID()}`;
    binding.compactionLogicalRequestIds.add(logicalRequestId);
  }
  if (owner || fresh || route.candidateModelId) logicalRequestId ??= "request_" + randomUUID();
  if (logicalRequestId) {
    binding.requestRoutes.set(logicalRequestId, route);
    if (owner) binding.managedRequestOwners.set(logicalRequestId, owner);
  }
  const compactRequestId = compact ? logicalRequestId : undefined;
  return {
    kind: "forward",
    resolution: {
      providerId: route.provider.id,
      upstreamModelId: route.modelId,
      upstreamKind,
    },
    clientModel: input.requestedModel?.trim() || route.aliasModelId,
    role: route.role,
    ...(route.accountId ? { accountId: route.accountId } : {}),
    bridgeBindingId: binding.bindingId,
    ...(binding.threadId ? { threadId: binding.threadId } : {}),
    ...(binding.runAttemptId ? { runAttemptId: binding.runAttemptId } : {}),
    ...(logicalRequestId ? { logicalRequestId } : {}),
    ...(owner && fresh ? { managedGatewayProvider: fresh.gatewayProvider, managedCandidateId: fresh.candidate.id } : {}),
    releaseLease: () => {
      if (compactRequestId) binding.compactionLogicalRequestIds.delete(compactRequestId);
      releaseLease();
    },
    entry: {
      role: route.role,
      providerId: route.provider.id,
      providerApiKey: route.provider.apiKey,
      providerBaseUrl: route.provider.baseUrl,
      providerName: route.provider.name,
      modelId: route.modelId,
      ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
      aliasModelId: route.aliasModelId,
      apiCompat: route.apiCompat,
      bindingId: binding.bindingId,
      ...(route.thinkingEffort ? { thinkingEffort: route.thinkingEffort } : {}),
      ...(route.serviceTier ? { serviceTier: route.serviceTier } : {}),
      ...(route.maxOutputTokens !== undefined ? { maxOutputTokens: route.maxOutputTokens } : {}),
    },
  };
}

/**
 * Map gateway messages usage back to the owning Claude binding.
 * Prefer explicit bridgeBindingId; never guess via a global active session.
 * When logicalRequestId is provided with a stamp resolver, request-time agentId
 * is preferred over role-only billing stamp registry inference.
 */
export async function emitClaudeGatewayUsageIfSession(input: {
  providerId: string;
  requestedModel: string;
  upstreamModelId: string;
  responseReportedModelId?: string;
  usage: ParsedUsage;
  requestId?: string;
  bridgeBindingId?: string;
  logicalRequestId?: string;
  ttftMs?: number;
  generationMs?: number;
  firstHeadersMs?: number;
  firstTokenMs?: number;
  stampedAgentId?: string;
  stampedBillingRole?: RuntimeAgentRole;
  stampedParentToolUseId?: string;
}): Promise<boolean> {
  const binding = input.bridgeBindingId
    ? globalClaudeBridgeBindingRegistry.getByBindingId(input.bridgeBindingId)
    : undefined;
  if (!binding?.callbacks.onUsage) {
    return false;
  }
  // Closing bindings still accept late usage until removed from the registry.
  const routes = binding.routes as AnthropicProxyResolvedRoute[];
  const snapshot = input.logicalRequestId ? binding.requestRoutes.get(input.logicalRequestId) : undefined;
  if (snapshot && (snapshot.provider.id !== input.providerId || snapshot.modelId !== input.upstreamModelId))
    return false;
  if (input.requestedModel.startsWith("cand-") && !snapshot) return false;
  const admitted = input.logicalRequestId ? binding.managedRequestOwners.get(input.logicalRequestId) : undefined;
  if (binding.managedClaude && (!snapshot || !admitted ||
      (snapshot.aliasModelId !== input.requestedModel &&
        stripExtendedContextModelSuffix(snapshot.aliasModelId) !== input.requestedModel))) return false;
  const route = snapshot ?? resolveClaudeSessionUsageRoute(routes, input);
  if (!route) {
    return false;
  }
  const work = Promise.resolve(
    binding.callbacks.onUsage({
      role: route.role,
      providerId: route.provider.id,
      providerName: route.provider.name,
      providerBaseUrl: route.provider.baseUrl,
      modelId: route.modelId,
      ...(input.responseReportedModelId && { responseReportedModelId: input.responseReportedModelId }),
      ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
      apiCompat: route.apiCompat,
      aliasModelId: route.aliasModelId,
      requestedModel: input.requestedModel,
      ...(input.requestId ? { requestId: input.requestId } : {}),
      ...(input.logicalRequestId?.trim() ? { logicalRequestId: input.logicalRequestId.trim() } : {}),
      ...(input.ttftMs !== undefined && { ttftMs: input.ttftMs }),
      ...(input.generationMs !== undefined && { generationMs: input.generationMs }),
      ...(input.firstHeadersMs !== undefined && { firstHeadersMs: input.firstHeadersMs }),
      ...(input.firstTokenMs !== undefined && { firstTokenMs: input.firstTokenMs }),
      ...(binding.runAttemptId ? { stampedRunAttemptId: binding.runAttemptId } : {}),
      ...(admitted ? {
        managedProviderUsage: true as const,
        managedBillingRoutes: binding.routes.map(configured => configured.role === route.role ? route : configured),
        ...(route.candidateModelId && { candidateModelId: route.candidateModelId }),
        ...(route.endpointFingerprint && { endpointFingerprint: route.endpointFingerprint }),
        ...(admitted.agentId && { stampedAgentId: admitted.agentId }),
        ...(admitted.parentToolUseId && { stampedParentToolUseId: admitted.parentToolUseId }),
        stampedBillingRole: route.role,
      } : {
        ...(input.stampedAgentId?.trim() ? { stampedAgentId: input.stampedAgentId.trim() } : {}),
        ...(input.stampedBillingRole ? { stampedBillingRole: input.stampedBillingRole } : {}),
        ...(input.stampedParentToolUseId?.trim() ? { stampedParentToolUseId: input.stampedParentToolUseId.trim() } : {}),
      }),
      usage: input.usage,
    }),
  );
  globalClaudeBridgeBindingRegistry.trackSettle(binding, work);
  await work;
  return true;
}

function managedClaudeError(code: string, message: string, status: number): Response {
  return Response.json({ type: "error", error: { type: "invalid_request_error", code, message } }, { status });
}

/** Prefer exact alias / model match within the event provider; never cross-providers. */
export function resolveClaudeSessionUsageRoute(
  routes: readonly AnthropicProxyResolvedRoute[],
  input: {
    providerId: string;
    requestedModel: string;
    upstreamModelId: string;
  },
): AnthropicProxyResolvedRoute | undefined {
  const requested = input.requestedModel.trim();
  const upstream = input.upstreamModelId.trim();
  const providerId = input.providerId.trim();
  if (!providerId) {
    return undefined;
  }

  const providerMatches = routes.filter((entry) => entry.provider.id === providerId);
  if (providerMatches.length === 0) {
    return undefined;
  }

  if (requested) {
    const byAlias = resolveProxyRoute(providerMatches, requested);
    if (byAlias) {
      return byAlias;
    }
  }

  const exactModel = providerMatches.find(
    (entry) =>
      entry.modelId === upstream ||
      entry.modelId === requested ||
      entry.aliasModelId === requested ||
      stripExtendedContextModelSuffix(entry.modelId) === stripExtendedContextModelSuffix(upstream) ||
      stripExtendedContextModelSuffix(entry.modelId) === stripExtendedContextModelSuffix(requested),
  );
  if (exactModel) {
    return exactModel;
  }

  // Single registered route for this provider → bind usage (multi-model session must exact-match).
  if (providerMatches.length === 1) {
    return providerMatches[0];
  }
  return undefined;
}

export function createModelAlias(role: RuntimeAgentRole, providerId: string, modelId: string): string {
  const digest = createHash("sha256").update(`${role}:${providerId}:${modelId}`).digest("hex").slice(0, 12);
  return `eco-${role}-${digest}`;
}

export const EXTENDED_CONTEXT_MODEL_SUFFIX = "[1m]";
const EXTENDED_CONTEXT_THRESHOLD_TOKENS = 1_000_000;
const MAX_PENDING_IMAGES = 8;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export function stripExtendedContextModelSuffix(modelId: string): string {
  const trimmed = modelId.trim();
  if (trimmed.endsWith(EXTENDED_CONTEXT_MODEL_SUFFIX)) {
    return trimmed.slice(0, -EXTENDED_CONTEXT_MODEL_SUFFIX.length);
  }
  return trimmed;
}

export function supportsExtendedContextModelSuffix(contextTokens?: number): boolean {
  return contextTokens !== undefined && contextTokens >= EXTENDED_CONTEXT_THRESHOLD_TOKENS;
}

export function toSdkModelAlias(baseAlias: string, contextTokens?: number): string {
  if (!supportsExtendedContextModelSuffix(contextTokens)) {
    return baseAlias;
  }
  if (baseAlias.endsWith(EXTENDED_CONTEXT_MODEL_SUFFIX)) {
    return baseAlias;
  }
  return `${baseAlias}${EXTENDED_CONTEXT_MODEL_SUFFIX}`;
}

export function canonicalModelFamilyIds(modelId: string): readonly string[] {
  const match = modelId.match(/^(?<family>.+)-(?:mini|nano|turbo|fast|lite|small|large|medium|preview)$/i);
  const family = match?.groups?.family?.trim();
  return family ? [family] : [];
}

const SHARED_UPSTREAM_MODEL_ROLE_PRIORITY: readonly AgentRole[] = [
  "explore",
  "coder",
  "tester",
  "architect",
  "reviewer",
  "main",
];

function pickSharedUpstreamModelRoute(
  routes: readonly AnthropicProxyResolvedRoute[],
): AnthropicProxyResolvedRoute | undefined {
  if (routes.length === 0) {
    return undefined;
  }
  const uniqueModelIds = new Set(routes.map((route) => route.modelId));
  if (uniqueModelIds.size !== 1) {
    return undefined;
  }
  for (const role of SHARED_UPSTREAM_MODEL_ROLE_PRIORITY) {
    const match = routes.find((route) => route.role === role);
    if (match) {
      return match;
    }
  }
  return routes[0];
}

export function resolveProxyRoute(
  routes: readonly AnthropicProxyResolvedRoute[],
  requestedModel: string | undefined,
): AnthropicProxyResolvedRoute | undefined {
  if (!requestedModel) return undefined;

  const normalizedRequest = stripExtendedContextModelSuffix(requestedModel);
  const byAlias = routes.find(
    (route) =>
      route.aliasModelId === requestedModel ||
      stripExtendedContextModelSuffix(route.aliasModelId) === normalizedRequest,
  );
  if (byAlias) return byAlias;

  const byModelId = routes.filter(
    (route) => route.modelId === requestedModel || route.modelId === normalizedRequest,
  );
  if (byModelId.length === 1) return byModelId[0];
  if (byModelId.length > 1) {
    return pickSharedUpstreamModelRoute(byModelId);
  }

  const familyMatches = routes.filter((route) =>
    canonicalModelFamilyIds(route.modelId).some(
      (family) => family === requestedModel || family === normalizedRequest,
    ),
  );
  if (familyMatches.length === 1) return familyMatches[0];
  if (familyMatches.length > 1) {
    return pickSharedUpstreamModelRoute(familyMatches);
  }
  return undefined;
}

export async function listProviderModelsForProxy(
  provider: ProviderConfigSecret,
): Promise<UpstreamModelOption[]> {
  const result = await fetchUpstreamModelsFromCredentials(
    provider.baseUrl,
    provider.apiKey,
    provider.requestPath,
    { providerId: provider.id },
    provider.apiCompat,
  );
  if (!result.ok) {
    return [];
  }
  return dedupeUpstreamModels(result.models);
}

/**
 * Bridge resolve helper — credential-scoped; never falls back to a global active session.
 */
export function resolveClaudeBridgeRoute(
  model: string | undefined,
  headers: Headers,
):
  | {
      providerId: string;
      upstreamModelId: string;
      upstreamKind: UpstreamKind;
      entry: ClaudeMessagesRouteEntry;
    }
  | undefined {
  const credential = extractClaudeBridgeCredential(headers);
  const binding = globalClaudeBridgeBindingRegistry.getByCredential(credential);
  if (binding?.state !== "active" || binding.managedClaude) {
    return undefined;
  }
  const route = resolveProxyRoute(binding.routes as AnthropicProxyResolvedRoute[], model);
  if (!route) {
    return undefined;
  }
  const resolvedApiCompat = resolveUpstreamApiCompat(route.apiCompat, route.provider.apiCompat);
  assertApiCompatCompatibleWithProviderPath({
    apiCompat: resolvedApiCompat,
    providerRequestPath: route.provider.requestPath,
    providerId: route.provider.id,
    providerName: route.provider.name,
  });
  const upstreamKind = mapApiCompatToUpstreamKind(
    resolvedApiCompat as "anthropic" | "openai_responses" | "openai_chat_completions",
  ) as UpstreamKind;
  return {
    providerId: route.provider.id,
    upstreamModelId: route.modelId,
    upstreamKind,
    entry: {
      role: route.role,
      providerId: route.provider.id,
      providerApiKey: route.provider.apiKey,
      providerBaseUrl: route.provider.baseUrl,
      providerName: route.provider.name,
      modelId: route.modelId,
      ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
      aliasModelId: route.aliasModelId,
      apiCompat: route.apiCompat,
      bindingId: binding.bindingId,
      ...(route.thinkingEffort ? { thinkingEffort: route.thinkingEffort } : {}),
      ...(route.serviceTier ? { serviceTier: route.serviceTier } : {}),
      ...(route.maxOutputTokens !== undefined ? { maxOutputTokens: route.maxOutputTokens } : {}),
    },
  };
}

function resolveCountTokensOverride(
  body: Record<string, unknown>,
  role: RuntimeAgentRole,
  resolve?: ClaudeBridgeBinding["callbacks"]["resolveCountTokensInput"],
): number | undefined {
  const fromHook = resolve?.({ role, body });
  if (fromHook === undefined) {
    return undefined;
  }
  if (typeof fromHook !== "number" || !Number.isFinite(fromHook) || fromHook < 0) {
    throw new Error("resolveCountTokensInput 返回了无效 token 数。");
  }
  return Math.trunc(fromHook);
}

function normalizePendingImages(
  images: readonly PromptImageAttachment[] | undefined,
): PromptImageAttachment[] {
  if (!images?.length) {
    return [];
  }
  const normalized: PromptImageAttachment[] = [];
  for (const image of images.slice(0, MAX_PENDING_IMAGES)) {
    const data = image.data?.trim();
    if (!data || !image.mediaType) {
      continue;
    }
    const byteLength = Buffer.byteLength(data, "base64");
    if (byteLength > MAX_IMAGE_BYTES) {
      continue;
    }
    normalized.push({ mediaType: image.mediaType, data });
  }
  return normalized;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function refreshCandidateBindingRoute(
  route: AnthropicProxyResolvedRoute,
  fresh?: CandidateModelRequestRoute,
): AnthropicProxyResolvedRoute {
  if (!fresh) return route;
  if (
    (route.candidateModelId
      ? route.candidateModelId !== fresh.candidate.id
      : route.modelId !== fresh.candidate.modelId) ||
    route.provider.id !== fresh.provider.id
  ) {
    throw new Error(`候选模型 ${fresh.candidate.id} 不属于当前请求绑定。`);
  }
  return {
    ...route,
    provider: fresh.provider,
    modelId: fresh.candidate.modelId,
    apiCompat: fresh.provider.apiCompat,
    ...(fresh.candidate.manualSpec?.supportsImageInput !== undefined
      ? { supportsImageInput: fresh.candidate.manualSpec.supportsImageInput }
      : {}),
  };
}

function resolveRequestBindingRoute(
  binding: ClaudeBridgeBinding,
  routes: readonly AnthropicProxyResolvedRoute[],
  requestedModel: string | undefined,
  headers?: Headers,
): AnthropicProxyResolvedRoute | undefined {
  const candidates = routes.filter(
    (route) =>
      stripExtendedContextModelSuffix(route.aliasModelId) ===
      stripExtendedContextModelSuffix(requestedModel ?? ""),
  );
  if (candidates.length < 2) return resolveProxyRoute(routes, requestedModel);
  const role =
    headers?.get("x-eco-route-role")?.trim() ||
    (headers ? binding.callbacks.resolveRequestRole?.(headers) : undefined);
  if (role) {
    const match = candidates.find((route) => route.role === role);
    if (!match) throw new Error(`模型 ${requestedModel} 没有角色 ${role} 的请求绑定。`);
    return match;
  }
  if (!headers?.get("x-claude-code-agent-id")) {
    const main = candidates.find((route) => route.role === "main");
    if (main) return main;
  }
  throw new Error(`模型 ${requestedModel} 被多个角色使用，请求缺少可解析的角色标识。`);
}
