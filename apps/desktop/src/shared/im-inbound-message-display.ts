import type { MoriAssistantImMessageMeta } from "./mori-assistant";

export interface ImInboundMessageDisplay {
  meta: MoriAssistantImMessageMeta;
  body: string;
}

const LEGACY_HEADER_PREFIX = "[来自 IM 机器人的主人消息]";
const EARLIER_CHANNEL_HEADER_RE =
  /^\[来自\s*IM\s*通道\s+([^\s/\]]+)(?:\s*\/\s*(群|私聊)(?:\s+([^\]]+?))?)?\s*的主人消息\]$/;
const TRIAGE_SUMMARY_LINE_RE =
  /^第一关分诊结果[：:]\s*([^\s（(]+)(?:\s*[（(]([^）)]+)[）)])?$/;
const CONTEXT_LINE_PREFIX = "通道上下文：";
const BODY_MARKER = "主人消息内容：";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function countBulletLinesInSection(text: string, heading: string): number {
  const idx = text.indexOf(heading);
  if (idx < 0) return 0;
  const after = text.slice(idx + heading.length);
  const lines = after.split(/\r?\n/);
  let count = 0;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (count > 0) break;
      continue;
    }
    if (line.startsWith("- ")) {
      count += 1;
      continue;
    }
    if (line.startsWith("[") || line.startsWith(BODY_MARKER)) {
      break;
    }
  }
  return count;
}

function shortProjectNameFromPath(projectPath: unknown): string | undefined {
  if (typeof projectPath !== "string") return undefined;
  const trimmed = projectPath.trim();
  if (!trimmed || trimmed === "none" || trimmed === "ambiguous") return undefined;
  const normalized = trimmed.replace(/[\\/]+$/, "");
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

function parseEarlierChannelOwnerPrompt(trimmed: string): ImInboundMessageDisplay | null {
  const lines = trimmed.split(/\r?\n/);
  const firstLine = (lines[0] ?? "").trim();
  const headerMatch = firstLine.match(EARLIER_CHANNEL_HEADER_RE);
  if (!headerMatch) return null;

  const channelId = headerMatch[1]?.trim() || undefined;
  const platform = channelId?.split(":")[0]?.trim() || "feishu";
  const chatKindToken = headerMatch[2]?.trim();
  const chatId = headerMatch[3]?.trim() || undefined;
  const chatType: "group" | "direct" = chatKindToken === "群" ? "group" : "direct";

  let gateOutcome: string | undefined;
  let workScope: string | undefined;
  let targetProjectName: string | undefined;
  let bodyStartIdx = 1;

  // Skip leading empty lines between header and triage summary / body
  while (bodyStartIdx < lines.length && !(lines[bodyStartIdx] ?? "").trim()) {
    bodyStartIdx += 1;
  }

  // Handle wrapped triage summary line (some persisted prompts may span 1 line, or have a single triage line)
  const candidateTriage = (lines[bodyStartIdx] ?? "").trim();
  const triageMatch = candidateTriage.match(TRIAGE_SUMMARY_LINE_RE);
  if (triageMatch) {
    gateOutcome = triageMatch[1]?.trim() || undefined;
    const inner = triageMatch[2]?.trim() || "";
    if (inner) {
      const parts = inner
        .split(/[，,]/)
        .map((part) => part.trim())
        .filter(Boolean);
      for (const part of parts) {
        const projMatch = part.match(/^目标项目[：:]\s*(.+)$/);
        if (projMatch) {
          targetProjectName = shortProjectNameFromPath(projMatch[1]);
        } else if (!workScope && /^[a-z0-9_]+$/i.test(part)) {
          workScope = part;
        }
      }
    }
    bodyStartIdx += 1;
  }

  const body = lines.slice(bodyStartIdx).join("\n").trim();

  const meta: MoriAssistantImMessageMeta = {
    platform,
    ...(channelId ? { channelId } : {}),
    chatType,
    ...(chatId ? { chatId } : {}),
    ...(gateOutcome ? { gateOutcome } : {}),
    ...(workScope ? { workScope } : {}),
    ...(targetProjectName ? { targetProjectName } : {}),
  };

  return {
    meta,
    body: body || "（空消息）",
  };
}

/**
 * Parses legacy persisted Mori Operator IM prompts of either form:
 * 1) Earlier format:
 *    [来自 IM 通道 feishu:default / 群 oc_xxx 的主人消息]
 *    第一关分诊结果：to_operator (project_agent_readonly, 目标项目：jingtui-data)
 *    <actual user text>
 * 2) Recent format:
 *    [来自 IM 机器人的主人消息]
 *    通道上下文：{...json...}
 *    重要说明：...
 *    [本轮动态召回记忆]
 *    - ...
 *    主人消息内容：
 *    <actual user text>
 *
 * Returns structured metadata + clean user message body so raw JSON and
 * internal instructions are NEVER shown directly in the UI.
 */
export function parseFeishuOperatorPrompt(rawText: string): ImInboundMessageDisplay | null {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith(LEGACY_HEADER_PREFIX)) {
    return parseEarlierChannelOwnerPrompt(trimmed);
  }

  const lines = trimmed.split(/\r?\n/);
  let parsedContext: Record<string, unknown> | null = null;
  for (const line of lines.slice(1, 8)) {
    const t = line.trim();
    if (t.startsWith(CONTEXT_LINE_PREFIX)) {
      const jsonText = t.slice(CONTEXT_LINE_PREFIX.length).trim();
      try {
        const candidate = JSON.parse(jsonText) as unknown;
        if (isRecord(candidate)) parsedContext = candidate;
      } catch {
        // Ignore malformed legacy context JSON; still extract user body cleanly
      }
      break;
    }
  }

  let body = "";
  const bodyMarkerIdx = trimmed.indexOf(`\n${BODY_MARKER}`);
  if (bodyMarkerIdx >= 0) {
    body = trimmed.slice(bodyMarkerIdx + 1 + BODY_MARKER.length).trim();
  } else {
    const inlineIdx = trimmed.indexOf(BODY_MARKER);
    if (inlineIdx >= 0) {
      body = trimmed.slice(inlineIdx + BODY_MARKER.length).trim();
    }
  }

  const headerSection =
    bodyMarkerIdx >= 0 ? trimmed.slice(0, bodyMarkerIdx) : trimmed;
  const recalledMemoryCount = countBulletLinesInSection(headerSection, "[本轮动态召回记忆]");
  const recalledKnowledgeCount = countBulletLinesInSection(headerSection, "[本轮召回本地知识文档]");

  const platform =
    typeof parsedContext?.platform === "string" && parsedContext.platform.trim()
      ? parsedContext.platform.trim()
      : "feishu";
  const chatType: "group" | "direct" =
    parsedContext?.chatType === "group" ? "group" : "direct";
  const targetProjectName = shortProjectNameFromPath(parsedContext?.targetProjectPath);

  const meta: MoriAssistantImMessageMeta = {
    platform,
    ...(typeof parsedContext?.channelId === "string" && parsedContext.channelId.trim()
      ? { channelId: parsedContext.channelId.trim() }
      : {}),
    chatType,
    ...(typeof parsedContext?.chatId === "string" && parsedContext.chatId.trim()
      ? { chatId: parsedContext.chatId.trim() }
      : {}),
    ...(typeof parsedContext?.chatName === "string" && parsedContext.chatName.trim()
      ? { chatName: parsedContext.chatName.trim() }
      : {}),
    ...(typeof parsedContext?.senderDisplayName === "string" && parsedContext.senderDisplayName.trim()
      ? { senderDisplayName: parsedContext.senderDisplayName.trim() }
      : {}),
    ...(typeof parsedContext?.mentionedBot === "boolean"
      ? { mentionedBot: parsedContext.mentionedBot }
      : {}),
    ...(typeof parsedContext?.gateOutcome === "string" && parsedContext.gateOutcome.trim()
      ? { gateOutcome: parsedContext.gateOutcome.trim() }
      : {}),
    ...(typeof parsedContext?.workScope === "string" && parsedContext.workScope.trim()
      ? { workScope: parsedContext.workScope.trim() }
      : {}),
    ...(targetProjectName ? { targetProjectName } : {}),
    ...(recalledMemoryCount > 0 ? { recalledMemoryCount } : {}),
    ...(recalledKnowledgeCount > 0 ? { recalledKnowledgeCount } : {}),
  };

  return {
    meta,
    body: body || "（空消息）",
  };
}

/**
 * Resolves clean display data for an IM-originated user message,
 * supporting both newly persisted structured `imMeta` + clean body
 * and legacy persisted prompts that embedded raw JSON context.
 */
export function resolveImInboundMessageDisplay(
  rawText: string,
  storedMeta?: MoriAssistantImMessageMeta,
): ImInboundMessageDisplay | null {
  const parsedLegacy = parseFeishuOperatorPrompt(rawText);
  if (storedMeta && parsedLegacy) {
    return {
      meta: { ...parsedLegacy.meta, ...storedMeta },
      body: parsedLegacy.body,
    };
  }
  if (storedMeta) {
    return {
      meta: storedMeta,
      body: rawText.trim(),
    };
  }
  return parsedLegacy;
}

export function formatImGateOutcomeLabel(outcome?: string): string | undefined {
  switch (outcome) {
    case "direct_answer":
      return "直答";
    case "fast_dispatch_owner":
      return "直派执行";
    case "to_operator":
      return "接线员处理";
    case "ask_project_picker":
      return "待选项目";
    case "clarify":
      return "追问澄清";
    case "drop_ignore":
      return "已忽略";
    case "block_injection":
      return "安全拦截";
    default:
      return undefined;
  }
}

export function formatImWorkScopeLabel(scope?: string): string | undefined {
  switch (scope) {
    case "operator_direct":
      return "直接问答";
    case "project_agent_readonly":
      return "只读排查";
    case "project_agent_mutate":
      return "工程改动";
    case "mori_personal_tool":
      return "个人助理";
    case "doc_ingest":
      return "文档导入";
    default:
      return undefined;
  }
}
