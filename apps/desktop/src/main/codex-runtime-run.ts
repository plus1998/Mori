import { createHash } from "node:crypto";
import { codexProjectTurnAuthority } from "./codex-project-subagents";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ResolvedModelRoute } from "@eco/model-router";
import { readCodexRolloutTurnTiming } from "@eco/runtime/codex-rollout-timing";
import type { CodexAppServerDriverOptions } from "@eco/runtime/codex-app-server-driver";
import {
  applyCodexExecutionConfirmation,
  assertCodexRoleProvidersAvailable,
  buildCodexConfigToml,
  buildCodexGatewayModelAlias,
  buildCodexMainAgentOrchestrationAppend,
  buildCodexModelProviderSlug,
  buildCodexSubagentFollowupPrompt,
  type CodexAccountModelContext,
  type CodexAppServerClient,
  CodexAppServerDriver,
  type CodexCatalogManualCapabilities,
  type CodexContextSnapshotResolution,
  CodexEventAdapter,
  type CodexExecutionConfirmationMode,
  CodexForkNotAvailable,
  type CodexGatewayCatalogRoute,
  type CodexMcpServerForConfigSync,
  CodexResumeNotAvailable,
  type CodexSessionMode,
  type CodexThreadAttribution,
  type CodexThreadConfigOverrides,
  type CodexThreadResumeResult,
  type CodexThreadStatusKind,
  type CodexToolPolicy,
  CodexTurnRouteRegistry,
  type CodexTurnTokenUsageBreakdown,
  type CodexTurnTokenUsageSnapshot,
  type CodexWebSearchMode,
  clearCodexSpawnPayloadQueueSync,
  collectCodexGatewayCatalogRoutes,
  DEFAULT_CODEX_TOOL_POLICY,
  dequeueCodexSpawnPayloadMatchingSync,
  type EcoAgentRuntimeConfig,
  type EcoProviderForCodexConfig,
  ensureCodexSkillsExtraRoots,
  forkCodexThread,
  listCodexModelCatalog,
  listCodexSkills,
  mergeMainAgentAppendParts,
  normalizeCodexToolPolicy,
  parseCodexGatewayModelAlias,
  readCodexThreadStatus,
  readCodexThreadStatusSnapshot,
  recordAppliedCodexThreadConfig,
  requireCodexAccountContextWindow,
  requireCodexSubagentThreadId,
  resolveCodexHomeDir,
  resolveEcoModelCatalogPath,
  writeEcoCodexModelCatalog,
  type EcoCodexModelCatalogDocument,
  resumeCodexThread,
  prepareLoadedCodexThreadForConfigReload,
  syncCodexConfigFromEcoProviders,
  syncEcoCodexModelCatalog,
  syncOrchestrationAgentsToCodexRoles,
  withCodexMcpServerDefinitions,
  withCodexNativeImageView,
  withCodexRemoteCompaction,
  withCodexSkillConfig,
} from "@eco/runtime";
import { isChatApiCompat, resolveUpstreamApiCompat } from "../shared/api-compat";
import { resolveCodexSkillExtraRoots } from "./codex-skills-config";
import type { SkillsEnabledSettings } from "../shared/composer-skills-settings";
import type { CodexModelCatalogEntryView } from "../shared/models";
import type { ThreadRunEventInput } from "../shared/thread-run-events";
import type { RuntimeRoute } from "./billing-resolver";
import {
  type CodexApprovalBridge,
  type CodexApprovalBridgeDeps,
  createCodexApprovalBridge,
} from "./codex-approval-bridge";
import {
  assertCodexSubagentCompactionCompatible,
  createCodexRemoteCompactionResolver,
  fingerprintCodexProviderConfig,
} from "./codex-model-capability-config";
import { CodexModelCatalogService } from "./codex-model-catalog";
import {
  CodexRuntimeLifecycle,
  ensureCodexAccountRuntimeLifecycle,
  ensureCodexProviderRuntimeLifecycle,
  ensureGlobalCodexRuntimeLifecycle,
  getCodexRuntimeClientForThread,
  getCodexRuntimeClients,
  getOwnedCodexRuntimeClientForThread,
  getGlobalCodexRuntimeLifecycle,
  handoffCodexRuntimeThread,
  recordCodexRuntimeThreadOwner,
  registerCodexRuntimeProcessExitObserver,
  replaceGlobalCodexRuntimeLifecycle,
  retainCodexRuntimeClient,
} from "./codex-runtime-lifecycle";
import {
  CODEX_SKILLS_CONFIG_RELOAD_BLOCKED_MESSAGE,
  shouldBlockCodexSkillsConfigReload,
  skillsEnabledSettingsChanged,
} from "./codex-skills-config-reload";
import type { CodexThreadMap } from "./codex-thread-map";
import { resolveCodexThreadAttribution } from "./codex-thread-map";
import { normalizeCodexThreadRunEventForProjection } from "./codex-thread-run-event-normalizer";
import { ensureGlobalEcoGateway } from "./eco-gateway-lifecycle";
import {
  CODEX_PROJECT_GATEWAY_HEADER, codexProjectGatewayRoutes, type CodexProjectGatewayBinding,
} from "./codex-project-gateway-routes";
import { assertEcoHttpMcpServersReachable } from "./mcp-streamable-http";
import { resolveOrchestrationGuardrails } from "./orchestration-run-budget";
import {
  probeCliVersionExecutable,
  readCliVersionOutputAsync,
  readElectronResourcesPath,
  resolvePackagedCodexExecutableCandidate,
} from "./packaged-runtime-executables";
import type { RequestAttemptResult } from "./request-retry";
import { forwardCodexSessionTitle } from "./codex-session-title";
import { isCodexTitleNotification } from "./codex-title-generation";
import { buildDriverRoutesFromRuntime, type RuntimeConfigResolution } from "./thread-runtime-routes";
import { appendUpstreamLogLine } from "./upstream-log";

export type ThreadRuntimeProxyResult = RequestAttemptResult & Record<string, unknown>;

export interface CodexRuntimeAttempt {
  routes: ResolvedModelRoute[];
  /** Scoped traffic must record its hook grant before permitting native spawn. */
  recordProjectGatewaySpawn?: ReturnType<typeof codexProjectGatewayRoutes.begin>["recordAuthorizedSpawn"];
  /** ThreadRuntimeConfig planner modelId (upstream), for logging / diagnostics. */
  plannerRoute?: { modelId: string };
}

export interface RunThreadRequestWithRuntimeProxyInput {
  threadId: string;
  /** Locally validated, exact roles for this turn, not an HTTP or model guess. */
  authorizedProjectRoles?: readonly string[];
  /** Exact ChatGPT Login account selected for this conversation. */
  resolveAccountId?: () => string | undefined;
  attachments?: unknown;
  signal?: AbortSignal;
  resolveRuntimeConfig: () => RuntimeConfigResolution;
  resolveAgentRegistry?: () => EcoAgentRuntimeConfig | undefined;
  /** Thread-scoped integration instructions appended to Codex developerInstructions. */
  resolveSystemPromptAppend?: () => string | undefined;
  /** Composer execution-confirmation setting mapped onto Codex approvalPolicy. */
  resolveExecutionConfirmationMode?: () => CodexExecutionConfirmationMode;
  /** Codex subagents remain disabled until their product lifecycle is complete. */
  enableSubagents?: boolean;
  /** Thread-level subagent toggles (explore/coder/…). */
  resolveSubagentAvailability?: () => Partial<Record<string, boolean>> | undefined;
  /**
   * MCP servers visible to the current thread. Codex receives the full
   * definitions through `thread/start` / `thread/resume` config, never through
   * the process-global config.toml.
   */
  resolveMcpServers?: () =>
    | readonly CodexMcpServerForConfigSync[]
    | Promise<readonly CodexMcpServerForConfigSync[]>;
  /** Composer-selected MCP names, intersected with each actor's orchestration assignment. */
  resolveEnabledMcpServerKeys?: () => readonly string[] | Promise<readonly string[]>;
  /** Exact per-thread Skill path visibility. */
  resolveSkillConfig?: () => readonly { path: string; enabled: boolean }[];
  /** CWD used to discover and explicitly disable Codex's built-in imagegen Skill. */
  skillDiscoveryCwd?: string;
  /** Disable native search on roles + thread config when search is off or Eco Integrated is selected. */
  resolveWebSearchOverride?: () => CodexWebSearchMode | undefined;
  /** Wait for thread-selected MCP servers to leave `starting` before the turn. */
  ensureMcpReady?: () => Promise<void>;
  /** Runs after the exact thread config is bound, before the driver starts the turn. */
  onPrepared?: (prepared: PreparedCodexRuntime) => void | Promise<void>;
  /** Reports active Codex turns that temporarily prevent an app-server config reload. */
  onConfigReloadWait?: (input: {
    reason: CodexRuntimeRestartReason;
    activeThreadIds: readonly string[];
  }) => void;
  recordRouteFingerprint: (threadId: string, routes: readonly RuntimeRoute[]) => void;
  startRuntimeProxy?: unknown;
  onProxyReady?: (attempt: CodexRuntimeAttempt) => void | Promise<void>;
  run: (attempt: CodexRuntimeAttempt) => Promise<ThreadRuntimeProxyResult>;
}

export interface EcoProviderForCodexCatalog extends EcoProviderForCodexConfig {
  defaultModel?: string;
  models?: readonly {
    candidateModelId?: string;
    modelId: string;
    displayName?: string;
    apiCompat?: EcoProviderForCodexConfig["apiCompat"];
    manualSpec?: CodexCatalogManualCapabilities;
  }[];
}

export interface CodexRuntimeRunDeps {
  isProjectSubagentThread?: (ecoThreadId: string) => boolean;
  buildProjectGatewayBinding?: (ecoThreadId: string, routes: readonly RuntimeRoute[], authorizedRoles?: readonly string[]) =>
    CodexProjectGatewayBinding | undefined;
  projectSubagentFileScope?: (ecoThreadId: string) => Pick<
    Parameters<typeof syncOrchestrationAgentsToCodexRoles>[0], "sessionRoleOwnerId" | "disabledRoleFeatures" | "nativeRoleReasoningEfforts"
  > | undefined;
  beginProjectRosterUse?: (ecoThreadId: string, client: CodexAppServerClient, nativeId?: string) => (id: string) => void;
  resolveCandidateModel?: import("@eco/runtime").CodexEventAdapterOptions["resolveCandidateModel"];
  onImageGenerationResult?: (input: {
    codexThreadId: string;
    turnId?: string;
    itemId: string;
    item: Record<string, unknown>;
  }) => void | Promise<void>;
  ecoDataDir: string;
  /** Refresh managed ChatGPT credentials before a native OpenAI turn. */
  listAccountUltrafastModels?: (accountId: string) => Promise<string[]>;
  ensureAccountReady?: (accountId?: string) => Promise<void>;
  onAccountRateLimitsUpdated?: (accountId: string, chatgptAccountId: string, params: unknown) => void;
  listProviders: () => readonly EcoProviderForCodexCatalog[];
  getGlobalContextWindowLimit?: () => number;
  listAccountModels?: () => Promise<readonly CodexAccountModelContext[]>;
  /** Eco personalization rules for thread developerInstructions. */
  getGlobalUserRules?: () => string | undefined;
  /**
   * Enrich catalog routes with resolved context windows (models.dev / manual) so
   * Codex aliases do not fall back to the unknown-model 128k default.
   */
  enrichCatalogRoutes?: (routes: readonly CodexGatewayCatalogRoute[]) => Promise<CodexGatewayCatalogRoute[]>;
  /** Secret-free settings-level catalog expansion sources beyond provider defaults. */
  listCatalogOrchestrationAgents?: () => readonly CodexGatewayCatalogRoute[];
  /** Persisted thread snapshots retained so historical sessions can always resume. */
  listCatalogThreadRoutes?: () => readonly CodexGatewayCatalogRoute[];
  /** Every enabled MCP server is a process-global pool; thread config controls visibility. */
  listGlobalMcpServers?: () =>
    | readonly CodexMcpServerForConfigSync[]
    | Promise<readonly CodexMcpServerForConfigSync[]>;
  threadMap: CodexThreadMap;
  resolveRunAttemptId?: (ecoThreadId: string) => string | undefined;
  /** Durable turn ownership takes precedence over the currently active attempt. */
  resolvePersistedRunAttemptId?: (ecoThreadId: string, requestId: string) => string | undefined;
  resolveTurnContextIdentity?: import("@eco/runtime").CodexEventAdapterOptions["resolveTurnContextIdentity"];
  appendConversationRuntimeEvent: (event: ThreadRunEventInput) => void;
  /**
   * Emit feed projection. Pass `{ streaming: true }` for delta events so the
   * scheduler throttles streaming projections instead of debouncing away all
   * intermediate updates while deltas keep arriving.
   */
  scheduleThreadRunProjectionUpdated: (threadId: string, options?: { streaming?: boolean }) => void;
  /**
   * Bind a Codex user item by its follow-up client id when present; otherwise
   * bind the pending local prompt. A true result suppresses the duplicate echo.
   */
  bindLatestUserPromptToCodexItem?: (
    threadId: string,
    itemId: string,
    turnId: string | undefined,
    clientUserMessageId: string | undefined,
    observedAt: string,
  ) => boolean;
  /** Local prune after a successful app-server `thread/fork` rewind. */
  pruneThreadAfterCodexFork?: (ecoThreadId: string, itemId: string) => void;
  /** @deprecated Use pruneThreadAfterCodexFork. */
  pruneThreadAfterCodexRollback?: (ecoThreadId: string, itemId: string) => void;
  /** Archive a remote fork when local prune/mapping cannot be committed. */
  archiveCodexThread?: (codexThreadId: string) => Promise<void>;
  /** Map Eco's persisted user-message UUID to its zero-based Codex turn ordinal. */
  resolveCodexForkTurnIndex?: (ecoThreadId: string, itemId: string) => number | undefined;
  /** @deprecated Use resolveCodexForkTurnIndex. */
  resolveCodexRollbackTurnIndex?: (ecoThreadId: string, itemId: string) => number | undefined;
  /** @deprecated Prefer built-in `threadMap` attribution via `resolveCodexThreadAttribution`. */
  resolveCodexThreadAttribution?: (codexThreadId: string) => CodexThreadAttribution | undefined;
  /** Runs only after a child attribution record has been persisted successfully. */
  onCodexThreadAttributionRecorded?: (codexThreadId: string) => void;
  /** Runs only after the root Eco -> Codex thread mapping has been persisted successfully. */
  onCodexThreadMapped?: (codexThreadId: string) => void;
  onCodexNativeTurnEnded?: (rootNativeThreadId: string) => void;
  onCodexNativeTurnStarted?: (ecoThreadId: string) => void;
  /** Only the mapped root can supply the user-facing session title. */
  onCodexThreadName?: (ecoThreadId: string, name: string) => void;
  onCodexContextUpdated?: (resolution: CodexContextSnapshotResolution) => void;
  accountUsageObserver?: Pick<
    ConstructorParameters<typeof CodexEventAdapter>[0],
    "onTurnStarted" | "onAccountTokenUsage" | "onTurnFinished" | "onThreadRouteCleanup"
  >;
  /**
   * Cumulative turn usage on each native usage notification and again at terminal
   * completion. The host persists checkpoints and bills only unseen deltas.
   */
  onCodexTurnTokenUsage?: (input: {
    threadId: string;
    codexThreadId: string;
    turnId: string;
    appServerTokenUsage: CodexTurnTokenUsageBreakdown;
    appServerTokenUsageRequests?: CodexTurnTokenUsageBreakdown[];
    appServerTokenUsageSnapshot?: CodexTurnTokenUsageSnapshot;
    /** Codex-native timing read from the thread's rollout JSONL. */
    ttftMs?: number;
    generationMs?: number;
    modelId?: string;
    providerId?: string;
    runAttemptId?: string;
  }) => void;
  onCodexTurnPlanUpdated?: NonNullable<
    ConstructorParameters<typeof CodexEventAdapter>[0]["onTurnPlanUpdated"]
  >;
  onCodexPlanReady?: NonNullable<ConstructorParameters<typeof CodexEventAdapter>[0]["onPlanReady"]>;
  /** Codex 0.160 `agentMessage` items carrying `delivery: "async"` + questions. */
  onCodexAsyncQuestions?: NonNullable<ConstructorParameters<typeof CodexEventAdapter>[0]["onAsyncQuestions"]>;
  onStderr?: (message: string) => void;
}

export interface PrepareCodexRuntimeInput {
  ecoThreadId?: string;
  /** Private per-session Bridge marker, applied only at thread scope. */
  projectGatewayToken?: string;
  accountId?: string;
  /** Reserve the selected generation until the request has created and disposed its driver. */
  reserveRuntime?: boolean;
  signal?: AbortSignal;
  onConfigReloadWait?: RunThreadRequestWithRuntimeProxyInput["onConfigReloadWait"];
  agentRegistry?: EcoAgentRuntimeConfig | undefined;
  systemPromptAppend?: string;
  executionConfirmationMode?: CodexExecutionConfirmationMode;
  enableSubagents?: boolean;
  /** Thread-level subagent toggles (explore/coder/…). */
  subagentAvailability?: Partial<Record<string, boolean>>;
  /** Provider ids required by the current thread routes; incomplete providers fail with a Settings hint. */
  requiredProviderIds?: readonly string[];
  /** Main thread's selected provider (the built-in `openai` route retains native image viewing). */
  mainProviderId?: string;
  mainModelId?: string;
  mainServiceTier?: "default" | "fast" | "ultrafast";
  mainCandidateModelId?: string;
  mainApiCompat?: EcoProviderForCodexConfig["apiCompat"];
  mainSupportsImageInput?: boolean;
  /**
   * MCP servers visible to this thread. Definitions are passed to Codex through
   * the thread config; they are not written to the process-global config.toml.
   */
  mcpServers?: readonly CodexMcpServerForConfigSync[];
  /**
   * Stable process-global MCP servers written to `config.toml` `[mcp_servers.*]`.
   * Defaults to `listGlobalMcpServers`. Thread-specific Hub descriptors must not
   * be passed here.
   */
  globalMcpServers?: readonly CodexMcpServerForConfigSync[];
  /** Composer-selected MCP names for this thread. Omitted means all supplied servers. */
  threadEnabledMcpServerNames?: readonly string[];
  skillConfig?: readonly { path: string; enabled: boolean }[];
  skillDiscoveryCwd?: string;
  /** Validate that these thread-selected routes exist in the already global catalog. */
  requiredCatalogRoutes?: readonly CodexGatewayCatalogRoute[];
  /**
   * Force Codex native `web_search` on synced role TOML files and the main thread config
   * (e.g. `"disabled"` when Eco Integrated Web Search MCP is armed). Role files are the
   * reliable path for subagents; `web_search` on thread/start config covers the main actor
   * (Codex defaults to disabled when omitted).
   */
  webSearchOverride?: CodexWebSearchMode;
  /** Refresh only global baseline state after a settings change; do not start a new client. */
  globalOnly?: boolean;
  /** Internal desired-baseline revision captured by the refresh coordinator. */
  globalRuntimeRevision?: number;
}

/** Exhaustive process-only restart reasons; thread settings must never enter this path. */
export type CodexRuntimeRestartReason = "model_catalog" | "launch_config";

export interface PreparedCodexRuntime {
  /** Wire settings for thread/fork, which otherwise uses the process-global defaults. */
  mainThreadModel?: { model: string; modelProvider: string };
  runtimeClient?: CodexAppServerClient;
  releaseRuntime?: () => void;
  orchestrationAppend?: string;
  orchestrationToolPolicy?: CodexToolPolicy;
  roleIds: readonly string[];
  roleToolPolicies: Readonly<Record<string, CodexToolPolicy>>;
  sessionOwnedRoleFiles?: boolean;
  projectGuard?: Awaited<ReturnType<typeof codexProjectTurnAuthority.prepare>>;
  threadConfig: CodexThreadConfigOverrides;
  roleThreadConfigs: Readonly<Record<string, CodexThreadConfigOverrides>>;
}

function beginPrivateRosterUse(prepared: PreparedCodexRuntime, ecoThreadId: string,
  client: CodexAppServerClient, nativeId?: string) {
  if (!prepared.sessionOwnedRoleFiles) return undefined;
  const begin = requireDeps().beginProjectRosterUse;
  if (!begin) throw new Error("Codex 无法记录本会话的角色配置归属；没有发送。");
  return begin(ecoThreadId, client, nativeId);
}

/** Prepared configs are scoped by Eco thread; concurrent orchestrations never share mutable state. */
const preparedRuntimeByThread = new Map<string, PreparedCodexRuntime>();
const controlPlaneAppliedConfigByClient = new WeakMap<object, Map<string, object>>();
/** Used only for Feed role labels when no thread attribution is available yet. */
let lastPreparedRoleIds: readonly string[] = [];
/** Serializes writes/reloads of the process-global CODEX_HOME config. */
let prepareRuntimeTail: Promise<void> = Promise.resolve();
/** Once installed, keep global hook support stable; each thread still enables/disables it explicitly. */
let globalMultiAgentSupportRequired = false;
let lastPreparedGlobalConfigFingerprint = "";
let globalRefreshPromise: Promise<void> | undefined;
/** Monotonic desired-baseline revision. A settings save never mutates the loaded baseline directly. */
let desiredGlobalRuntimeRevision = 0;
let loadedGlobalRuntimeRevision = -1;
let refreshPending = false;
let globalRefreshError: Error | undefined;
let globalRuntimeRefreshShuttingDown = false;
let globalRefreshIdleAbortController = new AbortController();
let loadedModelCatalogSlugs: readonly string[] = [];
let loadedGlobalMcpServerNames: readonly string[] = [];
let loadedGatewayProviderFingerprint = "";
let loadedAccountModelContexts = "";

export function bindPreparedCodexRuntimeToThread(ecoThreadId: string, prepared: PreparedCodexRuntime): void {
  const threadId = ecoThreadId.trim();
  if (!threadId) {
    throw new Error("Mori thread id is required when binding prepared Codex runtime config.");
  }
  preparedRuntimeByThread.set(threadId, prepared);
}

export function clearPreparedCodexRuntimeForThread(ecoThreadId: string): boolean {
  const threadId = ecoThreadId.trim();
  return threadId ? preparedRuntimeByThread.delete(threadId) : false;
}

export function isCodexThreadForkPrepared(ecoThreadId: string): boolean {
  return Boolean(preparedRuntimeByThread.get(ecoThreadId.trim())?.mainThreadModel);
}
/** Global MCP fingerprint most recently materialized in config.toml. */
let lastPreparedMcpFingerprint = "";
/** Global MCP fingerprint loaded by each live app-server client instance. */
let loadedMcpFingerprintByClient = new WeakMap<CodexAppServerClient, string>();
/** Formal Eco model catalog fingerprint currently loaded by the running app-server. */
let lastPreparedModelCatalogFingerprint = "";

const LOCAL_CODEX_CANDIDATES: readonly string[] = [];

let deps: CodexRuntimeRunDeps | undefined;
let eventAdapter: CodexEventAdapter | undefined;
let approvalBridge: CodexApprovalBridge | undefined;
let modelCatalogService: CodexModelCatalogService | undefined;
const turnRouteRegistry = new CodexTurnRouteRegistry();
registerCodexRuntimeProcessExitObserver(client => codexProjectGatewayRoutes.closeOwner(client));
/** Native Codex thread id → rollout JSONL path returned by thread/start/resume. */
const codexRolloutPathByThreadId = new Map<string, string>();

function rememberCodexRolloutPath(codexThreadId: string | undefined, rolloutPath: string | null | undefined): void {
  const threadId = codexThreadId?.trim();
  const file = rolloutPath?.trim();
  if (threadId && file) {
    codexRolloutPathByThreadId.set(threadId, file);
  }
}

export function configureCodexApprovalBridge(bridgeDeps: CodexApprovalBridgeDeps): void {
  approvalBridge = createCodexApprovalBridge(bridgeDeps);
}

export function getCodexApprovalBridge(): CodexApprovalBridge | undefined {
  return approvalBridge;
}

export function configureCodexRuntimeRun(config: CodexRuntimeRunDeps): void {
  deps = config;
  modelCatalogService = undefined;
  turnRouteRegistry.clearAll();
  codexRolloutPathByThreadId.clear();
  preparedRuntimeByThread.clear();
  lastPreparedRoleIds = [];
  lastPreparedMcpFingerprint = "";
  loadedMcpFingerprintByClient = new WeakMap();
  lastPreparedModelCatalogFingerprint = "";
  lastPreparedGlobalConfigFingerprint = "";
  desiredGlobalRuntimeRevision = 0;
  loadedGlobalRuntimeRevision = -1;
  refreshPending = false;
  globalRefreshError = undefined;
  globalRuntimeRefreshShuttingDown = false;
  globalRefreshIdleAbortController = new AbortController();
  loadedModelCatalogSlugs = [];
  loadedGlobalMcpServerNames = [];
  loadedGatewayProviderFingerprint = "";
  loadedAccountModelContexts = "";
  // Role declarations remain thread-scoped, but the shared runtime always needs
  // the stable multi-agent capability available before a thread enables it.
  globalMultiAgentSupportRequired = true;
  const resolveAttribution =
    config.resolveCodexThreadAttribution ??
    ((codexThreadId: string) => resolveCodexThreadAttribution(config.threadMap, codexThreadId));

  const codexHomeDir = resolveCodexHomeDir(config.ecoDataDir);
  // Clear crash leftovers once at process setup. Per-turn cleanup can erase a
  // concurrent thread's hook payload before its child attribution is recorded.
  clearCodexSpawnPayloadQueueSync(codexHomeDir);
  const resolveEcoThreadId = (codexThreadId: string): string => {
    const mapped = config.threadMap.getEcoThreadId(codexThreadId);
    if (mapped) {
      return mapped;
    }
    return resolveAttribution(codexThreadId)?.ecoThreadId ?? codexThreadId;
  };
  eventAdapter = new CodexEventAdapter({
    ...config.accountUsageObserver,
    resolveEcoThreadId,
    ...(config.resolveCandidateModel ? { resolveCandidateModel: config.resolveCandidateModel } : {}),
    ...(config.onImageGenerationResult ? { onImageGenerationResult: config.onImageGenerationResult } : {}),
    turnRouteRegistry,
    ...(config.resolveTurnContextIdentity && { resolveTurnContextIdentity: config.resolveTurnContextIdentity }),
    onThreadRolloutPath: ({ codexThreadId, rolloutPath }: { codexThreadId: string; rolloutPath: string }) => {
      rememberCodexRolloutPath(codexThreadId, rolloutPath);
    },
    onTurnTokenUsageUpdated: (route) => {
      if (!route.appServerTokenUsage) return;
      const rolloutPath = codexRolloutPathByThreadId.get(route.codexThreadId);
      const rolloutTiming = readCodexRolloutTurnTiming(rolloutPath, route.turnId);
      const threadId = resolveEcoThreadId(route.codexThreadId);
      const runAttemptId =
        config.resolvePersistedRunAttemptId?.(threadId, route.turnId) ??
        config.resolveRunAttemptId?.(threadId);
      config.onCodexTurnTokenUsage?.({
        threadId,
        codexThreadId: route.codexThreadId,
        turnId: route.turnId,
        modelId: route.upstreamModelId,
        providerId: route.providerId,
        ...(runAttemptId ? { runAttemptId } : {}),
        appServerTokenUsage: route.appServerTokenUsage,
        ...(rolloutTiming
          ? {
              ttftMs: rolloutTiming.timeToFirstTokenMs,
              generationMs: rolloutTiming.generationMs,
            }
          : {}),
        ...(route.appServerTokenUsageRequests && {
          appServerTokenUsageRequests: route.appServerTokenUsageRequests,
        }),
        ...(route.appServerTokenUsageSnapshot && {
          appServerTokenUsageSnapshot: route.appServerTokenUsageSnapshot,
        }),
      });
    },
    recordThreadRunEvent: (event) => {
      const projectionEvent = normalizeCodexThreadRunEventForProjection(event as ThreadRunEventInput);
      const itemId =
        typeof projectionEvent.metadata?.itemId === "string"
          ? projectionEvent.metadata.itemId.trim()
          : projectionEvent.streamKey?.trim();
      if (
        projectionEvent.role === "user" &&
        projectionEvent.scope === "main" &&
        projectionEvent.metadata?.itemType === "userMessage" &&
        itemId &&
        config.bindLatestUserPromptToCodexItem?.(
          projectionEvent.threadId,
          itemId,
          typeof projectionEvent.metadata?.turnId === "string" ? projectionEvent.metadata.turnId : undefined,
          typeof projectionEvent.metadata?.clientUserMessageId === "string"
            ? projectionEvent.metadata.clientUserMessageId
            : undefined,
          projectionEvent.observedAt,
        )
      ) {
        // Projection-only: local user prompt already carries the Codex item id / rewindTarget.
        config.scheduleThreadRunProjectionUpdated(projectionEvent.threadId, { streaming: false });
        return;
      }
      const boundEvent = bindCodexThreadRunEventAttempt(
        projectionEvent,
        config.resolveRunAttemptId?.(projectionEvent.threadId),
        config.resolvePersistedRunAttemptId,
      );
      config.appendConversationRuntimeEvent(boundEvent);
      // Pass the raw (un-normalized) event: projectionEvent renames
      // run.attempt.* to request.* and would bypass the terminal-turn gate.
      emitCodexTurnTokenUsage(config, event as ThreadRunEventInput);
      config.scheduleThreadRunProjectionUpdated(projectionEvent.threadId, {
        streaming: isCodexStreamingProjectionEvent(projectionEvent),
      });
    },
    resolveThreadAttribution: resolveAttribution,
    recordThreadAttribution: (codexThreadId, record, parentSpawnTurnId) => {
      config.threadMap.setThreadAttribution(codexThreadId, record);
      if (parentSpawnTurnId) codexProjectGatewayRoutes.noteChildAttribution(codexThreadId, record, parentSpawnTurnId);
      config.onCodexThreadAttributionRecorded?.(codexThreadId);
      // Flush all pending: nested grandchildren may resolve only after an ancestor link lands.
      eventAdapter?.flushAllPendingEvents();
    },
    getThreadAttributionRecord: (codexThreadId) => config.threadMap.getThreadAttribution(codexThreadId),
    dequeueSpawnPayloadMatching: (input) => {
      const { sessionId, turnId, toolUseId } = input;
      const projectOnly = Boolean(sessionId && turnId && toolUseId && (
        codexProjectTurnAuthority.hasTurn(sessionId, turnId) ||
        codexProjectGatewayRoutes.hasSpawnGrant(sessionId, turnId, toolUseId)
      ));
      return dequeueCodexSpawnPayloadMatchingSync(codexHomeDir, { ...input, projectOnly });
    },
    resolveOrchestrationRoleIds: () => [
      ...new Set([
        ...lastPreparedRoleIds,
        ...[...preparedRuntimeByThread.values()].flatMap((prepared) => prepared.roleIds),
      ]),
    ],
    ...(config.onCodexContextUpdated && {
      onTokenUsageUpdated: config.onCodexContextUpdated,
    }),
    ...(config.onCodexTurnPlanUpdated && {
      onTurnPlanUpdated: config.onCodexTurnPlanUpdated,
    }),
    ...(config.onCodexPlanReady && { onPlanReady: config.onCodexPlanReady }),
    ...(config.onCodexAsyncQuestions && { onAsyncQuestions: config.onCodexAsyncQuestions }),
  });
}

/**
 * Re-deliver the last checkpoint at completion to retry any failed live write.
 * The same persisted identity prevents completion from charging the turn twice.
 */
function emitCodexTurnTokenUsage(config: CodexRuntimeRunDeps, event: ThreadRunEventInput): void {
  if (
    event.eventType !== "run.attempt.completed" &&
    event.eventType !== "run.attempt.failed" &&
    event.eventType !== "run.attempt.cancelled"
  ) {
    return;
  }
  const appServerTokenUsage = event.metadata?.appServerTokenUsage;
  if (!appServerTokenUsage || typeof appServerTokenUsage !== "object") {
    return;
  }
  const codexThreadId =
    typeof event.metadata?.codexThreadId === "string" ? event.metadata.codexThreadId.trim() : "";
  const turnId = typeof event.metadata?.turnId === "string" ? event.metadata.turnId.trim() : "";
  if (!codexThreadId || !turnId) {
    return;
  }
  const runAttemptId =
    config.resolvePersistedRunAttemptId?.(event.threadId, turnId) ??
    config.resolveRunAttemptId?.(event.threadId);
  const rolloutPath = codexRolloutPathByThreadId.get(codexThreadId);
  const emitUsage = (rolloutTiming: ReturnType<typeof readCodexRolloutTurnTiming>): void => {
    config.onCodexTurnTokenUsage?.({
      threadId: event.threadId,
      codexThreadId,
      turnId,
      appServerTokenUsage: appServerTokenUsage as CodexTurnTokenUsageBreakdown,
      ...(rolloutTiming
        ? {
            ttftMs: rolloutTiming.timeToFirstTokenMs,
            generationMs: rolloutTiming.generationMs,
          }
        : {}),
      ...(typeof event.metadata?.usageModelId === "string" ? { modelId: event.metadata.usageModelId } : {}),
      ...(runAttemptId ? { runAttemptId } : {}),
      ...(typeof event.metadata?.usageProviderId === "string"
        ? { providerId: event.metadata.usageProviderId }
        : {}),
      ...(event.metadata?.appServerTokenUsageSnapshot
        ? {
            appServerTokenUsageSnapshot: event.metadata
              .appServerTokenUsageSnapshot as CodexTurnTokenUsageSnapshot,
          }
        : {}),
      ...(Array.isArray(event.metadata?.appServerTokenUsageRequests)
        ? {
            appServerTokenUsageRequests: event.metadata
              .appServerTokenUsageRequests as CodexTurnTokenUsageBreakdown[],
          }
        : {}),
    });
  };
  const rolloutTiming = readCodexRolloutTurnTiming(rolloutPath, turnId);
  emitUsage(rolloutTiming);
  if (!rolloutTiming && rolloutPath) {
    let delivered = false;
    for (const delayMs of [25, 100, 300]) {
      setTimeout(() => {
        if (delivered) return;
        const lateTiming = readCodexRolloutTurnTiming(rolloutPath, turnId);
        if (!lateTiming) return;
        delivered = true;
        emitUsage(lateTiming);
      }, delayMs);
    }
  }
}

export function bindCodexThreadRunEventAttempt(
  event: ThreadRunEventInput,
  ecoRunAttemptId: string | undefined,
  resolvePersistedRunAttemptId?: (ecoThreadId: string, requestId: string) => string | undefined,
): ThreadRunEventInput {
  const { runAttemptId: codexTurnAsAttemptId, ...eventWithoutAttempt } = event;
  const turnId =
    typeof event.metadata?.turnId === "string" ? event.metadata.turnId.trim() : codexTurnAsAttemptId?.trim();
  const requestId = event.requestId?.trim() || turnId;
  // Background commands can finish after the next Eco attempt has started. The
  // turn's persisted correlation still owns that event; stamping the active run
  // would move the same tool call across runs. Restrict the durable lookup to
  // tool terminal events so streaming text/argument deltas do not scan history.
  const isToolTerminal = event.eventType === "tool.completed" || event.eventType === "tool.failed";
  const persistedRunAttemptId =
    requestId && isToolTerminal
      ? resolvePersistedRunAttemptId?.(event.threadId, requestId)?.trim()
      : undefined;
  const runAttemptId = persistedRunAttemptId || ecoRunAttemptId?.trim();
  return {
    ...eventWithoutAttempt,
    ...(runAttemptId && { runAttemptId }),
    metadata: {
      ...(event.metadata ?? {}),
      ...(turnId && { turnId }),
    },
  };
}

export function requireCodexRouteForRole(
  routes: readonly ResolvedModelRoute[],
  roleId: string,
): ResolvedModelRoute {
  const normalizedRoleId = roleId.trim();
  const route = normalizedRoleId
    ? routes.find((candidate) => candidate.role === normalizedRoleId)
    : undefined;
  if (!route) {
    throw new Error(
      `Codex subagent resume is missing the exact route for role '${normalizedRoleId || "unknown"}'.`,
    );
  }
  return route;
}

export function getCodexThreadId(ecoThreadId: string): string | undefined {
  return deps?.threadMap.getCodexThreadId(ecoThreadId);
}

export function getCodexRuntimeClientForEcoThread(ecoThreadId: string): CodexAppServerClient | undefined {
  const codexThreadId = deps?.threadMap.getCodexThreadId(ecoThreadId);
  return codexThreadId ? getOwnedCodexRuntimeClientForThread(codexThreadId) : undefined;
}

/**
 * Resume a main Eco thread's Codex session via `thread/resume`.
 * Map missing → explicit error (never silently `thread/start`).
 */
export async function resumeCodexThreadForEcoThread(input: {
  ecoThreadId: string;
  cwd?: string;
  model?: string;
  modelProvider?: string;
}): Promise<CodexThreadResumeResult> {
  const runtimeDeps = requireDeps();
  const ecoThreadId = input.ecoThreadId.trim();
  if (!ecoThreadId) {
    throw new CodexResumeNotAvailable(
      "Codex resume is not available because the Mori thread id is missing.",
      {
        nextAction: "Retry resume from a Codex-backed thread that has a persisted Mori thread id.",
      },
    );
  }
  const codexThreadId = runtimeDeps.threadMap.getCodexThreadId(ecoThreadId);
  if (!codexThreadId) {
    throw new CodexResumeNotAvailable(
      "Codex resume is not available because this Mori thread has no Codex thread mapping.",
      {
        nextAction:
          "Run this thread through the Codex app-server once so Mori can persist its Codex thread id, then retry resume.",
      },
    );
  }
  const client = getCodexRuntimeClientForThread(codexThreadId);
  if (!client) {
    throw new CodexResumeNotAvailable(
      "Codex resume is not available because the Codex app-server client is not running.",
      {
        nextAction:
          "Start a Codex-backed turn to bring the app-server online, then retry resume against the same thread.",
      },
    );
  }
  const prepared = preparedRuntimeByThread.get(ecoThreadId);
  if (!prepared) {
    throw new CodexResumeNotAvailable(
      "Codex resume cannot reapply this thread's runtime policy because no prepared config is bound.",
      {
        nextAction:
          "Prepare the Mori thread with its current orchestration and MCP selection, then retry resume.",
      },
    );
  }
  const bindConfig = beginPrivateRosterUse(prepared, ecoThreadId, client, codexThreadId);
  const result = await resumeCodexThread(client, {
    threadId: codexThreadId,
    ...(prepared.sessionOwnedRoleFiles ? { forkOnProviderChange: false, requireSameThreadForConfig: true } : {}),
    ...(input.cwd?.trim() && { cwd: input.cwd.trim() }),
    ...(input.model?.trim() && { model: input.model.trim() }),
    ...(input.modelProvider?.trim() && { modelProvider: input.modelProvider.trim() }),
    config: prepared.threadConfig,
  });
  bindConfig?.(result.thread.id);
  rememberCodexRolloutPath(result.thread.id, result.thread.path);
  return result;
}

/**
 * Resume an interrupted subagent (Codex child thread) via `thread/resume`.
 * Requires `codex_thread_attribution` for agentId (= child codexThreadId).
 * Map missing → explicit error (never silently create a new child thread).
 */
export async function resumeCodexSubagentThread(input: {
  agentId: string;
  followupTask: string;
  cwd?: string;
  model?: string;
  modelProvider?: string;
}): Promise<{
  codexThreadId: string;
  followupPrompt: string;
  resume: CodexThreadResumeResult;
}> {
  const runtimeDeps = requireDeps();
  const codexThreadId = requireCodexSubagentThreadId(
    (id) => runtimeDeps.threadMap.getThreadAttribution(id),
    input.agentId,
  );
  const attribution = runtimeDeps.threadMap.getThreadAttribution(codexThreadId);
  const parentEcoThreadId = attribution?.parentThreadId
    ? runtimeDeps.threadMap.getEcoThreadId(attribution.parentThreadId)
    : undefined;
  if (parentEcoThreadId && runtimeDeps.isProjectSubagentThread?.(parentEcoThreadId)) {
    throw projectSubagentResumeUnavailable();
  }
  const roleId = attribution?.agentRole?.trim();
  const roleThreadConfig =
    parentEcoThreadId && roleId
      ? preparedRuntimeByThread.get(parentEcoThreadId)?.roleThreadConfigs[roleId]
      : undefined;
  if (!roleThreadConfig) {
    throw new CodexResumeNotAvailable(
      `Codex subagent resume cannot reapply the MCP policy for role '${roleId || "unknown"}'.`,
      {
        nextAction:
          "Prepare the parent Mori thread with the same orchestration before resuming this subagent.",
      },
    );
  }
  const client = getCodexRuntimeClientForThread(codexThreadId);
  if (!client) {
    throw new CodexResumeNotAvailable(
      "Codex subagent resume is not available because the Codex app-server client is not running.",
      {
        nextAction: "Start a Codex-backed turn to bring the app-server online, then retry subagent resume.",
      },
    );
  }
  const resume = await resumeCodexThread(client, {
    threadId: codexThreadId,
    ...(input.cwd?.trim() && { cwd: input.cwd.trim() }),
    ...(input.model?.trim() && { model: input.model.trim() }),
    ...(input.modelProvider?.trim() && { modelProvider: input.modelProvider.trim() }),
    config: roleThreadConfig,
  });
  rememberCodexRolloutPath(resume.thread.id, resume.thread.path);
  return {
    codexThreadId,
    followupPrompt: buildCodexSubagentFollowupPrompt(codexThreadId, input.followupTask),
    resume,
  };
}

/** Query app-server status for a mapped Eco thread (orphan recovery). */
export async function queryCodexThreadStatusForEcoThread(
  ecoThreadId: string,
): Promise<CodexThreadStatusKind | undefined> {
  const runtimeDeps = requireDeps();
  const codexThreadId = runtimeDeps.threadMap.getCodexThreadId(ecoThreadId.trim());
  if (!codexThreadId) {
    return undefined;
  }
  const client = getCodexRuntimeClientForThread(codexThreadId);
  if (!client) {
    return undefined;
  }
  return readCodexThreadStatus(client, codexThreadId);
}

/** Prove an idle, live native session can release its config without
 * restarting the shared server, discarding history, or forking. */
export async function prepareCodexSubagentRosterReload(ecoThreadId: string): Promise<boolean> {
  const codexThreadId = requireDeps().threadMap.getCodexThreadId(ecoThreadId);
  if (!codexThreadId) throw new Error("找不到原 Codex 会话，无法应用新名单；不会另外开启会话。");
  return proveNativeCodexRosterReleased(codexThreadId);
}

/** Exact previously-owned runtime only; never start an account just to delete files. */
export async function proveNativeCodexRosterReleased(codexThreadId: string): Promise<boolean> {
  const client = getOwnedCodexRuntimeClientForThread(codexThreadId);
  // After desktop restart there's no live writer to unload. The next turn still
  // must resume this precise durable ID rather than start or fork a different one.
  if (!client?.isInitialized) return false;
  // A parent's status can be idle while a native child still owns a running
  // turn (in both V1 and V2). Query only that parent's descendants and never
  // stop them or use historical spawn-item statuses as liveness evidence.
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await client.request<{ data: Array<{
      parentThreadId?: string | null; status?: { type?: string };
    }>; nextCursor?: string | null }>("thread/list", {
      parentThreadId: codexThreadId, useStateDbOnly: true, limit: 100, ...(cursor ? { cursor } : {}),
    }, { timeoutMs: 5000 });
    if (!Array.isArray(page.data) || page.data.some(child => child.parentThreadId !== codexThreadId ||
        !["idle", "systemError", "notLoaded"].includes(child.status?.type ?? ""))) {
      throw new Error("此 Codex 会话仍有 SubAgents 在运行，或无法确认它们已经结束。配置未改变。");
    }
    cursor = page.nextCursor ?? undefined;
    if (cursor && (seen.has(cursor) || seen.size >= 50))
      throw new Error("无法完整确认此 Codex 会话的 SubAgents 已经结束。配置未改变。");
    if (cursor) seen.add(cursor);
  } while (cursor);
  await prepareLoadedCodexThreadForConfigReload(client, codexThreadId);
  return true;
}

/** Deletion must release every known child too, without stopping a running
 * child or querying a different app-server and mistaking notLoaded for proof. */
export async function proveTrackedNativeCodexRosterReleased(
  client: CodexAppServerClient, nativeId: string,
): Promise<boolean> {
  if (!client.isInitialized) return false;
  const release = retainCodexRuntimeClient(client);
  const descendants = async () => {
    const found = new Map<string, string>();
    const cursors = new Set<string>();
    for (let cursor: string | undefined;;) {
      const page: { data: Array<{ id?: string; parentThreadId?: string; status?: { type?: string } }>; nextCursor?: string } =
        await client.request("thread/list", {
          ancestorThreadId: nativeId, useStateDbOnly: true, limit: 100, ...(cursor ? { cursor } : {}),
        }, { timeoutMs: 5000 });
      if (!Array.isArray(page.data)) throw new Error("Codex 无法核验待清理会话的子线程。");
      for (const item of page.data) {
        if (!item.id || !item.parentThreadId || item.id === nativeId || found.has(item.id) ||
            !["idle", "systemError", "notLoaded"].includes(item.status?.type ?? ""))
          throw new Error("仍有子代理运行或归属不明，保留其会话角色文件。");
        found.set(item.id, item.parentThreadId);
      }
      cursor = page.nextCursor ?? undefined;
      if (!cursor) break;
      if (cursors.has(cursor) || cursors.size >= 50) throw new Error("Codex 子线程列表不完整。");
      cursors.add(cursor);
    }
    const depth = (id: string) => {
      const chain = new Set<string>();
      while (id !== nativeId) {
        if (chain.has(id)) throw new Error("Codex 子线程归属不明。");
        chain.add(id);
        const parent = found.get(id);
        if (!parent) throw new Error("Codex 子线程不在已确认的会话内。");
        id = parent;
      }
      return chain.size;
    };
    return [...found.keys()].map(id => ({ id, depth: depth(id) })).sort((a, b) => a.depth - b.depth);
  };
  try {
    await descendants(); // Fast refusal without changing the parent on active-child deletes.
    await prepareLoadedCodexThreadForConfigReload(client, nativeId);
    // Recheck after closing the only allowed spawner. Don't touch other roots.
    for (const child of await descendants())
      await prepareLoadedCodexThreadForConfigReload(client, child.id);
    return true;
  } finally { release(); }
}

/**
 * Refuse Skills toggles on a loaded Codex thread.
 * Loaded-idle resume cannot prove config reload (Codex defect); Eco never cold-restarts
 * the shared app-server for Skills. Block at save time so chat stays usable.
 */
export async function assertCodexSkillsConfigReloadAllowed(
  ecoThreadId: string,
  existingSkills: SkillsEnabledSettings | undefined,
  nextSkills: SkillsEnabledSettings | undefined,
): Promise<void> {
  const skillsChanged = skillsEnabledSettingsChanged(existingSkills, nextSkills);
  if (!skillsChanged) {
    return;
  }
  const codexThreadId = getCodexThreadId(ecoThreadId);
  const hasCodexMapping = Boolean(codexThreadId);
  let status: CodexThreadStatusKind | undefined;
  if (hasCodexMapping) {
    const client = getCodexRuntimeClientForThread(codexThreadId ?? "");
    if (client?.isInitialized && codexThreadId) {
      try {
        status = await readCodexThreadStatus(client, codexThreadId);
      } catch {
        // Cannot prove notLoaded → treat as loaded so we never save a doomed config.
        status = "unknown";
      }
    }
  }
  if (
    shouldBlockCodexSkillsConfigReload({
      skillsChanged,
      hasCodexMapping,
      status,
    })
  ) {
    throw new Error(CODEX_SKILLS_CONFIG_RELOAD_BLOCKED_MESSAGE);
  }
}

export async function forkCodexThreadForEcoThread(input: {
  ecoThreadId: string;
  targetItemId: string;
}): Promise<void> {
  const runtimeDeps = requireDeps();
  const ecoThreadId = input.ecoThreadId.trim();
  const targetItemId = input.targetItemId.trim();
  if (!ecoThreadId) {
    throw new CodexForkNotAvailable("Codex fork is not available because the Mori thread id is missing.", {
      nextAction: "Retry rewind from a Codex-backed thread that has a persisted Mori thread id.",
    });
  }
  if (!targetItemId) {
    throw new CodexForkNotAvailable(
      "Codex fork is not available because the target Codex item id is missing.",
      {
        nextAction: "Select a user message that has a persisted Codex item id, then retry rewind.",
      },
    );
  }
  const codexThreadId = runtimeDeps.threadMap.getCodexThreadId(ecoThreadId);
  if (!codexThreadId) {
    throw new CodexForkNotAvailable(
      "Codex fork is not available because this Mori thread has no Codex thread mapping.",
      {
        nextAction:
          "Run this thread through the Codex app-server once so Mori can persist its Codex thread id, then retry rewind.",
      },
    );
  }

  const prepared = preparedRuntimeByThread.get(ecoThreadId);
  if (!prepared?.mainThreadModel) {
    throw new CodexForkNotAvailable("Codex fork requires prepared model and session configuration.", {
      nextAction: "Prepare the current model, orchestration and MCP selection before rewinding.",
    });
  }
  const client = getCodexRuntimeClientForThread(codexThreadId) ?? (await ensureCodexControlPlaneClient());
  const { kind: status, modelProvider: savedProvider } = await readCodexThreadStatusSnapshot(client, codexThreadId);
  const providerChanged = Boolean(savedProvider && savedProvider !== prepared.mainThreadModel.modelProvider);
  if (status === "notLoaded" && !providerChanged) {
    const bindConfig = beginPrivateRosterUse(prepared, ecoThreadId, client, codexThreadId);
    const resumed = await resumeCodexThread(client, {
      threadId: codexThreadId,
      ...prepared.mainThreadModel,
      config: prepared.threadConfig,
      ...(prepared.sessionOwnedRoleFiles ? { forkOnProviderChange: false, requireSameThreadForConfig: true } : {}),
    });
    bindConfig?.(resumed.thread.id);
    const appliedByThread = controlPlaneAppliedConfigByClient.get(client) ?? new Map<string, object>();
    appliedByThread.set(codexThreadId, prepared.threadConfig);
    controlPlaneAppliedConfigByClient.set(client, appliedByThread);
  } else if (status !== "idle" && status !== "systemError" && status !== "notLoaded") {
    throw new CodexForkNotAvailable(`Codex fork requires an idle thread; current status is ${status}.`, {
      nextAction: "Wait for the active turn to finish, then retry rewind.",
    });
  }

  const targetTurnIndex =
    runtimeDeps.resolveCodexForkTurnIndex?.(ecoThreadId, targetItemId) ??
    runtimeDeps.resolveCodexRollbackTurnIndex?.(ecoThreadId, targetItemId);

  const bindForkConfig = beginPrivateRosterUse(prepared, ecoThreadId, client);
  const forkResult = await forkCodexThread(client, {
    threadId: codexThreadId,
    itemId: targetItemId,
    ...prepared.mainThreadModel,
    config: prepared.threadConfig,
    ...(prepared.orchestrationAppend ? { developerInstructions: prepared.orchestrationAppend } : {}),
    ...(targetTurnIndex !== undefined ? { targetTurnIndex } : {}),
  });

  if (forkResult.thread?.id) bindForkConfig?.(forkResult.thread.id);

  // Remap Eco ↔ Codex (or clear) before local prune so the next turn/start reads
  // the post-fork thread id. A malformed fork response must not strand the local
  // mapping. The fork is conversation-only: worktree files are untouched.
  const appliedByThread = controlPlaneAppliedConfigByClient.get(client);
  const previousAppliedConfig = appliedByThread?.get(codexThreadId);
  appliedByThread?.delete(codexThreadId);

  try {
    if (forkResult.clearMapping) {
      runtimeDeps.threadMap.deleteMapping(ecoThreadId);
    } else {
      const newCodexThreadId = forkResult.thread?.id?.trim();
      if (!newCodexThreadId) {
        throw new CodexForkNotAvailable(
          "Codex fork returned no new thread id and did not request mapping clear.",
          {
            nextAction: "Retry rewind after confirming app-server thread/fork returns thread.id.",
          },
        );
      }
      if (
        forkResult.modelProvider !== prepared.mainThreadModel.modelProvider ||
        forkResult.model !== prepared.mainThreadModel.model
      ) {
        throw new CodexForkNotAvailable(
          `Codex fork returned unexpected model settings: requested ${prepared.mainThreadModel.modelProvider}/${prepared.mainThreadModel.model}, received ${forkResult.modelProvider ?? "(missing provider)"}/${forkResult.model ?? "(missing model)"}.`,
          { nextAction: "Check app-server thread/fork configuration support before retrying rewind." },
        );
      }
      runtimeDeps.threadMap.setMapping(ecoThreadId, newCodexThreadId);
      // This config was explicitly submitted to fork; a parent's fingerprint proves nothing here.
      recordAppliedCodexThreadConfig(client, newCodexThreadId, prepared.threadConfig);
      const nextApplied = controlPlaneAppliedConfigByClient.get(client) ?? new Map<string, object>();
      nextApplied.set(newCodexThreadId, prepared.threadConfig);
      controlPlaneAppliedConfigByClient.set(client, nextApplied);
      recordCodexRuntimeThreadOwner(newCodexThreadId, client);
      runtimeDeps.onCodexThreadMapped?.(newCodexThreadId);
    }

    // Remote fork succeeded — prune local run-event / activity / projection so the
    // Feed matches the post-fork thread. Files are untouched; fork is conversation-only.
    const pruneThread = runtimeDeps.pruneThreadAfterCodexFork ?? runtimeDeps.pruneThreadAfterCodexRollback;
    if (!pruneThread) {
      throw new CodexForkNotAvailable(
        "Codex fork succeeded on app-server but local prune is not configured.",
        {
          nextAction:
            "Wire pruneThreadAfterCodexFork during configureCodexRuntimeRun so local feed state matches the remote thread.",
        },
      );
    }
    pruneThread(ecoThreadId, targetItemId);
  } catch (error) {
    // Local prune/mapping failed after the remote fork. Archive the orphan forked
    // thread and restore the original mapping. Files are untouched — no rollback.
    const forkedThreadId = forkResult.thread?.id?.trim();
    if (forkedThreadId) {
      try {
        if (runtimeDeps.archiveCodexThread) {
          await runtimeDeps.archiveCodexThread(forkedThreadId);
        } else {
          await client.request("thread/archive", { threadId: forkedThreadId });
        }
      } catch (archiveError) {
        runtimeDeps.onStderr?.(
          `Codex orphan fork archive failed thread=${forkedThreadId}: ${String(archiveError)}`,
        );
      }
    }
    runtimeDeps.threadMap.setMapping(ecoThreadId, codexThreadId);
    if (previousAppliedConfig) {
      const restoredApplied = controlPlaneAppliedConfigByClient.get(client) ?? new Map<string, object>();
      restoredApplied.set(codexThreadId, previousAppliedConfig);
      controlPlaneAppliedConfigByClient.set(client, restoredApplied);
    }
    throw error;
  }
}

/** @deprecated Use forkCodexThreadForEcoThread. */
export async function rollbackCodexThreadForEcoThread(input: {
  ecoThreadId: string;
  targetItemId: string;
}): Promise<void> {
  return forkCodexThreadForEcoThread(input);
}

export function resolveCodexExecutable(): string | undefined {
  const fromEnv = process.env.CODEX_EXECUTABLE?.trim();
  if (fromEnv && isRunnableCodexExecutable(fromEnv)) {
    return fromEnv;
  }

  const resourcesPath = readElectronResourcesPath();
  const packaged = resolvePackagedCodexExecutableCandidate({
    resourcesPath,
  });
  if (packaged && isRunnableCodexExecutable(packaged)) {
    return packaged;
  }
  if (resourcesPath && fs.existsSync(path.join(resourcesPath, "app.asar"))) {
    return undefined;
  }

  for (const candidate of getProjectCodexCandidates()) {
    if (isRunnableCodexExecutable(candidate)) {
      return candidate;
    }
  }

  for (const candidate of LOCAL_CODEX_CANDIDATES) {
    if (isRunnableCodexExecutable(candidate)) {
      return candidate;
    }
  }

  const fromPath = resolveCodexExecutableFromPath();
  if (fromPath && isRunnableCodexExecutable(fromPath)) {
    return fromPath;
  }

  return undefined;
}

export function isCodexCliAvailable(): boolean {
  return resolveCodexExecutable() !== undefined;
}

async function probeRunnableCodexExecutableAsync(
  filePath: string,
): Promise<{ available: true; executable: string; version?: string } | undefined> {
  if (!isExecutableFile(filePath)) {
    return undefined;
  }
  const result = await readCliVersionOutputAsync(filePath);
  if (!result.ok) {
    return undefined;
  }
  return {
    available: true,
    executable: filePath,
    ...(result.version ? { version: result.version } : {}),
  };
}

function resolveCodexExecutableFromPathAsync(): Promise<string | undefined> {
  const command = process.platform === "win32" ? "where" : "which";
  return new Promise((resolve) => {
    try {
      execFile(
        command,
        ["codex"],
        { encoding: "utf8", timeout: 5_000, windowsHide: true },
        (error, stdout) => {
          if (error) {
            resolve(undefined);
            return;
          }
          const resolved = String(stdout ?? "")
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(Boolean);
          resolve(resolved);
        },
      );
    } catch {
      resolve(undefined);
    }
  });
}

export async function probeCodexCliAsync(): Promise<{
  available: boolean;
  executable?: string;
  version?: string;
}> {
  const fromEnv = process.env.CODEX_EXECUTABLE?.trim();
  if (fromEnv) {
    const probed = await probeRunnableCodexExecutableAsync(fromEnv);
    if (probed) return probed;
  }

  const resourcesPath = readElectronResourcesPath();
  const packaged = resolvePackagedCodexExecutableCandidate({
    resourcesPath,
  });
  if (packaged) {
    const probed = await probeRunnableCodexExecutableAsync(packaged);
    if (probed) return probed;
  }
  if (resourcesPath && fs.existsSync(path.join(resourcesPath, "app.asar"))) {
    return { available: false };
  }

  for (const candidate of getProjectCodexCandidates()) {
    const probed = await probeRunnableCodexExecutableAsync(candidate);
    if (probed) return probed;
  }

  for (const candidate of LOCAL_CODEX_CANDIDATES) {
    const probed = await probeRunnableCodexExecutableAsync(candidate);
    if (probed) return probed;
  }

  const fromPath = await resolveCodexExecutableFromPathAsync();
  if (fromPath) {
    const probed = await probeRunnableCodexExecutableAsync(fromPath);
    if (probed) return probed;
  }

  return { available: false };
}

export async function listCodexModels(modelProvider?: string): Promise<CodexModelCatalogEntryView[]> {
  if (modelProvider !== undefined) {
    const client = await ensureCodexControlPlaneClient();
    return listCodexModelCatalog(client, { modelProvider });
  }
  return getCodexModelCatalogService().list();
}

/**
 * Starts the shared app-server with the same approval and event handlers used by turns.
 * Control-plane callers must use this entry point instead of creating an under-configured global lifecycle.
 */
export async function ensureCodexControlPlaneClient(): Promise<CodexAppServerClient> {
  const runtimeDeps = requireDeps();
  const codexExecutable = resolveCodexExecutable();
  if (!codexExecutable) {
    throw new Error(
      "Codex CLI not found or not runnable. Install workspace dependencies or set CODEX_EXECUTABLE before using Codex control-plane APIs.",
    );
  }
  const client = await startSharedCodexRuntimeLifecycle(runtimeDeps, codexExecutable);
  if (!client.isInitialized) {
    throw new Error("Codex app-server client is not initialized after lifecycle start.");
  }
  return client;
}

export function clearCodexModelCatalogCache(): void {
  modelCatalogService?.clear();
}

/** Queue a settings-driven refresh without interrupting active Codex turns. */
export function scheduleCodexGlobalRuntimeRefresh(reason = "unspecified"): void {
  if (globalRuntimeRefreshShuttingDown) return;
  const previousRevision = desiredGlobalRuntimeRevision;
  desiredGlobalRuntimeRevision += 1;
  refreshPending = true;
  globalRefreshError = undefined;
  const callsite = new Error().stack
    ?.split("\n")
    .slice(2, 5)
    .map((line) => line.trim())
    .join(" <- ");
  const message = `[eco-codex] runtime refresh requested reason=${reason} previousRevision=${previousRevision} nextRevision=${desiredGlobalRuntimeRevision} pending=${Boolean(globalRefreshPromise)}${callsite ? ` callsite=${callsite}` : ""}`;
  if (deps?.onStderr) deps.onStderr(message);
  else process.stderr.write(`${message}\n`);
  appendUpstreamLogLine(`${message}\n`);
  if (globalRefreshPromise) {
    return;
  }
  globalRefreshPromise = (async () => {
    do {
      const revision = desiredGlobalRuntimeRevision;
      try {
        if (globalRuntimeRefreshShuttingDown) return;
        if (revision !== desiredGlobalRuntimeRevision) continue;
        await prepareCodexRuntime({
          globalOnly: true,
          globalRuntimeRevision: revision,
          signal: globalRefreshIdleAbortController.signal,
        });
        globalRefreshError = undefined;
      } catch (error) {
        if (globalRuntimeRefreshShuttingDown && error === globalRefreshIdleAbortController.signal.reason)
          return;
        // A newer request may have superseded the operation that failed. Keep
        // the refresh coordinator alive and try the latest queued transition.
        if (revision !== desiredGlobalRuntimeRevision) {
          continue;
        }
        throw error;
      }
    } while (loadedGlobalRuntimeRevision !== desiredGlobalRuntimeRevision);
  })()
    .catch((error) => {
      globalRefreshError = error instanceof Error ? error : new Error(String(error));
      requireDeps().onStderr?.(
        `[eco-codex] deferred global runtime refresh failed: ${globalRefreshError.message}`,
      );
    })
    .finally(() => {
      globalRefreshPromise = undefined;
      refreshPending = loadedGlobalRuntimeRevision !== desiredGlobalRuntimeRevision;
    });
}

/** Stop queued refreshes and wait for in-flight config work before shutdown. */
export async function shutdownCodexGlobalRuntimeRefresh(): Promise<void> {
  globalRuntimeRefreshShuttingDown = true;
  globalRefreshIdleAbortController.abort(new Error("Codex runtime refresh is shutting down."));
  await globalRefreshPromise;
}

export async function prepareCodexRuntime(
  input: PrepareCodexRuntimeInput = {},
): Promise<PreparedCodexRuntime> {
  if (globalRuntimeRefreshShuttingDown && !input.globalOnly) {
    throw new Error("Codex runtime is shutting down; new tasks are blocked.");
  }
  // A thread selecting a just-saved model must wait for the already-scheduled
  // baseline refresh. Keep this outside prepareRuntimeTail: the refresher must
  // later enqueue its own materialization work on that same tail.
  if (!input.globalOnly && refreshPending) {
    if (globalRefreshPromise) {
      await awaitGlobalRuntimeRefresh(globalRefreshPromise, input.signal);
    }
    if (globalRefreshError) throw globalRefreshError;
    if (refreshPending)
      throw new Error("Codex runtime refresh did not complete; new tasks are blocked until it succeeds.");
  }
  const run = prepareRuntimeTail.then(() => prepareCodexRuntimeUnlocked(input));
  prepareRuntimeTail = run.then(
    () => undefined,
    () => undefined,
  );
  return await run;
}

function gatewayProviderFingerprint(providers = requireDeps().listProviders()): string {
  return JSON.stringify(providers.filter((provider) => provider.id !== "openai"));
}

type RuntimeBaselineInput = Pick<PrepareCodexRuntimeInput, "globalOnly" | "globalRuntimeRevision"> & {
  gatewayFingerprint: string;
  accountModelContexts?: string;
};

function awaitGlobalRuntimeRefresh(refresh: Promise<void>, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (!signal) {
    return refresh;
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error("Codex global runtime refresh was cancelled."));
    signal.addEventListener("abort", onAbort, { once: true });
    void refresh.then(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function prepareCodexRuntimeUnlocked(input: PrepareCodexRuntimeInput): Promise<PreparedCodexRuntime> {
  input.signal?.throwIfAborted();
  const selectedProviderId = (
    input.mainProviderId ?? input.agentRegistry?.orchestration.mainAgent.modelRef.providerId
  )?.trim();
  if (!input.globalOnly && (input.ecoThreadId || input.reserveRuntime || input.mainProviderId !== undefined) && !selectedProviderId) {
    throw new Error("Codex 会话没有选择供应商，无法启动运行实例。");
  }
  if (selectedProviderId) input = { ...input, mainProviderId: selectedProviderId };
  const runtimeDeps = requireDeps();
  const providers = [...runtimeDeps.listProviders()];
  const baselineInput: PrepareCodexRuntimeInput & RuntimeBaselineInput = {
    ...input,
    globalRuntimeRevision: input.globalRuntimeRevision ?? desiredGlobalRuntimeRevision,
    gatewayFingerprint: gatewayProviderFingerprint(providers),
  };
  const codexExecutable = resolveCodexExecutable();
  if (!codexExecutable) {
    throw new Error(
      "Codex CLI not found or not runnable. Run workspace dependency install so `node_modules/.bin/codex` exists, set CODEX_EXECUTABLE to a working Codex CLI, or build from openai/codex (see docs/codex-integration-tasks.md §5.2).",
    );
  }

  const codexHomeDir = resolveCodexHomeDir(runtimeDeps.ecoDataDir);
  const resolveModelRemoteCompaction = createCodexRemoteCompactionResolver(
    providers,
    input.requiredCatalogRoutes,
  );
  // Global config.toml must stay identical across thread switches. Only the
  // thread-visible descriptors are per-thread and they travel through the
  // thread config overrides passed to thread/start / thread/resume.
  const threadMcpServers = input.globalOnly ? [] : (input.mcpServers ?? []);
  const globalMcpServers = input.globalMcpServers ?? (await runtimeDeps.listGlobalMcpServers?.()) ?? [];
  const globalUserRules =
    [runtimeDeps.getGlobalUserRules?.()?.trim(), input.systemPromptAppend?.trim()]
      .filter((value): value is string => Boolean(value))
      .join("\n\n") || undefined;
  const registryAppend = input.agentRegistry
    ? buildCodexMainAgentOrchestrationAppend(
        input.agentRegistry.orchestration,
        input.agentRegistry.templates,
        {
          ...(input.subagentAvailability ? { subagentAvailability: input.subagentAvailability } : {}),
          ...(globalUserRules ? { globalUserRules } : {}),
        },
      )
    : mergeMainAgentAppendParts({
        ...(globalUserRules ? { globalUserRules } : {}),
      });
  const orchestrationAppend = registryAppend?.trim() || undefined;
  const registryToolPolicy = input.agentRegistry
    ? normalizeCodexToolPolicy(input.agentRegistry.orchestration.mainAgent.tools, { allowSpawnDefault: true })
    : undefined;
  const confirmedToolPolicy = input.executionConfirmationMode
    ? applyCodexExecutionConfirmation(
        registryToolPolicy ?? DEFAULT_CODEX_TOOL_POLICY,
        input.executionConfirmationMode,
      )
    : registryToolPolicy;
  const orchestrationToolPolicy = input.webSearchOverride
    ? {
        ...(confirmedToolPolicy ?? DEFAULT_CODEX_TOOL_POLICY),
        webSearch: input.webSearchOverride,
      }
    : confirmedToolPolicy;
  const privateRoleScope = input.ecoThreadId ? runtimeDeps.projectSubagentFileScope?.(input.ecoThreadId) : undefined;
  const roleSync =
    input.agentRegistry && input.enableSubagents !== false
      ? await syncOrchestrationAgentsToCodexRoles({
          codexHomeDir,
          ...privateRoleScope,
          orchestration: input.agentRegistry.orchestration,
          templates: input.agentRegistry.templates,
          mcpServers: threadMcpServers,
          ...(input.threadEnabledMcpServerNames
            ? { threadEnabledMcpServers: input.threadEnabledMcpServerNames }
            : {}),
          ...(input.subagentAvailability ? { subagentAvailability: input.subagentAvailability } : {}),
          ...(input.executionConfirmationMode
            ? { executionConfirmationMode: input.executionConfirmationMode }
            : {}),
          ...(input.webSearchOverride ? { webSearchOverride: input.webSearchOverride } : {}),
          resolveSupportsImageInput: (ref) =>
            input.requiredCatalogRoutes?.find(
              (route) => route.providerId === ref.providerId && route.modelId === ref.modelId,
            )?.manualSpec?.supportsImageInput,
        })
      : undefined;

  if (roleSync && roleSync.roles.length > 0) {
    assertCodexRoleProvidersAvailable(roleSync.roles, providers);
  }
  const projectManaged = input.ecoThreadId && runtimeDeps.isProjectSubagentThread?.(input.ecoThreadId);
  const projectGuard = projectManaged && roleSync?.roles.length
    ? await codexProjectTurnAuthority.prepare(codexHomeDir, roleSync.roles)
    : undefined;
  lastPreparedRoleIds = roleSync?.roleIds ?? [];
  const baseThreadConfig =
    roleSync?.threadConfig ??
    withCodexMcpServerDefinitions(buildDenyAllMcpThreadConfig(threadMcpServers), threadMcpServers);
  // web_search is a thread config field, not a turn/start permission. Materializing
  // orchestrationToolPolicy alone does not register the native tool on the main actor.
  const threadConfigWithWebSearch = {
    ...baseThreadConfig,
    ...(projectGuard ? {
      hooks: projectGuard.hooks,
      features: { multi_agent: false, ...baseThreadConfig.features, hooks: true },
    } : projectManaged ? {
      // An empty opt-in roster exposes no native delegation tools at all.
      features: { ...baseThreadConfig.features, multi_agent: false, multi_agent_v2: false, hooks: false },
    } : {}),
    web_search: orchestrationToolPolicy?.webSearch ?? DEFAULT_CODEX_TOOL_POLICY.webSearch,
  };
  const mainProviderId =
    input.mainProviderId ?? input.agentRegistry?.orchestration.mainAgent.modelRef.providerId;
  const mainModelId = input.mainModelId ?? input.agentRegistry?.orchestration.mainAgent.modelRef.modelId;
  let accountModels: readonly CodexAccountModelContext[] | undefined;
  const accountRefs = [
    { providerId: mainProviderId, modelId: mainModelId },
    ...(roleSync?.roles ?? []),
  ].filter((ref) => ref.providerId === "openai" && ref.modelId);
  if (runtimeDeps.listAccountModels && accountRefs.length > 0) {
    accountModels = await runtimeDeps.listAccountModels();
    for (const ref of accountRefs) {
      if (ref.providerId === "openai" && ref.modelId) {
        requireCodexAccountContextWindow(accountModels, ref.modelId);
      }
    }
  }
  if (accountModels) {
    baselineInput.accountModelContexts = fingerprintAccountModelContexts(accountModels);
  }
  const mainRemoteCompaction =
    mainProviderId && mainModelId
      ? resolveModelRemoteCompaction({
          providerId: mainProviderId,
          modelId: mainModelId,
          ...(input.mainApiCompat ? { apiCompat: input.mainApiCompat } : {}),
          ...(input.mainCandidateModelId ? { candidateModelId: input.mainCandidateModelId } : {}),
        })
      : "unsupported";
  if (mainProviderId === "openai" && mainModelId) {
    // Login stays native. For Gateway routes, only an actual unsupported
    // compaction operation is rejected, after the exact adapter is selected.
    assertCodexSubagentCompactionCompatible(
      mainRemoteCompaction,
      roleSync?.roles ?? [],
      resolveModelRemoteCompaction,
    );
  }
  const prepared: PreparedCodexRuntime = {
    ...(mainProviderId && mainModelId
      ? {
          mainThreadModel: {
            modelProvider:
              mainProviderId === "openai" ? "openai" : buildCodexModelProviderSlug(mainProviderId),
            model:
              mainProviderId === "openai"
                ? mainModelId
                : buildCodexGatewayModelAlias(
                    mainProviderId,
                    mainModelId,
                    input.mainApiCompat,
                    input.mainCandidateModelId ??
                      input.agentRegistry?.orchestration.mainAgent.modelRef.candidateModelId,
                  ),
          },
        }
      : {}),
    ...(orchestrationAppend ? { orchestrationAppend } : {}),
    ...(orchestrationToolPolicy ? { orchestrationToolPolicy } : {}),
    roleIds: roleSync?.roleIds ?? [],
    ...(privateRoleScope?.sessionRoleOwnerId ? { sessionOwnedRoleFiles: true } : {}),
    ...(projectGuard ? { projectGuard } : {}),
    roleToolPolicies: Object.fromEntries(
      (roleSync?.roles ?? []).map((role) => [role.roleId, role.toolPolicy]),
    ),
    threadConfig: withCodexSkillConfig(
      mainProviderId
        ? withCodexRemoteCompaction(
            withCodexNativeImageView(threadConfigWithWebSearch, mainProviderId, input.mainSupportsImageInput),
            mainProviderId,
            mainRemoteCompaction,
          )
        : threadConfigWithWebSearch,
      input.skillConfig ?? [],
    ),
    roleThreadConfigs: Object.fromEntries(
      Object.entries(roleSync?.roleThreadConfigs ?? {}).map(([role, config]) => {
        const definition = roleSync?.roles.find((entry) => entry.roleId === role);
        if (!definition) throw new Error(`Missing Codex role definition: ${role}`);
        return [
          role,
          withCodexSkillConfig(
            withCodexRemoteCompaction(
              input.webSearchOverride ? { ...config, web_search: input.webSearchOverride } : config,
              definition.providerId,
              mainRemoteCompaction,
            ),
            input.skillConfig ?? [],
          ),
        ];
      }),
    ),
  };

  if (input.projectGatewayToken && mainProviderId && mainProviderId !== "openai") {
    const slug = buildCodexModelProviderSlug(mainProviderId);
    const entries = prepared.threadConfig.model_providers ?? {};
    const selection = entries[slug] ?? { capabilities: { remote_compaction: mainRemoteCompaction } };
    prepared.threadConfig.model_providers = {
      ...entries,
      [slug]: {
        ...selection,
        // Native retry/reconnect otherwise replays an unrecoverable child request
        // (including a 403). The scoped HTTP route never changes credentials.
        request_max_retries: 0,
        stream_max_retries: 0,
        http_headers: { ...selection.http_headers, [CODEX_PROJECT_GATEWAY_HEADER]: input.projectGatewayToken },
      },
    };
  }

  runtimeDeps.onStderr?.(
    `[eco-codex] multi-agent roles=${roleSync?.roleIds.join(",") || "(none)"} orchestrationAppendChars=${orchestrationAppend?.length ?? 0}`,
  );

  // Push ProviderStore models into in-process eco-gateway before Codex calls /v1/responses.
  // Note: providerId "openai" is the built-in Codex provider (auth.json) — no Gateway needed.
  const roleProviderIds = roleSync?.roles.map((role) => role.providerId) ?? [];
  const requiredProviderIds = [
    ...new Set(
      [...(input.requiredProviderIds ?? []), ...roleProviderIds]
        .map((id) => id.trim())
        .filter((id) => Boolean(id) && id !== "openai"),
    ),
  ];
  const gatewayProviders =
    requiredProviderIds.length > 0 ? await ensureGlobalEcoGateway({ requiredProviderIds }) : [];
  if (gatewayProviders.length > 0) {
    runtimeDeps.onStderr?.(
      `[eco-gateway] ready providers=${gatewayProviders.map((p) => `${p.id}[${p.models.join("|")}]`).join(", ")}`,
    );
  } else {
    runtimeDeps.onStderr?.(`[eco-gateway] skipped (no Gateway providers needed)`);
  }

  // Once a global baseline is loaded, normal thread preparation is deliberately
  // thread-only: role files and thread/start config may differ, but neither the
  // catalog nor config.toml may be regenerated by a concurrent session.
  if (
    !input.globalOnly &&
    hasLoadedGlobalRuntimeBaseline() &&
    (baselineInput.accountModelContexts === undefined ||
      baselineInput.accountModelContexts === loadedAccountModelContexts)
  ) {
    assertCatalogRoutesAvailable(input.requiredCatalogRoutes ?? [], loadedModelCatalogSlugs);
    assertThreadMcpServersAvailable(input.threadEnabledMcpServerNames ?? [], [
      ...loadedGlobalMcpServerNames,
      ...threadMcpServers.map((server) => server.name),
    ]);
    assertCatalogRoutesAvailable(
      (roleSync?.roles ?? []).map((role) => ({
        providerId: role.providerId,
        ...(role.candidateModelId ? { candidateModelId: role.candidateModelId } : {}),
        modelId: role.modelId,
        apiCompat:
          role.apiCompat ??
          providers.find((provider) => provider.id === role.providerId)?.apiCompat ??
          "openai_responses",
      })),
      loadedModelCatalogSlugs,
    );
    if (!input.mainProviderId) {
      const existingClients = new Set(getCodexRuntimeClients());
      const client = await startSharedCodexRuntimeLifecycle(runtimeDeps, codexExecutable);
      if (!client.isInitialized) {
        throw new Error("Codex app-server client is not initialized after lifecycle start.");
      }
      if (lastPreparedMcpFingerprint) {
        await syncClientMcpIfNeeded(
          client,
          lastPreparedMcpFingerprint,
          loadedGlobalMcpServerNames,
          runtimeDeps,
          !existingClients.has(client) && !loadedMcpFingerprintByClient.has(client),
        );
      }
      return finishPreparedRuntime(client, prepared, input);
    }
    return finishPreparedRuntime(undefined, prepared, input, {
      fingerprint: lastPreparedMcpFingerprint,
      serverNames: loadedGlobalMcpServerNames,
    });
  }

  // Formal model catalog is a settings-level superset, never a mutable per-thread input.
  const catalogRoutes = await collectCatalogRoutesForRuntime(runtimeDeps);
  accountModels ??= await runtimeDeps.listAccountModels?.();
  if (accountModels) baselineInput.accountModelContexts = fingerprintAccountModelContexts(accountModels);
  const catalogSync = await syncEcoCodexModelCatalog({
    ecoDataDir: runtimeDeps.ecoDataDir,
    codexExecutable,
    routes: catalogRoutes,
    ...(accountModels ? { accountModels } : {}),
    ...(runtimeDeps.getGlobalContextWindowLimit
      ? { globalContextWindowLimit: runtimeDeps.getGlobalContextWindowLimit() }
      : {}),
  });
  runtimeDeps.onStderr?.(
    `[eco-codex] model catalog path=${catalogSync.catalogPath} aliases=${catalogSync.aliasSlugs.length} native=${catalogSync.nativeModelCount} changed=${catalogSync.changed}`,
  );

  const globalConfigInput = {
    ecoDataDir: runtimeDeps.ecoDataDir,
    providers,
    mcpServers: globalMcpServers,
    modelCatalogJsonPath: catalogSync.catalogPath,
    ...(globalMultiAgentSupportRequired ? { enableMultiAgent: true } : {}),
  };
  const configSync = await syncCodexConfigFromEcoProviders(globalConfigInput);

  const configToml = fs.readFileSync(configSync.configPath, "utf8");
  if (!configToml.includes("model_catalog_json =")) {
    throw new Error(
      `Codex config sync failed: model_catalog_json was not written to ${configSync.configPath}.`,
    );
  }
  if (roleSync && roleSync.agentRoles.length > 0) {
    const hasStableMultiAgent =
      configToml.includes("[features]") &&
      configToml.includes("hooks = true") &&
      configToml.includes("[agents]\nenabled = true") &&
      configToml.includes("max_threads = 16") &&
      configToml.includes("max_depth = 1");
    if (!hasStableMultiAgent) {
      throw new Error(
        `Codex config sync failed: stable multi-agent [features]/[agents] settings were not written to ${configSync.configPath} despite agent roles.`,
      );
    }
    for (const role of roleSync.roles) {
      if (configToml.includes(`[agents.${role.roleId}]`)) {
        throw new Error(
          `Codex config sync failed: mutable global [agents.${role.roleId}] leaked into ${configSync.configPath}.`,
        );
      }
      if (!fs.existsSync(role.rolePath)) {
        throw new Error(`Codex role sync failed: missing immutable role file ${role.rolePath}.`);
      }
      const threadRole = prepared.threadConfig.agents?.[role.roleId];
      if (
        !threadRole ||
        typeof threadRole !== "object" ||
        (threadRole as { config_file?: unknown }).config_file !== role.rolePath
      ) {
        throw new Error(
          `Codex thread config failed: role '${role.roleId}' is not bound to ${role.rolePath}.`,
        );
      }
    }
  }

  for (const server of globalMcpServers) {
    if (!configToml.includes(`[mcp_servers.${server.name}]`)) {
      throw new Error(
        `Codex MCP sync failed: missing [mcp_servers.${server.name}] in ${configSync.configPath}.`,
      );
    }
  }
  if (globalMcpServers.length === 0 && configToml.includes("[mcp_servers.")) {
    throw new Error(
      `Codex MCP sync failed: config.toml still contains [mcp_servers.*] after clearing MCP selection (${configSync.configPath}).`,
    );
  }
  if (threadMcpServers.some((server) => configToml.includes(`[mcp_servers.${server.name}]`))) {
    throw new Error(
      `Codex MCP sync failed: a thread-scoped MCP server leaked into ${configSync.configPath}.`,
    );
  }

  // Fail before Codex app-server starts: dead ports / notification≠202 look like silent MCP absence.
  // Thread-scoped descriptors are checked here too; they reach Codex through the thread config.
  await assertEcoHttpMcpServersReachable([...globalMcpServers, ...threadMcpServers], (message) => {
    runtimeDeps.onStderr?.(`${message}\n`);
  });

  runtimeDeps.onStderr?.(
    `[eco-codex] config ${configSync.configPath} gateway=${configSync.gatewayBaseUrl} providers=${configSync.providerSlugs.join(",")} mcp=${configSync.mcpServerNames.join(",") || "(none)"} catalog=${configSync.modelCatalogJsonPath ?? "(none)"}`,
  );

  assertCatalogRoutesAvailable(input.requiredCatalogRoutes ?? [], catalogSync.modelSlugs);
  assertCatalogRoutesAvailable(
    (roleSync?.roles ?? []).map((role) => ({
      providerId: role.providerId,
      ...(role.candidateModelId ? { candidateModelId: role.candidateModelId } : {}),
      modelId: role.modelId,
      apiCompat:
        role.apiCompat ??
        providers.find((provider) => provider.id === role.providerId)?.apiCompat ??
        "openai_responses",
    })),
    catalogSync.modelSlugs,
  );

  const mcpFingerprint = fingerprintPreparedMcpServers(globalMcpServers);
  lastPreparedMcpFingerprint = mcpFingerprint;

  // Global MCP has a native reload RPC; candidate capabilities are thread
  // overrides. Neither belongs in the process-launch restart fingerprint.
  const globalConfigFingerprint = fingerprintCodexProviderConfig(
    buildCodexConfigToml({ ...globalConfigInput, mcpServers: [] }),
  );
  // A save that races catalog/config generation is intentionally coalesced before
  // restart. It is safe to rewrite files while all threads are idle; only the
  // final desired revision may restart the shared app-server.
  if (
    input.globalOnly &&
    input.globalRuntimeRevision !== undefined &&
    input.globalRuntimeRevision !== desiredGlobalRuntimeRevision
  ) {
    return prepared;
  }
  const catalogNeedsRestart = catalogSync.runtimeFingerprint !== lastPreparedModelCatalogFingerprint;
  const configNeedsRestart = globalConfigFingerprint !== lastPreparedGlobalConfigFingerprint;
  const restartedGlobalClient =
    catalogNeedsRestart || configNeedsRestart
      ? await ensureCodexRuntimeRestart(
          runtimeDeps,
          codexExecutable,
          catalogSync.modelSlugs,
          configSync.mcpServerNames,
          catalogSync.runtimeFingerprint,
          globalConfigFingerprint,
          baselineInput,
          catalogNeedsRestart ? "model_catalog" : "launch_config",
        )
      : undefined;
  if (restartedGlobalClient) {
    loadedMcpFingerprintByClient.set(restartedGlobalClient, mcpFingerprint);
  }
  if (
    input.globalOnly &&
    input.globalRuntimeRevision !== undefined &&
    input.globalRuntimeRevision !== desiredGlobalRuntimeRevision
  )
    return prepared;

  if (!catalogNeedsRestart && !configNeedsRestart) {
    // First successful prepare or unchanged baseline still pins the loaded fingerprints.
    markLoadedGlobalRuntimeBaseline(
      catalogSync.modelSlugs,
      configSync.mcpServerNames,
      catalogSync.runtimeFingerprint,
      globalConfigFingerprint,
      baselineInput,
    );
  }
  clearCodexModelCatalogCache();

  if (input.globalOnly && !getGlobalCodexRuntimeLifecycle()?.getClient()) {
    return prepared;
  }

  // Conversations bound to an explicit provider/account start their own runtime
  // in finishPreparedRuntime; avoid spawning an unused control-plane process.
  if (!input.globalOnly && input.mainProviderId) {
    return finishPreparedRuntime(undefined, prepared, input, {
      fingerprint: mcpFingerprint,
      serverNames: configSync.mcpServerNames,
    });
  }

  const existingGlobalClients = new Set(getCodexRuntimeClients());
  const client = await startSharedCodexRuntimeLifecycle(runtimeDeps, codexExecutable);

  if (!client.isInitialized) {
    throw new Error("Codex app-server client is not initialized after lifecycle start.");
  }
  await syncClientMcpIfNeeded(
    client,
    mcpFingerprint,
    configSync.mcpServerNames,
    runtimeDeps,
    client === restartedGlobalClient ||
      (!existingGlobalClients.has(client) && !loadedMcpFingerprintByClient.has(client)),
  );
  return finishPreparedRuntime(client, prepared, input);
}

interface PreparedMcpSyncState {
  fingerprint: string;
  serverNames: readonly string[];
}

async function syncClientMcpIfNeeded(
  client: CodexAppServerClient,
  mcpFingerprint: string,
  mcpServerNames: readonly string[],
  runtimeDeps: CodexRuntimeRunDeps,
  spawnedFresh: boolean,
): Promise<void> {
  if (spawnedFresh) {
    loadedMcpFingerprintByClient.set(client, mcpFingerprint);
    runtimeDeps.onStderr?.(
      `[eco-codex] mcp loaded on startup servers=${mcpServerNames.join(",") || "(none)"} (skip reload)\n`,
    );
    return;
  }
  if (loadedMcpFingerprintByClient.get(client) === mcpFingerprint) {
    runtimeDeps.onStderr?.(
      `[eco-codex] mcp unchanged servers=${mcpServerNames.join(",") || "(none)"} (skip reload)\n`,
    );
    return;
  }
  try {
    await client.request("config/mcpServer/reload", {});
    loadedMcpFingerprintByClient.set(client, mcpFingerprint);
  } catch (error) {
    loadedMcpFingerprintByClient.delete(client);
    throw error;
  }
  runtimeDeps.onStderr?.(`[eco-codex] mcp reload servers=${mcpServerNames.join(",") || "(none)"}`);
}

async function finishPreparedRuntime(
  sharedClient: CodexAppServerClient | undefined,
  prepared: PreparedCodexRuntime,
  input: PrepareCodexRuntimeInput,
  mcpSync?: PreparedMcpSyncState,
): Promise<PreparedCodexRuntime> {
  if (input.accountId && input.mainProviderId !== "openai") {
    throw new Error("只有 ChatGPT Login 模型可绑定 Login 账号。");
  }
  const modelProvider = input.mainProviderId
    ? input.mainProviderId === "openai" ? "openai" : buildCodexModelProviderSlug(input.mainProviderId)
    : undefined;
  // The shared client is control-plane only. Every conversation binds its exact
  // provider in the app-server's launch config, including provider admission checks.
  let speedCatalog: { path: string; revision: string } | undefined;
  if (input.mainServiceTier === "ultrafast") {
    const runtimeDeps = requireDeps();
    const modelId = input.mainModelId;
    if (modelProvider !== "openai" || !input.accountId || !modelId || !runtimeDeps.listAccountUltrafastModels) {
      throw new Error("超快模式需要可验证资格的 Codex Login 账号。");
    }
    const eligible = new Set(await runtimeDeps.listAccountUltrafastModels(input.accountId));
    if (!eligible.has(modelId)) throw new Error(`当前账号未提供 ${modelId} 的超快模式，请选择其他速度。`);
    input.signal?.throwIfAborted();
    const catalogPath = resolveEcoModelCatalogPath(runtimeDeps.ecoDataDir);
    const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8")) as EcoCodexModelCatalogDocument;
    if (!catalog.models.some((model) => model.slug === modelId)) {
      throw new Error(`Mori 运行时目录缺少 ${modelId}，无法开启超快模式。`);
    }
    const accountKey = createHash("sha256").update(input.accountId).digest("hex");
    const scopedPath = path.join(path.dirname(catalogPath), `eco-model-catalog-${accountKey}.json`);
    const written = await writeEcoCodexModelCatalog(scopedPath, {
      models: catalog.models.map((model) => {
        const tiers = (Array.isArray(model.service_tiers) ? model.service_tiers : [])
          .filter((tier) => tier?.id !== "ultrafast");
        return {
          ...model,
          service_tiers: eligible.has(model.slug)
            ? [...tiers, { id: "ultrafast", name: "Ultrafast", description: "Faster responses with higher account usage" }]
            : tiers,
        };
      }),
    });
    speedCatalog = { path: scopedPath, revision: written.fingerprint };
  }
  const useScopedRuntime = !input.globalOnly && Boolean(modelProvider);
  const existingClients = useScopedRuntime ? new Set(getCodexRuntimeClients()) : undefined;
  const client = useScopedRuntime
    ? await startSharedCodexRuntimeLifecycle(
        requireDeps(), resolveCodexExecutable()!, false, input.accountId, modelProvider, speedCatalog,
      )
    : sharedClient;
  if (!client) {
    throw new Error("Codex app-server client is missing for runtime preparation.");
  }
  if (!client.isInitialized) {
    throw new Error("Codex app-server client is not initialized after lifecycle start.");
  }
  const release = input.reserveRuntime ? retainCodexRuntimeClient(client) : undefined;
  try {
    if (useScopedRuntime && mcpSync?.fingerprint) {
      await syncClientMcpIfNeeded(
        client,
        mcpSync.fingerprint,
        mcpSync.serverNames,
        requireDeps(),
        !existingClients!.has(client) && !loadedMcpFingerprintByClient.has(client),
      );
    }
    const codexThreadId = input.ecoThreadId ? deps?.threadMap.getCodexThreadId(input.ecoThreadId) : undefined;
    if (codexThreadId) await handoffCodexRuntimeThread(codexThreadId, client, input.signal);
    const result = await disableBuiltInImagegenSkill(client, prepared, input.skillDiscoveryCwd);
    result.runtimeClient = client;
    if (release) result.releaseRuntime = release;
    return result;
  } catch (error) {
    release?.();
    throw error;
  }
}

async function disableBuiltInImagegenSkill(
  client: CodexAppServerClient,
  prepared: PreparedCodexRuntime,
  cwd: string | undefined,
): Promise<PreparedCodexRuntime> {
  const discoveryCwd = cwd?.trim();
  if (!discoveryCwd) return prepared;
  const entries = await listCodexSkills(client, { cwds: [discoveryCwd], forceReload: false });
  const disabled = entries
    .flatMap((entry) => entry.skills)
    .filter((skill) => skill.scope === "system" && skill.name.trim().toLowerCase() === "imagegen")
    .map((skill) => ({ path: skill.path, enabled: false }));
  if (disabled.length === 0) return prepared;
  return {
    ...prepared,
    threadConfig: withCodexSkillConfig(prepared.threadConfig, disabled),
    roleThreadConfigs: Object.fromEntries(
      Object.entries(prepared.roleThreadConfigs).map(([role, config]) => [
        role,
        withCodexSkillConfig(config, disabled),
      ]),
    ),
  };
}

async function collectCatalogRoutesForRuntime(
  runtimeDeps: CodexRuntimeRunDeps,
): Promise<CodexGatewayCatalogRoute[]> {
  const providers = runtimeDeps.listProviders();
  const routes = collectCodexGatewayCatalogRoutes({
    providers: providers.map((provider) => {
      const models = (provider.models ?? []).map((model) => ({
        modelId: model.modelId,
        ...(model.candidateModelId ? { candidateModelId: model.candidateModelId } : {}),
        ...(model.displayName ? { displayName: model.displayName } : {}),
        ...(model.apiCompat ? { apiCompat: model.apiCompat } : {}),
        ...(model.manualSpec ? { manualSpec: model.manualSpec } : {}),
      }));
      return {
        id: provider.id,
        name: provider.name,
        enabled: provider.enabled,
        ...(provider.apiCompat ? { apiCompat: provider.apiCompat } : {}),
        ...(provider.defaultModel ? { defaultModel: provider.defaultModel } : {}),
        ...(models.length > 0 ? { models } : {}),
      };
    }),
    orchestrationAgents: runtimeDeps.listCatalogOrchestrationAgents?.() ?? [],
    effectiveRoutes: runtimeDeps.listCatalogThreadRoutes?.() ?? [],
  });
  if (!runtimeDeps.enrichCatalogRoutes) {
    return routes;
  }
  return runtimeDeps.enrichCatalogRoutes(routes);
}

function assertCatalogRoutesAvailable(
  routes: readonly CodexGatewayCatalogRoute[],
  availableAliases: readonly string[],
): void {
  const available = new Set(availableAliases);
  for (const route of routes) {
    const providerId = route.providerId.trim();
    const modelId = route.modelId.trim();
    if (!providerId || !modelId) {
      continue;
    }
    const alias =
      providerId === "openai"
        ? modelId
        : buildCodexGatewayModelAlias(providerId, modelId, route.apiCompat, route.candidateModelId);
    if (!available.has(alias)) {
      throw new Error(
        `Codex model '${providerId}/${modelId}' is not registered in the global model catalog. Save it as a candidate model or route configuration, then wait for the global runtime refresh to finish.`,
      );
    }
  }
}

function catalogRoutesAreAvailable(
  routes: readonly CodexGatewayCatalogRoute[],
  availableAliases: readonly string[],
): boolean {
  const available = new Set(availableAliases);
  return routes.every((route) => {
    const providerId = route.providerId.trim();
    const modelId = route.modelId.trim();
    return (
      !providerId ||
      !modelId ||
      available.has(
        providerId === "openai"
          ? modelId
          : buildCodexGatewayModelAlias(providerId, modelId, route.apiCompat, route.candidateModelId),
      )
    );
  });
}

function threadMcpServersAreAvailable(
  enabledServerNames: readonly string[],
  availableServerNames: readonly string[],
): boolean {
  const available = new Set(availableServerNames);
  return enabledServerNames.every((name) => !name.trim() || available.has(name.trim()));
}

function assertThreadMcpServersAvailable(
  enabledServerNames: readonly string[],
  availableServerNames: readonly string[],
): void {
  if (threadMcpServersAreAvailable(enabledServerNames, availableServerNames)) {
    return;
  }
  const available = new Set(availableServerNames.map((name) => name.trim()).filter(Boolean));
  const missing = [
    ...new Set(enabledServerNames.map((name) => name.trim()).filter((name) => name && !available.has(name))),
  ];
  throw new Error(
    `Selected MCP servers have no thread connection descriptor: ${missing.join(", ")}. Check the selected MCP or integration settings before retrying.`,
  );
}

function hasLoadedGlobalRuntimeBaseline(): boolean {
  return loadedGlobalRuntimeRevision >= 0 && lastPreparedModelCatalogFingerprint !== "";
}

function fingerprintAccountModelContexts(models: readonly CodexAccountModelContext[]): string {
  return JSON.stringify(models.map((model) => [model.modelId, model.contextWindow]).sort());
}

function markLoadedGlobalRuntimeBaseline(
  modelSlugs: readonly string[],
  mcpServerNames: readonly string[],
  catalogFingerprint: string,
  configFingerprint: string,
  input: RuntimeBaselineInput,
): void {
  loadedModelCatalogSlugs = [...new Set(modelSlugs)].sort();
  loadedGlobalMcpServerNames = [...new Set(mcpServerNames.map((name) => name.trim()).filter(Boolean))].sort();
  lastPreparedModelCatalogFingerprint = catalogFingerprint;
  lastPreparedGlobalConfigFingerprint = configFingerprint;
  loadedGatewayProviderFingerprint = input.gatewayFingerprint;
  loadedAccountModelContexts = input.accountModelContexts ?? "";
  if (input.globalOnly) {
    loadedGlobalRuntimeRevision = input.globalRuntimeRevision ?? desiredGlobalRuntimeRevision;
    refreshPending = loadedGlobalRuntimeRevision !== desiredGlobalRuntimeRevision;
  } else if (loadedGlobalRuntimeRevision < 0) {
    // Initial thread startup materializes the first settings snapshot.
    loadedGlobalRuntimeRevision = input.globalRuntimeRevision ?? desiredGlobalRuntimeRevision;
    refreshPending = loadedGlobalRuntimeRevision !== desiredGlobalRuntimeRevision;
  }
}

/**
 * Catalog content is only reloaded by app-server process start.
 * Publish a replacement for new requests while existing turns drain on their original process.
 */
async function ensureCodexRuntimeRestart(
  runtimeDeps: CodexRuntimeRunDeps,
  codexExecutable: string,
  nextModelSlugs: readonly string[],
  nextMcpServerNames: readonly string[],
  nextCatalogFingerprint: string,
  nextConfigFingerprint: string,
  waitOptions: Pick<
    PrepareCodexRuntimeInput,
    "signal" | "onConfigReloadWait" | "globalOnly" | "globalRuntimeRevision"
  > &
    RuntimeBaselineInput,
  reason: CodexRuntimeRestartReason,
): Promise<CodexAppServerClient | undefined> {
  const lifecycle = getGlobalCodexRuntimeLifecycle();
  const client = lifecycle?.getClient();
  if (!client?.isInitialized) {
    // Not started yet — the first start after config write will load this baseline.
    markLoadedGlobalRuntimeBaseline(
      nextModelSlugs,
      nextMcpServerNames,
      nextCatalogFingerprint,
      nextConfigFingerprint,
      waitOptions,
    );
    return undefined;
  }

  waitOptions.signal?.throwIfAborted();
  if (
    waitOptions.globalOnly &&
    waitOptions.globalRuntimeRevision !== undefined &&
    waitOptions.globalRuntimeRevision !== desiredGlobalRuntimeRevision
  )
    return undefined;

  runtimeDeps.onStderr?.(
    `[eco-codex] rolling replacement app-server for ${reason} catalog=${nextCatalogFingerprint.slice(0, 12)}`,
  );
  const replacementClient = await startSharedCodexRuntimeLifecycle(runtimeDeps, codexExecutable, true);
  clearCodexModelCatalogCache();
  markLoadedGlobalRuntimeBaseline(
    nextModelSlugs,
    nextMcpServerNames,
    nextCatalogFingerprint,
    nextConfigFingerprint,
    waitOptions,
  );
  return replacementClient;
}

function buildDenyAllMcpThreadConfig(
  servers: readonly CodexMcpServerForConfigSync[],
): CodexThreadConfigOverrides {
  return {
    features: {
      multi_agent: false,
      hooks: false,
      multi_agent_v2: false,
    },
    mcp_servers: Object.fromEntries(
      servers.map((server) => [server.name.trim(), { enabled: false }]).filter(([name]) => Boolean(name)),
    ),
  };
}

async function startSharedCodexRuntimeLifecycle(
  runtimeDeps: CodexRuntimeRunDeps,
  codexExecutable: string,
  replace = false,
  accountId?: string,
  modelProvider?: string,
  speedCatalog?: { path: string; revision: string },
): Promise<CodexAppServerClient> {
  const revision = JSON.stringify([
    loadedGlobalRuntimeRevision, lastPreparedModelCatalogFingerprint, lastPreparedGlobalConfigFingerprint, speedCatalog?.revision,
  ]);
  const start = accountId
    ? (options: import("./codex-runtime-lifecycle").CodexRuntimeLifecycleOptions) =>
        ensureCodexAccountRuntimeLifecycle(accountId, options, revision)
    : modelProvider
      ? (options: import("./codex-runtime-lifecycle").CodexRuntimeLifecycleOptions) =>
          ensureCodexProviderRuntimeLifecycle(modelProvider, options, revision)
      : replace
        ? replaceGlobalCodexRuntimeLifecycle
        : ensureGlobalCodexRuntimeLifecycle;
  const client = await start({
    ecoDataDir: runtimeDeps.ecoDataDir,
    codexExecutable,
    ...(modelProvider ? { modelProvider } : {}),
    ...(speedCatalog ? { modelCatalogPath: speedCatalog.path } : {}),
    ...(runtimeDeps.onAccountRateLimitsUpdated
      ? { onAccountRateLimitsUpdated: runtimeDeps.onAccountRateLimitsUpdated }
      : {}),
    clientOptions: {
      onServerRequest: (method, params) => approvalBridge?.handleServerRequest(method, params),
    },
    onNotification: (method, params, notificationClient) => {
      if (isCodexTitleNotification(notificationClient, method, params)) return;
      if (params && typeof params === "object") {
        const payload = params as { threadId?: string; thread?: { id?: string } };
        const id = payload.threadId ?? payload.thread?.id;
        if (id) recordCodexRuntimeThreadOwner(id, notificationClient);
      }
      if (method === "thread/name/updated") {
        forwardCodexSessionTitle(runtimeDeps.threadMap, params, runtimeDeps.onCodexThreadName);
      }
      eventAdapter?.dispatch(method, params);
      approvalBridge?.handleNotification(method, params);
      if ((method === "turn/started" || method === "turn/completed") && params && typeof params === "object") {
        const evt = params as { threadId?: string; turn?: { id?: string } };
        const { threadId, turn } = evt;
        const turnId = turn?.id;
        if (typeof threadId === "string" && typeof turnId === "string") {
          // Compact also binds a host route from a notification handler.
          // Observe the evidence after all handlers for this message ran.
          queueMicrotask(() => {
            codexProjectGatewayRoutes.noteNativeTurn(
              notificationClient, threadId, turnId, method === "turn/completed",
            );
            if (method !== "turn/started") return;
            try {
              const attribution = runtimeDeps.threadMap.getThreadAttribution(threadId);
              const isRootThread = !attribution?.parentThreadId;
              const ecoThreadId = isRootThread
                ? runtimeDeps.threadMap.getEcoThreadId(threadId)
                : undefined;
              if (!isRootThread || !ecoThreadId) return;
              runtimeDeps.onCodexNativeTurnStarted?.(ecoThreadId);
            } catch (error) {
              runtimeDeps.onStderr?.(
                `[codex-prediction] turn/started observer failed: ${
                  error instanceof Error ? error.message : String(error)
                }\n`,
              );
            }
          });
        }
      }
      if (method === "turn/completed" && params && typeof params === "object") {
        const id = (params as { threadId?: string }).threadId;
        if (typeof id === "string" && id)
          runtimeDeps.onCodexNativeTurnEnded?.(runtimeDeps.threadMap.getThreadAttribution(id)?.parentThreadId ?? id);
      }
    },
    onRetryNotice: (notice) => eventAdapter?.observeRetryLog(notice),
    onStderr: (chunk) => {
      runtimeDeps.onStderr?.(`[codex app-server] ${chunk}`);
    },
  });
  const clientIdentity = client as CodexAppServerClient & {
    diagnosticInstanceId?: number;
    diagnosticGeneration?: number;
  };
  runtimeDeps.onStderr?.(
    `[eco-codex] app-server client instance=${clientIdentity.diagnosticInstanceId ?? "unknown"} generation=${clientIdentity.diagnosticGeneration ?? "unknown"}`,
  );
  await ensureCodexSkillsExtraRoots(client, resolveCodexSkillExtraRoots());
  return client;
}

function fingerprintPreparedMcpServers(servers: readonly CodexMcpServerForConfigSync[]): string {
  return JSON.stringify(
    servers.map((server) => ({
      name: server.name,
      transport: server.transport,
      command: server.command,
      args: server.args,
      env: server.env,
      url: server.url,
      httpHeaders: server.httpHeaders,
      enabledTools: server.enabledTools,
      startupTimeoutSec: server.startupTimeoutSec,
      toolTimeoutSec: server.toolTimeoutSec,
      toolOutputTokenLimits: server.toolOutputTokenLimits,
    })),
  );
}

/** Live MCP status from Codex app-server (requires lifecycle already started). */
export async function listCodexMcpServerStatus(): Promise<unknown> {
  const client = getGlobalCodexRuntimeLifecycle()?.getClient();
  if (!client?.isInitialized) {
    return { data: [] };
  }
  return client.request("mcpServerStatus/list", {});
}

export async function runThreadRequestWithRuntimeProxy(
  input: RunThreadRequestWithRuntimeProxyInput,
): Promise<ThreadRuntimeProxyResult> {
  const freshConfig = input.resolveRuntimeConfig();
  if (!freshConfig.ok) {
    return { ok: false, reason: freshConfig.reason };
  }

  input.recordRouteFingerprint(input.threadId, freshConfig.routes);

  const requiredProviderIds = [
    ...new Set(
      freshConfig.routes
        .map((route) => route.provider.id.trim())
        .filter((providerId) => providerId.length > 0),
    ),
  ];

  let prepared: PreparedCodexRuntime | undefined;
  let projectGatewayLease: ReturnType<typeof codexProjectGatewayRoutes.begin> | undefined;
  try {
    try {
      const mcpServers = (await input.resolveMcpServers?.()) ?? [];
      const threadEnabledMcpServerNames = (await input.resolveEnabledMcpServerKeys?.()) ?? [];
      const skillConfig = input.resolveSkillConfig?.() ?? [];
      const subagentAvailability = input.resolveSubagentAvailability?.();
      const requiredCatalogRoutes: CodexGatewayCatalogRoute[] = [];
      for (const route of freshConfig.routes) {
        const providerId = route.provider.id.trim();
        const modelId = route.modelId.trim();
        if (!providerId || !modelId) {
          continue;
        }
        requiredCatalogRoutes.push({
          ...(route.candidateModelId ? { candidateModelId: route.candidateModelId } : {}),
          providerId,
          modelId,
          apiCompat: resolveUpstreamApiCompat(route.apiCompat, route.provider.apiCompat),
          displayName: `${route.provider.name} / ${modelId}`,
          ...(route.manualSpec
            ? {
                manualSpec: {
                  ...(route.manualSpec.contextTokens !== undefined
                    ? { contextTokens: route.manualSpec.contextTokens }
                    : {}),
                  ...(route.manualSpec.supportsImageInput !== undefined
                    ? { supportsImageInput: route.manualSpec.supportsImageInput }
                    : {}),
                  ...(route.manualSpec.supportsRemoteCompaction !== undefined
                    ? { supportsRemoteCompaction: route.manualSpec.supportsRemoteCompaction }
                    : {}),
                },
              }
            : {}),
        });
      }
      const systemPromptAppend = input.resolveSystemPromptAppend?.()?.trim();
      const plannerRoute = freshConfig.routes.find((route) => route.role === "main");
      const selectedRoute = plannerRoute ?? freshConfig.routes[0];
      const accountId =
        selectedRoute?.provider.id === "openai" ? input.resolveAccountId?.()?.trim() : undefined;
      if (selectedRoute?.provider.id === "openai" && !accountId) {
        throw new Error("此会话尚未选择 ChatGPT Login 账号，请先选择账号和模型。");
      }
      const webSearchOverride = input.resolveWebSearchOverride?.();
      const projectGatewayBinding = requireDeps().buildProjectGatewayBinding?.(
        input.threadId, freshConfig.routes, input.authorizedProjectRoles,
      );
      if (projectGatewayBinding) projectGatewayLease = codexProjectGatewayRoutes.begin(input.threadId, projectGatewayBinding, {
        ...(input.signal ? { signal: input.signal } : {}),
        childMaxRuntimeMs: resolveOrchestrationGuardrails().maxSubagentRuntimeMs,
      });
      prepared = await prepareCodexRuntime({
        ecoThreadId: input.threadId,
        ...(projectGatewayLease ? { projectGatewayToken: projectGatewayLease.token } : {}),
        ...(accountId ? { accountId } : {}),
        reserveRuntime: true,
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.onConfigReloadWait ? { onConfigReloadWait: input.onConfigReloadWait } : {}),
        agentRegistry: input.resolveAgentRegistry?.(),
        ...(systemPromptAppend ? { systemPromptAppend } : {}),
        ...(input.resolveExecutionConfirmationMode
          ? { executionConfirmationMode: input.resolveExecutionConfirmationMode() }
          : {}),
        ...(input.enableSubagents === false ? { enableSubagents: false } : {}),
        ...(subagentAvailability ? { subagentAvailability } : {}),
        requiredProviderIds,
        ...(selectedRoute ? { mainProviderId: selectedRoute.provider.id } : {}),
        ...(selectedRoute
          ? {
              mainModelId: selectedRoute.modelId,
              ...(selectedRoute.serviceTier ? { mainServiceTier: selectedRoute.serviceTier } : {}),
              ...(selectedRoute.candidateModelId
                ? { mainCandidateModelId: selectedRoute.candidateModelId }
                : {}),
              mainApiCompat: resolveUpstreamApiCompat(
                selectedRoute.apiCompat,
                selectedRoute.provider.apiCompat,
              ),
            }
          : {}),
        ...(selectedRoute?.manualSpec?.supportsImageInput !== undefined
          ? { mainSupportsImageInput: selectedRoute.manualSpec.supportsImageInput }
          : {}),
        mcpServers,
        threadEnabledMcpServerNames,
        skillConfig,
        ...(input.skillDiscoveryCwd ? { skillDiscoveryCwd: input.skillDiscoveryCwd } : {}),
        requiredCatalogRoutes,
        ...(webSearchOverride ? { webSearchOverride } : {}),
      });
      if (projectGatewayLease) {
        const client = prepared.runtimeClient;
        if (!client) throw new Error("无法确认 Codex SubAgents 的运行实例。");
        projectGatewayLease.setOwner(client, async (threadId, turnId) => {
          await client.request("turn/interrupt", { threadId, turnId }, { timeoutMs: 5_000 });
        });
      }
      // Wait for readiness AFTER prepare: reload (when it runs) restarts MCP processes.
      await input.ensureMcpReady?.();
      // The driver passes thread overrides to thread/start and thread/resume.
      // Do not restart the shared app-server or block unrelated active threads.
      bindPreparedCodexRuntimeToThread(input.threadId, prepared);
      if (
        requiredProviderIds.includes("openai") ||
        Object.values(prepared.roleThreadConfigs).some((config) => config.model_provider === "openai")
      ) {
        await requireDeps().ensureAccountReady?.(accountId);
      }
      await input.onPrepared?.(prepared);
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
        ...(input.signal?.aborted ? { aborted: true } : {}),
      };
    }

    const routes = buildDriverRoutesFromRuntime(freshConfig.routes);
    const plannerRoute = freshConfig.routes.find((route) => route.role === "main");
    const attempt: CodexRuntimeAttempt = {
      routes,
      ...(projectGatewayLease ? { recordProjectGatewaySpawn: projectGatewayLease.recordAuthorizedSpawn } : {}),
      ...(plannerRoute && { plannerRoute: { modelId: plannerRoute.modelId } }),
    };

    await input.onProxyReady?.(attempt);
    const result = await input.run(attempt);
    if (!projectGatewayLease) return result;
    const confirmStop = async (failure: Extract<RequestAttemptResult, { ok: false }>) =>
      await projectGatewayLease!.confirmInterruption() ? failure : {
        ...failure, interruptFailed: true,
        reason: "已撤销 SubAgent 的出站线路，但原生 Codex 没有确认停止子任务。",
      };
    if (!result.ok) {
      projectGatewayLease.release();
      return await confirmStop(result);
    }
    // Keep this conversation's run and stop control active until its exact
    // child reaches a terminal state. Other conversations are unaffected.
    const drained = await projectGatewayLease.finishParent();
    if (drained === "finished") return result;
    if (input.signal?.aborted || drained === "cancelled")
      return await confirmStop({ ok: false, reason: "Codex SubAgents 已停止。", aborted: true });
    const reason = drained === "no-native-child" ? "Codex 没有确认该 SubAgent 启动，未自动重派。"
      : drained === "child-timeout" ? "Codex SubAgent 已达到运行时间上限，未自动重派。"
        : drained === "route-changed" ? "此会话的配置已改变，旧 SubAgent 线路已停止。"
          : "Codex 运行实例已退出，未自动重派 SubAgent。";
    return await confirmStop({ ok: false, reason });
  } finally {
    projectGatewayLease?.release();
    prepared?.releaseRuntime?.();
  }
}

export function createCodexRuntimeDriver(
  threadId: string,
  sessionMode: CodexSessionMode,
  options?: {
    orchestrationAppend?: string;
    orchestrationToolPolicy?: CodexToolPolicy;
    existingCodexThreadId?: string;
    threadConfig?: Record<string, unknown>;
    threadConfigAlreadyApplied?: boolean;
    /**
     * Enable mid-turn port hooks for the main eco-thread regular turn only.
     * Subagent spawn paths must leave this false — shared ecoThreadId would clobber ports.
     */
    enableMidTurnPort?: boolean;
    beforeTurnDispatch?: (codexThreadId: string) => void;
    onTurnBound?: (input: {
      ecoThreadId: string;
      codexThreadId: string;
      turnId: string;
      client: CodexAppServerClient;
    }) => void;
    onTurnClosing?: (input: {
      ecoThreadId: string;
      codexThreadId: string;
      turnId?: string;
    }) => void | Promise<void>;
    onTurnClosed?: (input: {
      ecoThreadId: string;
      codexThreadId: string;
      turnId?: string;
    }) => void | Promise<void>;
    injectHistory?: import("@eco/runtime/codex-app-server-driver").CodexInjectHistoryOptions;
  },
): CodexAppServerDriver {
  const runtimeDeps = requireDeps();
  const prepared = preparedRuntimeByThread.get(threadId);
  if (!prepared?.runtimeClient) {
    throw new Error("Codex 会话尚未准备所选供应商的运行实例，请先调用 prepareCodexRuntime()。");
  }
  const existingId =
    options?.existingCodexThreadId?.trim() || runtimeDeps.threadMap.getCodexThreadId(threadId);
  const client = existingId
    ? getCodexRuntimeClientForThread(existingId, prepared.runtimeClient)
    : prepared.runtimeClient;
  if (!client) {
    throw new Error("Codex app-server client is not running. prepareCodexRuntime() must complete first.");
  }

  const orchestrationAppend = options?.orchestrationAppend ?? prepared?.orchestrationAppend;
  const orchestrationToolPolicy = options?.orchestrationToolPolicy ?? prepared?.orchestrationToolPolicy;
  const existingCodexThreadId =
    options?.existingCodexThreadId?.trim() || runtimeDeps.threadMap.getCodexThreadId(threadId);
  const preparedThreadConfig = options?.threadConfig ?? prepared?.threadConfig;
  const controlPlaneConfigApplied = Boolean(
    existingCodexThreadId &&
      preparedThreadConfig &&
      controlPlaneAppliedConfigByClient.get(client)?.get(existingCodexThreadId) === preparedThreadConfig,
  );
  if (controlPlaneConfigApplied && existingCodexThreadId) {
    controlPlaneAppliedConfigByClient.get(client)?.delete(existingCodexThreadId);
  }
  // Feed + approval notifications are owned by the global lifecycle handler in
  // prepareCodexRuntime. Drivers must not register another dispatch path — each
  // extra handler appends the same incremental delta again (N× stutter).
  const enableMidTurn = options?.enableMidTurnPort === true;
  const ownedRoleFiles = Boolean(existingCodexThreadId && runtimeDeps.projectSubagentFileScope?.(threadId));
  const driverOptions: CodexAppServerDriverOptions = {
    client,
    turnRouteRegistry,
    sessionMode,
    forkOnProviderChange: !options?.existingCodexThreadId && !ownedRoleFiles,
    requireSameThreadForConfig: ownedRoleFiles,
    ...(existingCodexThreadId ? { existingCodexThreadId } : {}),
    ...(options?.threadConfigAlreadyApplied || controlPlaneConfigApplied
      ? { threadConfigAlreadyApplied: true }
      : {}),
    ...(orchestrationAppend ? { developerInstructions: orchestrationAppend } : {}),
    ...(orchestrationToolPolicy ? { orchestrationToolPolicy } : {}),
    ...(preparedThreadConfig ? { threadConfig: preparedThreadConfig } : {}),
    ...(prepared.sessionOwnedRoleFiles ? { beforeThreadConfig: (nativeId?: string) =>
      beginPrivateRosterUse(prepared, threadId, client, nativeId) } : {}),
    ...(prepared.projectGuard ? { beforeTurnStart: prepared.projectGuard.verify } : {}),
    ...(options?.beforeTurnDispatch ? { beforeTurnDispatch: options.beforeTurnDispatch } : {}),
    onResumeDiagnostic: (diagnostic: unknown) => {
      runtimeDeps.onStderr?.(`[eco-codex] resume diagnostic ${JSON.stringify(diagnostic)}`);
    },
    onThreadRolloutPath: ({ codexThreadId, rolloutPath }: {
      codexThreadId: string;
      rolloutPath: string;
    }) => {
      rememberCodexRolloutPath(codexThreadId, rolloutPath);
    },
    onThreadMapped: (ecoThreadId: string, codexThreadId: string) => {
      recordCodexRuntimeThreadOwner(codexThreadId, client);
      // Subagent resume passes parent eco id + child Codex id — never remap parent → child.
      const isSubagentCodexThread = Boolean(
        runtimeDeps.threadMap.getThreadAttribution(codexThreadId)?.parentThreadId?.trim(),
      );
      if (!isSubagentCodexThread) {
        runtimeDeps.threadMap.setMapping(ecoThreadId, codexThreadId);
        runtimeDeps.onCodexThreadMapped?.(codexThreadId);
      }
      eventAdapter?.flushAllPendingEvents();
    },
    onThreadName: (ecoThreadId: string, codexThreadId: string, name: string) => {
      if (runtimeDeps.threadMap.getEcoThreadId(codexThreadId) === ecoThreadId) {
        forwardCodexSessionTitle(runtimeDeps.threadMap, {
          threadId: codexThreadId, threadName: name,
        }, runtimeDeps.onCodexThreadName);
      }
    },
    ...(enableMidTurn ? { onTurnBound: evidence => {
      options?.onTurnBound?.(evidence);
      codexProjectGatewayRoutes.notifyHostEvidence(evidence.ecoThreadId);
    } } : {}),
    ...(enableMidTurn && options?.onTurnClosing ? { onTurnClosing: options.onTurnClosing } : {}),
    ...(enableMidTurn && options?.onTurnClosed ? { onTurnClosed: options.onTurnClosed } : {}),
    ...(options?.injectHistory ? { injectHistory: options.injectHistory } : {}),
  };
  const release = retainCodexRuntimeClient(client);
  const driver = new CodexAppServerDriver(driverOptions);
  const dispose = driver.dispose.bind(driver);
  driver.dispose = () => {
    try {
      dispose();
    } finally {
      release();
    }
  };
  return driver;
}

export function clearCodexTurnRoutesForEcoThread(ecoThreadId: string): number {
  const codexThreadId = deps?.threadMap.getCodexThreadId(ecoThreadId.trim());
  return codexThreadId ? turnRouteRegistry.clearThread(codexThreadId) : 0;
}

export function clearAllCodexTurnRoutes(): void {
  turnRouteRegistry.clearAll();
}

export function getCodexTurnRouteRegistry(): CodexTurnRouteRegistry {
  return turnRouteRegistry;
}

export function registerCodexGatewayTurnRoute(
  input: {
    codexThreadId: string;
    turnId: string;
    requestKind: "turn" | "prewarm" | "compaction";
    requestedModel: string;
    providerId: string;
    upstreamModelId: string;
    apiCompat?: RuntimeRoute["apiCompat"];
  },
  registry: CodexTurnRouteRegistry = turnRouteRegistry,
): boolean {
  if (input.requestKind !== "turn") {
    return false;
  }
  const providerId = input.providerId.trim();
  const upstreamModelId = input.upstreamModelId.trim();
  const apiCompat = input.apiCompat;
  if (!providerId || !upstreamModelId || (apiCompat !== undefined && !isChatApiCompat(apiCompat))) {
    return false;
  }
  const alias = parseCodexGatewayModelAlias(input.requestedModel);
  if (alias) {
    if (
      alias.providerId !== providerId ||
      alias.upstreamModelId !== upstreamModelId ||
      (alias.apiCompat && apiCompat && alias.apiCompat !== apiCompat)
    ) {
      return false;
    }
    const resolvedApiCompat = alias.apiCompat ?? apiCompat;
    registry.register(input.codexThreadId, input.turnId, {
      aliasModelId: input.requestedModel.trim(),
      providerId: alias.providerId,
      upstreamModelId: alias.upstreamModelId,
      ...(resolvedApiCompat && { apiCompat: resolvedApiCompat }),
    });
    return true;
  }
  // Candidate IDs carry no wire protocol. Keep the resolved route's protocol so
  // this registration agrees with the driver-owned turn identity.
  registry.register(input.codexThreadId, input.turnId, {
    aliasModelId: input.requestedModel.trim() || upstreamModelId,
    providerId,
    upstreamModelId,
    ...(apiCompat && { apiCompat }),
  });
  return true;
}

export type CodexGatewayTurnRouteRegistrationResult =
  | { status: "registered" }
  | { status: "skipped"; reason: "billing_rejected" | "non_turn_request" }
  | { status: "rejected"; reason: "invalid_exact_route" }
  | { status: "conflict"; error: unknown };

/** Register only usage events that already passed exact attribution and pricing-route resolution. */
export function registerResolvedCodexGatewayTurnRoute(
  input: {
    billingResult:
      | { status: "rejected" }
      | {
          status: "resolved";
          codexThreadId: string;
          turnId: string;
          requestKind: "turn" | "prewarm" | "compaction";
          billingInput: { apiCompat?: RuntimeRoute["apiCompat"] };
        };
    requestedModel: string;
    providerId: string;
    upstreamModelId: string;
  },
  registry: CodexTurnRouteRegistry = turnRouteRegistry,
): CodexGatewayTurnRouteRegistrationResult {
  if (input.billingResult.status !== "resolved") {
    return { status: "skipped", reason: "billing_rejected" };
  }
  if (input.billingResult.requestKind !== "turn") {
    return { status: "skipped", reason: "non_turn_request" };
  }
  try {
    const registered = registerCodexGatewayTurnRoute(
      {
        codexThreadId: input.billingResult.codexThreadId,
        turnId: input.billingResult.turnId,
        requestKind: input.billingResult.requestKind,
        requestedModel: input.requestedModel,
        providerId: input.providerId,
        upstreamModelId: input.upstreamModelId,
        ...(input.billingResult.billingInput.apiCompat && {
          apiCompat: input.billingResult.billingInput.apiCompat,
        }),
      },
      registry,
    );
    return registered ? { status: "registered" } : { status: "rejected", reason: "invalid_exact_route" };
  } catch (error) {
    return { status: "conflict", error };
  }
}

/**
 * Driver for an interrupted subagent: requires attribution map, then
 * `thread/resume` + `turn/start` with followup_task prompt (never thread/start).
 */
function projectSubagentResumeUnavailable(): CodexResumeNotAvailable {
  return new CodexResumeNotAvailable("此对话不允许直接续派 SubAgents。", {
    nextAction: "回到主对话发送新消息；需要指定角色时再用 @。",
  });
}

export function createCodexSubagentResumeDriver(input: {
  /** Parent Eco thread id (Feed / billing attribution). */
  parentEcoThreadId: string;
  /** Subagent agentId (= Codex child thread id). */
  agentId: string;
  sessionMode?: CodexSessionMode;
  orchestrationAppend?: string;
}): { driver: CodexAppServerDriver; followupPromptFor: (task: string) => string; codexThreadId: string } {
  const runtimeDeps = requireDeps();
  if (runtimeDeps.isProjectSubagentThread?.(input.parentEcoThreadId)) {
    throw projectSubagentResumeUnavailable();
  }
  const codexThreadId = requireCodexSubagentThreadId(
    (id) => runtimeDeps.threadMap.getThreadAttribution(id),
    input.agentId,
  );
  const attribution = runtimeDeps.threadMap.getThreadAttribution(codexThreadId);
  const roleId = attribution?.agentRole?.trim();
  const roleThreadConfig = roleId
    ? preparedRuntimeByThread.get(input.parentEcoThreadId)?.roleThreadConfigs[roleId]
    : undefined;
  const roleToolPolicy = roleId
    ? preparedRuntimeByThread.get(input.parentEcoThreadId)?.roleToolPolicies[roleId]
    : undefined;
  if (!roleId || !roleThreadConfig || !roleToolPolicy) {
    throw new CodexResumeNotAvailable(
      `Codex subagent resume cannot reapply the MCP policy for role '${roleId || "unknown"}'.`,
      {
        nextAction:
          "Prepare the parent Mori thread with the same orchestration before resuming this subagent.",
      },
    );
  }
  const driver = createCodexRuntimeDriver(input.parentEcoThreadId, input.sessionMode ?? "agent", {
    existingCodexThreadId: codexThreadId,
    threadConfig: roleThreadConfig,
    threadConfigAlreadyApplied: true,
    orchestrationToolPolicy: roleToolPolicy,
    ...(input.orchestrationAppend ? { orchestrationAppend: input.orchestrationAppend } : {}),
  });
  return {
    driver,
    codexThreadId,
    followupPromptFor: (task: string) => buildCodexSubagentFollowupPrompt(codexThreadId, task),
  };
}

function requireDeps(): CodexRuntimeRunDeps {
  if (!deps) {
    throw new Error("Codex runtime is not configured. Call configureCodexRuntimeRun() during app startup.");
  }
  return deps;
}

function getCodexModelCatalogService(): CodexModelCatalogService {
  if (modelCatalogService) {
    return modelCatalogService;
  }
  const runtimeDeps = requireDeps();

  modelCatalogService = new CodexModelCatalogService({
    getLiveClient: () => getGlobalCodexRuntimeLifecycle()?.getClient(),
    createTemporaryLifecycle: () => {
      const codexExecutable = resolveCodexExecutable();
      if (!codexExecutable) {
        throw new Error(
          "Codex model catalog is unavailable because the Codex CLI executable could not be resolved.",
        );
      }
      return new CodexRuntimeLifecycle({
        ecoDataDir: runtimeDeps.ecoDataDir,
        codexExecutable,
        onStderr: (chunk) => runtimeDeps.onStderr?.(`[codex model/list] ${chunk}`),
      });
    },
  });
  return modelCatalogService;
}

/** User-visible messages and tool lifecycle events publish immediately. */
export function isCodexStreamingProjectionEvent(event: ThreadRunEventInput): boolean {
  return event.eventType === "thinking.delta";
}

function getProjectCodexCandidates(): string[] {
  const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const workspaceRoot = path.resolve(appRoot, "../..");
  const cwdWorkspaceRoot = path.resolve(process.cwd(), "../..");
  const binNames =
    process.platform === "win32" ? (["codex.exe", "codex.cmd"] as const) : (["codex"] as const);
  return uniquePaths(
    binNames.flatMap((binName) => [
      path.join(process.cwd(), "node_modules", ".bin", binName),
      path.join(appRoot, "node_modules", ".bin", binName),
      path.join(workspaceRoot, "node_modules", ".bin", binName),
      path.join(cwdWorkspaceRoot, "node_modules", ".bin", binName),
    ]),
  );
}

function resolveCodexExecutableFromPath(): string | undefined {
  const command = process.platform === "win32" ? "where" : "which";
  try {
    const resolved = execFileSync(command, ["codex"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    return resolved;
  } catch {
    return undefined;
  }
}

function isRunnableCodexExecutable(filePath: string): boolean {
  if (!isExecutableFile(filePath)) {
    return false;
  }
  return probeCliVersionExecutable(filePath);
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

function uniquePaths(paths: readonly string[]): string[] {
  return [...new Set(paths)];
}
