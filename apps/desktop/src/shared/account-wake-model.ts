export interface WakeModelPricing {
  input: number;
  output: number;
}

export interface WakeModelCandidate {
  modelId: string;
  pricing?: WakeModelPricing | null;
}

interface ParsedWakeModelVersion {
  version: number[];
  date: number;
}

const PRICE_EPSILON = 1e-9;
const DATE_TOKEN_PATTERN =
  /(?<=^|[-_])((?:19|20)\d{2})(?:-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])|(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01]))(?=$|[-_])/g;
const VERSION_PATTERN = /(\d+(?:\.\d+|-\d+(?![\da-zA-Z]))*)/;

function isValidPricing(pricing: WakeModelPricing | null | undefined): pricing is WakeModelPricing {
  if (!pricing) return false;
  return (
    typeof pricing.input === "number" &&
    Number.isFinite(pricing.input) &&
    pricing.input >= 0 &&
    typeof pricing.output === "number" &&
    Number.isFinite(pricing.output) &&
    pricing.output >= 0
  );
}

function parseModelVersion(modelId: string): ParsedWakeModelVersion {
  let date = 0;
  let stripped = modelId;
  const dateMatches = [...modelId.matchAll(DATE_TOKEN_PATTERN)];
  const lastDate = dateMatches.at(-1);
  if (lastDate && lastDate.index !== undefined) {
    const year = lastDate[1] ?? "";
    const month = lastDate[2] ?? lastDate[4] ?? "";
    const day = lastDate[3] ?? lastDate[5] ?? "";
    date = Number(`${year}${month}${day}`);
    stripped = `${modelId.slice(0, lastDate.index)}${modelId.slice(lastDate.index + lastDate[0].length)}`;
  }

  const versionMatch = VERSION_PATTERN.exec(stripped);
  const version = versionMatch
    ? versionMatch[1]!.split(/[.-]/).map((segment) => Number(segment))
    : [];

  return { version, date };
}

function compareVersionsDesc(a: ParsedWakeModelVersion, b: ParsedWakeModelVersion): number {
  const maxLength = Math.max(a.version.length, b.version.length);
  for (let i = 0; i < maxLength; i += 1) {
    const left = a.version[i] ?? 0;
    const right = b.version[i] ?? 0;
    if (left !== right) return right - left;
  }
  return b.date - a.date;
}

/**
 * Pick the cheapest wake model with verified non-negative pricing, breaking ties
 * by preferring the newest version and optional date suffix.
 * Never falls back to an unpriced candidate.
 */
export function selectCheapestLatestWakeModel(
  candidates: readonly WakeModelCandidate[],
): string | undefined {
  const qualified = candidates
    .filter(
      (candidate): candidate is WakeModelCandidate & { pricing: WakeModelPricing } =>
        typeof candidate.modelId === "string" &&
        candidate.modelId.trim().length > 0 &&
        isValidPricing(candidate.pricing),
    )
    .map((candidate) => ({
      modelId: candidate.modelId,
      input: candidate.pricing.input,
      output: candidate.pricing.output,
      total: candidate.pricing.input + candidate.pricing.output,
      parsed: parseModelVersion(candidate.modelId),
    }));

  if (qualified.length === 0) return undefined;

  qualified.sort((a, b) => {
    const totalDiff = a.total - b.total;
    if (Math.abs(totalDiff) > PRICE_EPSILON) return totalDiff;

    const outputDiff = a.output - b.output;
    if (Math.abs(outputDiff) > PRICE_EPSILON) return outputDiff;

    const inputDiff = a.input - b.input;
    if (Math.abs(inputDiff) > PRICE_EPSILON) return inputDiff;

    const versionDiff = compareVersionsDesc(a.parsed, b.parsed);
    if (versionDiff !== 0) return versionDiff;

    return b.modelId.localeCompare(a.modelId, "en", { numeric: true });
  });

  return qualified[0]?.modelId;
}
