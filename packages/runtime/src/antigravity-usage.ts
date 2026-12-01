import type { ParsedUsage } from "./usage.js";

/** AGY's prompt result reports disjoint token buckets. Thoughts are already in output. */
export function parseAntigravityPromptUsage(raw: unknown): ParsedUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const usage = raw as Record<string, unknown>;
  const tokenCount = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value : undefined;
  const inputTokens = tokenCount(usage.inputTokens);
  const outputTokens = tokenCount(usage.outputTokens);
  const cacheReadTokens = tokenCount(usage.cachedReadTokens ?? 0);
  const cacheCreationTokens = tokenCount(usage.cachedWriteTokens ?? 0);
  const reasoningTokens = tokenCount(usage.thoughtTokens ?? 0);
  if (inputTokens === undefined || outputTokens === undefined || cacheReadTokens === undefined ||
    cacheCreationTokens === undefined || reasoningTokens === undefined || reasoningTokens > outputTokens) return null;
  const total = inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens;
  if (total === 0 || (usage.totalTokens !== undefined && usage.totalTokens !== total)) return null;
  return { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, ...(reasoningTokens ? { reasoningTokens } : {}) };
}
