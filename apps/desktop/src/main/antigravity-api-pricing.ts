import {
  normalizeAntigravityPricingModelKey,
  type AntigravityApiPricing,
  type AntigravityApiPricingWindow,
  type AntigravityApiTokenRates,
} from "../shared/antigravity-api-pricing";

export {
  isAntigravityApiPricing,
  lookupAntigravityApiPricing,
  normalizeAntigravityPricingModelKey,
  resolveAntigravityApiRates,
  resolveAntigravityModelUnitPricing,
  type AntigravityApiPricing,
  type AntigravityApiPricingWindow,
  type AntigravityApiTokenRates,
} from "../shared/antigravity-api-pricing";

export const GOOGLE_MODEL_GARDEN_PRICING_URL = "https://cloud.google.com/model-garden/pricing?hl=en";
export const GOOGLE_MODEL_GARDEN_PARTNER_PRICING_URL =
  "https://cloud.google.com/model-garden/partner-models/pricing?hl=en";

const MONTHS: Record<string, number> = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};

interface ExtractedTable {
  heading: string;
  tabLabel?: string;
  rows: string[][];
  footnotes: string[];
}

interface ParsedDateWindow {
  cleaned: string;
  startsAt?: number;
  endsAtExclusive?: number;
}

interface ParsedDollarCell {
  rate?: number;
  marker?: string;
}

const STANDARD_FIRST_PARTY_TABS = new Set(["standard", "standard model", "token-based pricing"]);

/**
 * Parse Standard Global text-token pricing tables from
 * `https://cloud.google.com/model-garden/pricing`.
 * Throws when the page structure changes and yields no valid pricing tables.
 */
export function parseGoogleModelGardenPricing(html: string): Record<string, AntigravityApiPricing> {
  assertEnglishPricingPage(html, "Google Model Garden 官方定价页");
  const tables = extractHtmlTables(html);
  const prices: Record<string, AntigravityApiPricing> = {};
  let parsedTables = 0;

  for (const table of tables) {
    const tab = table.tabLabel?.trim().toLowerCase();
    if (!tab || !STANDARD_FIRST_PARTY_TABS.has(tab)) continue;
    if (table.rows.length < 2) continue;

    const headers = table.rows[0]!.map(normalizeHeaderText);
    const modelCol = headers.indexOf("model");
    const typeCol = headers.indexOf("type");
    if (modelCol !== 0 || typeCol !== 1) continue;
    if (headers.some((h) => h.includes("storage") || h.includes("with priority") || h.includes("with flex") || h.includes("off-peak"))) {
      continue;
    }

    const regionCol = headers.indexOf("region");
    const cacheWriteEffectiveByMarker = parseCacheWriteFootnotes(table.footnotes);
    const tiered = detectTieredColumns(headers);
    const flat = tiered ? null : detectFlatFirstPartyColumns(headers);
    if (!tiered && !flat) continue;

    const added = tiered
      ? parseTieredFirstPartyTable(table.rows.slice(1), modelCol, typeCol, regionCol, tiered, prices)
      : parseFlatFirstPartyTable(
          table.rows.slice(1),
          modelCol,
          typeCol,
          regionCol,
          flat!,
          cacheWriteEffectiveByMarker,
          prices,
        );
    if (added > 0) parsedTables += 1;
  }

  if (parsedTables === 0 || Object.keys(prices).length === 0) {
    throw new Error("Google Model Garden 官方定价页格式已变化：未找到 Standard 模型价格表。");
  }
  return prices;
}

/**
 * Parse Global Standard text-token pricing tables from
 * `https://cloud.google.com/model-garden/partner-models/pricing`.
 * Throws when the page structure changes and yields no valid partner pricing tables.
 */
export function parseGoogleModelGardenPartnerPricing(html: string): Record<string, AntigravityApiPricing> {
  assertEnglishPricingPage(html, "Google Model Garden Partner 官方定价页");
  const tables = extractHtmlTables(html);
  const prices: Record<string, AntigravityApiPricing> = {};
  let parsedTables = 0;

  for (const table of tables) {
    const tab = table.tabLabel?.trim().toLowerCase();
    // Skip non-Global regional tabs (US Multi-Region, EU Multi-Region, us-east5, etc.).
    if (tab !== undefined && tab !== "global") continue;
    if (table.rows.length < 2) continue;

    const headers = table.rows[0]!.map(normalizeHeaderText);
    const modelCol = headers.indexOf("model");
    const typeCol = headers.findIndex((h) => h === "type" || h === "token type");
    if (modelCol !== 0 || typeCol !== 1) continue;
    if (!headers.some((h) => /\/\s*1m\b|per\s*1m\b/i.test(h))) continue;

    const columnPairs = detectPartnerPriceColumns(headers);
    if (columnPairs.length === 0) continue;

    const isAnthropicSection = /anthropic|claude/i.test(table.heading);
    const added = parsePartnerTable(
      table.rows.slice(1),
      modelCol,
      typeCol,
      columnPairs,
      isAnthropicSection,
      prices,
    );
    if (added > 0) parsedTables += 1;
  }

  if (parsedTables === 0 || Object.keys(prices).length === 0) {
    throw new Error("Google Model Garden Partner 官方定价页格式已变化：未找到 Global 模型价格表。");
  }
  return prices;
}

/** Merge two parsed pricing maps while rejecting conflicting entries for the same model. */
export function mergeAntigravityPricingMaps(
  ...maps: ReadonlyArray<Readonly<Record<string, AntigravityApiPricing>>>
): Record<string, AntigravityApiPricing> {
  const merged: Record<string, AntigravityApiPricing> = {};
  for (const map of maps) {
    for (const [modelId, pricing] of Object.entries(map)) {
      const existing = merged[modelId];
      if (!existing) {
        merged[modelId] = structuredClone(pricing);
        continue;
      }
      if (JSON.stringify(existing) !== JSON.stringify(pricing)) {
        throw new Error(`Google 官方定价页中模型 ${modelId} 存在冲突单价。`);
      }
    }
  }
  return merged;
}

interface TieredColumns {
  threshold: number;
  shortPriceCol: number;
  longPriceCol: number;
  shortCacheCol: number;
  longCacheCol: number;
}

interface FlatFirstPartyColumns {
  priceCol: number;
  cacheReadCol: number;
  cacheWriteCol: number;
}

interface PartnerColumnSpec {
  threshold?: number;
  shortCol: number;
  longCol?: number;
}

function detectTieredColumns(headers: readonly string[]): TieredColumns | null {
  let threshold: number | undefined;
  let shortPriceCol = -1;
  let longPriceCol = -1;
  let shortCacheCol = -1;
  let longCacheCol = -1;

  for (let i = 0; i < headers.length; i += 1) {
    const h = headers[i]!;
    const isCached = /cached?\s*(?:input|read)/i.test(h);
    const leMatch = h.match(/(?:<=|=<|≤)\s*(\d+(?:\.\d+)?)\s*k\b/i);
    const gtMatch = h.match(/>\s*(\d+(?:\.\d+)?)\s*k\b/i);
    if (leMatch) {
      const parsed = Math.round(Number(leMatch[1]) * 1000);
      if (threshold !== undefined && threshold !== parsed) return null;
      threshold = parsed;
      if (isCached) shortCacheCol = i;
      else shortPriceCol = i;
    } else if (gtMatch) {
      const parsed = Math.round(Number(gtMatch[1]) * 1000);
      if (threshold !== undefined && threshold !== parsed) return null;
      threshold = parsed;
      if (isCached) longCacheCol = i;
      else longPriceCol = i;
    }
  }

  if (threshold === undefined || shortPriceCol < 0 || longPriceCol < 0) return null;
  return { threshold, shortPriceCol, longPriceCol, shortCacheCol, longCacheCol };
}

function detectFlatFirstPartyColumns(headers: readonly string[]): FlatFirstPartyColumns | null {
  let priceCol = -1;
  let cacheReadCol = -1;
  let cacheWriteCol = -1;

  for (let i = 2; i < headers.length; i += 1) {
    const h = headers[i]!;
    if (/with\s+batch/i.test(h)) continue;
    if (/cache\s*write/i.test(h)) {
      cacheWriteCol = i;
    } else if (/cache(?:d)?\s*(?:input|read)|chached\s*input/i.test(h)) {
      cacheReadCol = i;
    } else if (/\/\s*1m\s*tokens/i.test(h) && priceCol < 0) {
      priceCol = i;
    }
  }

  if (priceCol < 0) return null;
  return { priceCol, cacheReadCol, cacheWriteCol };
}

function detectPartnerPriceColumns(headers: readonly string[]): PartnerColumnSpec[] {
  const byThreshold = new Map<number, { shortCol?: number; longCol?: number }>();
  const singleCols: number[] = [];

  for (let i = 2; i < headers.length; i += 1) {
    const h = headers[i]!;
    if (!/price|\/\s*1m/i.test(h)) continue;
    const leMatch = h.match(/(?:<=|=<|≤)\s*(\d+(?:\.\d+)?)\s*k\b/i);
    const gtMatch = h.match(/>\s*(\d+(?:\.\d+)?)\s*k\b/i);
    if (leMatch) {
      const threshold = Math.round(Number(leMatch[1]) * 1000);
      const bucket = byThreshold.get(threshold) ?? {};
      bucket.shortCol = i;
      byThreshold.set(threshold, bucket);
    } else if (gtMatch) {
      const threshold = Math.round(Number(gtMatch[1]) * 1000);
      const bucket = byThreshold.get(threshold) ?? {};
      bucket.longCol = i;
      byThreshold.set(threshold, bucket);
    } else {
      singleCols.push(i);
    }
  }

  const specs: PartnerColumnSpec[] = [];
  for (const [threshold, bucket] of byThreshold.entries()) {
    if (bucket.shortCol !== undefined) {
      specs.push({
        threshold,
        shortCol: bucket.shortCol,
        ...(bucket.longCol !== undefined && { longCol: bucket.longCol }),
      });
    }
  }
  if (specs.length === 0 && singleCols.length > 0) {
    specs.push({ shortCol: singleCols[0]! });
  }
  return specs;
}

function parseFlatFirstPartyTable(
  rows: readonly string[][],
  modelCol: number,
  typeCol: number,
  regionCol: number,
  cols: FlatFirstPartyColumns,
  cacheWriteEffectiveByMarker: ReadonlyMap<string, number>,
  target: Record<string, AntigravityApiPricing>,
): number {
  interface Draft {
    modelCell: string;
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    cacheWriteStartsAt?: number;
  }

  const drafts: Draft[] = [];
  let current: Draft | undefined;
  let currentType = "";

  for (const row of rows) {
    const modelCell = row[modelCol]?.trim() ?? "";
    if (modelCell) {
      current = { modelCell };
      drafts.push(current);
      currentType = "";
    }
    if (!current) continue;

    const rawType = row[typeCol]?.trim() ?? "";
    if (rawType) currentType = rawType;
    if (regionCol >= 0) {
      const region = normalizeRegion(row[regionCol] ?? "");
      if (region !== "global") continue;
    }

    const kind = classifyFirstPartyTokenType(currentType);
    if (!kind) continue;

    const price = parseDollarCell(row[cols.priceCol] ?? "");
    if (kind === "input") {
      if (price.rate !== undefined && current.input === undefined) current.input = price.rate;
      if (cols.cacheReadCol >= 0 && current.cacheRead === undefined) {
        const read = parseDollarCell(row[cols.cacheReadCol] ?? "");
        if (read.rate !== undefined) current.cacheRead = read.rate;
      }
      if (cols.cacheWriteCol >= 0 && current.cacheWrite === undefined) {
        const write = parseDollarCell(row[cols.cacheWriteCol] ?? "");
        if (write.rate !== undefined) {
          current.cacheWrite = write.rate;
          if (write.marker) {
            const effectiveAt = cacheWriteEffectiveByMarker.get(write.marker);
            if (effectiveAt !== undefined) current.cacheWriteStartsAt = effectiveAt;
          }
        }
      }
    } else if (kind === "output") {
      if (price.rate !== undefined && current.output === undefined) current.output = price.rate;
    }
  }

  let added = 0;
  for (const draft of drafts) {
    if (draft.input === undefined || draft.output === undefined) continue;
    const shortContext: AntigravityApiTokenRates = {
      input: draft.input,
      output: draft.output,
      ...(draft.cacheRead !== undefined && { cacheRead: draft.cacheRead }),
      ...(draft.cacheWrite !== undefined && { cacheWrite: draft.cacheWrite }),
      ...(draft.cacheWriteStartsAt !== undefined && { cacheWriteStartsAt: draft.cacheWriteStartsAt }),
    };
    for (const entry of parseFirstPartyModelEntries(draft.modelCell)) {
      const window: AntigravityApiPricingWindow = {
        ...(entry.startsAt !== undefined && { startsAt: entry.startsAt }),
        ...(entry.endsAtExclusive !== undefined && { endsAtExclusive: entry.endsAtExclusive }),
        shortContext: structuredClone(shortContext),
      };
      addPricingWindow(target, entry.modelId, window);
      added += 1;
    }
  }
  return added;
}

function parseTieredFirstPartyTable(
  rows: readonly string[][],
  modelCol: number,
  typeCol: number,
  regionCol: number,
  cols: TieredColumns,
  target: Record<string, AntigravityApiPricing>,
): number {
  interface Draft {
    modelCell: string;
    shortInput?: number;
    longInput?: number;
    shortOutput?: number;
    longOutput?: number;
    shortCacheRead?: number;
    longCacheRead?: number;
  }

  const drafts: Draft[] = [];
  let current: Draft | undefined;
  let currentType = "";

  for (const row of rows) {
    const modelCell = row[modelCol]?.trim() ?? "";
    if (modelCell) {
      current = { modelCell };
      drafts.push(current);
      currentType = "";
    }
    if (!current) continue;

    const rawType = row[typeCol]?.trim() ?? "";
    if (rawType) currentType = rawType;
    if (regionCol >= 0) {
      const region = normalizeRegion(row[regionCol] ?? "");
      if (region !== "global") continue;
    }

    const kind = classifyFirstPartyTokenType(currentType);
    if (!kind) continue;

    const shortPrice = parseDollarCell(row[cols.shortPriceCol] ?? "").rate;
    const longPrice = parseDollarCell(row[cols.longPriceCol] ?? "").rate;
    if (kind === "input") {
      if (shortPrice !== undefined && current.shortInput === undefined) current.shortInput = shortPrice;
      if (longPrice !== undefined && current.longInput === undefined) current.longInput = longPrice;
      if (cols.shortCacheCol >= 0 && current.shortCacheRead === undefined) {
        const rate = parseDollarCell(row[cols.shortCacheCol] ?? "").rate;
        if (rate !== undefined) current.shortCacheRead = rate;
      }
      if (cols.longCacheCol >= 0 && current.longCacheRead === undefined) {
        const rate = parseDollarCell(row[cols.longCacheCol] ?? "").rate;
        if (rate !== undefined) current.longCacheRead = rate;
      }
    } else if (kind === "output") {
      if (shortPrice !== undefined && current.shortOutput === undefined) current.shortOutput = shortPrice;
      if (longPrice !== undefined && current.longOutput === undefined) current.longOutput = longPrice;
    }
  }

  let added = 0;
  for (const draft of drafts) {
    if (draft.shortInput === undefined || draft.shortOutput === undefined) continue;
    const shortContext: AntigravityApiTokenRates = {
      input: draft.shortInput,
      output: draft.shortOutput,
      ...(draft.shortCacheRead !== undefined && { cacheRead: draft.shortCacheRead }),
    };
    const longContext: AntigravityApiTokenRates | undefined =
      draft.longInput !== undefined && draft.longOutput !== undefined
        ? {
            input: draft.longInput,
            output: draft.longOutput,
            ...(draft.longCacheRead !== undefined && { cacheRead: draft.longCacheRead }),
          }
        : undefined;
    const sameRates =
      longContext !== undefined &&
      shortContext.input === longContext.input &&
      shortContext.output === longContext.output &&
      shortContext.cacheRead === longContext.cacheRead;

    for (const entry of parseFirstPartyModelEntries(draft.modelCell)) {
      const window: AntigravityApiPricingWindow = {
        ...(entry.startsAt !== undefined && { startsAt: entry.startsAt }),
        ...(entry.endsAtExclusive !== undefined && { endsAtExclusive: entry.endsAtExclusive }),
        shortContext: structuredClone(shortContext),
        ...(!sameRates && { shortContextMaxInputTokens: cols.threshold }),
        ...(!sameRates && longContext && { longContext: structuredClone(longContext) }),
      };
      addPricingWindow(target, entry.modelId, window);
      added += 1;
    }
  }
  return added;
}

function parsePartnerTable(
  rows: readonly string[][],
  modelCol: number,
  typeCol: number,
  specs: readonly PartnerColumnSpec[],
  isAnthropicSection: boolean,
  target: Record<string, AntigravityApiPricing>,
): number {
  interface BucketDraft {
    shortInput?: number;
    shortOutput?: number;
    shortCacheRead?: number;
    shortCacheWrite?: number;
    longInput?: number;
    longOutput?: number;
    longCacheRead?: number;
    longCacheWrite?: number;
  }
  interface ModelDraft {
    modelCell: string;
    buckets: BucketDraft[];
    hasMultiTtlCacheWrite: boolean;
  }

  const drafts: ModelDraft[] = [];
  let current: ModelDraft | undefined;

  for (const row of rows) {
    const modelCell = row[modelCol]?.trim() ?? "";
    if (modelCell) {
      current = {
        modelCell,
        buckets: specs.map(() => ({})),
        hasMultiTtlCacheWrite: false,
      };
      drafts.push(current);
    }
    if (!current) continue;

    const typeText = (row[typeCol] ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if (!typeText || typeText.includes("batch")) continue;

    if (/\b(?:5m|1h)\s*cache\s*write\b/.test(typeText)) {
      // Usage telemetry does not distinguish 5m vs 1h cache write TTL; never guess one.
      current.hasMultiTtlCacheWrite = true;
      continue;
    }

    let field: "input" | "output" | "cacheRead" | "cacheWrite" | undefined;
    if (typeText === "input" || typeText === "input tokens" || typeText === "text input") {
      field = "input";
    } else if (typeText === "output" || typeText === "output tokens" || typeText === "text output") {
      field = "output";
    } else if (
      typeText === "cache hit" ||
      typeText === "cache read" ||
      typeText === "cached input" ||
      typeText === "cached input (read)"
    ) {
      field = "cacheRead";
    } else if (typeText === "cache write") {
      field = "cacheWrite";
    }
    if (!field) continue;

    for (let i = 0; i < specs.length; i += 1) {
      const spec = specs[i]!;
      const bucket = current.buckets[i]!;
      const shortVal = parseDollarCell(row[spec.shortCol] ?? "").rate;
      const longVal = spec.longCol !== undefined ? parseDollarCell(row[spec.longCol] ?? "").rate : undefined;
      if (field === "input") {
        if (shortVal !== undefined && bucket.shortInput === undefined) bucket.shortInput = shortVal;
        if (longVal !== undefined && bucket.longInput === undefined) bucket.longInput = longVal;
      } else if (field === "output") {
        if (shortVal !== undefined && bucket.shortOutput === undefined) bucket.shortOutput = shortVal;
        if (longVal !== undefined && bucket.longOutput === undefined) bucket.longOutput = longVal;
      } else if (field === "cacheRead") {
        if (shortVal !== undefined && bucket.shortCacheRead === undefined) bucket.shortCacheRead = shortVal;
        if (longVal !== undefined && bucket.longCacheRead === undefined) bucket.longCacheRead = longVal;
      } else if (field === "cacheWrite") {
        if (shortVal !== undefined && bucket.shortCacheWrite === undefined) bucket.shortCacheWrite = shortVal;
        if (longVal !== undefined && bucket.longCacheWrite === undefined) bucket.longCacheWrite = longVal;
      }
    }
  }

  let added = 0;
  for (const draft of drafts) {
    const activeIndex = draft.buckets.findIndex(
      (b) => b.shortInput !== undefined && b.shortOutput !== undefined,
    );
    if (activeIndex < 0) continue;
    const spec = specs[activeIndex]!;
    const bucket = draft.buckets[activeIndex]!;
    const shortContext: AntigravityApiTokenRates = {
      input: bucket.shortInput!,
      output: bucket.shortOutput!,
      ...(bucket.shortCacheRead !== undefined && { cacheRead: bucket.shortCacheRead }),
      ...(!draft.hasMultiTtlCacheWrite &&
        bucket.shortCacheWrite !== undefined && { cacheWrite: bucket.shortCacheWrite }),
    };
    const longContext: AntigravityApiTokenRates | undefined =
      spec.threshold !== undefined &&
      bucket.longInput !== undefined &&
      bucket.longOutput !== undefined
        ? {
            input: bucket.longInput,
            output: bucket.longOutput,
            ...(bucket.longCacheRead !== undefined && { cacheRead: bucket.longCacheRead }),
            ...(!draft.hasMultiTtlCacheWrite &&
              bucket.longCacheWrite !== undefined && { cacheWrite: bucket.longCacheWrite }),
          }
        : undefined;
    const sameRates =
      spec.threshold !== undefined &&
      longContext !== undefined &&
      shortContext.input === longContext.input &&
      shortContext.output === longContext.output &&
      shortContext.cacheRead === longContext.cacheRead &&
      shortContext.cacheWrite === longContext.cacheWrite;

    const modelId = normalizePartnerModelName(draft.modelCell, isAnthropicSection);
    if (!modelId) continue;

    const window: AntigravityApiPricingWindow = {
      shortContext,
      ...(spec.threshold !== undefined && !sameRates && { shortContextMaxInputTokens: spec.threshold }),
      ...(spec.threshold !== undefined && !sameRates && longContext && { longContext }),
    };
    addPricingWindow(target, modelId, window);
    added += 1;
  }
  return added;
}

function classifyFirstPartyTokenType(rawType: string): "input" | "output" | undefined {
  const normalized = rawType.replace(/\s+/g, " ").trim().toLowerCase();
  if (!normalized) return undefined;
  if (/^text\s+output\b|^output\s*[: ]+\s*text\b|^output$/i.test(normalized)) {
    return "output";
  }
  if (/^input\b/.test(normalized) && /\btext\b/.test(normalized)) {
    return "input";
  }
  return undefined;
}

function normalizeRegion(raw: string): string {
  return raw.replace(/[*†‡\[\]\d]+/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function normalizeHeaderText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().toLowerCase();
}

function parseDollarCell(raw: string): ParsedDollarCell {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text || /^n\/a$/i.test(text) || text === "-") return {};
  const match = text.match(/^\$(\d+(?:\.\d+)?)(?:\s*(\*{1,4}))?$/);
  if (!match) return {};
  const rate = Number(match[1]);
  if (!Number.isFinite(rate) || rate < 0) return {};
  return {
    rate,
    ...(match[2] ? { marker: match[2] } : {}),
  };
}

function parseCacheWriteFootnotes(footnotes: readonly string[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const note of footnotes) {
    const match = note.match(/^(\*{1,4})\s*.*?cache\s+write.*?(?:effective|starting)\s+([A-Za-z]+\s+\d{1,2},\s*\d{4})/i);
    if (!match) continue;
    const ts = parseUtcDate(match[2]!);
    if (ts !== undefined) result.set(match[1]!, ts);
  }
  return result;
}

function parseFirstPartyModelEntries(
  cellText: string,
): Array<{ modelId: string; startsAt?: number; endsAtExclusive?: number }> {
  // Split comma-separated model names without splitting commas inside dates (`December 1, 2026`).
  const segments = splitModelCellSegments(cellText);
  const results: Array<{ modelId: string; startsAt?: number; endsAtExclusive?: number }> = [];

  for (const segment of segments) {
    const parsed = stripDateWindow(segment);
    const cleanedName = parsed.cleaned
      .replace(/\[\d+\]/g, " ")
      .replace(/\*+/g, " ")
      .replace(/\(\s*deprecated\s*\)/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanedName) continue;
    const modelId = normalizeAntigravityPricingModelKey(cleanedName);
    if (!modelId || !/^[a-z0-9][a-z0-9.-]*$/.test(modelId)) continue;
    results.push({
      modelId,
      ...(parsed.startsAt !== undefined && { startsAt: parsed.startsAt }),
      ...(parsed.endsAtExclusive !== undefined && { endsAtExclusive: parsed.endsAtExclusive }),
    });
  }
  return results;
}

function splitModelCellSegments(text: string): string[] {
  // Protect `, YYYY` inside calendar dates before splitting on `,`.
  const protectedText = text.replace(/(\b[A-Za-z]+\s+\d{1,2}),(\s*\d{4}\b)/g, "$1\u0000$2");
  return protectedText
    .split(",")
    .map((part) => part.replace(/\u0000/g, ",").trim())
    .filter(Boolean);
}

function stripDateWindow(raw: string): ParsedDateWindow {
  let text = raw.replace(/\s+/g, " ").trim();
  let startsAt: number | undefined;
  let endsAtExclusive: number | undefined;

  const throughPattern = /\(?\s*\*?\s*through\s+([A-Za-z]+\s+\d{1,2},\s*\d{4})\s*\)?/i;
  const throughMatch = text.match(throughPattern);
  if (throughMatch) {
    const parsed = parseUtcDate(throughMatch[1]!);
    if (parsed !== undefined) {
      // "through November 30, 2026" is inclusive of that calendar date (exclusive of next day UTC).
      endsAtExclusive = parsed + 24 * 60 * 60 * 1000;
      text = text.replace(throughPattern, " ");
    }
  }

  const startingPattern = /\(?\s*\*?\s*(?:starting|effective)\s+([A-Za-z]+\s+\d{1,2},\s*\d{4})\s*\)?/i;
  const startingMatch = text.match(startingPattern);
  if (startingMatch) {
    const parsed = parseUtcDate(startingMatch[1]!);
    if (parsed !== undefined) {
      startsAt = parsed;
      text = text.replace(startingPattern, " ");
    }
  }

  return {
    cleaned: text.replace(/\s+/g, " ").trim(),
    ...(startsAt !== undefined && { startsAt }),
    ...(endsAtExclusive !== undefined && { endsAtExclusive }),
  };
}

function parseUtcDate(raw: string): number | undefined {
  const match = raw.trim().match(/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/);
  if (!match) return undefined;
  const month = MONTHS[match[1]!.toLowerCase()];
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month === undefined || !Number.isInteger(day) || day < 1 || day > 31 || !Number.isInteger(year)) {
    return undefined;
  }
  return Date.UTC(year, month, day);
}

function normalizePartnerModelName(raw: string, isAnthropicSection: boolean): string | null {
  let cleaned = raw
    .replace(/\[\d+\]/g, " ")
    .replace(/\*+/g, " ")
    .replace(/\(\s*deprecated\s*\)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  if (isAnthropicSection && /^(?:opus|sonnet|haiku|fable)\b/i.test(cleaned)) {
    cleaned = `Claude ${cleaned}`;
  }
  const modelId = normalizeAntigravityPricingModelKey(cleaned);
  if (!modelId || !/^[a-z0-9][a-z0-9.-]*$/.test(modelId)) return null;
  return modelId;
}

function addPricingWindow(
  target: Record<string, AntigravityApiPricing>,
  modelId: string,
  window: AntigravityApiPricingWindow,
): void {
  const existing = target[modelId];
  if (!existing) {
    target[modelId] = { windows: [window] };
    return;
  }
  const duplicate = existing.windows.find(
    (entry) => entry.startsAt === window.startsAt && entry.endsAtExclusive === window.endsAtExclusive,
  );
  if (duplicate) {
    if (JSON.stringify(duplicate) !== JSON.stringify(window)) {
      throw new Error(`Google 官方定价页中模型 ${modelId} 存在冲突单价。`);
    }
    return;
  }
  existing.windows.push(window);
  existing.windows.sort((a, b) => (a.startsAt ?? -Infinity) - (b.startsAt ?? -Infinity));
}

function assertEnglishPricingPage(html: string, label: string): void {
  const htmlTagMatch = html.match(/<html\b[^>]*>/i);
  if (!htmlTagMatch) return;
  const lang = getHtmlAttr(htmlTagMatch[0], "lang")?.trim();
  if (!lang) return;
  if (!/^en(?:-[a-z0-9]+)*$/i.test(lang)) {
    throw new Error(`${label}返回了非英文页面（lang=${lang}），无法安全解析官方单价。`);
  }
}

/**
 * Lightweight streaming HTML table/tab/footnote extractor with proper nested tag tracking.
 * Avoids regex-based div matching and pulls zero external parser dependencies.
 */
function extractHtmlTables(html: string): ExtractedTable[] {
  const tabLabels = new Map<string, string>();
  const tables: ExtractedTable[] = [];

  let currentHeading = "";
  let inHeadingTag: string | null = null;
  let headingBuf = "";

  let inTabButton = false;
  let currentTabId = "";
  let tabBuf = "";

  let divDepth = 0;
  const tabpanelStack: Array<{ depth: number; labelId: string | undefined }> = [];

  let inTable = false;
  let currentRows: string[][] = [];
  let currentRow: string[] | null = null;
  let inCellTag: string | null = null;
  let cellBuf = "";

  let lastTable: ExtractedTable | undefined;
  let inParagraph = false;
  let paragraphBuf = "";

  let inIgnoredBlock: string | null = null;

  const tagPattern = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  const appendText = (rawText: string) => {
    if (!rawText || inIgnoredBlock) return;
    if (inCellTag) cellBuf += rawText;
    if (inHeadingTag) headingBuf += rawText;
    if (inTabButton) tabBuf += rawText;
    if (inParagraph && !inTable) paragraphBuf += rawText;
  };

  while ((match = tagPattern.exec(html)) !== null) {
    if (match.index > cursor) {
      appendText(html.slice(cursor, match.index));
    }
    cursor = match.index + match[0].length;
    const token = match[0];
    if (token.startsWith("<!--")) continue;

    const closing = token.startsWith("</");
    const selfClosing = token.endsWith("/>");
    const nameMatch = token.match(/^<\/?([a-zA-Z0-9-]+)/);
    if (!nameMatch) continue;
    const tag = nameMatch[1]!.toLowerCase();

    if (inIgnoredBlock) {
      if (closing && tag === inIgnoredBlock) inIgnoredBlock = null;
      continue;
    }
    if (!closing && !selfClosing && (tag === "script" || tag === "style" || tag === "noscript")) {
      inIgnoredBlock = tag;
      continue;
    }

    if (closing) {
      if (tag === "div") {
        if (inCellTag) cellBuf += "\n";
        while (tabpanelStack.length > 0 && tabpanelStack.at(-1)!.depth === divDepth) {
          tabpanelStack.pop();
          lastTable = undefined;
        }
        divDepth = Math.max(0, divDepth - 1);
        continue;
      }
      if (inCellTag && tag === inCellTag) {
        currentRow?.push(cleanCellText(cellBuf));
        inCellTag = null;
        cellBuf = "";
      } else if (inCellTag && (tag === "p" || tag === "li")) {
        cellBuf += "\n";
      } else if (tag === "tr" && inTable && currentRow) {
        if (currentRow.length > 0) currentRows.push(currentRow);
        currentRow = null;
      } else if (tag === "table" && inTable) {
        inTable = false;
        const activeLabelId = tabpanelStack.at(-1)?.labelId;
        const resolvedTab = activeLabelId ? tabLabels.get(activeLabelId) : undefined;
        const extracted: ExtractedTable = {
          heading: currentHeading,
          ...(resolvedTab !== undefined && { tabLabel: resolvedTab }),
          rows: currentRows,
          footnotes: [],
        };
        tables.push(extracted);
        lastTable = extracted;
        currentRows = [];
        currentRow = null;
      } else if (inHeadingTag && tag === inHeadingTag) {
        const text = cleanInlineText(headingBuf);
        if (text) currentHeading = text;
        inHeadingTag = null;
        headingBuf = "";
      } else if (inTabButton && tag === "button") {
        const label = cleanInlineText(tabBuf);
        if (currentTabId && label) tabLabels.set(currentTabId, label);
        inTabButton = false;
        currentTabId = "";
        tabBuf = "";
      } else if (inParagraph && tag === "p") {
        const text = cleanInlineText(paragraphBuf);
        if (text && lastTable) lastTable.footnotes.push(text);
        inParagraph = false;
        paragraphBuf = "";
      }
      continue;
    }

    // Opening tag
    if (tag === "br" && inCellTag) {
      cellBuf += "\n";
      continue;
    }

    if (tag === "div" && !selfClosing) {
      divDepth += 1;
      if (getHtmlAttr(token, "role") === "tabpanel") {
        tabpanelStack.push({ depth: divDepth, labelId: getHtmlAttr(token, "aria-labelledby") });
        lastTable = undefined;
      }
      continue;
    }

    if (tag === "button" && !selfClosing && getHtmlAttr(token, "role") === "tab") {
      const id = getHtmlAttr(token, "id");
      if (id) {
        inTabButton = true;
        currentTabId = id;
        tabBuf = "";
      }
      continue;
    }

    if ((tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") && !selfClosing) {
      inHeadingTag = tag;
      headingBuf = "";
      lastTable = undefined;
      continue;
    }

    if (tag === "table" && !selfClosing) {
      inTable = true;
      currentRows = [];
      currentRow = null;
      lastTable = undefined;
      continue;
    }

    if (tag === "tr" && inTable && !selfClosing) {
      currentRow = [];
      continue;
    }

    if ((tag === "td" || tag === "th") && inTable && currentRow && !selfClosing) {
      inCellTag = tag;
      cellBuf = "";
      continue;
    }

    if (tag === "p" && !inTable && !selfClosing && lastTable) {
      inParagraph = true;
      paragraphBuf = "";
    }
  }

  return tables;
}

function getHtmlAttr(openTag: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = openTag.match(new RegExp(`\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  const raw = match?.[1] ?? match?.[2] ?? match?.[3];
  return raw !== undefined ? decodeHtmlEntities(raw) : undefined;
}

function cleanInlineText(raw: string): string {
  return decodeHtmlEntities(raw).replace(/\s+/g, " ").trim();
}

function cleanCellText(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/[ \t\r]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&ndash;/gi, "-")
    .replace(/&mdash;/gi, "-")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)));
}
