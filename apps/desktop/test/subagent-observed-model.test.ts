import { expect, test } from "bun:test";
import { projectBillingFromUsageLedger } from "../src/main/billing-projector";
import { buildThreadRunProjection } from "../src/main/conversation-v2-runtime-projection";
import { resolveSingleUsageBillingArtifacts } from "../src/main/usage-billing-artifacts";
import { USAGE_LEDGER_OBSERVED_MODEL_ID, type AgentInstanceRecord } from "../src/main/usage-ledger";
import { buildConversationV2OnlyProjection } from "../src/renderer/ActivityLogView";
import { readObservedSubagentModel } from "../src/renderer/subagent-observed-model";

const usage = { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheCreationTokens: 0 };
const threadId = "thread-synthetic";

async function event(
  agentId: string,
  source: "pi" | "proxy" | "sdk",
  modelId?: string,
  responseReportedModelId?: string,
) {
  const key = `${source}:${agentId}:${modelId ?? "missing"}`;
  return (await resolveSingleUsageBillingArtifacts({
    threadId,
    agentId,
    source,
    ...(responseReportedModelId && { responseReportedModelId }),
    role: "coder",
    ...(modelId && { modelId }),
    requestKey: key,
    sourceEventId: key,
    usage,
    runtimeRoutes: [],
    lookupPricing: async () => null,
  })).ledgerEvent;
}

test("only a finalized observed model attributed to the exact subagent reaches activity and details", async () => {
  const baseTime = "2026-01-01T00:00:00.000Z";
  const agents: AgentInstanceRecord[] = [
    "pi", "claude", "sdk-only", "missing", "ambiguous", "unattributed", "role-only", "legacy-proxy", "acp",
  ].map((agentId) => ({
    threadId,
    agentId,
    role: "coder",
    kind: "subagent",
    status: "stopped",
    startedAt: baseTime,
    updatedAt: baseTime,
  }));
  const events = await Promise.all([
    event("pi", "pi", "actual-pi"),
    event("claude", "sdk", "sdk-billing-label"),
    event("claude", "proxy", "requested-claude", "actual-claude"),
    event("sdk-only", "sdk", "configured-model"),
    event("missing", "pi"),
    event("role-only", "proxy", "billing-role-inference"),
    event("legacy-proxy", "proxy", "legacy-route").then(row => ({
      ...row, metadata: { ...row.metadata, [USAGE_LEDGER_OBSERVED_MODEL_ID]: "legacy-route" },
    })),
    event("ambiguous", "proxy", "route-one", "actual-one"),
    event("ambiguous", "proxy", "route-two", "actual-two"),
    event("unattributed", "proxy", "requested-unconfirmed", "not-confirmed").then((row) => ({
      ...row,
      attribution: { status: "unattributed" as const, reason: "agent_id_missing" },
    })),
  ]);
  expect(events[2]?.modelId).toBe("requested-claude");
  const { snapshot } = projectBillingFromUsageLedger({ agents, events });
  expect(snapshot).toBeDefined();
  const projection = buildThreadRunProjection({
    threadId,
    status: "completed",
    attempts: [],
    agents,
    events: [],
    ...(snapshot && { billing: snapshot }),
  });
  const child = (id: string) => {
    const row = projection.agents.find((agent) => agent.agentId === id);
    expect(row).toBeDefined();
    return row!;
  };
  expect(readObservedSubagentModel(child("pi"))).toBe("actual-pi");
  expect(readObservedSubagentModel(child("claude"))).toBe("actual-claude");
  expect(child("sdk-only").usage?.modelId).toBe("configured-model");
  for (const id of ["sdk-only", "missing", "ambiguous", "unattributed", "role-only", "legacy-proxy", "acp"]) {
    expect(readObservedSubagentModel(child(id))).toBeUndefined();
  }
  expect(readObservedSubagentModel({ kind: "main", usage: { ...usage, ecoCostUsd: 0, observedModelId: "parent" } })).toBeUndefined();

  // The production renderer reconstructs agents from durable V2 state, while usage
  // arrives later as projection extras. Sharing a role must not share evidence.
  const v2 = buildConversationV2OnlyProjection({
    conversationId: threadId,
    messages: new Map(),
    runs: new Map(),
    tools: new Map(),
    details: new Map(),
    agents: new Map(agents.map((row) => [row.agentId, {
      agentId: row.agentId,
      conversationId: threadId,
      role: row.role,
      kind: "subagent",
      status: "completed",
      versionSeq: 1,
    }])),
    projectionExtras: { requestSpans: [], ...(snapshot && { billing: snapshot }) },
    historyRevision: 0,
  });
  const models = (rows: typeof v2.agents) =>
    Object.fromEntries(rows.map((row) => [row.agentId, readObservedSubagentModel(row)]));
  expect(models(v2.agents)).toEqual(models(projection.agents));

});
