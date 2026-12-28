import type { AnthropicProxyRoute } from "./anthropic-proxy";
import { postAuxiliaryBridgeRequest } from "./bridge-auxiliary-request";
import type { StatelessModelPrompt } from "./bridge-auxiliary-request";
import type { CommitDiffContext } from "./git-operations";
import { GitCommitMessageError } from "./git-commit-generation";

const COMMIT_MESSAGE_TIMEOUT_MS = 90_000;
const COMMIT_MESSAGE_MAX_CHARS = 2_000;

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
    if (!visible.text.trim()) throw new GitCommitMessageError("no_text");
    onTextDelta?.(visible.text);
    return visible.text;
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
  return { text: reasoning ? text : message, reasoning };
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
