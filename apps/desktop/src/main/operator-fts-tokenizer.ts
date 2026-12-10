const CJK_RUN_RE = /[\p{Script=Han}]+/gu;
const ASCII_OR_WORD_RE = /[\p{L}\p{N}_]+/gu;
const PURE_CJK_RE = /^[\p{Script=Han}]+$/u;

let segmenter: Intl.Segmenter | undefined;
function getZhSegmenter(): Intl.Segmenter {
  segmenter ??= new Intl.Segmenter("zh-CN", { granularity: "word" });
  return segmenter;
}

/**
 * Produces space-separated tokens for SQLite FTS5 `unicode61` that handle
 * English/code identifiers AND 2+ char Chinese terms without native C++ addons.
 */
export function buildFtsIndexedText(raw: string): string {
  const input = raw.trim();
  if (!input) return "";
  const tokens: string[] = [];
  const seen = new Set<string>();
  const push = (token: string) => {
    const normalized = token.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    tokens.push(normalized);
  };

  for (const part of getZhSegmenter().segment(input)) {
    if (!part.isWordLike) continue;
    push(part.segment);
  }

  // Add overlapping CJK bigrams & trigrams so 2-char Chinese searches (e.g. "支付", "超时")
  // always match regardless of how ICU Intl.Segmenter splits compound words.
  for (const match of input.matchAll(CJK_RUN_RE)) {
    const chars = [...match[0]];
    if (chars.length === 1 && chars[0]) {
      push(chars[0]);
      continue;
    }
    for (let i = 0; i < chars.length; i += 1) {
      if (i + 1 < chars.length) push(`${chars[i]}${chars[i + 1]}`);
      if (i + 2 < chars.length) push(`${chars[i]}${chars[i + 1]}${chars[i + 2]}`);
    }
  }

  return tokens.join(" ");
}

/**
 * Converts a raw user search query into a safe SQLite FTS5 MATCH expression.
 * Returns empty string if no searchable terms remain.
 */
export function buildFtsMatchQuery(rawQuery: string, mode: "and" | "or" = "and"): string {
  const input = rawQuery.trim();
  if (!input) return "";

  const terms: string[] = [];
  const seen = new Set<string>();
  const add = (term: string) => {
    const normalized = term.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    terms.push(normalized);
  };

  for (const match of input.matchAll(ASCII_OR_WORD_RE)) {
    const token = match[0];
    if (PURE_CJK_RE.test(token)) {
      const chars = [...token];
      if (chars.length <= 2) {
        add(token);
      } else {
        for (let i = 0; i + 1 < chars.length; i += 1) {
          add(`${chars[i]}${chars[i + 1]}`);
        }
      }
      continue;
    }
    // Mixed CJK + non-CJK (e.g. "配置30s"): extract CJK runs and non-CJK segments separately.
    for (const cjk of token.matchAll(CJK_RUN_RE)) {
      const chars = [...cjk[0]];
      if (chars.length <= 2) add(cjk[0]);
      else {
        for (let i = 0; i + 1 < chars.length; i += 1) add(`${chars[i]}${chars[i + 1]}`);
      }
    }
    const nonCjk = token.replace(CJK_RUN_RE, " ").trim();
    for (const part of nonCjk.split(/\s+/u)) {
      if (part) add(part);
    }
  }

  if (terms.length === 0) return "";
  const joiner = mode === "or" ? " OR " : " ";
  return terms.map((term) => `"${term.replace(/"/g, '""')}"`).join(joiner);
}
