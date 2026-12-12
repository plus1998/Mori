import type { KnowledgeSourcePlatform, MemoryVisibilityScope } from "../shared/im-operator";

export interface ParsedFeishuDocUrl {
  kind: "docx" | "wiki";
  token: string;
  normalizedUrl: string;
}

export interface FeishuDocxTextElementStyle {
  bold?: boolean;
  italic?: boolean;
  strikethrough?: boolean;
  underline?: boolean;
  inline_code?: boolean;
  link?: { url: string };
}

export interface FeishuDocxTextElement {
  text_run?: {
    content: string;
    text_element_style?: FeishuDocxTextElementStyle;
  };
  mention_user?: {
    user_id: string;
    text_element_style?: FeishuDocxTextElementStyle;
  };
  mention_doc?: {
    token: string;
    obj_type: number;
    url?: string;
    title?: string;
    text_element_style?: FeishuDocxTextElementStyle;
  };
  equation?: {
    content: string;
    text_element_style?: FeishuDocxTextElementStyle;
  };
  link_preview?: {
    title?: string;
    url: string;
  };
  file?: {
    file_token?: string;
  };
}

export interface FeishuDocxTextPayload {
  style?: {
    done?: boolean;
    language?: number;
    sequence?: string;
  };
  elements?: FeishuDocxTextElement[];
}

export interface FeishuDocxBlock {
  block_id?: string;
  parent_id?: string;
  children?: string[];
  block_type: number;
  page?: FeishuDocxTextPayload;
  text?: FeishuDocxTextPayload;
  heading1?: FeishuDocxTextPayload;
  heading2?: FeishuDocxTextPayload;
  heading3?: FeishuDocxTextPayload;
  heading4?: FeishuDocxTextPayload;
  heading5?: FeishuDocxTextPayload;
  heading6?: FeishuDocxTextPayload;
  heading7?: FeishuDocxTextPayload;
  heading8?: FeishuDocxTextPayload;
  heading9?: FeishuDocxTextPayload;
  bullet?: FeishuDocxTextPayload;
  ordered?: FeishuDocxTextPayload;
  code?: FeishuDocxTextPayload;
  quote?: FeishuDocxTextPayload;
  equation?: FeishuDocxTextPayload;
  todo?: FeishuDocxTextPayload;
  callout?: { emoji_id?: string };
  divider?: Record<string, unknown>;
  file?: { token?: string; name?: string };
  image?: { token?: string };
  bitable?: { token?: string };
  sheet?: { token?: string };
  iframe?: { component?: { url?: string } };
  table?: {
    cells?: string[];
    property?: {
      row_size: number;
      column_size: number;
      header_row?: boolean;
    };
  };
  table_cell?: Record<string, unknown>;
  quote_container?: Record<string, unknown>;
  grid?: { column_size?: number };
  grid_column?: Record<string, unknown>;
  view?: { view_type?: number };
}

export interface KnowledgeFrontmatterInput {
  id: string;
  title: string;
  sourcePlatform: KnowledgeSourcePlatform;
  sourceType: "docx" | "wiki_docx" | "markdown";
  sourceUrl: string;
  remoteToken: string;
  remoteRevision?: number;
  purpose: string;
  visibilityScope: MemoryVisibilityScope;
  projectPath?: string;
  syncedAt: string;
  unsupportedBlockCount: number;
}

export interface DocxMarkdownConversionResult {
  markdownBody: string;
  fullMarkdown: string;
  summary: string;
  unsupportedBlockCount: number;
}

const FEISHU_HOST_PATTERN = /(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/i;

const UNSUPPORTED_PATH_TYPES: Array<{ prefix: string; label: string }> = [
  { prefix: "sheets", label: "飞书电子表格 (sheet)" },
  { prefix: "base", label: "飞书多维表格 (bitable)" },
  { prefix: "docs", label: "飞书旧版文档 (doc)" },
  { prefix: "mindnotes", label: "飞书思维笔记 (mindnote)" },
  { prefix: "slides", label: "飞书幻灯片 (slides)" },
  { prefix: "file", label: "飞书云盘文件 (file)" },
  { prefix: "minutes", label: "飞书妙记 (minutes)" },
  { prefix: "drive", label: "飞书云盘目录 (drive)" },
];

/**
 * Parses and strictly validates a Feishu/Lark document URL.
 * Only supports /docx/<token> and /wiki/<token> (which must resolve to a docx node).
 * Explicitly rejects unsupported document types with a clear Chinese error.
 */
export function parseFeishuDocumentUrl(rawUrl: string): ParsedFeishuDocUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("文档链接不能为空。");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`无法解析文档链接：${trimmed}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`不支持的链接协议（${parsed.protocol}），请提供 https 飞书文档链接。`);
  }
  if (!FEISHU_HOST_PATTERN.test(parsed.hostname)) {
    throw new Error(`当前仅支持飞书/Lark 域名（feishu.cn / larksuite.com / larkoffice.com），收到：${parsed.hostname}`);
  }

  const segments = parsed.pathname
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!.toLowerCase();
    const token = segments[i + 1];
    if ((seg === "docx" || seg === "wiki") && token && /^[A-Za-z0-9_-]{8,}$/.test(token)) {
      const normalizedUrl = `${parsed.origin}/${seg}/${token}`;
      return {
        kind: seg,
        token,
        normalizedUrl,
      };
    }
    const unsupported = UNSUPPORTED_PATH_TYPES.find((item) => item.prefix === seg);
    if (unsupported) {
      throw new Error(
        `暂不支持收录${unsupported.label}，当前仅支持飞书新版云文档（/docx/）及指向新版文档的知识库页面（/wiki/）。`,
      );
    }
  }

  throw new Error(
    `未在链接中识别出有效的飞书新版文档（/docx/<token>）或知识库节点（/wiki/<token>）：${trimmed}`,
  );
}

/**
 * Extracts Feishu/Lark URLs from arbitrary IM text (handles trailing Chinese/English punctuation).
 */
export function extractFeishuDocUrlsFromText(text: string): string[] {
  const regex = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi;
  const matches = text.match(regex) ?? [];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)'"\]]+$/g, "");
    try {
      const parsed = new URL(cleaned);
      if (!FEISHU_HOST_PATTERN.test(parsed.hostname)) continue;
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        urls.push(cleaned);
      }
    } catch {
      // Ignore malformed URL fragments
    }
  }
  return urls;
}

const FEISHU_CODE_LANG_MAP: Record<number, string> = {
  1: "text",
  2: "abap",
  3: "ada",
  4: "apache",
  5: "apex",
  7: "bash",
  8: "csharp",
  9: "cpp",
  10: "c",
  12: "css",
  15: "dart",
  18: "dockerfile",
  22: "go",
  24: "html",
  28: "json",
  29: "java",
  30: "javascript",
  32: "kotlin",
  33: "latex",
  39: "markdown",
  43: "nginx",
  45: "objectivec",
  48: "php",
  49: "python",
  50: "r",
  52: "ruby",
  53: "rust",
  56: "sql",
  57: "scala",
  60: "shell",
  61: "swift",
  63: "typescript",
  66: "xml",
  67: "yaml",
  72: "toml",
  74: "graphql",
};

const UNSUPPORTED_BLOCK_LABELS: Record<number, string> = {
  18: "多维表格(Bitable)",
  20: "会话卡片(ChatCard)",
  21: "流程图/UML(Diagram)",
  26: "内嵌网页(Iframe)",
  28: "三方组件(ISV)",
  29: "思维笔记(Mindnote)",
  30: "电子表格(Sheet)",
  35: "任务(Task)",
  36: "OKR",
  40: "Add-ons",
  41: "Jira",
  42: "知识库目录(WikiCatalog)",
  43: "画板(Board)",
};

function decodeFeishuLink(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function formatTextElements(elements: readonly FeishuDocxTextElement[] | undefined): string {
  if (!elements || elements.length === 0) return "";
  const parts: string[] = [];

  for (const el of elements) {
    if (el.text_run) {
      const style = el.text_run.text_element_style;
      let chunk = el.text_run.content ?? "";
      if (!chunk) continue;

      if (style?.inline_code) {
        const backticks = chunk.includes("`") ? "``" : "`";
        chunk = `${backticks}${chunk}${backticks}`;
      } else {
        if (style?.bold) chunk = `**${chunk}**`;
        if (style?.italic) chunk = `*${chunk}*`;
        if (style?.strikethrough) chunk = `~~${chunk}~~`;
      }
      if (style?.link?.url) {
        const href = decodeFeishuLink(style.link.url);
        chunk = `[${chunk}](${href})`;
      }
      parts.push(chunk);
      continue;
    }

    if (el.mention_user) {
      parts.push(`@${el.mention_user.user_id}`);
      continue;
    }

    if (el.mention_doc) {
      const title = el.mention_doc.title?.trim() || el.mention_doc.token;
      const href = el.mention_doc.url ? decodeFeishuLink(el.mention_doc.url) : "";
      parts.push(href ? `[${title}](${href})` : `《${title}》`);
      continue;
    }

    if (el.equation) {
      const expr = (el.equation.content ?? "").trim();
      if (expr) parts.push(`$${expr}$`);
      continue;
    }

    if (el.link_preview) {
      const title = el.link_preview.title?.trim() || el.link_preview.url;
      parts.push(`[${title}](${decodeFeishuLink(el.link_preview.url)})`);
      continue;
    }

    if (el.file?.file_token) {
      parts.push(`[附件](feishu-file://${el.file.file_token})`);
    }
  }

  return parts.join("");
}

function getHeadingPayload(block: FeishuDocxBlock): { level: number; payload?: FeishuDocxTextPayload | undefined } | null {
  if (block.block_type >= 3 && block.block_type <= 11) {
    const level = Math.min(6, block.block_type - 2);
    const key = `heading${block.block_type - 2}` as keyof FeishuDocxBlock;
    return { level, payload: block[key] as FeishuDocxTextPayload | undefined };
  }
  return null;
}

function yamlQuote(value: string): string {
  return JSON.stringify(value);
}

export function buildKnowledgeMarkdownDocument(
  meta: KnowledgeFrontmatterInput,
  markdownBody: string,
): string {
  const lines = [
    "---",
    `id: ${yamlQuote(meta.id)}`,
    `title: ${yamlQuote(meta.title)}`,
    `source_platform: ${yamlQuote(meta.sourcePlatform)}`,
    `source_type: ${yamlQuote(meta.sourceType)}`,
    `source_url: ${yamlQuote(meta.sourceUrl)}`,
    `remote_token: ${yamlQuote(meta.remoteToken)}`,
    ...(meta.remoteRevision !== undefined ? [`remote_revision: ${meta.remoteRevision}`] : []),
    `purpose: ${yamlQuote(meta.purpose)}`,
    `visibility_scope: ${yamlQuote(meta.visibilityScope)}`,
    ...(meta.projectPath ? [`project_path: ${yamlQuote(meta.projectPath)}`] : []),
    `synced_at: ${yamlQuote(meta.syncedAt)}`,
    `unsupported_block_count: ${meta.unsupportedBlockCount}`,
    "---",
    "",
  ];
  return `${lines.join("\n")}${markdownBody.trimEnd()}\n`;
}

export function splitKnowledgeMarkdownFrontmatter(raw: string): { frontmatter: string; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) {
    return { frontmatter: "", body: raw };
  }
  return {
    frontmatter: match[1] ?? "",
    body: raw.slice(match[0].length),
  };
}

export function deriveKnowledgeSummary(markdownBody: string, maxChars = 240): string {
  const plain = markdownBody
    .replace(/```[\s\S]*?```/g, " [代码块] ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return "(空文档)";
  return plain.length > maxChars ? `${plain.slice(0, maxChars - 1)}…` : plain;
}

/**
 * Deterministically converts Feishu Docx block list into lossless local Markdown + YAML frontmatter.
 * Unrecognized block types are explicitly counted and marked (never silently dropped).
 */
export function convertFeishuDocxBlocksToMarkdown(input: {
  blocks: readonly FeishuDocxBlock[];
  frontmatter: Omit<KnowledgeFrontmatterInput, "unsupportedBlockCount">;
}): DocxMarkdownConversionResult {
  const byId = new Map<string, FeishuDocxBlock>();
  for (const block of input.blocks) {
    if (block.block_id) {
      byId.set(block.block_id, block);
    }
  }

  let unsupportedBlockCount = 0;
  const visited = new Set<string>();

  const renderChildren = (childIds: readonly string[] | undefined, listDepth: number): string[] => {
    if (!childIds || childIds.length === 0) return [];
    const output: string[] = [];
    for (const id of childIds) {
      const child = byId.get(id);
      if (!child) continue;
      const rendered = renderBlock(child, listDepth);
      if (rendered !== null && rendered.length > 0) {
        output.push(rendered);
      }
    }
    return output;
  };

  const renderTable = (block: FeishuDocxBlock): string => {
    const cells = block.table?.cells ?? [];
    const rows = Math.max(0, block.table?.property?.row_size ?? 0);
    const cols = Math.max(0, block.table?.property?.column_size ?? 0);
    if (rows === 0 || cols === 0 || cells.length === 0) {
      return "";
    }

    const matrix: string[][] = [];
    for (let r = 0; r < rows; r += 1) {
      const rowCells: string[] = [];
      for (let c = 0; c < cols; c += 1) {
        const cellId = cells[r * cols + c];
        const cellBlock = cellId ? byId.get(cellId) : undefined;
        if (cellId) visited.add(cellId);
        const cellParts = cellBlock ? renderChildren(cellBlock.children, 0) : [];
        const cellText = cellParts
          .join("<br/>")
          .replace(/\r?\n/g, "<br/>")
          .replace(/\|/g, "\\|")
          .trim();
        rowCells.push(cellText);
      }
      matrix.push(rowCells);
    }

    const header = matrix[0] ?? [];
    const lines = [
      `| ${header.join(" | ")} |`,
      `| ${header.map(() => "---").join(" | ")} |`,
      ...matrix.slice(1).map((row) => `| ${row.join(" | ")} |`),
    ];
    return lines.join("\n");
  };

  const renderBlock = (block: FeishuDocxBlock, listDepth: number): string | null => {
    if (block.block_id) {
      if (visited.has(block.block_id)) return null;
      visited.add(block.block_id);
    }

    // 1: Page root
    if (block.block_type === 1) {
      const titleText = formatTextElements(block.page?.elements).trim();
      const children = renderChildren(block.children, 0);
      const parts: string[] = [];
      if (titleText) parts.push(`# ${titleText}`);
      parts.push(...children);
      return parts.join("\n\n");
    }

    // 2: Text paragraph
    if (block.block_type === 2) {
      const line = formatTextElements(block.text?.elements).trimEnd();
      const children = renderChildren(block.children, listDepth);
      return [line, ...children].filter(Boolean).join("\n\n");
    }

    // 3..11: Heading 1..9
    const heading = getHeadingPayload(block);
    if (heading) {
      const text = formatTextElements(heading.payload?.elements).trim();
      const children = renderChildren(block.children, listDepth);
      const headLine = text ? `${"#".repeat(heading.level)} ${text}` : "";
      return [headLine, ...children].filter(Boolean).join("\n\n");
    }

    // 12: Bullet list
    if (block.block_type === 12) {
      const indent = "  ".repeat(listDepth);
      const text = formatTextElements(block.bullet?.elements).trimEnd();
      const children = renderChildren(block.children, listDepth + 1);
      return [`${indent}- ${text}`, ...children].filter(Boolean).join("\n");
    }

    // 13: Ordered list
    if (block.block_type === 13) {
      const indent = "  ".repeat(listDepth);
      const seq = block.ordered?.style?.sequence?.trim();
      const marker = seq && /^\d+$/.test(seq) ? `${seq}.` : "1.";
      const text = formatTextElements(block.ordered?.elements).trimEnd();
      const children = renderChildren(block.children, listDepth + 1);
      return [`${indent}${marker} ${text}`, ...children].filter(Boolean).join("\n");
    }

    // 14: Code block
    if (block.block_type === 14) {
      const langId = block.code?.style?.language;
      const lang = langId !== undefined ? (FEISHU_CODE_LANG_MAP[langId] ?? "") : "";
      const rawCode = (block.code?.elements ?? [])
        .map((el) => el.text_run?.content ?? "")
        .join("");
      return `\`\`\`${lang}\n${rawCode.replace(/\n$/, "")}\n\`\`\``;
    }

    // 15: Quote
    if (block.block_type === 15) {
      const text = formatTextElements(block.quote?.elements).trimEnd();
      const lines = text.split(/\r?\n/).map((line) => `> ${line}`);
      const children = renderChildren(block.children, listDepth);
      return [...lines, ...children.map((c) => `> ${c}`)].join("\n");
    }

    // 16: Equation block
    if (block.block_type === 16) {
      const text = formatTextElements(block.equation?.elements).trim();
      return text ? `$$\n${text}\n$$` : "";
    }

    // 17: Todo
    if (block.block_type === 17) {
      const indent = "  ".repeat(listDepth);
      const checked = block.todo?.style?.done ? "x" : " ";
      const text = formatTextElements(block.todo?.elements).trimEnd();
      const children = renderChildren(block.children, listDepth + 1);
      return [`${indent}- [${checked}] ${text}`, ...children].filter(Boolean).join("\n");
    }

    // 19: Callout container
    if (block.block_type === 19) {
      const children = renderChildren(block.children, 0);
      const body = children.join("\n\n");
      if (!body) return "> **[提示]**";
      const quoted = body
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join("\n");
      return `> **[提示]**\n${quoted}`;
    }

    // 22: Divider
    if (block.block_type === 22) {
      return "---";
    }

    // 23: File attachment
    if (block.block_type === 23) {
      const name = block.file?.name?.trim() || block.file?.token || "飞书附件";
      const token = block.file?.token ?? "";
      return token ? `[附件: ${name}](feishu-file://${token})` : `[附件: ${name}]`;
    }

    // 24 / 25 / 32 / 33: Layout containers (grid, grid_column, table_cell, view)
    if (
      block.block_type === 24 ||
      block.block_type === 25 ||
      block.block_type === 32 ||
      block.block_type === 33
    ) {
      return renderChildren(block.children, listDepth).join("\n\n");
    }

    // 27: Image
    if (block.block_type === 27) {
      const token = block.image?.token ?? "unknown";
      return `![图片](feishu-image://${token})`;
    }

    // 31: Table
    if (block.block_type === 31) {
      return renderTable(block);
    }

    // 34: Quote container
    if (block.block_type === 34) {
      const children = renderChildren(block.children, 0);
      if (children.length === 0) return "";
      return children
        .join("\n\n")
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join("\n");
    }

    // Unsupported block type — count and emit honest placeholder (never silently drop)
    unsupportedBlockCount += 1;
    const label = UNSUPPORTED_BLOCK_LABELS[block.block_type] ?? `block_type=${block.block_type}`;
    const children = renderChildren(block.children, listDepth);
    const placeholder = `[未支持块类型: ${label} (block_type=${block.block_type})]`;
    return [placeholder, ...children].filter(Boolean).join("\n\n");
  };

  const root = input.blocks.find((b) => b.block_type === 1);
  let markdownBody: string;
  if (root) {
    markdownBody = renderBlock(root, 0) ?? "";
  } else {
    const topBlocks = input.blocks.filter((b) => !b.parent_id || !byId.has(b.parent_id));
    const rendered = (topBlocks.length > 0 ? topBlocks : input.blocks)
      .map((b) => renderBlock(b, 0))
      .filter((s): s is string => Boolean(s && s.length > 0));
    markdownBody = rendered.join("\n\n");
  }

  // Ensure heading title exists if root page had no text elements
  const trimmedBody = markdownBody.trim();
  const normalizedBody =
    trimmedBody.startsWith("# ")
      ? trimmedBody
      : `# ${input.frontmatter.title}\n\n${trimmedBody}`.trim();

  const fullMarkdown = buildKnowledgeMarkdownDocument(
    {
      ...input.frontmatter,
      unsupportedBlockCount,
    },
    normalizedBody,
  );

  return {
    markdownBody: normalizedBody,
    fullMarkdown,
    summary: deriveKnowledgeSummary(normalizedBody),
    unsupportedBlockCount,
  };
}

export interface FeishuConvertedBlockChunk {
  firstLevelBlockIds: string[];
  blocks: Array<Record<string, unknown>>;
}

/**
 * Sanitizes and partitions blocks returned by Feishu's official
 * `docx.v1.document.convert` (Markdown -> Blocks) API before calling
 * `docx.v1.documentBlockDescendant.create`:
 *
 * 1. Strips read-only `table.property.merge_info` (required by Feishu OpenAPI;
 *    passing it back causes a 400 validation error).
 * 2. Strips `parent_id` (not accepted by descendant create input schema).
 * 3. Partitions top-level subtrees into batches of <= `maxBlocksPerBatch`
 *    (safely below Feishu's 1000-block per-request cap).
 */
export function prepareFeishuConvertedBlocksForInsert(
  firstLevelBlockIds: readonly string[],
  rawBlocks: readonly Record<string, unknown>[],
  maxBlocksPerBatch = 400,
): {
  chunks: FeishuConvertedBlockChunk[];
  totalBlocks: number;
  strippedTableMergeInfoCount: number;
} {
  const limit = Math.max(1, Math.min(900, maxBlocksPerBatch));
  const sanitizedById = new Map<string, Record<string, unknown>>();
  let strippedTableMergeInfoCount = 0;

  for (const raw of rawBlocks) {
    const blockId = typeof raw.block_id === "string" ? raw.block_id.trim() : "";
    if (!blockId) continue;
    const cloned = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
    delete cloned.parent_id;

    // Strip read-only merge_info inside table.property per Feishu official SDK requirement
    const table = cloned.table;
    if (table && typeof table === "object" && !Array.isArray(table)) {
      const prop = (table as Record<string, unknown>).property;
      if (prop && typeof prop === "object" && !Array.isArray(prop) && "merge_info" in prop) {
        delete (prop as Record<string, unknown>).merge_info;
        strippedTableMergeInfoCount += 1;
      }
    }

    sanitizedById.set(blockId, cloned);
  }

  // Filter children references to existing IDs only
  for (const block of sanitizedById.values()) {
    if (Array.isArray(block.children)) {
      const validChildren = block.children.filter(
        (id): id is string => typeof id === "string" && sanitizedById.has(id),
      );
      if (validChildren.length > 0) {
        block.children = validChildren;
      } else {
        delete block.children;
      }
    }
  }

  const collectSubtree = (rootId: string): Record<string, unknown>[] => {
    const result: Record<string, unknown>[] = [];
    const visited = new Set<string>();
    const visit = (id: string) => {
      if (visited.has(id)) return;
      const node = sanitizedById.get(id);
      if (!node) return;
      visited.add(id);
      result.push(node);
      if (Array.isArray(node.children)) {
        for (const childId of node.children) {
          if (typeof childId === "string") visit(childId);
        }
      }
    };
    visit(rootId);
    return result;
  };

  const chunks: FeishuConvertedBlockChunk[] = [];
  let currentFirstLevel: string[] = [];
  let currentBlocks: Record<string, unknown>[] = [];
  let totalBlocks = 0;

  const validTopLevelIds = firstLevelBlockIds.filter((id) => sanitizedById.has(id));
  for (const topId of validTopLevelIds) {
    const subtree = collectSubtree(topId);
    if (subtree.length === 0) continue;
    totalBlocks += subtree.length;

    if (currentBlocks.length > 0 && currentBlocks.length + subtree.length > limit) {
      chunks.push({
        firstLevelBlockIds: currentFirstLevel,
        blocks: currentBlocks,
      });
      currentFirstLevel = [];
      currentBlocks = [];
    }
    currentFirstLevel.push(topId);
    currentBlocks.push(...subtree);
  }

  if (currentBlocks.length > 0) {
    chunks.push({
      firstLevelBlockIds: currentFirstLevel,
      blocks: currentBlocks,
    });
  }

  return {
    chunks,
    totalBlocks,
    strippedTableMergeInfoCount,
  };
}
