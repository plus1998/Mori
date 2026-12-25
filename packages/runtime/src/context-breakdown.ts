export type ContextSegmentKey =
  | "systemPrompt"
  | "toolDefinitions"
  | "rules"
  | "skills"
  | "mcp"
  | "subagentDefinitions"
  | "conversation"
  | "unattributed";

export interface ContextBreakdownSegment {
  key: ContextSegmentKey;
  label: string;
  tokens: number;
  color: string;
}

export const CONTEXT_SEGMENT_COLORS: Record<ContextSegmentKey, string> = {
  systemPrompt: "#9ca3af",
  toolDefinitions: "#a78bfa",
  rules: "#2dd4bf",
  skills: "#ca8a04",
  mcp: "#e879f9",
  subagentDefinitions: "#60a5fa",
  conversation: "#ea580c",
  unattributed: "#78716c",
};

export const CONTEXT_SEGMENT_LABELS: Record<ContextSegmentKey, string> = {
  systemPrompt: "系统提示",
  toolDefinitions: "工具定义",
  rules: "规则",
  skills: "技能",
  mcp: "MCP",
  subagentDefinitions: "SubAgents 定义",
  conversation: "会话",
  unattributed: "其他",
};

/** Maps English labels from Claude Code /context output to segment keys. */
const CONTEXT_LABEL_PATTERNS: { key: ContextSegmentKey; patterns: RegExp[] }[] = [
  { key: "systemPrompt", patterns: [/^system\s*prompts?$/i, /^base\s*system\s*prompt$/i, /^系统提示/] },
  {
    key: "toolDefinitions",
    patterns: [/^tool\s*definitions?$/i, /^tools?$/i, /^tool\s*schemas?$/i, /^工具定义/],
  },
  {
    key: "rules",
    patterns: [/^rules?$/i, /^memory(?:\s*files?)?$/i, /^instructions?$/i, /^claude\.md$/i, /^规则/],
  },
  { key: "skills", patterns: [/^skills?(?:\s*(?:descriptions?|list))?$/i, /^技能/] },
  { key: "mcp", patterns: [/^mcp(?:\s*(?:tools?|servers?))?$/i] },
  {
    key: "subagentDefinitions",
    patterns: [/^subagent\s*definitions?$/i, /^subagents?$/i, /^agent\s*definitions?$/i, /^子代理定义/],
  },
  {
    key: "conversation",
    patterns: [
      /^conversation$/i,
      /^messages?$/i,
      /^transcript$/i,
      /^chat\s*history$/i,
      /^session(?:\s*usage)?$/i,
      /^对话/,
      /^会话/,
    ],
  },
  { key: "unattributed", patterns: [/^other(?:\s*usage)?$/i, /^unattributed$/i, /^其他/] },
];

const CONTEXT_TOTAL_LABEL_PATTERNS = [
  /^total(?:\s*tokens?)?$/i,
  /^used$/i,
  /^free$/i,
  /^remaining$/i,
  /^available$/i,
  /^context\s*window$/i,
  /^max(?:imum)?(?:\s*tokens?)?$/i,
];

export interface ContextCommandHeader {
  occupied: number;
  limit: number;
  occupancyPct?: number;
}

/**
 * Parse Claude Code `/context` summary line, e.g.
 * `claude-sonnet-4 · 76k/200k tokens (38%)`
 */
export function parseContextCommandHeader(text: string): ContextCommandHeader | null {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    const slashMatch = trimmed.match(
      /([\d.,]+\s*[kKmM]?)\s*\/\s*([\d.,]+\s*[kKmM]?)\s*tokens?\s*(?:\((\d+)%\))?/i,
    );
    if (slashMatch) {
      const occupiedRaw = slashMatch[1];
      const limitRaw = slashMatch[2];
      const pctRaw = slashMatch[3];
      if (!occupiedRaw || !limitRaw) {
        continue;
      }
      const occupied = parseTokenCount(occupiedRaw);
      const limit = parseTokenCount(limitRaw);
      if (occupied <= 0 || limit <= 0) {
        continue;
      }
      const pct =
        pctRaw !== undefined && Number.isFinite(Number.parseInt(pctRaw, 10))
          ? Number.parseInt(pctRaw, 10)
          : undefined;
      return { occupied, limit, ...(pct !== undefined && { occupancyPct: pct }) };
    }
  }
  return null;
}

function parseTokenCount(raw: string): number {
  const normalized = raw.trim().replace(/,/g, "");
  const match = normalized.match(/^([\d.]+)\s*([kKmM])?$/);
  if (!match) {
    const digits = Number.parseInt(normalized, 10);
    return Number.isFinite(digits) ? digits : 0;
  }
  const rawValue = match[1];
  if (!rawValue) {
    return 0;
  }
  const value = Number.parseFloat(rawValue);
  if (!Number.isFinite(value)) {
    return 0;
  }
  const suffix = match[2]?.toLowerCase();
  if (suffix === "k") {
    return Math.round(value * 1000);
  }
  if (suffix === "m") {
    return Math.round(value * 1_000_000);
  }
  return Math.round(value);
}

function resolveSegmentKey(label: string): ContextSegmentKey | null {
  const trimmed = label.trim();
  for (const entry of CONTEXT_LABEL_PATTERNS) {
    if (entry.patterns.some((pattern) => pattern.test(trimmed))) {
      return entry.key;
    }
  }
  return null;
}

function shouldIgnoreUnknownLabel(label: string): boolean {
  const trimmed = label.trim();
  return CONTEXT_TOTAL_LABEL_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/** Stable category ids emitted by Claude Agent SDK 0.3.357+ `/context` and `getContextUsage()`. */
const SDK_CATEGORY_ID_TO_SEGMENT: Readonly<Record<string, ContextSegmentKey>> = {
  system_prompt: "systemPrompt",
  system_tools: "toolDefinitions",
  mcp_tools: "mcp",
  mcp_instructions: "mcp",
  custom_agents: "subagentDefinitions",
  memory_files: "rules",
  skills: "skills",
  messages: "conversation",
};

const SDK_SKIPPED_CATEGORY_IDS = new Set([
  "free_space",
  "autocompact_buffer",
  "compact_buffer",
  "mcp_tools_deferred",
  "system_tools_deferred",
]);

function resolveSegmentKeyFromSdkCategoryId(id: unknown): ContextSegmentKey | null {
  if (typeof id !== "string") {
    return null;
  }
  return SDK_CATEGORY_ID_TO_SEGMENT[id.trim()] ?? null;
}

function shouldSkipSdkCategory(
  name: string,
  tokens: number,
  limit: number,
  options?: { id?: unknown; kind?: unknown; isDeferred?: boolean },
): boolean {
  if (tokens <= 0) {
    return true;
  }
  if (options?.isDeferred) {
    return true;
  }
  if (options?.kind === "free" || options?.kind === "buffer" || options?.kind === "deferred") {
    return true;
  }
  if (typeof options?.id === "string" && SDK_SKIPPED_CATEGORY_IDS.has(options.id.trim())) {
    return true;
  }
  if (!resolveSegmentKeyFromSdkCategoryId(options?.id)) {
    if (!name.trim()) {
      return true;
    }
    if (shouldIgnoreUnknownLabel(name) || /^free\s*space$/i.test(name.trim())) {
      return true;
    }
  }
  // SDK may report template/deferred sizes larger than the live context window.
  if (tokens > limit) {
    return true;
  }
  return false;
}

function scaleSegmentsToOccupied(
  segments: ContextBreakdownSegment[],
  occupied: number,
): ContextBreakdownSegment[] {
  const normalized = normalizeContextSegments(segments);
  const sum = normalized.reduce((total, segment) => total + segment.tokens, 0);
  if (sum <= 0) {
    return mergeBreakdownWithOccupancy([], occupied);
  }
  if (sum <= occupied) {
    return mergeBreakdownWithOccupancy(normalized, occupied);
  }
  const factor = occupied / sum;
  const scaled = normalized.map((segment) => ({
    ...segment,
    tokens: Math.max(1, Math.round(segment.tokens * factor)),
  }));
  return mergeBreakdownWithOccupancy(scaled, occupied);
}

function buildBreakdownSegment(
  key: ContextSegmentKey,
  label: string,
  tokens: number,
): ContextBreakdownSegment {
  return {
    key,
    label,
    tokens,
    color: CONTEXT_SEGMENT_COLORS[key],
  };
}

function formatSdkBreakdownName(name: string): string {
  const trimmed = name.trim();
  const friendly: Record<string, string> = {
    skill_listing: "技能列表",
    task_reminder: "任务提醒",
  };
  return friendly[trimmed] ?? trimmed.replace(/_/g, " ");
}

/** Keep SDK messageBreakdown rows separate (do not merge by segment key). */
function finalizeSdkMessageSegments(
  segments: ContextBreakdownSegment[],
  occupied: number,
): ContextBreakdownSegment[] | null {
  const filtered = segments.filter((segment) => segment.tokens > 0);
  const sum = filtered.reduce((total, segment) => total + segment.tokens, 0);
  if (sum <= 0 || Math.abs(sum - occupied) > Math.max(occupied * 0.05, 512)) {
    return null;
  }
  if (sum === occupied) {
    return filtered.sort((left, right) => right.tokens - left.tokens);
  }
  const factor = occupied / sum;
  return filtered
    .map((segment) => ({
      ...segment,
      tokens: Math.max(1, Math.round(segment.tokens * factor)),
    }))
    .sort((left, right) => right.tokens - left.tokens);
}

function segmentsFromMessageBreakdown(
  payload: Record<string, unknown>,
  occupied: number,
): ContextBreakdownSegment[] | null {
  const breakdown = payload.messageBreakdown;
  if (!isRecord(breakdown)) {
    return null;
  }
  const rows: ContextBreakdownSegment[] = [];

  const userMessageTokens = readNumber(breakdown.userMessageTokens);
  if (userMessageTokens > 0) {
    rows.push(buildBreakdownSegment("conversation", "用户消息", userMessageTokens));
  }
  const assistantMessageTokens = readNumber(breakdown.assistantMessageTokens);
  if (assistantMessageTokens > 0) {
    rows.push(buildBreakdownSegment("conversation", "助手消息", assistantMessageTokens));
  }

  const toolCallsByType = breakdown.toolCallsByType;
  if (Array.isArray(toolCallsByType) && toolCallsByType.length > 0) {
    for (const entry of toolCallsByType) {
      if (!isRecord(entry)) {
        continue;
      }
      const name = typeof entry.name === "string" ? entry.name : "工具";
      const tokens = readNumber(entry.callTokens) + readNumber(entry.resultTokens);
      if (tokens > 0) {
        rows.push(buildBreakdownSegment("toolDefinitions", `工具 · ${name}`, tokens));
      }
    }
  } else {
    const toolCallTokens = readNumber(breakdown.toolCallTokens);
    if (toolCallTokens > 0) {
      rows.push(buildBreakdownSegment("toolDefinitions", "工具调用", toolCallTokens));
    }
    const toolResultTokens = readNumber(breakdown.toolResultTokens);
    if (toolResultTokens > 0) {
      rows.push(buildBreakdownSegment("toolDefinitions", "工具结果", toolResultTokens));
    }
  }

  const attachmentsByType = breakdown.attachmentsByType;
  if (Array.isArray(attachmentsByType) && attachmentsByType.length > 0) {
    for (const entry of attachmentsByType) {
      if (!isRecord(entry)) {
        continue;
      }
      const name = typeof entry.name === "string" ? entry.name : "";
      const tokens = readNumber(entry.tokens);
      if (tokens > 0 && name) {
        rows.push(buildBreakdownSegment("conversation", `附件 · ${formatSdkBreakdownName(name)}`, tokens));
      }
    }
  } else {
    const attachmentTokens = readNumber(breakdown.attachmentTokens);
    if (attachmentTokens > 0) {
      rows.push(buildBreakdownSegment("conversation", "附件", attachmentTokens));
    }
  }

  const redirectedContextTokens = readNumber(breakdown.redirectedContextTokens);
  if (redirectedContextTokens > 0) {
    rows.push(buildBreakdownSegment("conversation", "重定向上下文", redirectedContextTokens));
  }

  const unattributedTokens = readNumber(breakdown.unattributedTokens);
  if (unattributedTokens > 0) {
    rows.push(buildBreakdownSegment("unattributed", "未归因上下文", unattributedTokens));
  }

  return finalizeSdkMessageSegments(rows, occupied);
}

/** Prefer SDK-specific labels over canonical segment names in the UI. */
export function contextSegmentDisplayLabel(segment: ContextBreakdownSegment): string {
  const canonical = CONTEXT_SEGMENT_LABELS[segment.key];
  if (segment.label && segment.label !== canonical) {
    return segment.label;
  }
  return canonical ?? segment.label.replace(/占用$/u, "");
}

function readNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function segmentFromKey(key: ContextSegmentKey, tokens: number): ContextBreakdownSegment {
  return {
    key,
    label: CONTEXT_SEGMENT_LABELS[key],
    tokens,
    color: CONTEXT_SEGMENT_COLORS[key],
  };
}

function isContextSegmentKey(key: string): key is ContextSegmentKey {
  return key in CONTEXT_SEGMENT_LABELS;
}

/** Re-apply canonical labels/colors and merge duplicate keys (e.g. restored snapshots). */
export function normalizeContextSegments(
  segments: readonly ContextBreakdownSegment[],
): ContextBreakdownSegment[] {
  const merged = new Map<ContextSegmentKey, number>();
  for (const segment of segments) {
    if (segment.tokens <= 0) {
      continue;
    }
    const key = isContextSegmentKey(segment.key) ? segment.key : "unattributed";
    merged.set(key, (merged.get(key) ?? 0) + segment.tokens);
  }
  return [...merged.entries()]
    .map(([key, tokens]) => segmentFromKey(key, tokens))
    .sort((left, right) => right.tokens - left.tokens);
}

/**
 * Parse Claude Code `/context` command text output into breakdown segments.
 */
export function parseContextCommandResult(
  text: string,
  fallbackOccupied?: number,
): ContextBreakdownSegment[] {
  const segments = new Map<ContextSegmentKey, number>();

  const addLabeledSegment = (rawLabel: string, rawTokens: string) => {
    const tokens = parseTokenCount(rawTokens);
    if (tokens <= 0) {
      return;
    }
    const key = resolveSegmentKey(rawLabel);
    if (key) {
      segments.set(key, (segments.get(key) ?? 0) + tokens);
      return;
    }
    if (!shouldIgnoreUnknownLabel(rawLabel)) {
      segments.set("unattributed", (segments.get("unattributed") ?? 0) + tokens);
    }
  };

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    const pipeMatch = trimmed.match(/^([^|]+)\|\s*([\d.,]+\s*[kKmM]?)\s*$/i);
    if (pipeMatch) {
      const [, label, tokens] = pipeMatch;
      if (label && tokens) {
        addLabeledSegment(label, tokens);
      }
      continue;
    }

    const colonMatch = trimmed.match(/^([^:]+):\s*([\d.,]+\s*[kKmM]?)\s*(?:tokens?)?$/i);
    if (colonMatch) {
      const [, label, tokens] = colonMatch;
      if (label && tokens) {
        addLabeledSegment(label, tokens);
      }
    }
  }

  if (segments.size === 0) {
    if (fallbackOccupied !== undefined && fallbackOccupied > 0) {
      return [segmentFromKey("conversation", fallbackOccupied)];
    }
    return [];
  }

  return [...segments.entries()]
    .map(([key, tokens]) => segmentFromKey(key, tokens))
    .filter((segment) => segment.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);
}

export interface SdkContextUsageBreakdown {
  occupied: number;
  limit: number;
  occupancyPct?: number;
  modelId?: string;
  segments: ContextBreakdownSegment[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Maps Claude Agent SDK `getContextUsage()` control response to Eco breakdown segments.
 */
export function parseSdkGetContextUsageBreakdown(payload: unknown): SdkContextUsageBreakdown | null {
  if (!isRecord(payload)) {
    return null;
  }
  const occupied = typeof payload.totalTokens === "number" ? payload.totalTokens : 0;
  const limit = typeof payload.maxTokens === "number" ? payload.maxTokens : 0;
  if (occupied <= 0 || limit <= 0) {
    return null;
  }

  const messageSegments = segmentsFromMessageBreakdown(payload, occupied);
  if (messageSegments && messageSegments.length > 0) {
    const occupancyPct =
      typeof payload.percentage === "number" && Number.isFinite(payload.percentage)
        ? Math.round(payload.percentage)
        : undefined;
    const modelId = typeof payload.model === "string" ? payload.model : undefined;
    return {
      occupied,
      limit,
      ...(occupancyPct !== undefined && { occupancyPct }),
      ...(modelId && { modelId }),
      segments: messageSegments,
    };
  }

  const segmentTotals = new Map<ContextSegmentKey, number>();
  const addCategory = (
    name: string,
    tokens: number,
    options?: { id?: unknown; kind?: unknown; isDeferred?: boolean },
  ) => {
    if (shouldSkipSdkCategory(name, tokens, limit, options)) {
      return;
    }
    const key = resolveSegmentKeyFromSdkCategoryId(options?.id) ?? resolveSegmentKey(name) ?? "unattributed";
    segmentTotals.set(key, (segmentTotals.get(key) ?? 0) + tokens);
  };

  if (Array.isArray(payload.categories)) {
    for (const entry of payload.categories) {
      if (!isRecord(entry)) {
        continue;
      }
      const name = typeof entry.name === "string" ? entry.name : "";
      const tokens = typeof entry.tokens === "number" ? entry.tokens : 0;
      addCategory(name, tokens, {
        id: entry.id,
        kind: entry.kind,
        isDeferred: entry.isDeferred === true,
      });
    }
  }

  const addNamedEntries = (entries: unknown, nameKey: string, tokensKey = "tokens") => {
    if (!Array.isArray(entries)) {
      return;
    }
    for (const entry of entries) {
      if (!isRecord(entry)) {
        continue;
      }
      const name = typeof entry[nameKey] === "string" ? entry[nameKey] : "";
      const tokens = typeof entry[tokensKey] === "number" ? entry[tokensKey] : 0;
      addCategory(name, tokens);
    }
  };

  addNamedEntries(payload.systemPromptSections, "name");
  addNamedEntries(payload.systemTools, "name");
  addNamedEntries(payload.mcpTools, "name");
  addNamedEntries(payload.deferredBuiltinTools, "name");
  addNamedEntries(payload.agents, "agentType");

  if (isRecord(payload.skills) && typeof payload.skills.tokens === "number") {
    addCategory("Skills", payload.skills.tokens);
  }

  const rawSegments = [...segmentTotals.entries()]
    .map(([key, tokens]) => segmentFromKey(key, tokens))
    .filter((segment) => segment.tokens > 0)
    .sort((left, right) => right.tokens - left.tokens);

  const occupancyPct =
    typeof payload.percentage === "number" && Number.isFinite(payload.percentage)
      ? Math.round(payload.percentage)
      : undefined;
  const modelId = typeof payload.model === "string" ? payload.model : undefined;

  return {
    occupied,
    limit,
    ...(occupancyPct !== undefined && { occupancyPct }),
    ...(modelId && { modelId }),
    segments: scaleSegmentsToOccupied(rawSegments, occupied),
  };
}

/** Align cached SDK breakdown rows to live monitor occupancy without merging by key. */
export function alignBreakdownSegmentsToOccupied(
  segments: ContextBreakdownSegment[],
  occupied: number,
): ContextBreakdownSegment[] {
  const filtered = segments.filter((segment) => segment.tokens > 0);
  if (filtered.length === 0) {
    return occupied > 0 ? [segmentFromKey("conversation", occupied)] : [];
  }
  const sum = filtered.reduce((total, segment) => total + segment.tokens, 0);
  if (sum === 0) {
    return occupied > 0 ? [segmentFromKey("conversation", occupied)] : [];
  }
  let rows = filtered;
  if (occupied > sum) {
    rows = [...filtered, buildBreakdownSegment("unattributed", "未归因上下文", occupied - sum)];
  } else if (occupied < sum) {
    const factor = occupied / sum;
    rows = filtered.map((segment) => ({
      ...segment,
      tokens: Math.max(1, Math.round(segment.tokens * factor)),
    }));
  }
  return rows.sort((left, right) => right.tokens - left.tokens);
}

export function mergeBreakdownWithOccupancy(
  segments: ContextBreakdownSegment[],
  occupied: number,
): ContextBreakdownSegment[] {
  const normalized = normalizeContextSegments(segments);
  if (normalized.length === 0 && occupied > 0) {
    return [segmentFromKey("conversation", occupied)];
  }
  const sum = normalized.reduce((total, segment) => total + segment.tokens, 0);
  if (sum === 0 && occupied > 0) {
    return [segmentFromKey("conversation", occupied)];
  }
  if (occupied > sum) {
    const gap = occupied - sum;
    const merged = new Map(normalized.map((segment) => [segment.key, segment.tokens]));
    merged.set("unattributed", (merged.get("unattributed") ?? 0) + gap);
    return [...merged.entries()]
      .map(([key, tokens]) => segmentFromKey(key, tokens))
      .sort((left, right) => right.tokens - left.tokens);
  }
  return normalized;
}
