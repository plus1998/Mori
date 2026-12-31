import MarkdownIt, { type Token } from "markdown-it";
import { createElement, Fragment, memo, type ReactNode } from "react";

/* Group messages are untrusted transport text, not native assistant documents.
 * Reuse the project's Markdown parser without any of the native feed's HTML,
 * local image, workspace link, browser or interactive plugins. Links and images
 * deliberately remain literal text: even HTTPS must not trigger a fetch. */
const parser = new MarkdownIt("commonmark", {
  html: false,
  linkify: false,
  typographer: false,
  breaks: true,
  maxNesting: 20,
}).enable(["table", "strikethrough"]).disable([
  "link", "image", "autolink", "linkify",
  "html_inline", "html_block", "reference", "strip_references",
]);

type SafeTag = "p" | "strong" | "em" | "s" | "ul" | "ol" | "li" | "blockquote" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "table" | "thead" | "tbody" | "tr" | "th" | "td";
const OPEN_TAGS: Readonly<Record<string, SafeTag>> = Object.freeze({
  paragraph_open: "p", strong_open: "strong", em_open: "em", s_open: "s",
  bullet_list_open: "ul", ordered_list_open: "ol", list_item_open: "li", blockquote_open: "blockquote",
  table_open: "table", thead_open: "thead", tbody_open: "tbody", tr_open: "tr", th_open: "th", td_open: "td",
});
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

type Frame = { tokenType: string; tag?: SafeTag; key: number; start?: number; children: ReactNode[] };

/** Only hard-coded element names and a numeric list start are created. No token
 * attributes, HTML string insertion, URL interpretation, node views or handlers. */
function safeNodes(tokens: readonly Token[]): ReactNode[] {
  const root: Frame = { tokenType: "root", key: -1, children: [] };
  const stack: Frame[] = [root];
  for (const [key, token] of tokens.entries()) {
    // Markdown-it bounds nested parsing. Near that bound use the original
    // message rather than risk eliding a deeply nested fragment.
    if (token.level >= 18) throw new Error("Group Markdown nesting limit");
    const current = stack.at(-1)!;
    if (token.nesting === 1) {
      const tag = token.type === "heading_open" && HEADINGS.has(token.tag)
        ? token.tag as SafeTag
        : Object.hasOwn(OPEN_TAGS, token.type) ? OPEN_TAGS[token.type] : undefined;
      if (!tag) throw new Error("Unsupported group Markdown open token");
      const start = tag === "ol" ? Number(token.attrGet("start") ?? "1") : undefined;
      stack.push({ tokenType: token.type, key, children: [],
        ...(!token.hidden ? { tag } : {}),
        ...(start !== undefined && Number.isSafeInteger(start) && start >= 0 ? { start } : {}),
      });
    } else if (token.nesting === -1) {
      if (stack.length < 2 || token.type !== `${current.tokenType.slice(0, -5)}_close`)
        throw new Error("Unbalanced group Markdown tokens");
      stack.pop();
      const node = current.tag
        ? createElement(current.tag, { key: current.key, ...(current.start !== undefined ? { start: current.start } : {}) }, current.children)
        : createElement(Fragment, { key: current.key }, current.children);
      stack.at(-1)!.children.push(current.tag === "table"
        ? createElement("div", { key: current.key, className: "work-group-markdown-table", tabIndex: 0 }, node)
        : node);
    } else {
      switch (token.type) {
        case "inline": current.children.push(createElement(Fragment, { key }, safeNodes(token.children ?? []))); break;
        case "text": current.children.push(token.content); break;
        case "softbreak": case "hardbreak": current.children.push(createElement("br", { key })); break;
        case "code_inline": current.children.push(createElement("code", { key }, token.content)); break;
        case "fence": case "code_block": current.children.push(createElement("pre", { key }, createElement("code", null, token.content))); break;
        case "hr": current.children.push(createElement("hr", { key })); break;
        default: throw new Error("Unsupported group Markdown token");
      }
    }
  }
  if (stack.length !== 1) throw new Error("Unbalanced group Markdown tokens");
  return root.children;
}

/** Render only the projected text. If the format is unsupported, fail closed
 * to the exact original text, not an incomplete or active HTML representation. */
export const WorkGroupMarkdown = memo(function WorkGroupMarkdown({ text }: { text: string }) {
  let content: ReactNode;
  try {
    content = safeNodes(parser.parse(text, {}));
  } catch {
    return <>{text}</>;
  }
  return <div className="work-group-markdown">{content}</div>;
});
