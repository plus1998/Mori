import { createHash } from "node:crypto";
import { buildFtsIndexedText, buildFtsMatchQuery } from "./operator-fts-tokenizer";

export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export const short = (s: string, n: number) =>
  Array.from(s.replace(/\s+/gu, " ").trim()).slice(0, n).join("");

export function shouldRecallKnowledge(text: string) {
  const q = text.trim().replace(/[\s。！!?？.]+$/u, "");
  if (
    !q ||
    /^(好[的吧呀啊]?|收到|明白了?|知道了|谢谢你?|多谢|确认|继续|可以|行|嗯+|你好|早安|晚安|辛苦了|ok(ay)?|yes|no|thanks?|hi|hello)$/iu.test(
      q,
    )
  )
    return false;
  return (q.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 2;
}

export function queryTerms(text: string) {
  const input = text.slice(0, 512);
  const q = input.replace(
    /请问|一下|如何|什么|可不可以|是否|多少|怎么|几[点天]|有没有|能否|帮我|查询|知识库|文档|里面|哪个|可以|的|了|吗|呢|有|里|是/gu,
    " ",
  );
  const expression = buildFtsMatchQuery(q.trim() || input, "or");
  const terms = expression
    ? expression
        .split(" OR ")
        .slice(0, 64)
        .map((t) => t.slice(1, -1))
        .filter((t) => t.length > 1 || /[a-z0-9]/i.test(t))
    : [];
  return { terms, match: terms.map((t) => '"' + t + '"').join(" OR ") };
}

export function prepareKnowledge(title: string, purpose: string, body: string) {
  const chunks: Array<{
    start: number;
    end: number;
    heading: string;
    text: string;
    context: string;
    hash: string;
    tokens: string;
    sectionTokens: string;
  }> = [];
  const headings: string[] = [];
  let start = -1,
    end = 0,
    fence = "",
    table = "",
    context = "";
  function flush() {
    if (start < 0) return;
    const text = body.slice(start, end);
    const heading = short(headings.filter(Boolean).join(" › "), 160);
    const input = embeddingInput(title, heading, context, text);
    chunks.push({
      start,
      end,
      heading,
      text,
      context,
      hash: digest(input),
      tokens: buildFtsIndexedText(context + "\n" + text),
      sectionTokens: buildFtsIndexedText(heading),
    });
    context = "";
    start = -1;
  }
  for (const m of body.matchAll(/[^\n]+/gu)) {
    const line = m[0].trimEnd();
    const pos = m.index;
    if (!line) continue;
    const marker = line.match(/^\s*(\x60{3,}|~{3,})/u)?.[1];
    const header = !fence && line.match(/^ {0,3}(#{1,6})\s+(.+)$/u);
    if (header) {
      flush();
      headings.length = header[1]!.length - 1;
      headings.push(header[2]!);
    }
    const isRow = !fence && line.includes("|") && !marker;
    if (
      start >= 0 &&
      (pos + line.length - start > 900 || (!fence && (pos - end > 2 || marker || Boolean(table) !== isRow)))
    ) {
      flush();
      context = fence || (isRow ? table : "");
    }
    if (!isRow) table = "";
    else if (!table) table = short(line, 180);
    let offset = pos;
    while (offset < pos + line.length) {
      if (start < 0) start = offset;
      end = Math.min(start + 900, pos + line.length);
      if (end < pos + line.length) {
        const part = body.slice(start, end);
        const stop = Math.max(part.lastIndexOf("。"), part.lastIndexOf("；"), part.lastIndexOf(". "));
        if (stop > 450) end = start + stop + 1;
        if (/[\uD800-\uDBFF]/u.test(body[end - 1]!)) end--;
        flush();
        context = fence || table;
      }
      offset = end;
    }
    if (marker) {
      if (fence && marker.startsWith(fence)) {
        fence = "";
        flush();
      } else if (!fence) fence = marker;
    }
  }
  flush();
  return {
    chunks,
    titleTokens: buildFtsIndexedText(title + " " + purpose),
    bodyHash: digest(body),
    revision: digest(JSON.stringify([title, purpose, body])),
  };
}

export function embeddingInput(title: string, heading: string, context: string, text: string) {
  return [short(title, 160), heading, context, text].filter(Boolean).join("\n");
}

// Only quote whole sentences or rows. Never turn a clipped condition into a claim.
export function extractSnippet(text: string, context: string, terms: string[]) {
  const compact = text.replace(/^\s*#{1,6}\s+[^\n]*\n?/u, "").trim();
  const size = (s: string) => Array.from(s).length;
  const table = compact.split("\n").filter((line) => line.includes("|") && !/^[\s|:-]+$/u.test(line));
  const rows = table.length
    ? table
    : compact.split(/\n+|(?<=[。！？；])|(?<=\.)\s+/gu).filter((t) => t && !/^\s*(~~~|\x60{3})/u.test(t));
  const header = table.length ? context || rows[0] : "";
  const score = (line: string) => terms.filter((t) => line.toLowerCase().includes(t)).length;
  const best = rows.reduce((i, t, j) => (score(t) > score(rows[i]!) ? j : i), 0);
  let quote = rows[best]?.trim() || "";
  if (header && header !== quote) quote = header + " " + quote;
  if (!quote || size(quote) > 120) return "请展开此处原文核对。";
  if (!table.length) {
    for (const i of [best - 1, best + 1]) {
      if (!rows[i]) continue;
      const next = i < best ? rows[i] + " " + quote : quote + " " + rows[i];
      if (size(next) <= 120) quote = next;
    }
  }
  return quote;
}
