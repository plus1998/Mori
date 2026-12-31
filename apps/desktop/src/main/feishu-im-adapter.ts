import { feishuSendLimit } from "./feishu-send-limit";
import * as Lark from "@larksuiteoapi/node-sdk";
import MarkdownIt from "markdown-it";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID,createHash } from "node:crypto";
import { Readable } from "node:stream";
import { PROMPT_IMAGE_UPLOAD_MAX_BYTES } from "./prompt-image-file-store";
import { markFeishuReplyNotDispatched } from "./mori-feishu-reply";
import {
  parseFeishuDocumentUrl,
  prepareFeishuConvertedBlocksForInsert,
  type FeishuDocxBlock,
} from "./feishu-docx-markdown";
import type {
  DocumentProviderCapabilities,
  ExternalDocumentProvider,
  ExternalDocumentWriteRequest,
  ExternalDocumentWriteResult,
} from "../shared/external-document";
import type {
  CardActionResponse,
  ChannelAddress,
  ChannelChatSummary,
  ChannelRuntimeStatus,
  DownloadedInboundFile,
  IMChannelAdapter,
  IMChannelCapabilities,
  IMChannelHandlers,
  InboundFileDownloadOptions,
  InboundMessageDetail,
  MemberSyncResult,
  NormalizedCardAction,
  NormalizedInboundAttachment,
  NormalizedInboundMessage,
  OutboundCardSpec,
  OutboundFileSource,
  OutboundImageSource,
  OutboundMention,
  OutboundSendOptions,
  ReactionEmoji,
  ReadInboundMessageOptions,
  SyncedChannelMember,
  UrgentMessageResult,
  UrgentMessageType,
} from "../shared/im-channel";

export const FEISHU_CAPABILITIES: IMChannelCapabilities = {
  reactions: true,
  typingIndicator: false,
  threads: true,
  interactiveCards: true,
  cardUpdateInPlace: true,
  groupChat: true,
  mentions: true,
  directMessageByUser: true,
  userDirectory: true,
  sharedChatMembers: true,
  richAttachments: true,
  recallMessage: true,
  urgentMessage: true,
};

export const FEISHU_DOCUMENT_CAPABILITIES: DocumentProviderCapabilities = {
  readByUrl: true,
  createDocument: true,
  updateDocument: true,
  optimisticLock: true,
  remoteSearch: false,
};

/**
 * Formats Feishu `text` message @mentions (`<at user_id="ou_xxx">名字</at>` / `<at user_id="all">所有人</at>`).
 * Skips mentions that are already explicitly embedded in `text`.
 */
export function applyFeishuTextMentions(
  text: string,
  mentions?: readonly OutboundMention[],
  separator = " ",
): string {
  if (!mentions || mentions.length === 0) return text;
  const tags: string[] = [];
  for (const mention of mentions) {
    if ("all" in mention && mention.all) {
      if (!text.includes('<at user_id="all">')) {
        tags.push('<at user_id="all">所有人</at>');
      }
      continue;
    }
    if ("platformUserId" in mention) {
      const uid = mention.platformUserId.trim();
      if (!uid) continue;
      if (text.includes(`user_id="${uid}"`)) continue;
      const safeName = (mention.displayName?.trim() || uid).replace(/[<>]/g, "");
      tags.push(`<at user_id="${uid}">${safeName}</at>`);
    }
  }
  if (tags.length === 0) return text;
  return `${tags.join(" ")}${separator}${text}`.trim();
}

// Feishu post.md supports GFM, excluding Setext headings and indented code.
// Inspect tokens only. Feishu receives the original source, never rendered HTML.
const messageMarkdown = new MarkdownIt().disable(["lheading", "code"]);
function feishuMessageBody(text: string, mentions?: readonly OutboundMention[]) {
  const rich = messageMarkdown.parse(text, {}).some((token) =>
    (token.nesting === 1 && token.type !== "paragraph_open") ||
    token.type === "fence" || token.type === "hr" ||
    token.children?.some((child) => child.nesting === 1 || child.type === "code_inline" || child.type === "image"),
  );
  if (!rich) {
    return { msg_type: "text", content: JSON.stringify({ text: applyFeishuTextMentions(text, mentions) }) };
  }
  // Keep mentions off the first Markdown line so headings, lists and fences still parse.
  const body = applyFeishuTextMentions(text, mentions, "\n\n");
  return {
    msg_type: "post",
    content: JSON.stringify({ zh_cn: { content: [[{ tag: "md", text: body }]] } }),
  };
}

/**
 * Formats Feishu Card JSON 2.0 Markdown @mentions (`<at id=ou_xxx></at>` / `<at id=all></at>`).
 * Note: Card 2.0 markdown strictly uses `id=` (unlike plain text's `user_id=`).
 */
export function applyFeishuCardMentions(
  markdownBody: string,
  mentions?: readonly OutboundMention[],
): string {
  if (!mentions || mentions.length === 0) return markdownBody;
  const tags: string[] = [];
  for (const mention of mentions) {
    if ("all" in mention && mention.all) {
      if (!markdownBody.includes("<at id=all>")) {
        tags.push("<at id=all></at>");
      }
      continue;
    }
    if ("platformUserId" in mention) {
      const uid = mention.platformUserId.trim();
      if (!uid) continue;
      if (markdownBody.includes(`<at id=${uid}>`)) continue;
      tags.push(`<at id=${uid}></at>`);
    }
  }
  if (tags.length === 0) return markdownBody;
  return `${tags.join(" ")}\n\n${markdownBody}`;
}

const REACTION_EMOJI_MAP: Record<ReactionEmoji, string> = {
  get: "Get",
  eyes: "OnIt",
  ok: "OK",
  done: "DONE",
};

export interface FeishuAdapterConfig {
  channelId: string;
  appId: string;
  appSecret: string;
  domain: "feishu" | "lark";
  /** Optional proxy agent for WebSocket transport (e.g. SocksProxyAgent / HttpsProxyAgent). */
  agent?: unknown;
  onDiagLog?: (level: "error" | "warn" | "info", message: string) => void;
}

export interface FetchedFeishuDocument {
  sourceType: "docx" | "wiki_docx";
  sourceUrl: string;
  remoteToken: string;
  documentId: string;
  title: string;
  revisionId?: number;
  blocks: FeishuDocxBlock[];
}

const SECRET_PATTERNS = [
  /("app_secret"\s*:\s*")([^"]*)(")/gi,
  /("Authorization"\s*:\s*"Bearer\s+)([^"]*)(")/gi,
  /(tenant_access_token["']?\s*[:=]\s*["']?)([a-zA-Z0-9._-]{8,})(["']?)/gi,
];

export function redactFeishuLogValue(input: unknown, knownSecrets: readonly string[] = []): string {
  let text: string;
  if (input instanceof Error) {
    // Never serialize raw AxiosError.config.data (M0 security catch: it embeds plaintext app_secret).
    const maybeAxios = input as Error & { code?: string; response?: { status?: number; data?: { code?: number; msg?: string } } };
    const status = maybeAxios.response?.status;
    const apiCode = maybeAxios.response?.data?.code;
    const apiMsg = maybeAxios.response?.data?.msg;
    text = [
      maybeAxios.message,
      maybeAxios.code ? `code=${maybeAxios.code}` : "",
      status ? `http=${status}` : "",
      apiCode !== undefined ? `feishuCode=${apiCode}` : "",
      apiMsg ? `feishuMsg=${apiMsg}` : "",
    ]
      .filter(Boolean)
      .join(" ");
  } else if (typeof input === "string") {
    text = input;
  } else {
    try {
      text = JSON.stringify(input);
    } catch {
      text = String(input);
    }
  }
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 4) {
      text = text.split(secret).join("[REDACTED]");
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, "$1[REDACTED]$3");
  }
  return text.slice(0, 600);
}

/**
 * Custom SDK logger that strictly prevents @larksuiteoapi/node-sdk from printing
 * plaintext app_secret inside AxiosError dumps (M0 security finding).
 */
export function createRedactedFeishuLogger(
  knownSecrets: readonly string[],
  sink?: (level: "error" | "warn" | "info", message: string) => void,
): Lark.Logger {
  const emit = (level: "error" | "warn" | "info", args: unknown[]) => {
    if (!sink) return;
    const msg = args.map((item) => redactFeishuLogValue(item, knownSecrets)).join(" ");
    sink(level, msg);
  };
  return {
    error: (...msg: unknown[]) => emit("error", msg),
    warn: (...msg: unknown[]) => emit("warn", msg),
    info: (...msg: unknown[]) => emit("info", msg),
    debug: () => {},
    trace: () => {},
  };
}

export function formatFeishuApiError(error: unknown, knownSecrets: readonly string[] = []): string {
  const err = error as {
    response?: { status?: number; data?: { code?: number; msg?: string } };
    message?: string;
  };
  const code = err?.response?.data?.code;
  const msg = err?.response?.data?.msg;
  if (code !== undefined || msg) {
    return redactFeishuLogValue(
      `飞书接口错误${code !== undefined ? ` (${code})` : ""}：${msg ?? "请求失败"}`,
      knownSecrets,
    );
  }
  return redactFeishuLogValue(error instanceof Error ? error.message : String(error), knownSecrets);
}

export function detectFeishuBotMention(input: {
  botOpenId?: string;
  mentions?: ReadonlyArray<Record<string, unknown>>;
  messageType: string;
  rawContent: string;
}): boolean {
  const botOpenId = input.botOpenId?.trim();
  if (!botOpenId) return false;
  if (
    input.mentions?.some((m) => {
      const id = m.id as Record<string, unknown> | undefined;
      return id?.open_id === botOpenId;
    })
  ) {
    return true;
  }
  if (input.messageType !== "post") return false;
  try {
    const val = JSON.parse(input.rawContent) as unknown;
    if (!val || typeof val !== "object" || Array.isArray(val)) return false;
    const postBody = resolveFeishuPostBody(val as Record<string, unknown>);
    const contentRows = Array.isArray(postBody.content) ? postBody.content : [];
    for (const row of contentRows) {
      if (!Array.isArray(row)) continue;
      for (const node of row) {
        if (!node || typeof node !== "object") continue;
        const item = node as Record<string, unknown>;
        if (
          item.tag === "at" &&
          (item.user_id === botOpenId || item.open_id === botOpenId)
        ) {
          return true;
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function parseFeishuMessageContent(
  messageType: string,
  rawContent: string,
): { text: string; attachments: NormalizedInboundAttachment[] } {
  if (messageType === "merge_forward") {
    return {
      text: "",
      attachments: [
        {
          kind: "unsupported",
          unsupportedReason: "合并转发消息需通过飞书消息接口展开子消息内容",
        },
      ],
    };
  }

  let parsed: Record<string, unknown> = {};
  try {
    const val = JSON.parse(rawContent) as unknown;
    if (val && typeof val === "object" && !Array.isArray(val)) {
      parsed = val as Record<string, unknown>;
    }
  } catch {
    return {
      text: rawContent.trim(),
      attachments:
        messageType !== "text"
          ? [{ kind: "unsupported", unsupportedReason: `无法解析飞书消息类型 ${messageType} 的内容` }]
          : [],
    };
  }

  if (messageType === "text") {
    const text = typeof parsed.text === "string" ? parsed.text : "";
    return { text: text.trim(), attachments: [] };
  }

  if (messageType === "post") {
    const lines: string[] = [];
    const attachments: NormalizedInboundAttachment[] = [];
    const postBody = resolveFeishuPostBody(parsed);
    const title = typeof postBody.title === "string" ? postBody.title.trim() : "";
    if (title) lines.push(title);
    const contentRows = Array.isArray(postBody.content) ? postBody.content : [];
    for (const row of contentRows) {
      if (!Array.isArray(row)) continue;
      const parts: string[] = [];
      for (const node of row) {
        if (!node || typeof node !== "object") continue;
        const item = node as Record<string, unknown>;
        if ((item.tag === "text" || item.tag === "md" || item.tag === "code_block") && typeof item.text === "string") {
          parts.push(item.text);
        } else if (item.tag === "a" && typeof item.href === "string") {
          const label = typeof item.text === "string" && item.text.trim() ? item.text.trim() : item.href;
          parts.push(label === item.href ? item.href : `${label} (${item.href})`);
        } else if (item.tag === "at" && typeof item.user_name === "string") {
          parts.push(`@${item.user_name}`);
        } else if (item.tag === "img" && typeof item.image_key === "string") {
          const imageKey = item.image_key.trim();
          if (imageKey) {
            attachments.push({ kind: "image", platformFileKey: imageKey });
          }
        } else if (item.tag === "media") {
          const fileKey = typeof item.file_key === "string" ? item.file_key.trim() : "";
          const fileName = typeof item.file_name === "string" ? item.file_name.trim() : "";
          if (fileKey) {
            attachments.push({
              kind: "video",
              platformFileKey: fileKey,
              ...(fileName ? { fileName } : {}),
            });
          } else {
            parts.push("[视频]");
          }
        }
      }
      const line = parts.join("").trim();
      if (line) lines.push(line);
    }
    return { text: lines.join("\n"), attachments };
  }

  if (messageType === "image") {
    const imageKey = typeof parsed.image_key === "string" ? parsed.image_key.trim() : "";
    return {
      text: "",
      attachments: [
        imageKey
          ? { kind: "image", platformFileKey: imageKey }
          : { kind: "unsupported", unsupportedReason: "图片消息缺少 image_key" },
      ],
    };
  }

  if (messageType === "file") {
    const fileKey = typeof parsed.file_key === "string" ? parsed.file_key.trim() : "";
    const fileName = typeof parsed.file_name === "string" ? parsed.file_name.trim() : "";
    return {
      text: "",
      attachments: [
        fileKey
          ? { kind: "file", platformFileKey: fileKey, ...(fileName ? { fileName } : {}) }
          : { kind: "unsupported", unsupportedReason: "文件消息缺少 file_key" },
      ],
    };
  }

  if (messageType === "audio") {
    const fileKey = typeof parsed.file_key === "string" ? parsed.file_key.trim() : "";
    return {
      text: "",
      attachments: [
        fileKey
          ? { kind: "audio", platformFileKey: fileKey }
          : { kind: "unsupported", unsupportedReason: "语音消息缺少 file_key" },
      ],
    };
  }

  if (messageType === "media") {
    const fileKey = typeof parsed.file_key === "string" ? parsed.file_key.trim() : "";
    const fileName = typeof parsed.file_name === "string" ? parsed.file_name.trim() : "";
    return {
      text: "",
      attachments: [
        fileKey
          ? { kind: "video", platformFileKey: fileKey, ...(fileName ? { fileName } : {}) }
          : { kind: "unsupported", unsupportedReason: "视频消息缺少 file_key" },
      ],
    };
  }

  if (messageType === "sticker") {
    return {
      text: "",
      attachments: [{ kind: "unsupported", unsupportedReason: "飞书开放平台暂不支持下载表情包资源" }],
    };
  }

  return {
    text: "",
    attachments: [{ kind: "unsupported", unsupportedReason: `暂不支持的飞书消息类型：${messageType}` }],
  };
}

export function parseFeishuCardText(rawContent: string): string {
  let content: unknown;
  try {
    content = JSON.parse(rawContent);
  } catch {
    throw new Error("飞书返回的卡片内容不是有效的 JSON");
  }
  if (!content || typeof content !== "object" || Array.isArray(content)) {
    throw new Error("飞书返回的卡片结构无法识别");
  }
  const card = content as Record<string, unknown>;
  if (Array.isArray(card.elements) && card.elements.some(Array.isArray)) {
    throw new Error("飞书返回了简化卡片，缺少原始内容");
  }

  const lines: string[] = [];
  const append = (value: unknown): void => {
    if (typeof value === "string" && value.trim()) lines.push(value.trim());
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    if (["markdown", "lark_md", "plain_text", "text"].includes(String(node.tag))) {
      append(node.content ?? node.text);
      return;
    }
    if (node.tag === "a" || node.tag === "button") {
      append(node.text);
      visit(node.text);
      append(node.href ?? node.url);
      if (Array.isArray(node.behaviors)) {
        for (const behavior of node.behaviors) {
          if (behavior?.type === "open_url") append(behavior.default_url);
        }
      }
      return;
    }

    append(node.title);
    for (const key of ["header", "title", "subtitle", "body", "text", "fields", "columns", "elements", "actions"]) {
      visit(node[key]);
    }
  };
  visit(card);

  if (lines.length === 0) throw new Error("飞书卡片没有可解析的文本内容");
  return lines.join("\n\n");
}

export interface FeishuApiMessageItem {
  message_id?: string | undefined;
  msg_type?: string | undefined;
  create_time?: string | undefined;
  deleted?: boolean | undefined;
  upper_message_id?: string | undefined;
  sender?: {
    id?: string | undefined;
    id_type?: string | undefined;
    sender_type?: string | undefined;
    sender_name?: string | undefined;
    sender_i18n_names?: {
      zh_cn?: string | undefined;
      en_us?: string | undefined;
      ja_jp?: string | undefined;
    } | undefined;
  } | undefined;
  body?: {
    content?: string | undefined;
  } | undefined;
  mentions?: ReadonlyArray<{
    key?: string | undefined;
    id?: string | undefined;
    name?: string | undefined;
  }> | undefined;
}

const MAX_MERGE_FORWARD_DEPTH = 5;
const MAX_MERGE_FORWARD_NESTED_FETCHES = 10;

export function applyFeishuApiMentions(
  text: string,
  mentions?: FeishuApiMessageItem["mentions"],
): string {
  if (!text || !mentions || mentions.length === 0) return text;
  let result = text;
  for (const mention of mentions) {
    const key = typeof mention.key === "string" ? mention.key : "";
    const name = typeof mention.name === "string" ? mention.name.trim() : "";
    if (key && name) {
      result = result.split(key).join(`@${name}`);
    }
  }
  return result;
}

function parseFeishuJsonObject(rawContent: string): Record<string, unknown> | undefined {
  if (!rawContent) return undefined;
  try {
    const value = JSON.parse(rawContent) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function parseFeishuCreateTimeMs(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  // Feishu create_time is normally milliseconds (13 digits), guard against seconds (10 digits).
  return parsed < 1e12 ? parsed * 1000 : parsed;
}

function formatFeishuItemClock(createTime: string | undefined): string | undefined {
  const ms = parseFeishuCreateTimeMs(createTime);
  if (ms === undefined) return undefined;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function resolveFeishuApiSenderLabel(
  sender: FeishuApiMessageItem["sender"],
  context: {
    botOpenId?: string;
    botName?: string;
    resolveSenderName?: (platformUserId: string) => string | undefined;
  },
): string {
  const directName =
    sender?.sender_name?.trim() ||
    sender?.sender_i18n_names?.zh_cn?.trim() ||
    sender?.sender_i18n_names?.en_us?.trim() ||
    sender?.sender_i18n_names?.ja_jp?.trim();
  if (directName) return directName;

  const senderId = sender?.id?.trim() || "";
  if (senderId && context.botOpenId && senderId === context.botOpenId && context.botName?.trim()) {
    return context.botName.trim();
  }
  if (senderId) {
    const resolved = context.resolveSenderName?.(senderId)?.trim();
    if (resolved) return resolved;
    return sender?.sender_type === "app" ? `应用(${senderId})` : senderId;
  }
  return sender?.sender_type === "app" ? "应用" : "未知发送者";
}

function sortFeishuMergeForwardChildren(
  items: readonly FeishuApiMessageItem[],
): FeishuApiMessageItem[] {
  return items
    .map((item, index) => ({
      item,
      index,
      ts: parseFeishuCreateTimeMs(item.create_time),
    }))
    .sort((a, b) => {
      if (a.ts !== undefined && b.ts !== undefined && a.ts !== b.ts) {
        return a.ts - b.ts;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

function indexMergeForwardChildren(
  containerId: string,
  items: readonly FeishuApiMessageItem[],
  target: Map<string, FeishuApiMessageItem[]>,
): void {
  const seenInParent = new Map<string, Set<string>>();
  for (const [parentId, existing] of target.entries()) {
    const ids = new Set<string>();
    for (const entry of existing) {
      if (entry.message_id) ids.add(entry.message_id);
    }
    seenInParent.set(parentId, ids);
  }

  for (const entry of items) {
    if (entry.message_id === containerId && entry.msg_type === "merge_forward") {
      continue;
    }
    const parentId = entry.upper_message_id?.trim() || containerId;
    const existingList = target.get(parentId) ?? [];
    const seenIds = seenInParent.get(parentId) ?? new Set<string>();
    if (entry.message_id && seenIds.has(entry.message_id)) {
      continue;
    }
    if (entry.message_id) seenIds.add(entry.message_id);
    existingList.push(entry);
    target.set(parentId, existingList);
    seenInParent.set(parentId, seenIds);
  }
}

export async function formatFeishuMergeForwardMessages(input: {
  rootMessageId: string;
  items: readonly FeishuApiMessageItem[];
  botOpenId?: string;
  botName?: string;
  resolveSenderName?: (platformUserId: string) => string | undefined;
  loadNestedItems?: (messageId: string) => Promise<readonly FeishuApiMessageItem[]>;
}): Promise<{ text: string; attachments: NormalizedInboundAttachment[]; childCount: number }> {
  const childrenByParent = new Map<string, FeishuApiMessageItem[]>();
  indexMergeForwardChildren(input.rootMessageId, input.items, childrenByParent);

  const visitedIds = new Set<string>([input.rootMessageId]);
  const attachments: NormalizedInboundAttachment[] = [];
  const seenAttachmentKeys = new Set<string>();
  const pushForwardedAttachment = (
    att: Pick<NormalizedInboundAttachment, "kind" | "platformFileKey" | "fileName">,
  ) => {
    const trimmedKey = att.platformFileKey?.trim() ?? "";
    if (!trimmedKey) return;
    const dedupeKey = `${att.kind}:${trimmedKey}`;
    if (seenAttachmentKeys.has(dedupeKey)) return;
    seenAttachmentKeys.add(dedupeKey);
    // Feishu requires the outermost merge_forward container message_id for
    // messageResource.get downloads (passing a child message_id fails with 234003).
    attachments.push({
      kind: att.kind,
      platformMessageId: input.rootMessageId,
      platformFileKey: trimmedKey,
      ...(att.fileName ? { fileName: att.fileName } : {}),
    });
  };
  let nestedFetchCount = 0;
  let totalChildCount = 0;

  const renderContainer = async (containerId: string, depth: number): Promise<string | undefined> => {
    const rawChildren = childrenByParent.get(containerId) ?? [];
    if (rawChildren.length === 0) return undefined;

    const children = sortFeishuMergeForwardChildren(rawChildren);
    const indent = "  ".repeat(depth);
    const lines: string[] = [`${indent}[合并转发消息（共 ${children.length} 条）]`];

    for (const child of children) {
      totalChildCount += 1;
      const senderLabel = resolveFeishuApiSenderLabel(child.sender, input);
      const clock = formatFeishuItemClock(child.create_time);
      const prefix = `${indent}${clock ? `[${clock}] ` : ""}${senderLabel}：`;

      if (child.deleted) {
        lines.push(`${prefix}[该消息已撤回]`);
        continue;
      }

      const subType = typeof child.msg_type === "string" && child.msg_type ? child.msg_type : "unknown";
      const rawContent = typeof child.body?.content === "string" ? child.body.content : "";

      if (subType === "merge_forward") {
        const subId = child.message_id?.trim() || "";
        if (!subId) {
          lines.push(`${prefix}[嵌套合并转发缺少 message_id，无法展开]`);
          continue;
        }
        if (visitedIds.has(subId)) {
          lines.push(`${prefix}[嵌套合并转发存在循环引用，已跳过]`);
          continue;
        }
        if (depth + 1 > MAX_MERGE_FORWARD_DEPTH) {
          lines.push(`${prefix}[嵌套合并转发超过 ${MAX_MERGE_FORWARD_DEPTH} 层，未继续展开]`);
          continue;
        }
        visitedIds.add(subId);

        let nestedChildren = childrenByParent.get(subId);
        if (!nestedChildren || nestedChildren.length === 0) {
          if (!input.loadNestedItems) {
            lines.push(`${prefix}[嵌套合并转发（msg=${subId}），未拉取子消息]`);
            continue;
          }
          if (nestedFetchCount >= MAX_MERGE_FORWARD_NESTED_FETCHES) {
            lines.push(`${prefix}[嵌套合并转发请求次数超过上限（${MAX_MERGE_FORWARD_NESTED_FETCHES}），未继续展开]`);
            continue;
          }
          nestedFetchCount += 1;
          try {
            const loaded = await input.loadNestedItems(subId);
            indexMergeForwardChildren(subId, loaded, childrenByParent);
            nestedChildren = childrenByParent.get(subId);
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            lines.push(`${prefix}[嵌套合并转发读取失败：${reason}]`);
            continue;
          }
        }

        const nestedRendered = await renderContainer(subId, depth + 1);
        if (nestedRendered) {
          lines.push(`${prefix}\n${nestedRendered}`);
        } else {
          lines.push(`${prefix}[嵌套合并转发未返回子消息内容]`);
        }
        continue;
      }

      let bodyText = "";
      if (subType === "text") {
        const parsed = parseFeishuMessageContent("text", rawContent);
        bodyText = applyFeishuApiMentions(parsed.text, child.mentions);
      } else if (subType === "post") {
        const parsed = parseFeishuMessageContent("post", rawContent);
        const textWithMentions = applyFeishuApiMentions(parsed.text, child.mentions);
        const postImages = parsed.attachments.filter((att) => att.kind === "image");
        const postVideos = parsed.attachments.filter((att) => att.kind === "video");
        for (const img of postImages) {
          pushForwardedAttachment(img);
        }
        for (const vid of postVideos) {
          pushForwardedAttachment(vid);
        }
        const imageCount = postImages.length;
        const videoCount = postVideos.length;
        const mediaMarkers = [
          imageCount > 1 ? `[图片×${imageCount}]` : imageCount === 1 ? "[图片]" : "",
          videoCount > 1 ? `[视频×${videoCount}]` : videoCount === 1 ? "[视频]" : "",
        ].filter(Boolean);
        bodyText = [textWithMentions, ...mediaMarkers]
          .filter(Boolean)
          .join(textWithMentions.includes("\n") ? "\n" : " ");
      } else if (subType === "image") {
        const obj = parseFeishuJsonObject(rawContent);
        const imageKey = typeof obj?.image_key === "string" ? obj.image_key.trim() : "";
        if (imageKey) {
          pushForwardedAttachment({ kind: "image", platformFileKey: imageKey });
        } else {
          attachments.push({
            kind: "unsupported",
            platformMessageId: child.message_id?.trim() || input.rootMessageId,
            unsupportedReason: "合并转发中的图片子消息缺少 image_key",
          });
        }
        bodyText = "[图片]";
      } else if (subType === "file") {
        const obj = parseFeishuJsonObject(rawContent);
        const fileKey = typeof obj?.file_key === "string" ? obj.file_key.trim() : "";
        const fileName = typeof obj?.file_name === "string" ? obj.file_name.trim() : "";
        if (fileKey) {
          pushForwardedAttachment({
            kind: "file",
            platformFileKey: fileKey,
            ...(fileName ? { fileName } : {}),
          });
        } else {
          attachments.push({
            kind: "unsupported",
            platformMessageId: child.message_id?.trim() || input.rootMessageId,
            unsupportedReason: "合并转发中的文件子消息缺少 file_key",
          });
        }
        bodyText = fileName ? `[文件: ${fileName}]` : "[文件]";
      } else if (subType === "audio") {
        const obj = parseFeishuJsonObject(rawContent);
        const fileKey = typeof obj?.file_key === "string" ? obj.file_key.trim() : "";
        if (fileKey) {
          pushForwardedAttachment({ kind: "audio", platformFileKey: fileKey });
        } else {
          attachments.push({
            kind: "unsupported",
            platformMessageId: child.message_id?.trim() || input.rootMessageId,
            unsupportedReason: "合并转发中的语音子消息缺少 file_key",
          });
        }
        bodyText = "[语音]";
      } else if (subType === "media") {
        const obj = parseFeishuJsonObject(rawContent);
        const fileKey = typeof obj?.file_key === "string" ? obj.file_key.trim() : "";
        const fileName = typeof obj?.file_name === "string" ? obj.file_name.trim() : "";
        if (fileKey) {
          pushForwardedAttachment({
            kind: "video",
            platformFileKey: fileKey,
            ...(fileName ? { fileName } : {}),
          });
        } else {
          attachments.push({
            kind: "unsupported",
            platformMessageId: child.message_id?.trim() || input.rootMessageId,
            unsupportedReason: "合并转发中的视频子消息缺少 file_key",
          });
        }
        bodyText = fileName ? `[视频: ${fileName}]` : "[视频]";
      } else if (subType === "interactive") {
        if (!rawContent) {
          bodyText = "[卡片消息（飞书未返回正文内容）]";
        } else {
          try {
            bodyText = parseFeishuCardText(rawContent);
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            bodyText = `[卡片消息（无法解析：${reason}）]`;
          }
        }
      } else if (subType === "sticker") {
        bodyText = "[表情包]";
      } else if (subType === "share_chat") {
        const obj = parseFeishuJsonObject(rawContent);
        const chatId = typeof obj?.chat_id === "string" ? obj.chat_id.trim() : "";
        bodyText = chatId ? `[分享群名片: ${chatId}]` : "[分享群名片]";
      } else if (subType === "share_user") {
        const obj = parseFeishuJsonObject(rawContent);
        const userId = typeof obj?.user_id === "string" ? obj.user_id.trim() : "";
        bodyText = userId ? `[分享个人名片: ${userId}]` : "[分享个人名片]";
      } else if (subType === "system") {
        const obj = parseFeishuJsonObject(rawContent);
        const template =
          typeof obj?.template === "string" && obj.template.trim()
            ? obj.template.trim()
            : typeof obj?.text === "string" && obj.text.trim()
              ? obj.text.trim()
              : "";
        bodyText = template ? `[系统消息] ${template}` : "[系统消息]";
      } else {
        bodyText = `[暂不支持的子消息类型：${subType}]`;
      }

      const normalizedBody = bodyText.trim() || "[空消息]";
      if (normalizedBody.includes("\n")) {
        const indentedBody = normalizedBody
          .split("\n")
          .map((line) => `${indent}  ${line}`)
          .join("\n");
        lines.push(`${prefix}\n${indentedBody}`);
      } else {
        lines.push(`${prefix}${normalizedBody}`);
      }
    }

    return lines.join("\n");
  };

  const rendered = await renderContainer(input.rootMessageId, 0);
  if (!rendered) {
    throw new Error("飞书未返回该合并转发消息的子消息内容。");
  }

  return {
    text: rendered,
    attachments,
    childCount: totalChildCount,
  };
}

export const FEISHU_IMAGE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const FEISHU_FILE_UPLOAD_MAX_BYTES = 30 * 1024 * 1024;
export const FEISHU_RESOURCE_DOWNLOAD_MAX_BYTES = 100 * 1024 * 1024;

export type FeishuUploadFileType = "opus" | "mp4" | "pdf" | "doc" | "xls" | "ppt" | "stream";

export function resolveFeishuFileType(fileName: string): FeishuUploadFileType {
  const ext = path.extname(fileName).toLowerCase();
  switch (ext) {
    case ".pdf":
      return "pdf";
    case ".doc":
    case ".docx":
      return "doc";
    case ".xls":
    case ".xlsx":
      return "xls";
    case ".ppt":
    case ".pptx":
      return "ppt";
    default:
      // Upload all other formats (including csv/txt/md/json/zip/mp4/opus/code) as binary stream
      // so Feishu delivers them as downloadable `file` attachments without media duration requirements.
      return "stream";
  }
}

const SENSITIVE_DIR_SEGMENTS = new Set([
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".password-store",
]);

const SENSITIVE_NESTED_DIRS = [
  "/.config/gcloud/",
  "/.config/gh/",
];

const SENSITIVE_EXACT_FILENAMES = new Set([
  ".npmrc",
  ".pypirc",
  ".netrc",
  "_netrc",
  ".git-credentials",
  ".pgpass",
  ".my.cnf",
  ".htpasswd",
  "authorized_keys",
  "known_hosts",
  "credentials",
  "credentials.json",
  "credentials.yaml",
  "credentials.yml",
  "credentials.toml",
  "credentials.ini",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "secrets.toml",
  "secret.json",
  "secret.yaml",
  "secret.yml",
  "secret.toml",
  "service-account.json",
  "service_account.json",
  "client_secret.json",
  "client_secrets.json",
  "kubeconfig",
  "terraform.tfstate",
  "terraform.tfvars",
  "master.key",
  "private.key",
  "server.key",
  "ca.key",
  "jwt.key",
]);

const SENSITIVE_FILE_EXTENSIONS = new Set([
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".jks",
  ".keystore",
  ".ppk",
  ".kdbx",
  ".kdb",
  ".ovpn",
  ".tfstate",
  ".tfvars",
  ".gpg",
  ".pgp",
]);

const ALLOWED_ENV_TEMPLATE_FILENAMES = new Set([
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.dist",
]);

function checkSensitiveFileName(baseName: string): string | undefined {
  const lower = baseName.toLowerCase();
  if (!lower) return undefined;

  if (lower === ".env" || (lower.startsWith(".env.") && !ALLOWED_ENV_TEMPLATE_FILENAMES.has(lower))) {
    return "环境变量凭据文件（.env）";
  }
  if (SENSITIVE_EXACT_FILENAMES.has(lower)) {
    return `凭据或密钥文件（${baseName}）`;
  }
  if (/^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519|id_xmss|id_ecdsa_sk|id_ed25519_sk)(?:$|[._-])/.test(lower) && !lower.endsWith(".pub")) {
    return `SSH 私钥文件（${baseName}）`;
  }
  if (/^(?:service[-_]account|client[-_]secrets?).*\.json$/.test(lower)) {
    return `服务账号或 OAuth 凭据文件（${baseName}）`;
  }
  if (/\.tfstate(?:\.|$)/.test(lower) || /\.tfvars(?:\.json)?$/.test(lower)) {
    return `Terraform 状态或凭据变量文件（${baseName}）`;
  }
  const ext = path.extname(lower);
  if (SENSITIVE_FILE_EXTENSIONS.has(ext)) {
    return `密钥或证书私钥文件（${ext}）`;
  }
  return undefined;
}

export function checkSensitiveCredentialFilePath(filePath: string): string | undefined {
  const normalized = filePath.replace(/\\/g, "/");
  const lowerPath = normalized.toLowerCase();
  const segments = lowerPath.split("/").filter(Boolean);
  for (const segment of segments.slice(0, -1)) {
    if (SENSITIVE_DIR_SEGMENTS.has(segment)) {
      return `位于敏感凭据目录（${segment}）`;
    }
  }
  for (const nested of SENSITIVE_NESTED_DIRS) {
    if (lowerPath.includes(nested)) {
      return `位于敏感凭据目录（${nested.slice(1, -1)}）`;
    }
  }
  if (lowerPath.includes("/.docker/config.json")) {
    return "Docker 登录凭据文件（.docker/config.json）";
  }
  return checkSensitiveFileName(path.basename(normalized));
}

const PRIVATE_KEY_CONTENT_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const PUTTY_PRIVATE_KEY_RE = /^PuTTY-User-Key-File-\d+:/m;
const AWS_CREDENTIALS_RE = /\[(?:default|aws_[a-z0-9_]+)\][\s\S]{0,256}aws_secret_access_key\s*=/i;

function detectSensitiveCredentialContent(bytes: Buffer): string | undefined {
  if (bytes.length === 0) return undefined;
  const text = bytes.toString("latin1");
  if (PRIVATE_KEY_CONTENT_RE.test(text)) {
    return "文件内容包含私钥块（PRIVATE KEY）";
  }
  if (PUTTY_PRIVATE_KEY_RE.test(text)) {
    return "文件内容包含 PuTTY 私钥";
  }
  if (AWS_CREDENTIALS_RE.test(text)) {
    return "文件内容包含 AWS 密钥凭据";
  }
  return undefined;
}

function validateFeishuDisplayFileName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) {
    throw new Error("发送飞书文件失败：文件名不能为空。");
  }
  if (trimmed === "." || trimmed === "..") {
    throw new Error("发送飞书文件失败：文件名不合法。");
  }
  if (/[/\\\0\r\n]/.test(trimmed)) {
    throw new Error("发送飞书文件失败：fileName 不能包含路径分隔符或控制字符。");
  }
  return trimmed;
}

/** Capture and authenticate exactly the bounded bytes that will be uploaded.
 * Never validate one file handle and then reopen its mutable pathname. */
async function snapshotUploadBytes(handle:fsp.FileHandle,size:number,label:string):Promise<Buffer>{
  const bytes=Buffer.allocUnsafe(size+1);
  let offset=0;
  while(offset<bytes.length){
    const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset);
    if(!bytesRead)break;
    offset+=bytesRead;
  }
  if(offset!==size)throw new Error(`发送飞书${label}失败：附件读取时内容已变化，需重新确认。`);
  return bytes.subarray(0,size);
}
function snapshotDigest(bytes:Buffer):string{return createHash("sha256").update(bytes).digest("hex");}

async function prepareFeishuOutboundFileStream(
  source: OutboundFileSource,
): Promise<{ stream: Readable; digest:string; fileName: string; fileType: FeishuUploadFileType; cleanup?: () => void }> {
  const localPath = source.path?.trim() || "";
  if (!localPath) {
    throw new Error("发送飞书文件失败：请提供本地文件绝对路径（filePath）。");
  }
  if (!path.isAbsolute(localPath)) {
    throw new Error("发送飞书文件失败：filePath 必须是绝对路径。");
  }

  const resolvedInputPath = path.resolve(localPath);
  const inputPathBlock = checkSensitiveCredentialFilePath(resolvedInputPath);
  if (inputPathBlock) {
    throw new Error(`发送飞书文件已拦截：出于安全考虑禁止外发密钥或敏感凭据文件（${inputPathBlock}）。`);
  }

  const fileName = source.fileName !== undefined
    ? validateFeishuDisplayFileName(source.fileName)
    : validateFeishuDisplayFileName(path.basename(resolvedInputPath));
  const displayNameBlock = checkSensitiveFileName(fileName);
  if (displayNameBlock) {
    throw new Error(`发送飞书文件已拦截：出于安全考虑禁止外发密钥或敏感凭据文件（${displayNameBlock}）。`);
  }

  let canonicalPath: string;
  try {
    canonicalPath = await fsp.realpath(resolvedInputPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new Error(`发送飞书文件失败：找不到文件（${fileName}）。`);
    }
    throw new Error(`发送飞书文件失败：无法访问文件（${error instanceof Error ? error.message : String(error)}）。`);
  }

  const canonicalBlock = checkSensitiveCredentialFilePath(canonicalPath);
  if (canonicalBlock) {
    throw new Error(`发送飞书文件已拦截：出于安全考虑禁止外发密钥或敏感凭据文件（${canonicalBlock}）。`);
  }

  let handle: fsp.FileHandle | undefined,bytes:Buffer;
  try {
    handle = await fsp.open(canonicalPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new Error(`发送飞书文件失败：指定路径不是普通文件（${fileName}）。`);
    }
    if (stat.size <= 0) {
      throw new Error("发送飞书文件失败：文件为空（0 字节），飞书不允许上传空文件。");
    }
    if (stat.size > FEISHU_FILE_UPLOAD_MAX_BYTES) {
      throw new Error("发送飞书文件失败：文件大小超过飞书 30 MB 限制。");
    }
    bytes=await snapshotUploadBytes(handle,stat.size,"文件");
    const contentBlock = detectSensitiveCredentialContent(bytes.subarray(0,64*1024));
    if (contentBlock) {
      throw new Error(`发送飞书文件已拦截：出于安全考虑禁止外发密钥或敏感凭据文件（${contentBlock}）。`);
    }
  } catch (error) {
    if (error instanceof Error && (error.message.startsWith("发送飞书文件失败") || error.message.startsWith("发送飞书文件已拦截"))) {
      throw error;
    }
    throw new Error(`发送飞书文件失败：无法读取文件（${error instanceof Error ? error.message : String(error)}）。`);
  } finally {
    await handle?.close();
  }

  const fileType = resolveFeishuFileType(fileName);
  const stream = Readable.from(bytes!);
  return {
    stream,
    digest:snapshotDigest(bytes!),
    fileName,
    fileType,
    cleanup: () => {
      if (stream.listenerCount("error") === 0) {
        stream.on("error", () => {});
      }
      if (!stream.destroyed) {
        stream.destroy();
      }
    },
  };
}

const FEISHU_SUPPORTED_IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".bmp",
  ".ico",
  ".tif",
  ".tiff",
  ".heic",
]);

function isSupportedFeishuImageMagic(bytes: Buffer): boolean {
  if (bytes.length < 4) return false;
  // PNG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  // GIF87a / GIF89a
  if (bytes.subarray(0, 6).toString("ascii") === "GIF87a" || bytes.subarray(0, 6).toString("ascii") === "GIF89a") {
    return true;
  }
  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return true;
  }
  // BMP
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return true;
  // ICO
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return true;
  // TIFF (little-endian II*\0 or big-endian MM\0*)
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return true;
  }
  // HEIC / HEIF ISO BMFF ftyp box
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = bytes.subarray(8, 12).toString("ascii").toLowerCase();
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) return true;
  }
  return false;
}

function isSupportedFeishuImageContentType(contentType: string | undefined): boolean {
  if (!contentType) return false;
  return /^image\/(?:png|jpe?g|webp|gif|bmp|x-icon|vnd\.microsoft\.icon|tiff|heic|heif)$/.test(
    contentType.split(";")[0]?.trim().toLowerCase() ?? "",
  );
}

async function prepareFeishuOutboundImageStream(
  source: OutboundImageSource,
): Promise<{ stream: Readable; digest:string; cleanup?: () => void }> {
  const localPath = source.path?.trim() || "";
  const remoteUrl = source.url?.trim() || "";
  if ((localPath ? 1 : 0) + (remoteUrl ? 1 : 0) !== 1) {
    throw new Error("发送飞书图片失败：请提供本地绝对路径（imagePath）或 HTTP(S) 图片链接（imageUrl）其中之一。");
  }

  if (localPath) {
    if (!path.isAbsolute(localPath)) {
      throw new Error("发送飞书图片失败：imagePath 必须是绝对路径。");
    }
    let handle:fsp.FileHandle|undefined,bytes:Buffer;
    try{
      const resolved=path.resolve(localPath),canonical=await fsp.realpath(resolved);
      const block=checkSensitiveCredentialFilePath(resolved)||checkSensitiveCredentialFilePath(canonical);
      if(block)throw Error("发送飞书图片失败：禁止外发敏感凭据路径。");
      handle=await fsp.open(canonical,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
      const stat=await handle.stat();
      if(!stat.isFile())throw Error("发送飞书图片失败：指定路径不是文件。");
      if(stat.size<=0)throw Error("发送飞书图片失败：图片文件为空（0 字节）。");
      if(stat.size>FEISHU_IMAGE_UPLOAD_MAX_BYTES)throw Error("发送飞书图片失败：图片大小超过飞书 10 MB 限制。");
      bytes=await snapshotUploadBytes(handle,stat.size,"图片");
      if(detectSensitiveCredentialContent(bytes.subarray(0,64*1024)))throw Error("发送飞书图片失败：禁止外发敏感凭据内容。");
      const ext=path.extname(localPath).toLowerCase();
      if(!isSupportedFeishuImageMagic(bytes)&&!FEISHU_SUPPORTED_IMAGE_EXTENSIONS.has(ext))
        throw Error("发送飞书图片失败：仅支持 JPG、JPEG、PNG、WEBP、GIF、BMP、ICO、TIFF 或 HEIC 格式的图片。");
    }catch(error){
      if(error instanceof Error&&error.message.startsWith("发送飞书图片失败"))throw error;
      if((error as NodeJS.ErrnoException)?.code==="ENOENT")throw Error("发送飞书图片失败：找不到图片文件。");
      throw Error("发送飞书图片失败：无法读取图片文件。");
    }finally{await handle?.close();}
    const stream=Readable.from(bytes!);
    return {
      stream,
      digest:snapshotDigest(bytes!),
      cleanup: () => {
        if (stream.listenerCount("error") === 0) {
          stream.on("error", () => {});
        }
        if (!stream.destroyed) {
          stream.destroy();
        }
      },
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(remoteUrl);
  } catch {
    throw new Error("发送飞书图片失败：imageUrl 不是有效的 URL。");
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("发送飞书图片失败：imageUrl 仅支持 HTTP 或 HTTPS 协议。");
  }

  const response = await fetch(parsedUrl, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    throw new Error(`发送飞书图片失败：下载远程图片失败（HTTP ${response.status}）。`);
  }
  const declaredLen = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLen) && declaredLen > FEISHU_IMAGE_UPLOAD_MAX_BYTES) {
    throw new Error("发送飞书图片失败：远程图片大小超过飞书 10 MB 限制。");
  }
  const body = response.body;
  let bytes: Buffer;
  if (body) {
    const reader = body.getReader();
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        totalBytes += chunk.byteLength;
        if (totalBytes > FEISHU_IMAGE_UPLOAD_MAX_BYTES) {
          await reader.cancel();
          throw new Error("发送飞书图片失败：远程图片大小超过飞书 10 MB 限制。");
        }
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock();
    }
    bytes = Buffer.concat(chunks, totalBytes);
  } else {
    bytes = Buffer.from(await response.arrayBuffer());
  }

  if (bytes.length <= 0) {
    throw new Error("发送飞书图片失败：远程图片内容为空（0 字节）。");
  }
  if (bytes.length > FEISHU_IMAGE_UPLOAD_MAX_BYTES) {
    throw new Error("发送飞书图片失败：远程图片大小超过飞书 10 MB 限制。");
  }
  const headerContentType = response.headers.get("content-type") ?? undefined;
  const urlExt = path.extname(parsedUrl.pathname).toLowerCase();
  if (
    !isSupportedFeishuImageMagic(bytes) &&
    !isSupportedFeishuImageContentType(headerContentType) &&
    !FEISHU_SUPPORTED_IMAGE_EXTENSIONS.has(urlExt)
  ) {
    throw new Error("发送飞书图片失败：远程资源不是飞书支持的图片格式（仅支持 JPG、JPEG、PNG、WEBP、GIF、BMP、ICO、TIFF 或 HEIC）。");
  }

  return { stream: Readable.from(bytes),digest:snapshotDigest(bytes) };
}

export function buildFeishuCardJson(spec: OutboundCardSpec): Record<string, unknown> {
  const elements: Array<Record<string, unknown>> = [
    { tag: "markdown", content: spec.markdownBody },
  ];
  if (spec.buttons && spec.buttons.length > 0) {
    elements.push({
      tag: "column_set",
      flex_mode: "none",
      columns: spec.buttons.map((button) => ({
        tag: "column",
        width: "auto",
        elements: [
          {
            tag: "button",
            text: { tag: "plain_text", content: button.label },
            type: button.style,
            value: {
              actionName: button.actionName,
              ...button.value,
            },
          },
        ],
      })),
    });
  }
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      title: { tag: "plain_text", content: spec.title },
      template: spec.tone,
    },
    body: { elements },
  };
}

export class FeishuIMAdapter implements IMChannelAdapter {
  readonly id: string;
  readonly platform = "feishu" as const;
  readonly capabilities: IMChannelCapabilities = FEISHU_CAPABILITIES;

  private readonly client: Lark.Client;
  private readonly logger: Lark.Logger;
  private readonly domain: Lark.Domain;
  private wsClient: Lark.WSClient | undefined;
  private handlers: IMChannelHandlers | undefined;
  private botOpenId: string | undefined;
  private botName: string | undefined;
  private status: ChannelRuntimeStatus;
  private started = false;

  constructor(private readonly config: FeishuAdapterConfig) {
    this.id = config.channelId;
    this.domain = config.domain === "lark" ? Lark.Domain.Lark : Lark.Domain.Feishu;
    this.logger = createRedactedFeishuLogger([config.appSecret], config.onDiagLog);
    this.client = new Lark.Client({
      appId: config.appId,
      appSecret: config.appSecret,
      appType: Lark.AppType.SelfBuild,
      domain: this.domain,
      logger: this.logger,
    });
    this.status = {
      channelId: this.id,
      platform: "feishu",
      state: "disconnected",
    };
  }

  private updateStatus(next: Partial<ChannelRuntimeStatus> & { state: ChannelRuntimeStatus["state"] }): void {
    this.status = {
      channelId: this.id,
      platform: "feishu",
      state: next.state,
      ...(next.lastConnectedAt ?? this.status.lastConnectedAt
        ? { lastConnectedAt: next.lastConnectedAt ?? this.status.lastConnectedAt }
        : {}),
      ...(next.error ? { error: next.error } : {}),
      ...(next.reconnectAttempts !== undefined ? { reconnectAttempts: next.reconnectAttempts } : {}),
    };
    this.handlers?.onStatusChanged(this.status);
  }

  getStatus(): ChannelRuntimeStatus {
    return { ...this.status };
  }

  private async fetchBotInfo(): Promise<{ openId?: string; appName?: string }> {
    const res = (await this.client.request({
      method: "GET",
      url: "/open-apis/bot/v3/info",
    })) as { code?: number; msg?: string; bot?: { open_id?: string; app_name?: string; activate_status?: number } };
    if (res.code !== undefined && res.code !== 0) {
      throw new Error(`获取飞书机器人信息失败 (${res.code})：${res.msg ?? "未知错误"}`);
    }
    this.botOpenId = res.bot?.open_id;
    this.botName = res.bot?.app_name;
    return {
      ...(this.botOpenId ? { openId: this.botOpenId } : {}),
      ...(this.botName ? { appName: this.botName } : {}),
    };
  }

  getBotIdentity(): { openId?: string; name?: string } | undefined {
    if (!this.botOpenId && !this.botName) return undefined;
    return {
      ...(this.botOpenId ? { openId: this.botOpenId } : {}),
      ...(this.botName ? { name: this.botName } : {}),
    };
  }

  async testConnection(): Promise<{ ok: true; botName?: string; botOpenId?: string; detail: string }> {
    try {
      const info = await this.fetchBotInfo();
      return {
        ok: true,
        ...(info.appName ? { botName: info.appName } : {}),
        ...(info.openId ? { botOpenId: info.openId } : {}),
        detail: `已连通飞书应用「${info.appName ?? this.config.appId}」`,
      };
    } catch (error) {
      throw new Error(formatFeishuApiError(error, [this.config.appSecret]));
    }
  }

  async start(handlers: IMChannelHandlers): Promise<void> {
    if (this.started) return;
    this.handlers = handlers;
    this.started = true;
    this.updateStatus({ state: "connecting" });

    try {
      await this.fetchBotInfo();
    } catch (error) {
      const msg = formatFeishuApiError(error, [this.config.appSecret]);
      this.started = false;
      this.updateStatus({ state: "error", error: msg });
      throw new Error(msg);
    }

    await this.openWebSocket();
  }

  private async openWebSocket(): Promise<void> {
    if (!this.handlers) return;
    const handlers = this.handlers;
    const dispatcher = new Lark.EventDispatcher({ logger: this.logger }).register({
      "im.message.receive_v1": async (raw: Record<string, unknown>) => {
        const message = raw.message as Record<string, unknown> | undefined;
        const sender = raw.sender as Record<string, unknown> | undefined;
        const senderId = sender?.sender_id as Record<string, unknown> | undefined;
        const messageId = typeof message?.message_id === "string" ? message.message_id : "";
        const chatId = typeof message?.chat_id === "string" ? message.chat_id : "";
        const senderOpenId = typeof senderId?.open_id === "string" ? senderId.open_id : "";
        if (!messageId || !chatId || !senderOpenId) return;
        // Ignore echoes sent by the bot itself.
        if (this.botOpenId && senderOpenId === this.botOpenId) return;

        const chatType = message?.chat_type === "group" ? "group" : "direct";
        const threadId = typeof message?.thread_id === "string" && message.thread_id ? message.thread_id : undefined;
        const rootId = typeof message?.root_id === "string" && message.root_id ? message.root_id : undefined;
        const parentId = typeof message?.parent_id === "string" && message.parent_id ? message.parent_id : undefined;
        const inThread = Boolean(threadId);
        const messageType = typeof message?.message_type === "string" ? message.message_type : "unknown";
        const rawContent = typeof message?.content === "string" ? message.content : "";
        const mentions = Array.isArray(message?.mentions) ? (message.mentions as Array<Record<string, unknown>>) : [];
        const mentionedBot = detectFeishuBotMention({
          ...(this.botOpenId ? { botOpenId: this.botOpenId } : {}),
          mentions,
          messageType,
          rawContent,
        });
        // The receive event may only contain a client upgrade notice for a card,
        // and merge_forward only carries the literal placeholder until expanded via im.v1.message.get.
        const parsed = messageType === "interactive" || messageType === "merge_forward"
          ? { text: "", attachments: [] }
          : parseFeishuMessageContent(messageType, rawContent);
        let cleanedText = parsed.text;
        let groupDisplayText = parsed.text;
        for (const m of mentions) {
          const key = typeof m.key === "string" ? m.key : "";
          const id = m.id as Record<string, unknown> | undefined;
          if (key && typeof m.name === "string" && m.name.trim()) {
            groupDisplayText = groupDisplayText.split(key).join(`@${m.name.trim()}`);
          }
          if (key && this.botOpenId && id?.open_id === this.botOpenId) {
            cleanedText = cleanedText.split(key).join("").trim();
          }
        }

        const createTimeMs = Number(message?.create_time);
        const occurredAt = Number.isFinite(createTimeMs) && createTimeMs > 0
          ? new Date(createTimeMs).toISOString()
          : new Date().toISOString();
        const eventId =
          typeof (raw as { event_id?: unknown }).event_id === "string"
            ? String((raw as { event_id?: string }).event_id)
            : messageId;
        const senderTenantKey = typeof sender?.tenant_key === "string" ? sender.tenant_key : undefined;
        const rawSenderType = typeof sender?.sender_type === "string" ? sender.sender_type : "";
        const senderType: NormalizedInboundMessage["senderType"] =
          rawSenderType === "user" ? "user" : rawSenderType === "app" || rawSenderType === "bot" ? "app" : "unknown";

        const normalized: NormalizedInboundMessage = {
          channelId: this.id,
          platform: "feishu",
          platformEventId: eventId,
          platformMessageId: messageId,
          address: {
            channelId: this.id,
            platform: "feishu",
            chatType,
            chatId,
            threadKey: threadId ?? rootId ?? messageId,
            replyToMessageId: messageId,
            inThread,
            ...(threadId ? { platformThreadId: threadId } : {}),
          },
          senderPlatformId: senderOpenId,
          ...(senderTenantKey ? { senderTenantKey } : {}),
          senderType,
          mentionedBot,
          text: cleanedText,
          attachments: parsed.attachments.map((att) => ({
            ...att,
            platformMessageId: messageId,
          })),
          occurredAt,
          rawMeta: {
            ...(typeof raw.tenant_key==="string" ? {eventTenantKey:raw.tenant_key}:{}),
            messageType,
            inThread,
            // A structured @ to another recipient must not be mistaken for
            // a natural continuation addressed to this bot. IDs stay here.
            ...(!mentionedBot && mentions.length > 0 ? { mentionedOther: true } : {}),
            senderType,
            senderTypeRaw: rawSenderType,
            ...(chatType === "group" && groupDisplayText !== cleanedText ? { groupDisplayText } : {}),
            ...(threadId ? { threadId } : {}),
            ...(rootId ? { rootId } : {}),
            ...(parentId ? { parentId } : {}),
            ...(senderTenantKey ? { senderTenantKey } : {}),
          },
        };

        // The registry callback resolves after durable acceptance, not model work.
        // Propagate storage failure to the SDK instead of ACKing a lost message.
        await handlers.onMessage(normalized);
      },

      "im.message.recalled_v1": async (raw: Record<string, unknown>) => {
        // SDK only supplies events for subscriptions actually granted by Feishu.
        const messageId = typeof raw.message_id === "string" ? raw.message_id : "";
        const chatId = typeof raw.chat_id === "string" ? raw.chat_id : "";
        if (!messageId || !chatId || !handlers.onRecall) return;
        const type = String(raw.recall_type ?? "");
        const recallType = type === "message_owner" || type === "group_owner" ||
          type === "group_manager" || type === "enterprise_manager" ? type : "unknown";
        const ms = Number(raw.recall_time);
        await handlers.onRecall({ channelId: this.id, platform: "feishu", platformMessageId: messageId,
          chatId, occurredAt: Number.isFinite(ms) && ms>0 ? new Date(ms).toISOString() : new Date().toISOString(), recallType });
      },

      "card.action.trigger": async (raw: Record<string, unknown>) => {
        if (!handlers.onCardAction) {
          return { toast: { type: "info", content: "当前未注册卡片处理器。" } };
        }
        const operator = raw.operator as Record<string, unknown> | undefined;
        const context = raw.context as Record<string, unknown> | undefined;
        const actionObj = raw.action as Record<string, unknown> | undefined;
        const rawValue =
          actionObj?.value && typeof actionObj.value === "object" && !Array.isArray(actionObj.value)
            ? (actionObj.value as Record<string, unknown>)
            : {};
        const actionName =
          typeof rawValue.actionName === "string"
            ? rawValue.actionName
            : typeof rawValue.action === "string"
              ? rawValue.action
              : "unknown";
        const normalized: NormalizedCardAction = {
          channelId: this.id,
          platform: "feishu",
          operatorPlatformId: typeof operator?.open_id === "string" ? operator.open_id : "",
          cardMessageId: typeof context?.open_message_id === "string" ? context.open_message_id : "",
          chatId: typeof context?.open_chat_id === "string" ? context.open_chat_id : "",
          actionName,
          value: rawValue,
          occurredAt: new Date().toISOString(),
        };

        // Enforce < 2.5s budget so Feishu's 3s card callback limit is never violated.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const response = await Promise.race<CardActionResponse>([
            handlers.onCardAction(normalized),
            new Promise<CardActionResponse>((resolve) => {
              timer = setTimeout(
                () => resolve({ toast: { type: "info", content: "已收到操作，正在后台处理…" } }),
                2500,
              );
            }),
          ]);
          return response;
        } finally {
          if (timer) clearTimeout(timer);
        }
      },
    });

    const wsClient = new Lark.WSClient({
      appId: this.config.appId,
      appSecret: this.config.appSecret,
      domain: this.domain,
      logger: this.logger,
      autoReconnect: true,
      // M0 verified: handshakeTimeoutMs is ms, wsConfig.pingTimeout is SECONDS (NOT ms!).
      handshakeTimeoutMs: 15_000,
      wsConfig: { pingTimeout: 30 },
      ...(this.config.agent ? { agent: this.config.agent } : {}),
      onReady: () => {
        this.updateStatus({ state: "connected", lastConnectedAt: new Date().toISOString(), reconnectAttempts: 0 });
      },
      onReconnecting: () => {
        const current = wsClient.getConnectionStatus();
        this.updateStatus({ state: "reconnecting", reconnectAttempts: current.reconnectAttempts });
      },
      onReconnected: () => {
        this.updateStatus({ state: "connected", lastConnectedAt: new Date().toISOString(), reconnectAttempts: 0 });
      },
      onError: (err) => {
        this.updateStatus({ state: "error", error: formatFeishuApiError(err, [this.config.appSecret]) });
      },
    });

    this.wsClient = wsClient;
    await wsClient.start({ eventDispatcher: dispatcher });
  }

  async stop(): Promise<void> {
    this.started = false;
    const ws = this.wsClient;
    this.wsClient = undefined;
    try {
      ws?.close();
    } catch {
      // ignore close errors on shutdown
    }
    this.updateStatus({ state: "disconnected" });
  }

  async onSystemResume(): Promise<void> {
    if (!this.started) return;
    const current = this.wsClient?.getConnectionStatus();
    if (current?.state === "connected") return;
    const oldWs = this.wsClient;
    this.wsClient = undefined;
    try {
      oldWs?.close();
    } catch {
      // ignore stale socket close error
    }
    this.updateStatus({ state: "reconnecting" });
    await this.openWebSocket();
  }

  async addReaction(messageId: string, emoji: ReactionEmoji): Promise<void> {
    try {
      await this.client.im.v1.messageReaction.create({
        path: { message_id: messageId },
        data: { reaction_type: { emoji_type: REACTION_EMOJI_MAP[emoji] } },
      });
    } catch (error) {
      throw new Error(formatFeishuApiError(error, [this.config.appSecret]));
    }
  }

  async sendText(
    address: ChannelAddress,
    text: string,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string }> {
    const body = feishuMessageBody(text, opts?.mentions);
    await feishuSendLimit.acquire(address.chatId);
    opts?.assertBeforeSend?.();
    try {
      if (address.replyToMessageId) {
        const replyInThread = opts?.replyInThread ?? address.inThread === true;
        try {
          const res = await this.client.im.v1.message.reply({
            path: { message_id: address.replyToMessageId },
            data: {
              ...body,
              reply_in_thread: replyInThread,
              ...(opts?.deliveryUuid ? {uuid:opts.deliveryUuid}:{}),
            },
          });
          return { messageId: res?.data?.message_id ?? "" };
        } catch (err) {
          throw err; // Never widen the original thread reply.
        }
      }
      const res = await this.client.im.v1.message.create({
        params: { receive_id_type: "chat_id" },
        data: { receive_id: address.chatId, ...body, ...(opts?.deliveryUuid?{uuid:opts.deliveryUuid}:{}) },
      });
      return { messageId: res?.data?.message_id ?? "" };
    } catch (error) {
      const e = new Error(formatFeishuApiError(error,[this.config.appSecret]));
      const code=(error as {response?: {data?:{code?:number}}})?.response?.data?.code;
      throw typeof code==="number"&&code!==0 ? markFeishuReplyNotDispatched(e) : e;
    }
  }

  async sendCard(
    address: ChannelAddress,
    card: OutboundCardSpec,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string }> {
    const effectiveCard: OutboundCardSpec =
      opts?.mentions && opts.mentions.length > 0
        ? { ...card, markdownBody: applyFeishuCardMentions(card.markdownBody, opts.mentions) }
        : card;
    const content = JSON.stringify(buildFeishuCardJson(effectiveCard));
    await feishuSendLimit.acquire(address.chatId);
    opts?.assertBeforeSend?.();
    try {
      if (address.replyToMessageId) {
        const replyInThread = opts?.replyInThread ?? address.inThread === true;
        try {
          const res = await this.client.im.v1.message.reply({
            path: { message_id: address.replyToMessageId },
            data: {
              msg_type: "interactive",
              content,
              reply_in_thread: replyInThread,
              ...(opts?.deliveryUuid ? {uuid:opts.deliveryUuid}:{}),
            },
          });
          return { messageId: res?.data?.message_id ?? "" };
        } catch (err) {
          throw err; // Never widen the original thread reply.
        }
      }
      const res = await this.client.im.v1.message.create({
        params: { receive_id_type: "chat_id" },
        data: { receive_id: address.chatId, msg_type: "interactive", content, ...(opts?.deliveryUuid?{uuid:opts.deliveryUuid}:{}) },
      });
      return { messageId: res?.data?.message_id ?? "" };
    } catch (error) {
      const e = new Error(formatFeishuApiError(error,[this.config.appSecret]));
      const code=(error as {response?: {data?:{code?:number}}})?.response?.data?.code;
      throw typeof code==="number"&&code!==0 ? markFeishuReplyNotDispatched(e) : e;
    }
  }

  private async uploadOutboundImage(source: OutboundImageSource,assertBeforeSend?:()=>void,approvedDigest?:string): Promise<string> {
    let prepared: { stream: Readable; digest:string; cleanup?: () => void };
    try {
      prepared = await prepareFeishuOutboundImageStream(source);
    } catch (error) {
      throw markFeishuReplyNotDispatched(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    try {
      if(approvedDigest&&prepared.digest!==approvedDigest)throw Error("发送飞书图片失败：实际上传附件内容与授权摘要不同，需重新确认。");
      assertBeforeSend?.();
      const res = (await this.client.im.v1.image.create({
        data: {
          image_type: "message",
          image: prepared.stream as unknown as Buffer,
        },
      })) as {
        code?: number;
        msg?: string;
        image_key?: string;
        data?: { image_key?: string };
      } | null;
      if (res && typeof res.code === "number" && res.code !== 0) {
        throw new Error(`飞书接口错误 (${res.code})：${res.msg ?? "上传图片失败"}`);
      }
      const imageKey = res?.image_key?.trim() || res?.data?.image_key?.trim() || "";
      if (!imageKey) {
        throw new Error("上传飞书图片失败：飞书接口未返回 image_key。");
      }
      return imageKey;
    } catch (error) {
      const code = (error as { response?: { data?: { code?: number } } })?.response?.data?.code;
      const detail = formatFeishuApiError(error, [this.config.appSecret]);
      if (code === 99991672 || code === 234009 || detail.includes("99991672") || detail.includes("im:resource")) {
        throw markFeishuReplyNotDispatched(
          new Error(
            `飞书应用缺少上传图片权限（im:resource），请在飞书开放平台开通并重新发布版本。原始错误：${detail}`,
          ),
        );
      }
      if (code === 234007) {
        throw markFeishuReplyNotDispatched(
          new Error(`飞书应用未开启机器人能力，无法上传图片。原始错误：${detail}`),
        );
      }
      if (code === 234001) {
        throw markFeishuReplyNotDispatched(
          new Error(
            `飞书图片上传参数或格式校验失败（请确认图片不超过 10 MB，格式为 JPG/PNG/WEBP/GIF/BMP/ICO/TIFF/HEIC 且分辨率未超限）。原始错误：${detail}`,
          ),
        );
      }
      if (error instanceof Error && (error.message.startsWith("发送飞书图片失败") || error.message.startsWith("上传飞书图片失败"))) {
        throw markFeishuReplyNotDispatched(error);
      }
      throw markFeishuReplyNotDispatched(new Error(`上传飞书图片失败：${detail}`));
    } finally {
      prepared.cleanup?.();
    }
  }

  async sendImage(
    address: ChannelAddress,
    image: OutboundImageSource,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string; imageKey: string }> {
    opts?.assertBeforeSend?.();
    const imageKey = await this.uploadOutboundImage(image,opts?.assertBeforeSend,opts?.approvedAttachmentSha256);
    const content = JSON.stringify({ image_key: imageKey });
    await feishuSendLimit.acquire(address.chatId);
    opts?.assertBeforeSend?.();
    try {
      if (address.replyToMessageId) {
        const replyInThread = opts?.replyInThread ?? address.inThread === true;
        try {
          const res = await this.client.im.v1.message.reply({
            path: { message_id: address.replyToMessageId },
            data: {
              msg_type: "image",
              content,
              reply_in_thread: replyInThread,
              ...(opts?.deliveryUuid ? {uuid:opts.deliveryUuid}:{}),
            },
          });
          return { messageId: res?.data?.message_id ?? "", imageKey };
        } catch (err) {
          throw err; // Never widen the original thread reply.
        }
      }
      const res = await this.client.im.v1.message.create({
        params: { receive_id_type: "chat_id" },
        data: { receive_id: address.chatId, msg_type: "image", content, ...(opts?.deliveryUuid?{uuid:opts.deliveryUuid}:{}) },
      });
      return { messageId: res?.data?.message_id ?? "", imageKey };
    } catch (error) {
      const e = new Error(formatFeishuApiError(error,[this.config.appSecret]));
      const code=(error as {response?: {data?:{code?:number}}})?.response?.data?.code;
      throw typeof code==="number"&&code!==0 ? markFeishuReplyNotDispatched(e) : e;
    }
  }

  private async uploadOutboundFile(
    source: OutboundFileSource,
    assertBeforeSend?:()=>void,
    approvedDigest?:string,
  ): Promise<{ fileKey: string; fileName: string; fileType: FeishuUploadFileType }> {
    let prepared: { stream: Readable; digest:string; fileName: string; fileType: FeishuUploadFileType; cleanup?: () => void };
    try {
      prepared = await prepareFeishuOutboundFileStream(source);
    } catch (error) {
      throw markFeishuReplyNotDispatched(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    try {
      if(approvedDigest&&prepared.digest!==approvedDigest)throw Error("发送飞书文件失败：实际上传附件内容与授权摘要不同，需重新确认。");
      assertBeforeSend?.();
      const res = (await this.client.im.v1.file.create({
        data: {
          file_type: prepared.fileType,
          file_name: prepared.fileName,
          file: prepared.stream as unknown as fs.ReadStream,
        },
      })) as {
        code?: number;
        msg?: string;
        file_key?: string;
        data?: { file_key?: string };
      } | null;
      if (res && typeof res.code === "number" && res.code !== 0) {
        throw new Error(`飞书接口错误 (${res.code})：${res.msg ?? "上传文件失败"}`);
      }
      const fileKey = res?.file_key?.trim() || res?.data?.file_key?.trim() || "";
      if (!fileKey) {
        throw new Error("上传飞书文件失败：飞书接口未返回 file_key。");
      }
      return { fileKey, fileName: prepared.fileName, fileType: prepared.fileType };
    } catch (error) {
      const code = (error as { response?: { data?: { code?: number } } })?.response?.data?.code;
      const detail = formatFeishuApiError(error, [this.config.appSecret]);
      if (code === 99991672 || code === 234009 || detail.includes("99991672") || detail.includes("im:resource")) {
        throw markFeishuReplyNotDispatched(
          new Error(
            `飞书应用缺少上传文件权限（im:resource），请在飞书开放平台开通并重新发布版本。原始错误：${detail}`,
          ),
        );
      }
      if (code === 234007) {
        throw markFeishuReplyNotDispatched(
          new Error(`飞书应用未开启机器人能力，无法上传文件。原始错误：${detail}`),
        );
      }
      if (code === 234010) {
        throw markFeishuReplyNotDispatched(
          new Error(`飞书不允许上传空文件（0 字节）。原始错误：${detail}`),
        );
      }
      if (code === 234006) {
        throw markFeishuReplyNotDispatched(
          new Error(`文件大小超过飞书 30 MB 限制。原始错误：${detail}`),
        );
      }
      if (code === 234001) {
        throw markFeishuReplyNotDispatched(
          new Error(`飞书文件上传参数校验失败（请确认文件非空、不超过 30 MB 且文件名合法）。原始错误：${detail}`),
        );
      }
      if (error instanceof Error && (error.message.startsWith("发送飞书文件") || error.message.startsWith("上传飞书文件失败"))) {
        throw markFeishuReplyNotDispatched(error);
      }
      throw markFeishuReplyNotDispatched(new Error(`上传飞书文件失败：${detail}`));
    } finally {
      prepared.cleanup?.();
    }
  }

  async sendFile(
    address: ChannelAddress,
    file: OutboundFileSource,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string; fileKey: string; fileName: string }> {
    opts?.assertBeforeSend?.();
    const uploaded = await this.uploadOutboundFile(file,opts?.assertBeforeSend,opts?.approvedAttachmentSha256);
    const content = JSON.stringify({ file_key: uploaded.fileKey });
    await feishuSendLimit.acquire(address.chatId);
    opts?.assertBeforeSend?.();
    try {
      if (address.replyToMessageId) {
        const replyInThread = opts?.replyInThread ?? address.inThread === true;
        try {
          const res = await this.client.im.v1.message.reply({
            path: { message_id: address.replyToMessageId },
            data: {
              msg_type: "file",
              content,
              reply_in_thread: replyInThread,
              ...(opts?.deliveryUuid ? {uuid:opts.deliveryUuid}:{}),
            },
          });
          return { messageId: res?.data?.message_id ?? "", fileKey: uploaded.fileKey, fileName: uploaded.fileName };
        } catch (err) {
          throw err; // Never widen the original thread reply.
        }
      }
      const res = await this.client.im.v1.message.create({
        params: { receive_id_type: "chat_id" },
        data: { receive_id: address.chatId, msg_type: "file", content, ...(opts?.deliveryUuid?{uuid:opts.deliveryUuid}:{}) },
      });
      return { messageId: res?.data?.message_id ?? "", fileKey: uploaded.fileKey, fileName: uploaded.fileName };
    } catch (error) {
      throw new Error(formatFeishuApiError(error, [this.config.appSecret]));
    }
  }

  async patchCard(cardMessageId: string, card: OutboundCardSpec): Promise<void> {
    try {
      await this.client.im.v1.message.patch({
        path: { message_id: cardMessageId },
        data: { content: JSON.stringify(buildFeishuCardJson(card)) },
      });
    } catch (error) {
      throw new Error(formatFeishuApiError(error, [this.config.appSecret]));
    }
  }

  async recallMessage(messageId: string): Promise<void> {
    const trimmed = messageId.trim();
    if (!trimmed) {
      throw new Error("撤回消息失败：messageId 不能为空。");
    }
    try {
      await this.client.im.v1.message.delete({
        path: { message_id: trimmed },
      });
    } catch (error) {
      const code = (error as { response?: { data?: { code?: number } } })?.response?.data?.code;
      const detail = formatFeishuApiError(error, [this.config.appSecret]);
      if (code === 230009) {
        throw new Error(`撤回失败：该消息已超出飞书企业配置的撤回时限。原始错误：${detail}`);
      }
      if (code === 230026) {
        throw new Error(
          `撤回失败：机器人无权撤回该消息（通常只能撤回机器人自己发出的消息，或需在群内设为管理员）。原始错误：${detail}`,
        );
      }
      if (code === 230027 || code === 99991672) {
        throw new Error(
          `撤回失败：飞书应用缺少消息权限（im:message），请在开放平台开通并重新发布版本。原始错误：${detail}`,
        );
      }
      if (code === 230050) {
        throw new Error(`撤回失败：消息不存在、不可见或已被撤回（${trimmed}）。原始错误：${detail}`);
      }
      throw new Error(`撤回消息失败：${detail}`);
    }
  }

  async urgentMessage(
    messageId: string,
    userIds: readonly string[],
    urgentType: UrgentMessageType = "app",
  ): Promise<UrgentMessageResult> {
    const trimmedMessageId = messageId.trim();
    if (!trimmedMessageId) {
      throw new Error("发送加急消息失败：messageId 不能为空。");
    }
    if (urgentType !== "app" && urgentType !== "sms" && urgentType !== "phone") {
      throw new Error("发送加急消息失败：urgentType 必须为 app、sms 或 phone。");
    }
    const dedupedUserIds: string[] = [];
    const seen = new Set<string>();
    for (const rawId of userIds) {
      const uid = typeof rawId === "string" ? rawId.trim() : "";
      if (!uid || seen.has(uid)) continue;
      seen.add(uid);
      dedupedUserIds.push(uid);
    }
    if (dedupedUserIds.length === 0) {
      throw new Error("发送加急消息失败：至少需要指定 1 位目标用户（open_id）。");
    }
    if (dedupedUserIds.length > 200) {
      throw new Error("发送加急消息失败：单次加急目标用户数不能超过 200 人。");
    }

    const metaByType: Record<UrgentMessageType, { label: string; scope: string }> = {
      app: { label: "应用内加急", scope: "im:message.urgent" },
      sms: { label: "短信加急", scope: "im:message.urgent:sms" },
      phone: { label: "电话加急", scope: "im:message.urgent:phone" },
    };
    const { label, scope } = metaByType[urgentType];

    try {
      const payload = {
        path: { message_id: trimmedMessageId },
        params: { user_id_type: "open_id" as const },
        data: { user_id_list: dedupedUserIds },
      };
      const res =
        urgentType === "sms"
          ? await this.client.im.v1.message.urgentSms(payload)
          : urgentType === "phone"
            ? await this.client.im.v1.message.urgentPhone(payload)
            : await this.client.im.v1.message.urgentApp(payload);
      if (res?.code !== undefined && res.code !== 0) {
        throw { response: { data: { code: res.code, msg: res.msg } } };
      }
      const invalidUserIds = Array.isArray(res?.data?.invalid_user_id_list)
        ? res.data.invalid_user_id_list
            .map((id) => (typeof id === "string" ? id.trim() : ""))
            .filter(Boolean)
        : [];
      const invalidSet = new Set(invalidUserIds);
      const notifiedUserIds = dedupedUserIds.filter((id) => !invalidSet.has(id));
      if (notifiedUserIds.length === 0) {
        throw new Error(
          `发送${label}失败：所有目标用户均无效或不在该消息所属会话中（invalid_user_id_list: ${invalidUserIds.join(", ") || dedupedUserIds.join(", ")}）。`,
        );
      }
      return {
        urgentType,
        notifiedUserIds,
        invalidUserIds,
      };
    } catch (error) {
      if (error instanceof Error && error.message.startsWith(`发送${label}失败：`)) {
        throw error;
      }
      const code = (error as { response?: { data?: { code?: number } } })?.response?.data?.code;
      const detail = formatFeishuApiError(error, [this.config.appSecret]);
      if (code === 230001) {
        throw new Error(
          `发送${label}失败：请求参数无效（请确认 messageId 有效、消息未被撤回，且目标用户 open_id 在该消息所属会话内）。原始错误：${detail}`,
        );
      }
      if (code === 230002) {
        throw new Error(`发送${label}失败：机器人不在该消息所属群聊中，无法加急。原始错误：${detail}`);
      }
      if (code === 230012) {
        throw new Error(
          `发送${label}失败：飞书仅允许加急当前机器人自己发出的消息，不能直接加急他人发出的消息。原始错误：${detail}`,
        );
      }
      if (code === 230020) {
        throw new Error(`发送${label}失败：触发飞书接口频率限制，请稍后重试。原始错误：${detail}`);
      }
      if (code === 230023) {
        throw new Error(
          `发送${label}失败：目标用户的未读加急消息总数已达飞书上限（200 条），需对方先阅读部分加急消息后再试。原始错误：${detail}`,
        );
      }
      if (code === 230024) {
        throw new Error(
          `发送${label}失败：企业剩余的${label}额度不足（可在飞书管理后台「费用中心 > 权益数据」查看）。原始错误：${detail}`,
        );
      }
      if (code === 230027 || code === 99991672) {
        throw new Error(
          `发送${label}失败：飞书应用缺少${label}权限（${scope}），或群管理设置未允许机器人加急；请在飞书开放平台开通权限并重新发布版本后重试。原始错误：${detail}`,
        );
      }
      if (code === 230050) {
        throw new Error(
          `发送${label}失败：消息不存在、已被撤回或对当前机器人不可见（${trimmedMessageId}）。原始错误：${detail}`,
        );
      }
      throw new Error(`发送${label}失败：${detail}`);
    }
  }

  async sendDirectToUser(
    platformUserId: string,
    payload: { text?: string; card?: OutboundCardSpec; image?: OutboundImageSource; file?: OutboundFileSource; deliveryUuid?:string; assertBeforeSend?:()=>void; approvedAttachmentSha256?:string },
  ): Promise<{ messageId: string; imageKey?: string; fileKey?: string; fileName?: string }> {
    payload.assertBeforeSend?.();
    let uploadedImageKey: string | undefined;
    let uploadedFile: { fileKey: string; fileName: string } | undefined;
    if (payload.file) {
      const res = await this.uploadOutboundFile(payload.file,payload.assertBeforeSend,payload.approvedAttachmentSha256);
      uploadedFile = { fileKey: res.fileKey, fileName: res.fileName };
    } else if (payload.image) {
      uploadedImageKey = await this.uploadOutboundImage(payload.image,payload.assertBeforeSend,payload.approvedAttachmentSha256);
    }
    await feishuSendLimit.acquire(platformUserId);
    payload.assertBeforeSend?.();
    try {
      const body = payload.card
        ? { msg_type: "interactive", content: JSON.stringify(buildFeishuCardJson(payload.card)) }
        : uploadedFile
          ? { msg_type: "file", content: JSON.stringify({ file_key: uploadedFile.fileKey }) }
          : uploadedImageKey
            ? { msg_type: "image", content: JSON.stringify({ image_key: uploadedImageKey }) }
            : feishuMessageBody(payload.text ?? "");
      const res = await this.client.im.v1.message.create({
        params: { receive_id_type: "open_id" },
        data: { receive_id: platformUserId, ...body, ...(payload.deliveryUuid?{uuid:payload.deliveryUuid}:{}) },
      });
      return {
        messageId: res?.data?.message_id ?? "",
        ...(uploadedImageKey ? { imageKey: uploadedImageKey } : {}),
        ...(uploadedFile ? { fileKey: uploadedFile.fileKey, fileName: uploadedFile.fileName } : {}),
      };
    } catch (error) {
      const e=new Error(formatFeishuApiError(error,[this.config.appSecret]));
      const code=(error as {response?:{data?:{code?:number}}})?.response?.data?.code;
      throw typeof code==="number"&&code!==0?markFeishuReplyNotDispatched(e):e;
    }
  }

  async listChats(): Promise<ChannelChatSummary[]> {
    const results: ChannelChatSummary[] = [];
    let pageToken: string | undefined;
    try {
      do {
        const res = await this.client.im.v1.chat.list({
          params: { page_size: 50, ...(pageToken ? { page_token: pageToken } : {}) },
        });
        for (const item of res?.data?.items ?? []) {
          if (!item.chat_id) continue;
          results.push({
            chatId: item.chat_id,
            name: item.name?.trim() || "(未命名群)",
            isExternal: Boolean(item.external),
            ...(item.tenant_key ? { tenantKey: item.tenant_key } : {}),
          });
        }
        pageToken = res?.data?.has_more ? res?.data?.page_token : undefined;
      } while (pageToken && results.length < 200);
      return results;
    } catch (error) {
      throw new Error(formatFeishuApiError(error, [this.config.appSecret]));
    }
  }

  async readInboundCardText(messageId: string): Promise<string> {
    try {
      const result = await this.client.im.v1.message.get({
        path: { message_id: messageId },
        params: { card_msg_content_type: "user_card_content" },
      });
      if (result.code !== undefined && result.code !== 0) {
        throw new Error(`飞书接口错误 (${result.code})：${result.msg ?? "请求失败"}`);
      }
      const item = result.data?.items?.find(
        (entry) => entry.message_id === messageId && entry.msg_type === "interactive",
      );
      if (!item?.body?.content) throw new Error("飞书未返回该消息的卡片内容");
      return parseFeishuCardText(item.body.content);
    } catch (error) {
      throw new Error(formatFeishuApiError(error, [this.config.appSecret]));
    }
  }

  private async fetchMessageItems(messageId: string): Promise<FeishuApiMessageItem[]> {
    const result = await this.client.im.v1.message.get({
      path: { message_id: messageId },
      params: {
        user_id_type: "open_id",
        card_msg_content_type: "user_card_content",
        with_sender_name: true,
      },
    });
    if (result.code !== undefined && result.code !== 0) {
      throw new Error(`飞书接口错误 (${result.code})：${result.msg ?? "请求失败"}`);
    }
    return (result.data?.items ?? []) as FeishuApiMessageItem[];
  }

  async readInboundMessage(
    messageId: string,
    options?: ReadInboundMessageOptions,
  ): Promise<InboundMessageDetail> {
    const trimmed = messageId.trim();
    if (!trimmed) {
      throw new Error("读取飞书消息失败：缺少 message_id。");
    }
    try {
      const items = await this.fetchMessageItems(trimmed);
      const item =
        items.find((entry) => entry.message_id === trimmed) ??
        items[0];
      if (!item) {
        throw new Error("飞书未返回该消息内容。");
      }
      const messageType = typeof item.msg_type === "string" ? item.msg_type : "unknown";
      const rawContent = typeof item.body?.content === "string" ? item.body.content : "";
      if (messageType === "merge_forward") {
        const expanded = await formatFeishuMergeForwardMessages({
          rootMessageId: trimmed,
          items,
          ...(this.botOpenId ? { botOpenId: this.botOpenId } : {}),
          ...(this.botName ? { botName: this.botName } : {}),
          ...(options?.resolveSenderName ? { resolveSenderName: options.resolveSenderName } : {}),
          loadNestedItems: (nestedId) => this.fetchMessageItems(nestedId),
        });
        return {
          messageId: trimmed,
          messageType,
          text: expanded.text,
          attachments: expanded.attachments,
        };
      }
      if (messageType === "interactive") {
        if (!rawContent) {
          return {
            messageId: trimmed,
            messageType,
            text: "",
            attachments: [{ kind: "unsupported", platformMessageId: trimmed, unsupportedReason: "飞书未返回该卡片消息的正文内容" }],
          };
        }
        return {
          messageId: trimmed,
          messageType,
          text: parseFeishuCardText(rawContent),
          attachments: [],
        };
      }
      const parsed = parseFeishuMessageContent(messageType, rawContent);
      return {
        messageId: trimmed,
        messageType,
        text: applyFeishuApiMentions(parsed.text, item.mentions),
        attachments: parsed.attachments.map((att) => ({
          ...att,
          platformMessageId: trimmed,
        })),
      };
    } catch (error) {
      throw new Error(formatFeishuApiError(error, [this.config.appSecret]));
    }
  }

  private async fetchMessageResourceStream(
    messageId: string,
    fileKey: string,
    resourceType: "image" | "file",
    label: "图片" | "文件",
  ): Promise<{ stream: Readable; contentType?: string; contentDisposition?: string }> {
    const res = await this.client.im.v1.messageResource.get({
      path: {
        message_id: messageId,
        file_key: fileKey,
      },
      params: {
        type: resourceType,
      },
    });
    const stream = res?.getReadableStream?.();
    if (!stream) {
      throw new Error(`飞书接口未返回${label}数据流。`);
    }
    const rawHeaders =
      res.headers && typeof res.headers === "object"
        ? (res.headers as Record<string, unknown>)
        : undefined;
    const contentTypeHeader = rawHeaders?.["content-type"] ?? rawHeaders?.["Content-Type"];
    const contentType =
      typeof contentTypeHeader === "string"
        ? contentTypeHeader.split(";")[0]?.trim().toLowerCase()
        : undefined;
    const dispositionHeader =
      rawHeaders?.["content-disposition"] ?? rawHeaders?.["Content-Disposition"];
    const contentDisposition =
      typeof dispositionHeader === "string" ? dispositionHeader.trim() : undefined;
    return {
      stream,
      ...(contentType ? { contentType } : {}),
      ...(contentDisposition ? { contentDisposition } : {}),
    };
  }

  async downloadInboundImage(
    messageId: string,
    fileKey: string,
  ): Promise<{ bytes: Buffer; mimeType?: string }> {
    const trimmedMessageId = messageId.trim();
    const trimmedFileKey = fileKey.trim();
    if (!trimmedMessageId || !trimmedFileKey) {
      throw new Error("下载飞书图片失败：缺少 message_id 或 image_key。");
    }
    try {
      const { stream, contentType } = await this.fetchMessageResourceStream(
        trimmedMessageId,
        trimmedFileKey,
        "image",
        "图片",
      );
      const bytes = await readFeishuResourceStream(stream, PROMPT_IMAGE_UPLOAD_MAX_BYTES, "图片");

      // Feishu gateways may return a JSON error body with HTTP 200 on stream endpoints.
      if (
        (contentType && contentType.includes("json")) ||
        (bytes.length > 0 && bytes.length < 8192 && bytes[0] === 0x7b)
      ) {
        const parsedErr = parseFeishuStreamErrorJson(bytes);
        if (parsedErr) {
          throw new Error(formatFeishuResourceError(parsedErr.code, parsedErr.msg, "图片"));
        }
      }
      if (bytes.length === 0) {
        throw new Error("飞书返回了空的图片内容。");
      }
      return {
        bytes,
        ...(contentType && contentType.startsWith("image/") ? { mimeType: contentType } : {}),
      };
    } catch (error) {
      const streamDetail = await extractFeishuStreamAxiosError(error);
      if (streamDetail) {
        throw new Error(formatFeishuResourceError(streamDetail.code, streamDetail.msg, "图片"));
      }
      const detail = formatFeishuApiError(error, [this.config.appSecret]);
      if (detail.includes("99991672") || detail.includes("234009") || detail.includes("im:resource")) {
        throw new Error(
          `飞书应用缺少读取消息图片权限（im:resource / im:message），请在飞书开放平台开通并重新发布版本。原始错误：${detail}`,
        );
      }
      throw new Error(`下载飞书图片失败：${detail}`);
    }
  }

  async downloadInboundFile(
    messageId: string,
    fileKey: string,
    options: InboundFileDownloadOptions,
  ): Promise<DownloadedInboundFile> {
    const trimmedMessageId = messageId.trim();
    const trimmedFileKey = fileKey.trim();
    if (!trimmedMessageId || !trimmedFileKey) {
      throw new Error("下载飞书文件失败：缺少 message_id 或 file_key。");
    }
    const saveToDir = options.saveToDir?.trim() || "";
    if (!saveToDir) {
      throw new Error("下载飞书文件失败：缺少目标保存目录 saveToDir。");
    }
    const resourceType = options.resourceType === "image" ? "image" : "file";
    const label = resourceType === "image" ? "图片" : "文件";
    try {
      const { stream, contentType, contentDisposition } = await this.fetchMessageResourceStream(
        trimmedMessageId,
        trimmedFileKey,
        resourceType,
        label,
      );
      const headerFileName = contentDisposition
        ? parseContentDispositionFileName(contentDisposition)
        : undefined;
      const resolvedFileName = resolveDownloadedInboundFileName({
        ...(options.fileName ? { hintFileName: options.fileName } : {}),
        ...(headerFileName ? { headerFileName } : {}),
        fileKey: trimmedFileKey,
        ...(contentType ? { mimeType: contentType } : {}),
      });
      return await streamFeishuResourceToFile({
        stream,
        maxBytes: FEISHU_RESOURCE_DOWNLOAD_MAX_BYTES,
        saveToDir,
        fileName: resolvedFileName,
        ...(contentType ? { contentType } : {}),
        label,
      });
    } catch (error) {
      const streamDetail = await extractFeishuStreamAxiosError(error);
      if (streamDetail) {
        throw new Error(formatFeishuResourceError(streamDetail.code, streamDetail.msg, label));
      }
      const detail = formatFeishuApiError(error, [this.config.appSecret]);
      if (detail.includes("99991672") || detail.includes("234009") || detail.includes("im:resource")) {
        throw new Error(
          `飞书应用缺少读取消息${label}权限（im:resource / im:message），请在飞书开放平台开通并重新发布版本。原始错误：${detail}`,
        );
      }
      throw new Error(`下载飞书${label}失败：${detail}`);
    }
  }

  async getChat(chatId: string): Promise<ChannelChatSummary | undefined> {
    const trimmed = chatId.trim();
    if (!trimmed) return undefined;
    try {
      const res = await this.client.im.v1.chat.get({
        path: { chat_id: trimmed },
      });
      if (res?.code !== undefined && res.code !== 0) {
        throw new Error(`获取飞书群信息失败 (${res.code})：${res.msg ?? "未知错误"}`);
      }
      const data = res?.data;
      if (!data) return undefined;
      const name =
        data.name?.trim() ||
        data.i18n_names?.zh_cn?.trim() ||
        data.i18n_names?.en_us?.trim() ||
        data.i18n_names?.ja_jp?.trim() ||
        "";
      if (!name) return undefined;
      return {
        chatId: trimmed,
        name,
        isExternal: Boolean(data.external),
      };
    } catch (error) {
      throw new Error(formatFeishuApiError(error, [this.config.appSecret]));
    }
  }

  /**
   * Dual-source member discovery (validated in M0 live probe):
   * 1) Shared (including external) group members via im.v1.chatMembers.get -> real name + open_id + tenant_key.
   * 2) Authorized self-tenant contacts via contact.v3.scope.list -> avoids 40004 on partial scope.
   * Explicitly warns when contact:user.base:readonly is missing (empty name on self-tenant user).
   */
  async syncMembers(): Promise<MemberSyncResult> {
    const warnings: string[] = [];
    const byOpenId = new Map<string, SyncedChannelMember>();
    let selfTenantKey: string | undefined;

    // Step 1: Discover self-tenant authorized scope first so we know our own tenant_key when possible.
    const authorizedUserIds: string[] = [];
    const authorizedDeptIds: string[] = [];
    try {
      const scopeRes = await this.client.contact.v3.scope.list({
        params: { user_id_type: "open_id", department_id_type: "open_department_id", page_size: 50 },
      });
      authorizedUserIds.push(...(scopeRes?.data?.user_ids ?? []));
      authorizedDeptIds.push(...(scopeRes?.data?.department_ids ?? []));
    } catch (error) {
      warnings.push(`通讯录授权范围拉取受限：${formatFeishuApiError(error, [this.config.appSecret])}`);
    }

    // Step 2: Pull members from all shared chats (works for external groups without org-directory scope!).
    let chats: ChannelChatSummary[] = [];
    try {
      chats = await this.listChats();
    } catch (error) {
      warnings.push(`群列表拉取失败：${formatFeishuApiError(error, [this.config.appSecret])}`);
    }

    const authorizedSelfSet = new Set(authorizedUserIds);
    for (const chat of chats) {
      let pageToken: string | undefined;
      try {
        do {
          const res = await this.client.im.v1.chatMembers.get({
            path: { chat_id: chat.chatId },
            params: { member_id_type: "open_id", page_size: 50, ...(pageToken ? { page_token: pageToken } : {}) },
          });
          for (const item of res?.data?.items ?? []) {
            const openId = item.member_id;
            if (!openId || openId === this.botOpenId) continue;
            if (!selfTenantKey && authorizedSelfSet.has(openId) && item.tenant_key) {
              selfTenantKey = item.tenant_key;
            }
            const existing = byOpenId.get(openId);
            const sourceChatIds = [...new Set([...(existing?.sourceChatIds ?? []), chat.chatId])];
            const rawName = item.name?.trim() || existing?.rawName || "";
            const tenantKey = item.tenant_key ?? existing?.tenantKey;
            const deptLabel = existing?.departmentLabel
              ? existing.departmentLabel
              : chat.isExternal
                ? `外部群：${chat.name}`
                : `群：${chat.name}`;
            byOpenId.set(openId, {
              platformUserId: openId,
              ...(tenantKey ? { tenantKey } : {}),
              isExternalTenant: selfTenantKey && tenantKey ? tenantKey !== selfTenantKey : chat.isExternal,
              rawName,
              departmentLabel: deptLabel,
              sourceChatIds,
            });
          }
          pageToken = res?.data?.has_more ? res?.data?.page_token : undefined;
        } while (pageToken);
      } catch (error) {
        warnings.push(`群「${chat.name}」成员拉取失败：${formatFeishuApiError(error, [this.config.appSecret])}`);
      }
    }

    // Recompute isExternalTenant once selfTenantKey is known.
    if (selfTenantKey) {
      for (const member of byOpenId.values()) {
        if (member.tenantKey) {
          member.isExternalTenant = member.tenantKey !== selfTenantKey;
        }
      }
    }

    // Step 3: Enrich / add self-tenant authorized users & departments.
    let missingUserBaseScopeDetected = false;
    for (const deptId of authorizedDeptIds.slice(0, 20)) {
      try {
        const res = await this.client.contact.v3.user.findByDepartment({
          params: {
            department_id: deptId,
            department_id_type: "open_department_id",
            user_id_type: "open_id",
            page_size: 50,
          },
        });
        for (const u of res?.data?.items ?? []) {
          if (!u.open_id) continue;
          const existing = byOpenId.get(u.open_id);
          const rawName = u.name?.trim() || existing?.rawName || "";
          if (!rawName) missingUserBaseScopeDetected = true;
          byOpenId.set(u.open_id, {
            platformUserId: u.open_id,
            ...(u.union_id ? { unionId: u.union_id } : existing?.unionId ? { unionId: existing.unionId } : {}),
            ...(existing?.tenantKey ? { tenantKey: existing.tenantKey } : selfTenantKey ? { tenantKey: selfTenantKey } : {}),
            isExternalTenant: false,
            rawName,
            ...(u.avatar?.avatar_72 ? { avatarUrl: u.avatar.avatar_72 } : {}),
            ...(u.job_title ? { departmentLabel: u.job_title } : existing?.departmentLabel ? { departmentLabel: existing.departmentLabel } : {}),
            sourceChatIds: existing?.sourceChatIds ?? [],
            ...(!rawName ? { nameMissingReason: "missing_user_base_scope" } : {}),
          });
        }
      } catch (error) {
        warnings.push(`部门 ${deptId} 成员拉取失败：${formatFeishuApiError(error, [this.config.appSecret])}`);
      }
    }

    for (const openId of authorizedUserIds.slice(0, 50)) {
      try {
        const res = await this.client.contact.v3.user.get({
          path: { user_id: openId },
          params: { user_id_type: "open_id" },
        });
        const u = res?.data?.user;
        if (!u?.open_id) continue;
        const existing = byOpenId.get(u.open_id);
        const rawName = u.name?.trim() || existing?.rawName || "";
        if (!u.name?.trim()) missingUserBaseScopeDetected = true;
        byOpenId.set(u.open_id, {
          platformUserId: u.open_id,
          ...(u.union_id ? { unionId: u.union_id } : existing?.unionId ? { unionId: existing.unionId } : {}),
          ...(existing?.tenantKey ? { tenantKey: existing.tenantKey } : selfTenantKey ? { tenantKey: selfTenantKey } : {}),
          isExternalTenant: false,
          rawName,
          ...(u.avatar?.avatar_72 ? { avatarUrl: u.avatar.avatar_72 } : {}),
          ...(u.job_title ? { departmentLabel: u.job_title } : existing?.departmentLabel ? { departmentLabel: existing.departmentLabel } : {}),
          sourceChatIds: existing?.sourceChatIds ?? [],
          ...(!rawName ? { nameMissingReason: "missing_user_base_scope" } : {}),
        });
      } catch (error) {
        warnings.push(`单人资料拉取失败：${formatFeishuApiError(error, [this.config.appSecret])}`);
      }
    }

    if (missingUserBaseScopeDetected) {
      warnings.push(
        "本主体通讯录接口未返回姓名/头像：缺少字段权限 contact:user.base:readonly（已在共同群拉到姓名的成员不受影响）。",
      );
    }

    return {
      members: [...byOpenId.values()],
      warnings,
    };
  }

  /**
   * Fetches a user-provided Feishu Docx or Wiki-to-Docx document using official SDK APIs.
   * Strictly rejects unsupported document types and surfaces actionable permission hints
   * instead of masking gaps with fake fallbacks.
   */
  async fetchFeishuDocument(rawUrl: string): Promise<FetchedFeishuDocument> {
    const parsed = parseFeishuDocumentUrl(rawUrl);
    let documentId = parsed.token;
    let sourceType: "docx" | "wiki_docx" = "docx";
    let fallbackTitle = "";

    const wrapDocError = (stage: "wiki" | "docx", error: unknown): Error => {
      const err = error as { response?: { status?: number; data?: { code?: number; msg?: string } } };
      const code = err?.response?.data?.code;
      const status = err?.response?.status;
      const detail = formatFeishuApiError(error, [this.config.appSecret]);
      if (code === 99991672 || code === 99991663 || status === 403) {
        const requiredScope =
          stage === "wiki"
            ? "wiki:wiki:readonly（以及 docx:document:readonly）"
            : "docx:document:readonly";
        return new Error(
          `飞书应用缺少文档读取权限（需要开通 ${requiredScope}，并在飞书开放平台重新发布版本）。原始错误：${detail}`,
        );
      }
      if (code === 1770032 || code === 1770003 || code === 131006 || code === 131005) {
        return new Error(
          stage === "wiki"
            ? `机器人无权访问该飞书知识库节点：请在对应知识库「设置 → 成员管理」中添加本机器人应用为可读成员。原始错误：${detail}`
            : `机器人无权访问该飞书文档：请在文档右上角「分享」中添加本机器人应用为可读协作者（或开启组织内可读）。原始错误：${detail}`,
        );
      }
      return new Error(`拉取飞书文档失败：${detail}`);
    };

    if (parsed.kind === "wiki") {
      try {
        const res = await this.client.wiki.v2.space.getNode({
          params: { token: parsed.token },
        });
        const node = res?.data?.node;
        if (!node || !node.obj_token) {
          throw new Error(
            `未获取到知识库节点详情（code=${res?.code ?? "unknown"}，msg=${res?.msg ?? "empty"}）。`,
          );
        }
        if (node.obj_type !== "docx") {
          throw new Error(
            `该知识库节点类型为 ${node.obj_type}，当前仅支持指向新版云文档（docx）的知识库页面。`,
          );
        }
        documentId = node.obj_token;
        sourceType = "wiki_docx";
        fallbackTitle = node.title?.trim() ?? "";
      } catch (error) {
        if (error instanceof Error && error.message.includes("当前仅支持")) {
          throw error;
        }
        throw wrapDocError("wiki", error);
      }
    }

    let title = fallbackTitle;
    let revisionId: number | undefined;
    try {
      const metaRes = await this.client.docx.v1.document.get({
        path: { document_id: documentId },
      });
      const docMeta = metaRes?.data?.document;
      if (docMeta?.title?.trim()) {
        title = docMeta.title.trim();
      }
      if (typeof docMeta?.revision_id === "number") {
        revisionId = docMeta.revision_id;
      }
    } catch (error) {
      throw wrapDocError("docx", error);
    }

    const blocks: FeishuDocxBlock[] = [];
    try {
      const iterator = await this.client.docx.v1.documentBlock.listWithIterator({
        path: { document_id: documentId },
        params: { page_size: 500 },
      });
      for await (const page of iterator) {
        for (const item of page?.items ?? []) {
          blocks.push(item as unknown as FeishuDocxBlock);
          if (blocks.length >= 10_000) {
            throw new Error("文档块数量超过 10,000 块上限，暂不支持单次整篇拉取。");
          }
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("10,000 块上限")) {
        throw error;
      }
      throw wrapDocError("docx", error);
    }

    return {
      sourceType,
      sourceUrl: parsed.normalizedUrl,
      remoteToken: parsed.token,
      documentId,
      title: title || `飞书文档 ${documentId}`,
      ...(revisionId !== undefined ? { revisionId } : {}),
      blocks,
    };
  }

  /**
   * Returns a platform-agnostic `ExternalDocumentProvider` facade backed by this Feishu adapter.
   */
  asDocumentProvider(): ExternalDocumentProvider<FetchedFeishuDocument> {
    return {
      platform: "feishu",
      capabilities: FEISHU_DOCUMENT_CAPABILITIES,
      readByUrl: (url) => this.fetchFeishuDocument(url),
      writeDocument: (request) => this.writeFeishuDocument(request),
    };
  }

  /**
   * M5 Write-back: Create a new Feishu docx or replace/append an existing Feishu docx/wiki-docx
   * using Feishu's official 3-step pipeline:
   *   1) document.create OR document.get (with optimistic revision_id lock) + optional batchDelete
   *   2) docx.v1.document.convert (Markdown -> Blocks) + strip read-only table.property.merge_info
   *   3) docx.v1.documentBlockDescendant.create (chunked <= 400 blocks, paced for 3 QPS doc edit limit)
   */
  async writeFeishuDocument(
    request: ExternalDocumentWriteRequest,
  ): Promise<ExternalDocumentWriteResult> {
    const warnings: string[] = [];
    const host = this.config.domain === "lark" ? "https://open.larksuite.com" : "https://feishu.cn";

    const wrapWriteError = (stage: "wiki" | "docx" | "convert" | "delete" | "insert", error: unknown): Error => {
      const err = error as { response?: { status?: number; data?: { code?: number; msg?: string } } };
      const code = err?.response?.data?.code;
      const status = err?.response?.status;
      const detail = formatFeishuApiError(error, [this.config.appSecret]);
      if (code === 99991672 || code === 99991663 || status === 403) {
        return new Error(
          `飞书应用缺少文档写入权限（需要开通 docx:document 权限，并在飞书开放平台重新发布版本）。原始错误：${detail}`,
        );
      }
      if (code === 1770032 || code === 1770003 || code === 131006 || code === 131005) {
        return new Error(
          `机器人无权编辑该飞书文档：请在文档右上角「分享」中添加本机器人应用为「可编辑」协作者。原始错误：${detail}`,
        );
      }
      if (code === 1770001 || code === 1770064) {
        return new Error(
          `飞书文档版本冲突（远端已被修改，请先刷新本地文档后再写回）。原始错误：${detail}`,
        );
      }
      return new Error(`写回飞书文档失败（${stage}）：${detail}`);
    };

    let documentId = "";
    let remoteToken = "";
    let sourceType: "docx" | "wiki_docx" = "docx";
    let sourceUrl = "";
    let title = request.title.trim() || "未命名文档";
    let currentRevisionId = 1;

    if (request.mode === "create") {
      try {
        const created = await this.client.docx.v1.document.create({
          data: {
            title,
            ...(request.folderToken?.trim() ? { folder_token: request.folderToken.trim() } : {}),
          },
        });
        const doc = created?.data?.document;
        if (!doc?.document_id) {
          throw new Error(
            `创建飞书文档未返回 document_id（code=${created?.code ?? "unknown"}，msg=${created?.msg ?? "empty"}）。`,
          );
        }
        documentId = doc.document_id;
        remoteToken = doc.document_id;
        sourceType = "docx";
        sourceUrl = `${host}/docx/${documentId}`;
        title = doc.title?.trim() || title;
        currentRevisionId = typeof doc.revision_id === "number" ? doc.revision_id : 1;
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("创建飞书文档")) throw error;
        throw wrapWriteError("docx", error);
      }
    } else {
      if (!request.targetUrl?.trim()) {
        throw new Error(`模式为 ${request.mode} 时必须提供目标飞书文档链接 targetUrl。`);
      }
      const parsed = parseFeishuDocumentUrl(request.targetUrl);
      sourceUrl = parsed.normalizedUrl;
      remoteToken = parsed.token;
      documentId = parsed.token;

      if (parsed.kind === "wiki") {
        try {
          const res = await this.client.wiki.v2.space.getNode({
            params: { token: parsed.token },
          });
          const node = res?.data?.node;
          if (!node?.obj_token) {
            throw new Error(`未获取到知识库节点详情（code=${res?.code ?? "unknown"}）。`);
          }
          if (node.obj_type !== "docx") {
            throw new Error(
              `该知识库节点类型为 ${node.obj_type}，当前仅支持写回新版云文档（docx）。`,
            );
          }
          documentId = node.obj_token;
          sourceType = "wiki_docx";
        } catch (error) {
          if (error instanceof Error && error.message.includes("当前仅支持")) throw error;
          throw wrapWriteError("wiki", error);
        }
      }

      try {
        const metaRes = await this.client.docx.v1.document.get({
          path: { document_id: documentId },
        });
        const doc = metaRes?.data?.document;
        if (typeof doc?.revision_id !== "number") {
          throw new Error("未获取到目标飞书文档当前 revision_id，无法执行安全写回。");
        }
        currentRevisionId = doc.revision_id;
        if (doc.title?.trim()) {
          title = doc.title.trim();
        }
      } catch (error) {
        if (error instanceof Error && error.message.includes("revision_id")) throw error;
        throw wrapWriteError("docx", error);
      }

      // Optimistic concurrency lock check
      if (
        request.expectedRevisionId !== undefined &&
        currentRevisionId !== request.expectedRevisionId
      ) {
        throw new Error(
          `远端飞书文档版本冲突：本地记录版本 v${request.expectedRevisionId}，远端当前版本 v${currentRevisionId}。已中止覆写以避免覆盖他人修改，请先「从远端显式刷新」后再写回。`,
        );
      }

      // In replace mode, delete existing top-level blocks first
      if (request.mode === "replace") {
        let existingChildrenCount = 0;
        try {
          const rootBlockRes = await this.client.docx.v1.documentBlock.get({
            path: { document_id: documentId, block_id: documentId },
            params: { document_revision_id: currentRevisionId },
          });
          existingChildrenCount = rootBlockRes?.data?.block?.children?.length ?? 0;
        } catch (error) {
          throw wrapWriteError("delete", error);
        }

        if (existingChildrenCount > 0) {
          try {
            const delRes = await this.client.docx.v1.documentBlockChildren.batchDelete({
              path: { document_id: documentId, block_id: documentId },
              params: { document_revision_id: currentRevisionId },
              data: {
                start_index: 0,
                end_index: existingChildrenCount,
              },
            });
            if (typeof delRes?.data?.document_revision_id === "number") {
              currentRevisionId = delRes.data.document_revision_id;
            }
          } catch (error) {
            throw wrapWriteError("delete", error);
          }
        }
      }
    }

    const markdownBody = request.markdownContent.trim();
    if (!markdownBody) {
      return {
        platform: "feishu",
        sourceType,
        documentId,
        remoteToken,
        sourceUrl,
        title,
        revisionId: currentRevisionId,
        blocksWritten: 0,
        warnings,
      };
    }

    // Step 2: Official Feishu Markdown -> Docx Blocks convert API
    let firstLevelIds: string[] = [];
    let rawConvertedBlocks: Array<Record<string, unknown>> = [];
    try {
      const convRes = await this.client.docx.v1.document.convert({
        data: {
          content_type: "markdown",
          content: markdownBody,
        },
      });
      firstLevelIds = convRes?.data?.first_level_block_ids ?? [];
      rawConvertedBlocks = (convRes?.data?.blocks ?? []) as unknown as Array<Record<string, unknown>>;
    } catch (error) {
      throw wrapWriteError("convert", error);
    }

    const prepared = prepareFeishuConvertedBlocksForInsert(firstLevelIds, rawConvertedBlocks, 400);
    if (prepared.strippedTableMergeInfoCount > 0) {
      warnings.push(
        `已按飞书 Docx 写入规范自动剥离 ${prepared.strippedTableMergeInfoCount} 个表格块的只读 merge_info 字段。`,
      );
    }

    // Step 3: Batch-insert nested blocks using documentBlockDescendant.create
    for (let i = 0; i < prepared.chunks.length; i += 1) {
      const chunk = prepared.chunks[i]!;
      if (i > 0) {
        // Respect Feishu 3 QPS per-doc edit rate limit across chunks
        await new Promise((resolve) => setTimeout(resolve, 380));
      }
      try {
        const insertRes = await this.client.docx.v1.documentBlockDescendant.create({
          path: { document_id: documentId, block_id: documentId },
          params: { document_revision_id: currentRevisionId },
          data: {
            children_id: chunk.firstLevelBlockIds,
            descendants: chunk.blocks as unknown as Parameters<
              typeof this.client.docx.v1.documentBlockDescendant.create
            >[0] extends { data: { descendants: infer D } }
              ? D
              : never,
            index: -1,
          },
        });
        if (typeof insertRes?.data?.document_revision_id === "number") {
          currentRevisionId = insertRes.data.document_revision_id;
        }
      } catch (error) {
        throw wrapWriteError("insert", error);
      }
    }

    return {
      platform: "feishu",
      sourceType,
      documentId,
      remoteToken,
      sourceUrl,
      title,
      revisionId: currentRevisionId,
      blocksWritten: prepared.totalBlocks,
      warnings,
    };
  }
}

function resolveFeishuPostBody(parsed: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(parsed.content) || typeof parsed.title === "string") {
    return parsed;
  }
  const preferredLocales = ["zh_cn", "en_us", "ja_jp"];
  for (const locale of preferredLocales) {
    const candidate = parsed[locale];
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      return candidate as Record<string, unknown>;
    }
  }
  for (const candidate of Object.values(parsed)) {
    if (
      candidate &&
      typeof candidate === "object" &&
      !Array.isArray(candidate) &&
      Array.isArray((candidate as Record<string, unknown>).content)
    ) {
      return candidate as Record<string, unknown>;
    }
  }
  return parsed;
}

const MIME_TYPE_EXTENSIONS: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/zip": ".zip",
  "application/gzip": ".gz",
  "application/json": ".json",
  "application/xml": ".xml",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-powerpoint": ".ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "text/markdown": ".md",
  "text/html": ".html",
  "audio/ogg": ".ogg",
  "audio/opus": ".opus",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/webm": ".webm",
  "audio/amr": ".amr",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-msvideo": ".avi",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
  "image/x-icon": ".ico",
  "image/vnd.microsoft.icon": ".ico",
  "image/tiff": ".tiff",
  "image/heic": ".heic",
  "image/heif": ".heif",
};

export function parseContentDispositionFileName(headerValue: string): string | undefined {
  const starMatch = headerValue.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\s]+)/);
  if (starMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(starMatch[1].replace(/^["']|["']$/g, ""));
      if (decoded.trim()) return decoded.trim();
    } catch {
      // fall through to filename=
    }
  }
  const plainMatch = headerValue.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\s]+)/i);
  const raw = (plainMatch?.[1] ?? plainMatch?.[2] ?? "").trim();
  return raw || undefined;
}

export function sanitizeInboundFileName(rawName: string): string | undefined {
  const normalized = rawName.replace(/\\/g, "/").trim();
  const base = path.posix.basename(normalized).trim();
  if (!base || base === "." || base === "..") return undefined;
  const cleaned = base
    .replace(/[\0-\x1f\x7f<>:"|?*]/g, "_")
    .replace(/^\.+$/, "")
    .trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= 180) return cleaned;
  const ext = path.extname(cleaned);
  const stem = cleaned.slice(0, Math.max(1, 180 - ext.length));
  return `${stem}${ext}`;
}

export function resolveDownloadedInboundFileName(input: {
  hintFileName?: string;
  headerFileName?: string;
  fileKey: string;
  mimeType?: string;
}): string {
  const preferred =
    (input.hintFileName ? sanitizeInboundFileName(input.hintFileName) : undefined) ??
    (input.headerFileName ? sanitizeInboundFileName(input.headerFileName) : undefined);
  const mimeExt = input.mimeType ? MIME_TYPE_EXTENSIONS[input.mimeType.toLowerCase()] : undefined;
  if (preferred) {
    if (!path.extname(preferred) && mimeExt) {
      return `${preferred}${mimeExt}`;
    }
    return preferred;
  }
  const safeKey = sanitizeInboundFileName(input.fileKey.replace(/[^a-zA-Z0-9._-]/g, "_")) ?? "resource";
  return mimeExt && !path.extname(safeKey) ? `${safeKey}${mimeExt}` : safeKey;
}

async function resolveUniqueFilePath(dir: string, fileName: string): Promise<{ path: string; fileName: string }> {
  const ext = path.extname(fileName);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;
  let candidateName = fileName;
  let index = 1;
  while (true) {
    const candidatePath = path.join(dir, candidateName);
    try {
      await fsp.access(candidatePath);
      candidateName = `${stem}-${index}${ext}`;
      index += 1;
    } catch {
      return { path: candidatePath, fileName: candidateName };
    }
  }
}

async function streamFeishuResourceToFile(input: {
  stream: Readable;
  maxBytes: number;
  saveToDir: string;
  fileName: string;
  contentType?: string;
  label: "图片" | "文件";
}): Promise<DownloadedInboundFile> {
  await fsp.mkdir(input.saveToDir, { recursive: true });
  const tempPath = path.join(input.saveToDir, `.feishu-download-${randomUUID()}.part`);
  const handle = await fsp.open(tempPath, "wx", 0o600);
  const probeChunks: Buffer[] = [];
  let probeBytes = 0;
  let totalBytes = 0;
  let closed = false;
  const closeTemp = async () => {
    if (!closed) {
      closed = true;
      await handle.close();
    }
  };
  try {
    for await (const rawChunk of input.stream) {
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk as Uint8Array);
      if (chunk.byteLength === 0) continue;
      totalBytes += chunk.byteLength;
      if (totalBytes > input.maxBytes) {
        input.stream.destroy();
        throw new Error(`${input.label}体积超过上限（最大 ${Math.floor(input.maxBytes / (1024 * 1024))} MB）。`);
      }
      if (probeBytes < 8192) {
        const take = chunk.subarray(0, 8192 - probeBytes);
        probeChunks.push(take);
        probeBytes += take.byteLength;
      }
      await handle.write(chunk);
    }
    await closeTemp();

    // Feishu gateways may return a JSON error body with HTTP 200 on stream endpoints.
    if (
      totalBytes > 0 &&
      totalBytes < 8192 &&
      ((input.contentType && input.contentType.includes("json")) || probeChunks[0]?.[0] === 0x7b)
    ) {
      const parsedErr = parseFeishuStreamErrorJson(Buffer.concat(probeChunks, probeBytes));
      if (parsedErr) {
        throw new Error(formatFeishuResourceError(parsedErr.code, parsedErr.msg, input.label));
      }
    }
    if (totalBytes === 0) {
      throw new Error(`飞书返回了空的${input.label}内容。`);
    }

    const target = await resolveUniqueFilePath(input.saveToDir, input.fileName);
    await fsp.rename(tempPath, target.path);
    return {
      localPath: target.path,
      fileName: target.fileName,
      ...(input.contentType && input.contentType !== "application/octet-stream"
        ? { mimeType: input.contentType }
        : {}),
      byteLength: totalBytes,
    };
  } catch (error) {
    await closeTemp().catch(() => {});
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function readFeishuResourceStream(
  stream: Readable,
  maxBytes: number,
  label: "图片" | "文件" = "图片",
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const rawChunk of stream) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk as Uint8Array);
    totalBytes += chunk.byteLength;
    if (totalBytes > maxBytes) {
      stream.destroy();
      throw new Error(`${label}体积超过上限（最大 ${Math.floor(maxBytes / (1024 * 1024))} MB）。`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, totalBytes);
}

function parseFeishuStreamErrorJson(bytes: Buffer): { code: number; msg: string } | undefined {
  try {
    const obj = JSON.parse(bytes.toString("utf8")) as unknown;
    if (
      obj &&
      typeof obj === "object" &&
      !Array.isArray(obj) &&
      typeof (obj as { code?: unknown }).code === "number" &&
      (obj as { code: number }).code !== 0
    ) {
      const msg = typeof (obj as { msg?: unknown }).msg === "string" ? (obj as { msg: string }).msg : "请求失败";
      return { code: (obj as { code: number }).code, msg };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function formatFeishuResourceError(code: number, msg: string, label: "图片" | "文件"): string {
  if (code === 99991672 || code === 234009 || msg.includes("im:resource")) {
    return `飞书应用缺少读取消息${label}权限（im:resource / im:message），请在飞书开放平台开通并重新发布版本。原始错误：飞书接口错误 (${code})：${msg}`;
  }
  if (code === 234003) {
    return `飞书${label}资源不属于对应消息（message_id 与 file_key 不匹配，${code}：${msg}）。`;
  }
  if (code === 234004) {
    return `机器人不在该${label}消息所在的会话中，无法读取${label}（${code}：${msg}）。`;
  }
  if (code === 234037) {
    return `飞书${label}体积超过接口下载上限（100 MB，${code}：${msg}）。`;
  }
  if (code === 234043) {
    return `飞书暂不支持通过消息资源接口读取合并转发子消息或卡片内的${label}（${code}：${msg}）。`;
  }
  return `下载飞书${label}失败：飞书接口错误 (${code})：${msg}`;
}

async function extractFeishuStreamAxiosError(
  error: unknown,
): Promise<{ code: number; msg: string } | undefined> {
  if (!error || typeof error !== "object") return undefined;
  const data = (error as { response?: { data?: unknown } }).response?.data;
  if (!data) return undefined;
  if (typeof data === "object" && !Array.isArray(data) && typeof (data as { code?: unknown }).code === "number") {
    const code = (data as { code: number }).code;
    if (code !== 0) {
      const msg = typeof (data as { msg?: unknown }).msg === "string" ? (data as { msg: string }).msg : "请求失败";
      return { code, msg };
    }
    return undefined;
  }
  if (typeof (data as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function") {
    try {
      const bytes = await readFeishuResourceStream(data as Readable, 32 * 1024);
      return parseFeishuStreamErrorJson(bytes);
    } catch {
      return undefined;
    }
  }
  return undefined;
}
