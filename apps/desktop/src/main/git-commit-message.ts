import type { AnthropicProxyRoute } from "./anthropic-proxy";
import { postAuxiliaryBridgeRequest } from "./bridge-auxiliary-request";
import type { StatelessModelPrompt } from "./bridge-auxiliary-request";
import type { CommitDiffContext } from "./git-operations";
import { GitCommitMessageError } from "./git-commit-generation";

const COMMIT_MESSAGE_TIMEOUT_MS = 90_000;
const COMMIT_MESSAGE_MAX_CHARS = 2_000;

const COMMIT_REFUSAL_PATTERN = /^(?:对不起|抱歉|很遗憾|(?:我|我们)\s*(?:无法|不能)|(?:无法|不能)\s*(?:生成|提供|完成|协助|帮)|sorry\b|I\s*(?:can['’]t|cannot|am\s+unable)|I['’]m\s+unable|unable\s+to)/iu;
const COMMIT_FENCE = /^`{3,}(?:text|plaintext|git|commit|markdown|md)?[ \t]*\n([\s\S]*?)\n`{3,}[ \t]*$/iu;
const MESSAGE_LABEL = /^(?:提交信息|Commit message)\s*[:：][ \t]*(?:\n[ \t]*)?/iu;

type Fetcher = typeof fetch;

export function buildCommitMessageUserMessage(context: CommitDiffContext, instructions?: string): string {
  const trimmedInstructions = instructions?.trim();
  const parts = [
    "请根据以下 Git 变更生成一条提交信息。",
    "使用 Conventional Commits 风格：type(scope): subject，必要时附 2-4 条简短 bullet body。",
    `提交信息总长度不超过 ${COMMIT_MESSAGE_MAX_CHARS} 个字符。`,
    "只输出最终 commit message 正文，不要引号、不要 markdown 代码块、不要解释。",
    ...(trimmedInstructions ? ["", "## 提交指令", trimmedInstructions] : []),
    "",
    "## Staged files",
    context.stagedNameStatus || "(empty)",
    "",
    "## Staged stat",
    context.stagedStat || "(empty)",
    "",
    "## Staged patch",
    context.stagedPatch || "(empty)",
  ];
  if (context.stagedPatchTruncated) {
    parts.push("", "（staged patch 已在上方截断）");
  }
  if (context.unstagedNameStatus) {
    parts.push("", "## Unstaged files", context.unstagedNameStatus);
  }
  if (context.unstagedPatch) {
    parts.push("", "## Unstaged patch", context.unstagedPatch);
    if (context.unstagedPatchTruncated) {
      parts.push("", "（unstaged patch 已在上方截断）");
    }
  }
  if (context.untrackedFiles?.length) {
    const fileLines = context.untrackedFiles.join("\n");
    const omittedCount =
      context.untrackedTotalCount !== undefined && context.untrackedTotalCount > context.untrackedFiles.length
        ? context.untrackedTotalCount - context.untrackedFiles.length
        : 0;
    parts.push(
      "",
      "## Untracked files",
      omittedCount > 0 ? `${fileLines}\n…（其余 ${omittedCount} 个未跟踪文件已省略）` : fileLines,
    );
  }
  if (context.untrackedPatch) {
    parts.push("", "## Untracked patch", context.untrackedPatch);
    if (context.untrackedPatchTruncated) {
      parts.push("", "（untracked patch 已在上方截断）");
    }
  }
  if (context.recentCommits) {
    parts.push("", "## Recent commits (style reference)", context.recentCommits);
  }
  return parts.join("\n");
}

export function buildCommitMessageRequestBody(
  route: AnthropicProxyRoute,
  context: CommitDiffContext,
  instructions?: string,
): StatelessModelPrompt {
  const trimmedInstructions = instructions?.trim();
  const systemParts = [
    "你是 Git 提交信息生成器。",
    "根据 diff 概括变更意图，遵循 Conventional Commits。",
    "第一行是简短 subject；如需 body，用空行分隔后用 - 开头的 bullet。",
    `提交信息总长度不超过 ${COMMIT_MESSAGE_MAX_CHARS} 个字符。`,
    "不要输出拒绝、道歉或能力限制类语句。",
    "不要输出思考过程，只输出 commit message 正文。",
    ...(trimmedInstructions ? [`遵循以下用户提交指令：${trimmedInstructions}`] : []),
  ];
  const body: StatelessModelPrompt = {
    temperature: 0,
    disableThinking: true,
    system: systemParts.join(" "),
    messages: [
      {
        role: "user",
        content: buildCommitMessageUserMessage(context, instructions),
      },
    ],
  };
  if (route.maxOutputTokens !== undefined && route.maxOutputTokens > 0) {
    body.maxTokens = route.maxOutputTokens;
  }
  return body;
}

export async function summarizeCommitMessage(
  route: AnthropicProxyRoute,
  context: CommitDiffContext,
  fetcher?: Fetcher,
  instructions?: string,
  onTextDelta?: (text: string) => void,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<string> {
  if (options.signal?.aborted) throw new GitCommitMessageError("cancelled");
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), options.timeoutMs ?? COMMIT_MESSAGE_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal;
  try {
    const result = await postAuxiliaryBridgeRequest({
      route,
      prompt: buildCommitMessageRequestBody(route, context, instructions),
      signal,
      logEventPrefix: "git-commit-message",
      omitLogContent: true,
      lockGitCommitCandidate: true,
      ...(fetcher ? { fetcher } : {}),
    });
    if (options.signal?.aborted) throw new GitCommitMessageError("cancelled");
    if (deadline.signal.aborted) throw new GitCommitMessageError("timeout");
    if (!result.ok) throw new GitCommitMessageError(result.failure ?? "request_failed", undefined, result.status);

    const visible = removeLeadingReasoning(result.text ?? "");
    if (visible.reasoning && !visible.text) throw new GitCommitMessageError("reasoning_only");
    const normalized = normalizeCommitMessage(visible.text);
    if (normalized.length > COMMIT_MESSAGE_MAX_CHARS) throw new GitCommitMessageError("output_truncated");
    const sanitized = sanitizeCommitMessage(normalized);
    if (!sanitized) throw new GitCommitMessageError("invalid_message");
    // Never put an unverified partial/model error response in a commit draft.
    onTextDelta?.(sanitized);
    return sanitized;
  } finally {
    clearTimeout(timer);
  }
}

function removeLeadingReasoning(message: string): { text: string; reasoning: boolean } {
  let text = message.trim();
  let reasoning = false;
  while (/^<think(?:ing)?>/iu.test(text)) {
    reasoning = true;
    const closed = /^<(think(?:ing)?)>[\s\S]*?<\/\1>[ \t\n\r]*/iu.exec(text);
    if (!closed) return { text: "", reasoning };
    text = text.slice(closed[0].length);
  }
  return { text, reasoning };
}

function normalizeCommitMessage(message: string | undefined): string {
  const normalized = (message ?? "").replace(/\r\n?/g, "\n").trim().replace(MESSAGE_LABEL, "").trim();
  return (COMMIT_FENCE.exec(normalized)?.[1] ?? normalized).trim();
}

export function sanitizeCommitMessage(message: string | undefined): string | undefined {
  const normalized = normalizeCommitMessage(message);
  const subject = normalized.split("\n", 1)[0] ?? "";
  if (
    !normalized || normalized.length > COMMIT_MESSAGE_MAX_CHARS || subject.length > 256
    || !/[\p{L}\p{N}]/u.test(subject)
    || COMMIT_REFUSAL_PATTERN.test(subject)
    || /^\s*(?:here(?:['’]s| is)\b|以下是(?:建议的)?提交|\{\s*"|\[\s*\{|#+[ \t]|[-*][ \t])/iu.test(subject)
    || /`{3}|^diff --git |^@@ |^(?:\+\+\+ |--- )[^\n]+$/mu.test(normalized)
    || /\b(?:https?|socks5h?):\/\/[^\s/:]+:[^\s/@]+@/iu.test(normalized)
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(normalized)
  ) return undefined;
  return normalized;
}

export function extractCommitMessageText(body: unknown): string | undefined {
  if (!isRecord(body) || !Array.isArray(body.content)) {
    return undefined;
  }
  const chunks: string[] = [];
  for (const block of body.content) {
    if (!isRecord(block)) {
      continue;
    }
    if (block.type === "text" && typeof block.text === "string") {
      chunks.push(block.text);
    }
  }
  return chunks.join("\n").trim() || undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
