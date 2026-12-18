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

function slugifyQuotaPart(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

function inferAcpUsageWindow(name: string): string {
  if (/\bweekly\b/iu.test(name)) return "weekly";
  if (/\b(?:five\s+hour|5\s*-?\s*hour|5h)\b/iu.test(name)) return "5h";
  return slugifyQuotaPart(name) || name.trim().toLowerCase();
}

function inferAcpUsageBucketId(group: string, window: string, name: string): string {
  const normalizedGroup = group.trim().toLowerCase();
  const prefix = normalizedGroup === "gemini models"
    ? "gemini"
    : normalizedGroup === "claude and gpt models"
      ? "3p"
      : slugifyQuotaPart(group) || "group";
  const suffix = slugifyQuotaPart(window) || slugifyQuotaPart(name) || "window";
  return `${prefix}-${suffix}`;
}

function parseAcpUsageResetTime(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // Standard ISO-8601 timestamp (if upstream switches to ISO format).
  if (/^\d{4}-\d{2}-\d{2}T/u.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  // Go `2006-01-02 15:04 MST` (or with seconds / numeric offset) emitted by `agy acp` `/usage`
  // in the child process's local OS timezone (same timezone as Mori).
  const match = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?(?:\s+(.+))?$/u.exec(trimmed);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const tz = match[7]?.trim();
  if (
    month < 1 || month > 12 || day < 1 || day > 31 ||
    hour > 23 || minute > 59 || second > 59
  ) {
    return undefined;
  }
  if (tz && /^(?:UTC|GMT|Z)$/iu.test(tz)) {
    const utc = Date.UTC(year, month - 1, day, hour, minute, second);
    return Number.isFinite(utc) && utc > 0 ? utc : undefined;
  }
  if (tz) {
    const offsetMatch = /^([+-])(\d{2}):?(\d{2})$/u.exec(tz);
    if (offsetMatch) {
      const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? "00"}${offsetMatch[1]}${offsetMatch[2]}:${offsetMatch[3]}`;
      const parsed = Date.parse(iso);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
    }
  }
  const local = new Date(year, month - 1, day, hour, minute, second);
  const timestamp = local.getTime();
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : undefined;
}

/**
 * Strictly parses the `### Quota` section emitted by `agy acp` (>= 1.5.31) `/usage`.
 * Rejects malformed, partial, or non-percentage outputs so callers fall back to `agy usage --json`.
 */
export function parseAntigravityAcpUsageMarkdown(markdown: string, fetchedAt: number): AntigravityAccountQuota {
  const invalid = () => new Error("Antigravity ACP /usage returned an invalid quota response.");
  if (typeof markdown !== "string" || !markdown.trim()) throw invalid();
  const lines = markdown.replace(/\r\n/gu, "\n").split("\n");
  const quotaHeadingIndex = lines.findIndex(line => /^###\s+Quota\s*$/iu.test(line.trim()));
  if (quotaHeadingIndex === -1) throw invalid();

  const windows: AntigravityAccountQuota["windows"] = [];
  const ids = new Set<string>();
  let currentGroup: string | undefined;

  for (let i = quotaHeadingIndex + 1; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^#{1,6}\s+/u.test(trimmed)) break;

    const groupMatch = /^-\s+\*\*(.+?)\*\*\s*$/u.exec(rawLine);
    if (groupMatch) {
      const groupName = groupMatch[1]?.trim() ?? "";
      if (!groupName) throw invalid();
      currentGroup = groupName;
      continue;
    }

    if (!currentGroup) throw invalid();
    const bucketMatch = /^\s+-\s+(.+?):\s+(\d+(?:\.\d+)?)%(?:\s+\(resets\s+([^)]+)\))?\s*$/iu.exec(rawLine);
    if (!bucketMatch) throw invalid();

    const name = bucketMatch[1]?.trim() ?? "";
    const percent = Number(bucketMatch[2]);
    if (!name || !Number.isFinite(percent) || percent < 0 || percent > 100) throw invalid();
    const window = inferAcpUsageWindow(name);
    const id = inferAcpUsageBucketId(currentGroup, window, name);
    if (ids.has(id)) throw invalid();
    ids.add(id);

    const resetRaw = bucketMatch[3];
    let resetAt: number | undefined;
    if (resetRaw !== undefined) {
      resetAt = parseAcpUsageResetTime(resetRaw);
      if (resetAt === undefined) throw invalid();
    }

    windows.push({
      id,
      group: currentGroup,
      name,
      window,
      remainingFraction: Math.round(percent * 100) / 10_000,
      ...(resetAt !== undefined ? { resetAt } : {}),
    });
  }

  if (!windows.length) throw new Error("Antigravity ACP /usage did not report any quota windows.");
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
