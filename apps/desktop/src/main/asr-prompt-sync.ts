import { normalizeAsrSystemPrompt } from "../shared/asr";

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Absence is a no-op; an explicitly synchronized empty string clears the prompt. */
export function readSyncedAsrSystemPrompt(payload: unknown): string | undefined {
  const envelope = record(payload);
  if (!envelope) return undefined;
  if (typeof envelope.asrPrompt === "string") return normalizeAsrSystemPrompt(envelope.asrPrompt);
  if (envelope.asrPrompt !== undefined) return undefined;

  // Legacy v1/v2 exported a stack of local profiles. Read the previously selected profile's
  // prompt only. Never synthesize a selection from archive order, a model name, or a credential.
  const legacy = record(envelope.asr);
  if (!legacy || typeof legacy.activeProfileId !== "string" || !legacy.activeProfileId) return undefined;
  if (!Array.isArray(legacy.profiles)) return undefined;
  const active = legacy.profiles.map(record).filter((item) => item?.id === legacy.activeProfileId);
  const prompt = active.length === 1 ? active[0]?.systemPrompt : undefined;
  return typeof prompt === "string" ? normalizeAsrSystemPrompt(prompt) : undefined;
}
