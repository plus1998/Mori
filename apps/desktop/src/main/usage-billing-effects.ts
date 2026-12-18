import { formatUsageBadge, type ParsedUsage } from "@eco/runtime";
import type { RuntimeAgentRole, ThreadBillingSnapshot, ThreadUsageSnapshot } from "../shared/ipc";
import { MANAGED_CLAUDE_SDK_DIAGNOSTIC } from "../shared/ledger-events-display";
import { buildUsageSnapshotForRole } from "./billing-orchestration";
import { readBillingRole, readRouteRole } from "./proxy-usage-pending-settlement";
import type { SdkSessionUsageContext } from "./sdk-session-usage-ledger";
import {
  buildSubagentContextObservationInput,
  resolveSubagentBillingMetricsContext,
} from "./subagent-billing-metrics-effects";
import type { SubagentMetricsRegistry } from "./subagent-metrics-registry";
import type {
  ResolvedSdkRunBillingModel,
  SdkStreamPartialBillingArtifacts,
  SingleUsageBillingArtifacts,
  UsageBillingContextUpdate,
} from "./usage-billing-artifacts";
import type { UsageContextService } from "./usage-context-effects";
import { buildSdkUsageLedgerEvents } from "./usage-ledger-adapters";
import type { UsageLedgerCoordinator } from "./usage-ledger-coordinator";
import type { UsageLegacyBillingAccumulator } from "./usage-legacy-billing";

export interface UsageBillingUpdatedEvent {
  threadId: string;
  role: RuntimeAgentRole;
  badge: string;
  payload: {
    usage: ThreadUsageSnapshot;
    totalCostUsd: number;
    billing: ThreadBillingSnapshot;
    modelId?: string;
  };
}

export interface UsageBillingEffectsServices {
  reportSdkBillingWarning?(threadId: string, warning: string): void;
  context: UsageContextService;
  usageLedger: Pick<
    UsageLedgerCoordinator,
    "appendEvents" | "resolveV2BillingSnapshot" | "reconcileShadow" | "registerProxyPendingAttribution"
  > &
    Partial<Pick<UsageLedgerCoordinator, "persistSubagentBillingEntries" | "appendSdkSessionUsage">>;
  /** Legacy-only test/compatibility seam. V2 production billing never reads it. */
  accumulator?: UsageLegacyBillingAccumulator;
  subagentMetrics: Pick<SubagentMetricsRegistry, "recordContextObservation" | "recordSdkUsage">;
  emitUsageUpdated(event: UsageBillingUpdatedEvent): void;
  schedulePersistThreadMetrics(threadId: string): void;
}

export interface ApplySingleUsageBillingEffectsInput {
  threadId: string;
  artifacts: SingleUsageBillingArtifacts;
  updateContext: boolean;
  agentId?: string;
  messageId?: string;
  sourceReportedCostUsd?: number;
  reconciliationOnly?: boolean;
  fillSdkPrimaryForSubagent?: boolean;
}

export interface ApplySdkStreamPartialBillingEffectsInput {
  threadId: string;
  usage: ParsedUsage;
  artifacts: SdkStreamPartialBillingArtifacts;
  subagentAgentId?: string;
  updateContext?: boolean;
}

export async function applySdkStreamPartialBillingEffects(
  services: UsageBillingEffectsServices,
  input: ApplySdkStreamPartialBillingEffectsInput,
): Promise<void> {
  services.usageLedger.appendEvents([input.artifacts.ledgerEvent]);

  const contextUpdated = await services.context.applyUpdate({
    threadId: input.threadId,
    usage: input.usage,
    ...(input.updateContext !== undefined ? { updateContext: input.updateContext } : {}),
    ...(input.artifacts.contextUpdate && { contextUpdate: input.artifacts.contextUpdate }),
    ...(input.subagentAgentId && { agentId: input.subagentAgentId }),
  });
  if (!contextUpdated) {
    return;
  }

  services.context.emitLive(input.threadId);
}

export async function applySingleUsageBillingEffects(
  services: UsageBillingEffectsServices,
  input: ApplySingleUsageBillingEffectsInput,
): Promise<ThreadBillingSnapshot> {
  const { artifacts } = input;
  services.usageLedger.appendEvents([artifacts.ledgerEvent]);
  if (artifacts.ledgerEvent.attribution.status === "pending") {
    services.usageLedger.registerProxyPendingAttribution(input.threadId, {
      eventId: artifacts.ledgerEvent.id,
      requestKey: artifacts.requestKey,
      routeRole: readRouteRole(artifacts.ledgerEvent),
      billingRole: readBillingRole(artifacts.ledgerEvent),
      observedAt: artifacts.ledgerEvent.observedAt,
      ...(artifacts.ledgerEvent.parentToolUseId && {
        parentToolUseId: artifacts.ledgerEvent.parentToolUseId,
      }),
      ...(artifacts.ledgerEvent.sdkMessageId && {
        messageId: artifacts.ledgerEvent.sdkMessageId,
      }),
    });
  }

  const pendingExactAttribution = artifacts.ledgerEvent.attribution.status === "pending" && !input.agentId;
  await services.context.applyUpdate({
    threadId: input.threadId,
    usage: artifacts.delta,
    updateContext: pendingExactAttribution ? false : input.updateContext,
    ...(artifacts.contextUpdate && { contextUpdate: artifacts.contextUpdate }),
    ...(input.agentId && { agentId: input.agentId }),
    ...(input.messageId && { messageId: input.messageId }),
  });

  const monitorSnap = services.context.getSnapshot(input.threadId);
  const subagentContext = resolveSubagentBillingMetricsContext({
    role: artifacts.billingRole,
    ...(input.agentId && { agentId: input.agentId }),
    snapshot: monitorSnap,
    fallbackUsage: artifacts.delta,
  });
  if (subagentContext) {
    services.subagentMetrics.recordContextObservation(
      input.threadId,
      buildSubagentContextObservationInput(subagentContext, {
        ...(artifacts.resolvedModelId && { modelId: artifacts.resolvedModelId }),
        requestKey: artifacts.requestKey,
      }),
    );
  }
  services.usageLedger.persistSubagentBillingEntries?.(input.threadId);

  const billing = services.usageLedger.resolveV2BillingSnapshot(input.threadId, artifacts.plannerModelLabel);
  services.usageLedger.reconcileShadow(input.threadId, billing);

  const snapshot = buildUsageSnapshotForRole({
    usage: artifacts.parsedUsage,
    role: artifacts.billingRole,
    ...(monitorSnap && { monitorSnap }),
    ...(artifacts.parsedUsage.modelId && { modelId: artifacts.parsedUsage.modelId }),
    fallbackContext: input.updateContext ? "estimate" : "none",
  });

  services.emitUsageUpdated({
    threadId: input.threadId,
    role: artifacts.billingRole,
    badge: formatUsageBadge(artifacts.parsedUsage),
    payload: {
      usage: snapshot,
      totalCostUsd: billing.sourceReportedCostUsd,
      billing,
      ...(artifacts.parsedUsage.modelId && { modelId: artifacts.parsedUsage.modelId }),
    },
  });

  services.schedulePersistThreadMetrics(input.threadId);
  services.context.emitLive(input.threadId);
  return billing;
}

export interface ApplySdkRunBillingEffectsInput {
  managedClaudeProviderUsage?: true;
  sdkSessionUsage?: SdkSessionUsageContext;
  threadId: string;
  role: RuntimeAgentRole;
  requestKey: string;
  models: readonly ResolvedSdkRunBillingModel[];
  billingRole: RuntimeAgentRole;
  contextUsage: ParsedUsage;
  updateContext: boolean;
  totalCostUsd?: number;
  plannerModelLabel?: string;
  runAttemptId?: string;
  parentToolUseId?: string;
  ledgerAgentId?: string;
  resolvedSubagentId?: string;
  contextUpdate?: UsageBillingContextUpdate;
}

export async function applySdkRunBillingEffects(
  services: UsageBillingEffectsServices,
  input: ApplySdkRunBillingEffectsInput,
): Promise<ThreadBillingSnapshot> {
  const ledgerInput = {
    threadId: input.threadId,
    role: input.role,
    requestKey: input.managedClaudeProviderUsage ? MANAGED_CLAUDE_SDK_DIAGNOSTIC + input.requestKey : input.requestKey,
    models: input.models,
    ...(input.totalCostUsd !== undefined && { totalCostUsd: input.totalCostUsd }),
    ...(input.runAttemptId && { runAttemptId: input.runAttemptId }),
    ...(input.ledgerAgentId && { agentId: input.ledgerAgentId }),
    ...(input.parentToolUseId && { parentToolUseId: input.parentToolUseId }),
    metadata: {
      path: "processSdkRunBilling",
      ...(input.managedClaudeProviderUsage && { managedClaudeProviderUsage: true }),
    },
  };
  if (input.sdkSessionUsage) {
    if (!services.usageLedger.appendSdkSessionUsage)
      throw new Error("SDK session usage settlement is unavailable");
    const warnings = services.usageLedger.appendSdkSessionUsage({
      ...ledgerInput,
      session: input.sdkSessionUsage,
    });
    for (const warning of warnings) services.reportSdkBillingWarning?.(input.threadId, warning);
  } else {
    services.usageLedger.appendEvents(buildSdkUsageLedgerEvents(ledgerInput));
  }

  await services.context.applyUpdate({
    threadId: input.threadId,
    usage: input.contextUsage,
    updateContext: input.updateContext,
    ...(input.contextUpdate && { contextUpdate: input.contextUpdate }),
    ...(input.resolvedSubagentId && { agentId: input.resolvedSubagentId }),
  });

  const monitorSnap = services.context.getSnapshot(input.threadId);
  const primaryModel = input.models[0];
  const subagentContext = resolveSubagentBillingMetricsContext({
    role: input.billingRole,
    ...(input.resolvedSubagentId && { agentId: input.resolvedSubagentId }),
    snapshot: monitorSnap,
    fallbackUsage: input.contextUsage,
  });
  if (subagentContext) {
    services.subagentMetrics.recordContextObservation(
      input.threadId,
      buildSubagentContextObservationInput(subagentContext, {
        ...(input.parentToolUseId && { parentToolUseId: input.parentToolUseId }),
        ...(primaryModel?.modelId && { modelId: primaryModel.modelId }),
        requestKey: input.requestKey,
      }),
    );
  }
  services.usageLedger.persistSubagentBillingEntries?.(input.threadId);

  const billing = services.usageLedger.resolveV2BillingSnapshot(input.threadId, input.plannerModelLabel);
  services.usageLedger.reconcileShadow(input.threadId, billing);

  const snapshot = buildUsageSnapshotForRole({
    usage: input.contextUsage,
    role: input.billingRole,
    ...(monitorSnap && { monitorSnap }),
    fallbackContext: "none",
    ...(primaryModel?.modelId && { modelId: primaryModel.modelId }),
  });

  services.emitUsageUpdated({
    threadId: input.threadId,
    role: input.billingRole,
    badge: formatUsageBadge(input.contextUsage),
    payload: {
      usage: snapshot,
      totalCostUsd: billing.sourceReportedCostUsd,
      billing,
      ...(primaryModel?.modelId && { modelId: primaryModel.modelId }),
    },
  });

  services.schedulePersistThreadMetrics(input.threadId);
  services.context.emitLive(input.threadId);
  return billing;
}
