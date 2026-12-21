import { sortAntigravityQuotaBuckets } from "../shared/antigravity-quota-window";
import type {
  AntigravityAccountQuota,
  AntigravityQuotaCountedBucket,
  AntigravityQuotaUnavailableBucket,
} from "../shared/ipc";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finalizeAntigravityQuota(input: {
  fetchedAt: number;
  windows: AntigravityAccountQuota["windows"];
  countedBuckets: AntigravityQuotaCountedBucket[];
  unavailableBuckets: AntigravityQuotaUnavailableBucket[];
  informationalGroups: string[];
  emptyError: string;
}): AntigravityAccountQuota {
  const { fetchedAt, windows, countedBuckets, unavailableBuckets, informationalGroups, emptyError } = input;
  if (
    !windows.length &&
    !countedBuckets.length &&
    !unavailableBuckets.length &&
    !informationalGroups.length
  ) {
    throw new Error(emptyError);
  }
  const sortedWindows = sortAntigravityQuotaBuckets(windows);
  const sortedCounted = sortAntigravityQuotaBuckets(countedBuckets);
  const sortedUnavailable = sortAntigravityQuotaBuckets(unavailableBuckets);
  return {
    fetchedAt,
    windows: sortedWindows,
    ...(sortedCounted.length ? { countedBuckets: sortedCounted } : {}),
    ...(sortedUnavailable.length ? { unavailableBuckets: sortedUnavailable } : {}),
    ...(informationalGroups.length ? { informationalGroups } : {}),
  };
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
  const countedBuckets: AntigravityQuotaCountedBucket[] = [];
  const unavailableBuckets: AntigravityQuotaUnavailableBucket[] = [];
  const informationalGroups: string[] = [];
  const ids = new Set<string>();
  const seenInfoGroups = new Set<string>();

  for (const group of result.command.data.groups) {
    if (!isRecord(group) || typeof group.name !== "string" || !group.name.trim() || !Array.isArray(group.buckets)) {
      throw invalid();
    }
    const groupName = group.name.trim();
    if (group.buckets.length === 0) {
      const normalized = groupName.toLowerCase();
      if (!seenInfoGroups.has(normalized)) {
        seenInfoGroups.add(normalized);
        informationalGroups.push(groupName);
      }
      continue;
    }
    for (const bucket of group.buckets) {
      if (!isRecord(bucket) || typeof bucket.id !== "string" || !bucket.id.trim() || ids.has(bucket.id) ||
        typeof bucket.name !== "string" || !bucket.name.trim() ||
        typeof bucket.window !== "string" || !bucket.window.trim()) {
        throw invalid();
      }
      const timestamp = typeof bucket.reset_time === "string" ? Date.parse(bucket.reset_time) : NaN;
      const resetField = Number.isFinite(timestamp) && timestamp > 0 ? { resetAt: timestamp } : {};

      if (bucket.remaining_fraction !== undefined) {
        if (typeof bucket.remaining_fraction !== "number" || !Number.isFinite(bucket.remaining_fraction) ||
          bucket.remaining_fraction < 0 || bucket.remaining_fraction > 1) {
          throw invalid();
        }
        ids.add(bucket.id);
        windows.push({
          id: bucket.id,
          group: group.name,
          name: bucket.name,
          window: bucket.window,
          remainingFraction: bucket.remaining_fraction,
          ...resetField,
        });
        continue;
      }

      if (bucket.remaining_amount !== undefined) {
        if (typeof bucket.remaining_amount !== "number" || !Number.isFinite(bucket.remaining_amount) ||
          !Number.isInteger(bucket.remaining_amount) || bucket.remaining_amount < 0) {
          throw invalid();
        }
        ids.add(bucket.id);
        countedBuckets.push({
          id: bucket.id,
          group: group.name,
          name: bucket.name,
          window: bucket.window,
          remainingAmount: bucket.remaining_amount,
          ...resetField,
        });
        continue;
      }

      // AGY 1.5.28+ omits both `remaining_fraction` and `remaining_amount` when
      // a bucket's remaining telemetry is unavailable instead of reporting a fake 0.
      ids.add(bucket.id);
      unavailableBuckets.push({
        id: bucket.id,
        group: group.name,
        name: bucket.name,
        window: bucket.window,
        ...resetField,
      });
    }
  }
  return finalizeAntigravityQuota({
    fetchedAt,
    windows,
    countedBuckets,
    unavailableBuckets,
    informationalGroups,
    emptyError: "Antigravity CLI did not report any quota windows.",
  });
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
 * Supports percentage windows, AGY 1.5.29+ count-based buckets (`<N> remaining`),
 * `"Quota info unavailable"` entries, and empty informational groups without fabricating 0%.
 */
export function parseAntigravityAcpUsageMarkdown(markdown: string, fetchedAt: number): AntigravityAccountQuota {
  const invalid = () => new Error("Antigravity ACP /usage returned an invalid quota response.");
  if (typeof markdown !== "string" || !markdown.trim()) throw invalid();
  const lines = markdown.replace(/\r\n/gu, "\n").split("\n");
  const quotaHeadingIndex = lines.findIndex(line => /^###\s+Quota\s*$/iu.test(line.trim()));
  if (quotaHeadingIndex === -1) throw invalid();

  const windows: AntigravityAccountQuota["windows"] = [];
  const countedBuckets: AntigravityQuotaCountedBucket[] = [];
  const unavailableBuckets: AntigravityQuotaUnavailableBucket[] = [];
  const informationalGroups: string[] = [];
  const ids = new Set<string>();
  const seenInfoGroups = new Set<string>();
  let currentGroup: string | undefined;
  let currentGroupHadBucket = false;

  const flushInformationalGroup = () => {
    if (!currentGroup || currentGroupHadBucket) return;
    const normalized = currentGroup.toLowerCase();
    if (!seenInfoGroups.has(normalized)) {
      seenInfoGroups.add(normalized);
      informationalGroups.push(currentGroup);
    }
  };

  for (let i = quotaHeadingIndex + 1; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^#{1,6}\s+/u.test(trimmed)) break;

    const groupMatch = /^-\s+\*\*(.+?)\*\*\s*$/u.exec(rawLine);
    if (groupMatch) {
      flushInformationalGroup();
      const groupName = groupMatch[1]?.trim() ?? "";
      if (!groupName) throw invalid();
      currentGroup = groupName;
      currentGroupHadBucket = false;
      continue;
    }

    if (!currentGroup) throw invalid();

    const countedMatch = /^\s+-\s+(.+?):\s+(\d+)\s+remaining(?:\s+\(resets\s+([^)]+)\))?\s*$/iu.exec(rawLine);
    if (countedMatch) {
      const name = countedMatch[1]?.trim() ?? "";
      const remainingAmount = Number(countedMatch[2]);
      if (!name || !Number.isSafeInteger(remainingAmount) || remainingAmount < 0) throw invalid();
      const window = inferAcpUsageWindow(name);
      const id = inferAcpUsageBucketId(currentGroup, window, name);
      if (ids.has(id)) throw invalid();
      ids.add(id);
      const resetRaw = countedMatch[3];
      let resetAt: number | undefined;
      if (resetRaw !== undefined) {
        resetAt = parseAcpUsageResetTime(resetRaw);
        if (resetAt === undefined) throw invalid();
      }
      countedBuckets.push({
        id,
        group: currentGroup,
        name,
        window,
        remainingAmount,
        ...(resetAt !== undefined ? { resetAt } : {}),
      });
      currentGroupHadBucket = true;
      continue;
    }

    const unavailableMatch =
      /^\s+-\s+(.+?):\s+quota\s+info\s+unavailable(?:\s+\(resets\s+([^)]+)\))?\s*$/iu.exec(rawLine);
    if (unavailableMatch) {
      const name = unavailableMatch[1]?.trim() ?? "";
      if (!name) throw invalid();
      const window = inferAcpUsageWindow(name);
      const id = inferAcpUsageBucketId(currentGroup, window, name);
      if (ids.has(id)) throw invalid();
      ids.add(id);
      const resetRaw = unavailableMatch[2];
      let resetAt: number | undefined;
      if (resetRaw !== undefined) {
        resetAt = parseAcpUsageResetTime(resetRaw);
        if (resetAt === undefined) throw invalid();
      }
      unavailableBuckets.push({
        id,
        group: currentGroup,
        name,
        window,
        ...(resetAt !== undefined ? { resetAt } : {}),
      });
      currentGroupHadBucket = true;
      continue;
    }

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
    currentGroupHadBucket = true;
  }

  flushInformationalGroup();

  return finalizeAntigravityQuota({
    fetchedAt,
    windows,
    countedBuckets,
    unavailableBuckets,
    informationalGroups,
    emptyError: "Antigravity ACP /usage did not report any quota windows.",
  });
}

function parseCachedResetAt(value: unknown): number | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

export function parseCachedAntigravityQuota(raw: unknown): AntigravityAccountQuota | undefined {
  if (!isRecord(raw) || typeof raw.fetchedAt !== "number" || !Number.isFinite(raw.fetchedAt) || raw.fetchedAt <= 0 ||
    !Array.isArray(raw.windows)) {
    return undefined;
  }
  const windows: AntigravityAccountQuota["windows"] = [];
  const countedBuckets: AntigravityQuotaCountedBucket[] = [];
  const unavailableBuckets: AntigravityQuotaUnavailableBucket[] = [];
  const informationalGroups: string[] = [];
  const ids = new Set<string>();

  for (const bucket of raw.windows) {
    const resetAt = isRecord(bucket) ? parseCachedResetAt(bucket.resetAt) : null;
    if (!isRecord(bucket) || typeof bucket.id !== "string" || !bucket.id.trim() || ids.has(bucket.id) ||
      typeof bucket.group !== "string" || !bucket.group.trim() ||
      typeof bucket.name !== "string" || !bucket.name.trim() ||
      typeof bucket.window !== "string" || !bucket.window.trim() ||
      typeof bucket.remainingFraction !== "number" || !Number.isFinite(bucket.remainingFraction) ||
      bucket.remainingFraction < 0 || bucket.remainingFraction > 1 || resetAt === null) {
      return undefined;
    }
    ids.add(bucket.id);
    windows.push({
      id: bucket.id,
      group: bucket.group,
      name: bucket.name,
      window: bucket.window,
      remainingFraction: bucket.remainingFraction,
      ...(resetAt !== undefined ? { resetAt } : {}),
    });
  }

  if (raw.countedBuckets !== undefined) {
    if (!Array.isArray(raw.countedBuckets)) return undefined;
    for (const bucket of raw.countedBuckets) {
      const resetAt = isRecord(bucket) ? parseCachedResetAt(bucket.resetAt) : null;
      if (!isRecord(bucket) || typeof bucket.id !== "string" || !bucket.id.trim() || ids.has(bucket.id) ||
        typeof bucket.group !== "string" || !bucket.group.trim() ||
        typeof bucket.name !== "string" || !bucket.name.trim() ||
        typeof bucket.window !== "string" || !bucket.window.trim() ||
        typeof bucket.remainingAmount !== "number" || !Number.isSafeInteger(bucket.remainingAmount) ||
        bucket.remainingAmount < 0 || resetAt === null) {
        return undefined;
      }
      ids.add(bucket.id);
      countedBuckets.push({
        id: bucket.id,
        group: bucket.group,
        name: bucket.name,
        window: bucket.window,
        remainingAmount: bucket.remainingAmount,
        ...(resetAt !== undefined ? { resetAt } : {}),
      });
    }
  }

  if (raw.unavailableBuckets !== undefined) {
    if (!Array.isArray(raw.unavailableBuckets)) return undefined;
    for (const bucket of raw.unavailableBuckets) {
      const resetAt = isRecord(bucket) ? parseCachedResetAt(bucket.resetAt) : null;
      if (!isRecord(bucket) || typeof bucket.id !== "string" || !bucket.id.trim() || ids.has(bucket.id) ||
        typeof bucket.group !== "string" || !bucket.group.trim() ||
        typeof bucket.name !== "string" || !bucket.name.trim() ||
        typeof bucket.window !== "string" || !bucket.window.trim() || resetAt === null) {
        return undefined;
      }
      ids.add(bucket.id);
      unavailableBuckets.push({
        id: bucket.id,
        group: bucket.group,
        name: bucket.name,
        window: bucket.window,
        ...(resetAt !== undefined ? { resetAt } : {}),
      });
    }
  }

  if (raw.informationalGroups !== undefined) {
    if (!Array.isArray(raw.informationalGroups)) return undefined;
    for (const group of raw.informationalGroups) {
      if (typeof group !== "string" || !group.trim()) return undefined;
      informationalGroups.push(group.trim());
    }
  }

  if (
    !windows.length &&
    !countedBuckets.length &&
    !unavailableBuckets.length &&
    !informationalGroups.length
  ) {
    return undefined;
  }

  const sortedWindows = sortAntigravityQuotaBuckets(windows);
  const sortedCounted = sortAntigravityQuotaBuckets(countedBuckets);
  const sortedUnavailable = sortAntigravityQuotaBuckets(unavailableBuckets);

  return {
    fetchedAt: raw.fetchedAt,
    windows: sortedWindows,
    ...(sortedCounted.length ? { countedBuckets: sortedCounted } : {}),
    ...(sortedUnavailable.length ? { unavailableBuckets: sortedUnavailable } : {}),
    ...(informationalGroups.length ? { informationalGroups } : {}),
  };
}
