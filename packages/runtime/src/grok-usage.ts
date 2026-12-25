import type { ParsedUsage } from "./usage.js";

export interface GrokTurnModelUsage {
  modelId: string;
  usage: ParsedUsage;
  modelCalls: number;
}

export interface GrokTurnUsage {
  turnNumber: number;
  turnId?: string;
  endedAt?: string;
  primaryModelId?: string;
  models: GrokTurnModelUsage[];
}

export interface GrokSessionUsage {
  sessionId: string;
  updatedAt?: string;
  turns: GrokTurnUsage[];
}

function readNonNegativeSafeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

/**
 * Convert a single Grok `usage.json` counter block into disjoint token buckets.
 *
 * Verified against `grok 2.0.25 [unified]`: `inputTokens` includes `cachedReadTokens`
 * (and `cacheCreationTokens` when present). If cache counts exceed `inputTokens`,
 * return `null` instead of clamping so schema changes surface loudly.
 */
function parseGrokModelUsageCounters(raw: unknown): { usage: ParsedUsage; modelCalls: number } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const fullInput = readNonNegativeSafeInt(record.inputTokens);
  const outputTokens = readNonNegativeSafeInt(record.outputTokens);
  const cacheReadTokens = readNonNegativeSafeInt(record.cachedReadTokens ?? 0);
  const cacheCreationTokens = readNonNegativeSafeInt(record.cacheCreationTokens ?? 0);
  const reasoningTokens = readNonNegativeSafeInt(record.reasoningTokens ?? 0);
  const modelCalls = readNonNegativeSafeInt(record.modelCalls ?? 0);
  if (
    fullInput === undefined ||
    outputTokens === undefined ||
    cacheReadTokens === undefined ||
    cacheCreationTokens === undefined ||
    reasoningTokens === undefined ||
    modelCalls === undefined
  ) {
    return null;
  }
  const cacheInput = cacheReadTokens + cacheCreationTokens;
  if (cacheInput > fullInput) return null;
  const inputTokens = fullInput - cacheInput;
  const total = inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens;
  if (total === 0) return null;
  if (record.totalTokens !== undefined) {
    const reportedTotal = readNonNegativeSafeInt(record.totalTokens);
    if (reportedTotal === undefined || reportedTotal !== total) return null;
  }
  return {
    modelCalls,
    usage: {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens,
      ...(reasoningTokens > 0 ? { reasoningTokens } : {}),
    },
  };
}

/**
 * Parse Grok 2.x persisted `<GROK_HOME>/agent-host/sessions/<sessionId>/usage.json`.
 * Returns `null` when missing required fields or when token invariants fail.
 */
export function parseGrokSessionUsageJson(raw: unknown): GrokSessionUsage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const root = raw as Record<string, unknown>;
  const sessionId = typeof root.sessionId === "string" && root.sessionId.trim() ? root.sessionId.trim() : "";
  if (!sessionId || !Array.isArray(root.turns)) return null;

  const turns: GrokTurnUsage[] = [];
  for (const entry of root.turns) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const turn = entry as Record<string, unknown>;
    const turnNumber = readNonNegativeSafeInt(turn.turnNumber);
    if (turnNumber === undefined || turnNumber <= 0) continue;
    const turnId = typeof turn.turnId === "string" && turn.turnId.trim() ? turn.turnId.trim() : undefined;
    const endedAt = typeof turn.endedAt === "string" && turn.endedAt.trim() ? turn.endedAt.trim() : undefined;
    const primaryModelId =
      typeof turn.primaryModelId === "string" && turn.primaryModelId.trim()
        ? turn.primaryModelId.trim()
        : undefined;

    const models: GrokTurnModelUsage[] = [];
    const modelUsage = turn.modelUsage;
    if (modelUsage && typeof modelUsage === "object" && !Array.isArray(modelUsage)) {
      for (const [modelId, bucket] of Object.entries(modelUsage as Record<string, unknown>)) {
        const parsed = parseGrokModelUsageCounters(bucket);
        if (!parsed) continue;
        models.push({
          modelId: modelId.trim() || primaryModelId || "unknown",
          usage: parsed.usage,
          modelCalls: parsed.modelCalls,
        });
      }
    }
    if (models.length === 0) {
      const fallbackParsed = parseGrokModelUsageCounters(turn);
      if (fallbackParsed) {
        models.push({
          modelId: primaryModelId ?? "unknown",
          usage: fallbackParsed.usage,
          modelCalls: fallbackParsed.modelCalls,
        });
      }
    }
    if (models.length === 0) continue;
    turns.push({
      turnNumber,
      ...(turnId ? { turnId } : {}),
      ...(endedAt ? { endedAt } : {}),
      ...(primaryModelId ? { primaryModelId } : {}),
      models,
    });
  }

  return {
    sessionId,
    ...(typeof root.updatedAt === "string" && root.updatedAt.trim() ? { updatedAt: root.updatedAt.trim() } : {}),
    turns,
  };
}

/**
 * Extract the selected model's context window size from Grok ACP `session/new`,
 * `session/load`, or `_x.ai/models/update` payloads (`availableModels[*]._meta.totalContextTokens`).
 */
export function parseGrokModelContextLimit(
  payload: unknown,
  preferredModelId?: string,
): { limit: number; modelId?: string } | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  const modelsContainer =
    record.models && typeof record.models === "object" && !Array.isArray(record.models)
      ? (record.models as Record<string, unknown>)
      : record;
  const availableModels = modelsContainer.availableModels;
  if (!Array.isArray(availableModels) || availableModels.length === 0) return undefined;

  const currentModelId =
    preferredModelId?.trim() ||
    (typeof modelsContainer.currentModelId === "string" ? modelsContainer.currentModelId.trim() : "");

  const extract = (entry: unknown): { limit: number; modelId?: string } | undefined => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
    const model = entry as Record<string, unknown>;
    const meta = model._meta;
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) return undefined;
    const total = readNonNegativeSafeInt((meta as Record<string, unknown>).totalContextTokens);
    if (total === undefined || total <= 0) return undefined;
    const modelId = typeof model.modelId === "string" && model.modelId.trim() ? model.modelId.trim() : undefined;
    return { limit: total, ...(modelId ? { modelId } : {}) };
  };

  if (currentModelId) {
    const matched = availableModels.find(
      (entry) => entry && typeof entry === "object" && (entry as { modelId?: unknown }).modelId === currentModelId,
    );
    const parsed = extract(matched);
    if (parsed) return parsed;
  }

  if (availableModels.length === 1) {
    return extract(availableModels[0]);
  }
  return undefined;
}

/**
 * Matches Grok 2.x ACP rate-limit / quota exhaustion errors.
 * Verified on `grok 2.0.25`: JSON-RPC `-32003` with `Rate limited` /
 * `"You've hit your usage limit: ..."` / `rate_limited_changeable`.
 */
export function isGrokQuotaExhaustedError(reason: string): boolean {
  const trimmed = reason.trim();
  if (!trimmed) return false;
  return (
    /\byou(?:'|’)?ve hit your usage limit\b/i.test(trimmed) ||
    /\brate_limited_changeable\b/i.test(trimmed) ||
    /\busage limit\b/i.test(trimmed) && /\b(?:rate limit|limit reached|exceeded|upgrade)\b/i.test(trimmed) ||
    /(?<!\d)-32003(?!\d)/.test(trimmed) && /\brate limited\b/i.test(trimmed)
  );
}
