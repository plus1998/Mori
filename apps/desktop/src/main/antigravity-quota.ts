import type { AntigravityAccountQuota } from "../shared/ipc";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseAntigravityQuota(output: string, fetchedAt: number): AntigravityAccountQuota {
  const invalid = () => new Error("Antigravity CLI returned an invalid quota response.");
  let result: unknown;
  try {
    result = JSON.parse(output);
  } catch {
    throw invalid();
  }
  if (!isRecord(result) || result.status !== "SUCCESS" || !isRecord(result.command) ||
    result.command.name !== "usage" || !isRecord(result.command.data) || !Array.isArray(result.command.data.groups)) {
    throw invalid();
  }

  const windows: AntigravityAccountQuota["windows"] = [];
  const ids = new Set<string>();
  for (const group of result.command.data.groups) {
    if (!isRecord(group) || typeof group.name !== "string" || !group.name.trim() || !Array.isArray(group.buckets)) {
      throw invalid();
    }
    for (const bucket of group.buckets) {
      if (!isRecord(bucket) || typeof bucket.id !== "string" || !bucket.id.trim() || ids.has(bucket.id) ||
        typeof bucket.name !== "string" || !bucket.name.trim() ||
        typeof bucket.window !== "string" || !bucket.window.trim() ||
        typeof bucket.remaining_fraction !== "number" || !Number.isFinite(bucket.remaining_fraction) ||
        bucket.remaining_fraction < 0 || bucket.remaining_fraction > 1) {
        throw invalid();
      }
      ids.add(bucket.id);
      const timestamp = typeof bucket.reset_time === "string" ? Date.parse(bucket.reset_time) : NaN;
      windows.push({
        id: bucket.id,
        group: group.name,
        name: bucket.name,
        window: bucket.window,
        remainingFraction: bucket.remaining_fraction,
        ...(Number.isFinite(timestamp) && timestamp > 0 ? { resetAt: timestamp } : {}),
      });
    }
  }
  if (!windows.length) throw new Error("Antigravity CLI did not report any quota windows.");
  return { fetchedAt, windows };
}

export function parseCachedAntigravityQuota(raw: unknown): AntigravityAccountQuota | undefined {
  if (!isRecord(raw) || typeof raw.fetchedAt !== "number" || !Number.isFinite(raw.fetchedAt) || raw.fetchedAt <= 0 ||
    !Array.isArray(raw.windows) || !raw.windows.length) {
    return undefined;
  }
  const windows: AntigravityAccountQuota["windows"] = [];
  const ids = new Set<string>();
  for (const bucket of raw.windows) {
    if (!isRecord(bucket) || typeof bucket.id !== "string" || !bucket.id.trim() || ids.has(bucket.id) ||
      typeof bucket.group !== "string" || !bucket.group.trim() ||
      typeof bucket.name !== "string" || !bucket.name.trim() ||
      typeof bucket.window !== "string" || !bucket.window.trim() ||
      typeof bucket.remainingFraction !== "number" || !Number.isFinite(bucket.remainingFraction) ||
      bucket.remainingFraction < 0 || bucket.remainingFraction > 1 ||
      (bucket.resetAt !== undefined && (typeof bucket.resetAt !== "number" || !Number.isFinite(bucket.resetAt) || bucket.resetAt <= 0))) {
      return undefined;
    }
    ids.add(bucket.id);
    windows.push({
      id: bucket.id,
      group: bucket.group,
      name: bucket.name,
      window: bucket.window,
      remainingFraction: bucket.remainingFraction,
      ...(bucket.resetAt !== undefined ? { resetAt: bucket.resetAt } : {}),
    });
  }
  return { fetchedAt: raw.fetchedAt, windows };
}
