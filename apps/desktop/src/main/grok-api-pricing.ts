import type { ModelCostRates, ParsedUsage } from "@eco/runtime";

/**
 * Per-token Grok model pricing URL.
 * Note: `https://docs.grok.com/developers/pricing` explicitly delegates per-token
 * model pricing to the Models page (`https://docs.grok.com/developers/models`).
 */
export const GROK_API_PRICING_PAGE_URL = "https://docs.grok.com/developers/pricing";
export const GROK_API_PRICING_URL = "https://docs.grok.com/developers/models.md";

export interface GrokApiTokenRates {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface GrokApiPricing {
  shortContext: GrokApiTokenRates;
  longContext?: GrokApiTokenRates;
  /** Prompt token threshold at which longContext applies (inclusive: `reaches the listed threshold`). */
  longContextThreshold?: number;
}

function splitMarkdownCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function parseDollarRate(cell: string): number {
  const match = cell.trim().match(/^\$([0-9]+(?:\.[0-9]+)?)$/);
  if (!match) {
    throw new Error(`Grok 官方定价页包含无法识别的美元单价: ${JSON.stringify(cell)}`);
  }
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Grok 官方定价页单价无效: ${JSON.stringify(cell)}`);
  }
  return value;
}

function parseTokenThreshold(rawNumber: string, unit: string | undefined): number {
  const num = Number(rawNumber);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`Grok 官方定价页上下文阈值无效: ${rawNumber}${unit ?? ""}`);
  }
  const multiplier = unit?.toLowerCase() === "m" ? 1_000_000 : unit?.toLowerCase() === "k" ? 1_000 : 1;
  return Math.round(num * multiplier);
}

interface ParsedModelLabel {
  modelId: string;
  tier: "flat" | "short" | "long";
  threshold?: number;
}

function parseModelLabel(cell: string): ParsedModelLabel {
  const cleaned = cell.replace(/`/g, "").trim();
  const tieredMatch = cleaned.match(
    /^([a-z0-9][a-z0-9.-]*)\s*\(\s*(<|≥|>=)\s*([0-9]+(?:\.[0-9]+)?)\s*([kKmM])?\s*prompt\s+tokens\s*\)$/i,
  );
  if (tieredMatch) {
    const modelId = tieredMatch[1]!.toLowerCase();
    const op = tieredMatch[2]!;
    const threshold = parseTokenThreshold(tieredMatch[3]!, tieredMatch[4]);
    return {
      modelId,
      tier: op === "<" ? "short" : "long",
      threshold,
    };
  }
  if (/^[a-z0-9][a-z0-9.-]*$/i.test(cleaned)) {
    return { modelId: cleaned.toLowerCase(), tier: "flat" };
  }
  throw new Error(`Grok 官方定价页包含无法识别的模型名称: ${JSON.stringify(cell)}`);
}

export function isGrokApiPricing(value: unknown): value is GrokApiPricing {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const validRates = (candidate: unknown): candidate is GrokApiTokenRates => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
    const r = candidate as Record<string, unknown>;
    if (typeof r.input !== "number" || !Number.isFinite(r.input) || r.input < 0) return false;
    if (typeof r.output !== "number" || !Number.isFinite(r.output) || r.output < 0) return false;
    if (r.cacheRead !== undefined && (typeof r.cacheRead !== "number" || !Number.isFinite(r.cacheRead) || r.cacheRead < 0)) {
      return false;
    }
    if (r.cacheWrite !== undefined && (typeof r.cacheWrite !== "number" || !Number.isFinite(r.cacheWrite) || r.cacheWrite < 0)) {
      return false;
    }
    return true;
  };
  if (!validRates(record.shortContext)) return false;
  if (record.longContext !== undefined && !validRates(record.longContext)) return false;
  if (
    record.longContextThreshold !== undefined &&
    (typeof record.longContextThreshold !== "number" ||
      !Number.isFinite(record.longContextThreshold) ||
      record.longContextThreshold <= 0)
  ) {
    return false;
  }
  return true;
}

/**
 * Parse the `### Text API Pricing` table from `https://docs.grok.com/developers/models.md`.
 * Throws loudly when the official markdown structure changes.
 */
export function parseGrokApiPricing(markdown: string): Record<string, GrokApiPricing> {
  const lines = markdown.split(/\r?\n/);
  let inTextPricing = false;
  const prices: Record<string, GrokApiPricing> = {};
  let parsedRows = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim() ?? "";
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    if (heading) {
      inTextPricing = heading[1]!.trim().toLowerCase() === "text api pricing";
      continue;
    }
    if (!inTextPricing || !line.startsWith("|")) continue;

    const headers = splitMarkdownCells(line).map((cell) => cell.toLowerCase());
    const modelCol = headers.indexOf("model");
    const inputCol = headers.findIndex((h) => h.startsWith("input") && h.includes("1m"));
    const cachedCol = headers.findIndex((h) => h.includes("cached") && h.includes("input") && h.includes("1m"));
    const outputCol = headers.findIndex((h) => h.startsWith("output") && h.includes("1m"));
    if (modelCol < 0 || inputCol < 0 || cachedCol < 0 || outputCol < 0) {
      continue;
    }

    const separator = splitMarkdownCells(lines[i + 1] ?? "");
    if (separator.length !== headers.length || separator.some((cell) => !/^:?-{3,}:?$/.test(cell))) {
      throw new Error("Grok 官方定价页格式已变化：缺少表头分隔行。");
    }
    i += 1;

    while (lines[i + 1]?.trim().startsWith("|")) {
      const row = splitMarkdownCells(lines[++i] ?? "");
      if (row.length !== headers.length) {
        throw new Error("Grok 官方定价页表格不完整：列数不匹配。");
      }
      const label = parseModelLabel(row[modelCol] ?? "");
      const rates: GrokApiTokenRates = {
        input: parseDollarRate(row[inputCol] ?? ""),
        cacheRead: parseDollarRate(row[cachedCol] ?? ""),
        output: parseDollarRate(row[outputCol] ?? ""),
      };
      const existing = prices[label.modelId];
      if (label.tier === "long") {
        prices[label.modelId] = {
          shortContext: existing?.shortContext ?? rates,
          longContext: rates,
          longContextThreshold: label.threshold!,
        };
      } else if (label.tier === "short") {
        prices[label.modelId] = {
          ...existing,
          shortContext: rates,
          ...(label.threshold !== undefined ? { longContextThreshold: label.threshold } : {}),
        };
      } else {
        prices[label.modelId] = {
          ...(existing?.longContext ? { longContext: existing.longContext } : {}),
          ...(existing?.longContextThreshold !== undefined
            ? { longContextThreshold: existing.longContextThreshold }
            : {}),
          shortContext: rates,
        };
      }
      parsedRows += 1;
    }
    break;
  }

  if (parsedRows === 0 || Object.keys(prices).length === 0) {
    throw new Error("Grok 官方定价页格式已变化：未找到 Text API Pricing 表格。");
  }
  return prices;
}

/**
 * Resolve official Grok API rates for one usage record.
 *
 * - For single-call usage (`isAggregate === false`), applies `longContext` when
 *   total prompt tokens reach `longContextThreshold` (inclusive, matching the
 *   official footnote on `docs.grok.com/developers/models`).
 * - For multi-call aggregated turns (`isAggregate === true`), uses `shortContext`
 *   base rates so cumulative tool-loop tokens never falsely trigger doubling.
 * - Returns `null` when required cache rates are absent.
 */
export function resolveGrokApiRates(
  pricing: GrokApiPricing | undefined,
  usage: Pick<ParsedUsage, "inputTokens" | "cacheReadTokens" | "cacheCreationTokens">,
  isAggregate = false,
): ModelCostRates | null {
  if (!pricing) return null;
  const promptTokens = usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens;
  const useLong =
    !isAggregate &&
    pricing.longContext !== undefined &&
    pricing.longContextThreshold !== undefined &&
    promptTokens >= pricing.longContextThreshold;
  const selected = useLong ? pricing.longContext! : pricing.shortContext;

  if (usage.cacheReadTokens > 0 && selected.cacheRead === undefined) return null;
  if (usage.cacheCreationTokens > 0 && selected.cacheWrite === undefined) return null;
  return {
    input: selected.input,
    output: selected.output,
    ...(selected.cacheRead !== undefined ? { cacheRead: selected.cacheRead } : {}),
    ...(selected.cacheWrite !== undefined ? { cacheWrite: selected.cacheWrite } : {}),
  };
}
