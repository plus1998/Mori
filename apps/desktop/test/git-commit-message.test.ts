import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getUpstreamLogFilePath } from "../src/main/upstream-log";
import type { AnthropicProxyRoute } from "../src/main/anthropic-proxy";
import {
  buildCommitMessageRequestBody,
  buildCommitMessageUserMessage,
  extractCommitMessageText,
  sanitizeCommitMessage,
  summarizeCommitMessage,
} from "../src/main/git-commit-message";
import type { CommitDiffContext } from "../src/main/git-operations";

const route: AnthropicProxyRoute = {
  role: "explore",
  modelId: "qwen3.6-27b",
  provider: {
    id: "p1",
    name: "AI-Studio",
    baseUrl: "http://example.com",
    requestPath: "",
    version: "v1",
    apiKey: "",
    enabled: true,
  },
};

const context: CommitDiffContext = {
  stagedNameStatus: "M\tREADME.md",
  stagedStat: " README.md | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)",
  stagedPatch: "diff --git a/README.md b/README.md",
  stagedPatchTruncated: false,
  recentCommits: "abc1234 feat: seed",
};

test("buildCommitMessageUserMessage includes staged diff sections", () => {
  const message = buildCommitMessageUserMessage(context);
  expect(message).toContain("## Staged files");
  expect(message).toContain("README.md");
  expect(message).toContain("## Recent commits");
  expect(message).toContain("总长度不超过");
});

test("buildCommitMessageUserMessage includes unstaged sections", () => {
  const message = buildCommitMessageUserMessage({
    ...context,
    unstagedNameStatus: "M\tsrc/app.ts",
    unstagedPatch: "diff --git a/src/app.ts",
    unstagedPatchTruncated: true,
  });
  expect(message).toContain("## Unstaged files");
  expect(message).toContain("unstaged patch 已在上方截断");
});

test("buildCommitMessageUserMessage includes untracked sections and omission notices", () => {
  const message = buildCommitMessageUserMessage({
    ...context,
    stagedNameStatus: "",
    stagedStat: "",
    stagedPatch: "",
    untrackedFiles: ["docs/话术.md", "docs/报告.docx"],
    untrackedTotalCount: 5,
    untrackedPatch: "diff --git a/docs/话术.md b/docs/话术.md\n+# 话术",
    untrackedPatchTruncated: true,
  });
  expect(message).toContain("## Untracked files");
  expect(message).toContain("docs/话术.md");
  expect(message).toContain("其余 3 个未跟踪文件已省略");
  expect(message).toContain("## Untracked patch");
  expect(message).toContain("untracked patch 已在上方截断");
});

test("buildCommitMessageUserMessage includes custom instructions", () => {
  const message = buildCommitMessageUserMessage(context, "使用中文，subject 不超过 50 字");
  expect(message).toContain("## 提交指令");
  expect(message).toContain("使用中文，subject 不超过 50 字");
});

test("buildCommitMessageRequestBody includes custom instructions in system prompt", () => {
  const body = buildCommitMessageRequestBody(route, context, "使用中文");
  expect(String(body.system)).toContain("遵循以下用户提交指令：使用中文");
  const userContent = (body.messages as Array<{ content: string }>)[0]?.content;
  expect(userContent).toContain("## 提交指令");
  expect(userContent).toContain("使用中文");
});

test("sanitizeCommitMessage rejects refusal-like output", () => {
  expect(sanitizeCommitMessage("抱歉，我无法生成提交信息")).toBeUndefined();
});

test("sanitizeCommitMessage keeps valid conventional commit text", () => {
  expect(sanitizeCommitMessage("feat(git): add commit dialog\n\n- stage diff")).toBe(
    "feat(git): add commit dialog\n\n- stage diff",
  );
});

test("sanitizeCommitMessage never silently clips overly long output", () => {
  const long = "feat(ui): long message\n\n" + "x".repeat(3000);
  expect(sanitizeCommitMessage(long)).toBeUndefined();
});

test("buildCommitMessageRequestBody disables thinking", () => {
  const body = buildCommitMessageRequestBody(route, context);
  expect(body.disableThinking).toBe(true);
  expect(body.maxTokens).toBeUndefined();
});

test("buildCommitMessageRequestBody uses route max output tokens when configured", () => {
  const body = buildCommitMessageRequestBody({ ...route, maxOutputTokens: 4096 }, context);
  expect(body.maxTokens).toBe(4096);
});

test("extractCommitMessageText ignores thinking-only responses", () => {
  const text = extractCommitMessageText({
    content: [{ type: "thinking", thinking: "analyzing diff..." }],
  });
  expect(text).toBeUndefined();
});

test("extractCommitMessageText prefers text blocks", () => {
  const text = extractCommitMessageText({
    content: [
      { type: "thinking", thinking: "analyzing diff..." },
      { type: "text", text: "feat(ui): add refresh-all toolbar" },
    ],
  });
  expect(text).toBe("feat(ui): add refresh-all toolbar");
});

test("extractCommitMessageText ignores redacted thinking blocks", () => {
  const text = extractCommitMessageText({
    content: [
      { type: "redacted_thinking", data: "..." },
      { type: "text", text: "fix(git): handle empty diff" },
    ],
  });
  expect(text).toBe("fix(git): handle empty diff");
});

test("summarizeCommitMessage streams accumulated text through onTextDelta", async () => {
  const streamed: string[] = [];
  const message = await summarizeCommitMessage(
    route,
    context,
    async () =>
      new Response(
        JSON.stringify({
          type: "message",
          content: [{ type: "text", text: "feat(git): stream commit text" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    undefined,
    (text) => {
      streamed.push(text);
    },
  );

  expect(message).toBe("feat(git): stream commit text");
  expect(streamed).toEqual(["feat(git): stream commit text"]);
});

test("commit format accepts one wrapping fence and valid problem-related words", () => {
  const fence = String.fromCharCode(96).repeat(3);
  const draft = "fix(cli): handle cannot read failure\n\n- 支持过滤无法解析的路径";
  expect(sanitizeCommitMessage("提交信息：\n" + fence + "text\n" + draft + "\n" + fence)).toBe(draft);
  expect(sanitizeCommitMessage("Here is a commit message:")).toBeUndefined();
  expect(sanitizeCommitMessage("diff --git a/example b/example")).toBeUndefined();
  expect(sanitizeCommitMessage("fix: render https://demo:pretend-pass@example.test")).toBeUndefined();
  expect(sanitizeCommitMessage("更新设置")).toBe("更新设置");
});

function eventStream(events: unknown[]): Response {
  return new Response(events.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

test("generation distinguishes visible text, only reasoning, context rejection and incomplete output", async () => {
  const chat = { ...route, apiCompat: "openai_chat_completions" as const };
  const responses = { ...route, apiCompat: "openai_responses" as const };
  const fake = (response: Response) => (async () => response) as typeof fetch;
  const reasons = [
    [chat, Response.json({ choices: [{ finish_reason: "stop", message: { reasoning_content: "private reasoning", content: "" } }] }), "reasoning_only"],
    [responses, Response.json({ status: "completed", output: [{ type: "reasoning", summary: [] }] }), "reasoning_only"],
    [route, Response.json({ content: [{ type: "redacted_thinking" }] }), "reasoning_only"],
    [chat, Response.json({ choices: [{ finish_reason: "stop", message: { content: "" } }] }), "no_text"],
    [chat, Response.json({ unrelated: "not a chat completion" }), "invalid_message"],
    [chat, Response.json({ choices: [{ finish_reason: "stop", message: { content: "<think>unsafe draft details</think>" } }] }), "reasoning_only"],
    [chat, Response.json({ choices: [{ finish_reason: "stop", message: { content: null } }], usage: { completion_tokens_details: { reasoning_tokens: 8 } } }), "reasoning_only"],
    [chat, Response.json({ choices: [{ finish_reason: "length", message: { content: "partial" } }] }), "output_truncated"],
    [chat, Response.json({ error: { code: "context_length_exceeded", message: "fake sensitive diff" } }, { status: 400 }), "context_limit"],
    [responses, eventStream([{ type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } }]), "output_truncated"],
    [responses, eventStream([{ type: "response.output_text.delta", delta: "fix: partial" }]), "incomplete_response"],
    [chat, Response.json({ error: { message: "internal mock URL https://user:fake@example.test" } }, { status: 502 }), "request_failed"],
    [chat, Response.json({ error: { message: "credentials denied" } }, { status: 401 }), "authentication"],
    [chat, Response.json({ error: { message: "please slow down" } }, { status: 429 }), "rate_limited"],
    [chat, Response.json({ error: { message: "mock gateway timeout" } }, { status: 504 }), "timeout"],
    [chat, Response.json({ error: { code: "bound_model_changed" } }, { status: 409 }), "model_not_ready"],
    [chat, Response.json({ choices: [{ finish_reason: "stop", message: { content: "抱歉，我无法生成提交信息" } }] }), "invalid_message"],
  ] as const;
  for (const [model, response, code] of reasons) {
    const preview: string[] = [];
    await expect(summarizeCommitMessage(model, context, fake(response), undefined, value => preview.push(value))).rejects.toMatchObject({ code });
    expect(preview).toEqual([]);
  }
  const committed = await summarizeCommitMessage(chat, context, fake(Response.json({
    choices: [{ finish_reason: "stop", message: { content: [{ type: "text", text: "<think>not for display</think>\nfix: handle local forms" }] } }],
  })));
  expect(committed).toBe("fix: handle local forms");
});

test("explicit cancellation aborts the selected model fetch, and timeout stays distinct", async () => {
  const user = new AbortController();
  let calls = 0;
  let refresh!: () => void;
  const started = new Promise<void>(resolve => { refresh = resolve; });
  const stalled = (async (_: unknown, init?: RequestInit) => {
    calls++;
    const signal = init?.signal;
    if (!signal) throw new Error("missing signal");
    refresh();
    return new Promise<Response>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  }) as typeof fetch;
  const run = summarizeCommitMessage(route, context, stalled, undefined, undefined, { signal: user.signal });
  await started;
  user.abort();
  await expect(run).rejects.toMatchObject({ code: "cancelled" });
  await expect(summarizeCommitMessage(route, context, stalled, undefined, undefined, { timeoutMs: 10 }))
    .rejects.toMatchObject({ code: "timeout" });
  expect(calls).toBe(2);
});

test("Git generation diagnostics never log the diff, reply, credential URL, provider label or account", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mori-redacted-commit-log-"));
  const previous = process.env.ECO_UPSTREAM_LOG_DIR;
  process.env.ECO_UPSTREAM_LOG_DIR = dir;
  try {
    const oauth: AnthropicProxyRoute = {
      ...route, accountId: "example-sensitive-account",
      provider: { ...route.provider, name: "private fixture provider name",
        baseUrl: "https://test:fakepass@example.test", authMethod: "chatgpt_subscription" },
      apiCompat: "openai_responses",
    };
    const prompt = { ...context, stagedPatch: "example-private-source-line" };
    const fixtureFetcher = (async (_: unknown, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("x-eco-omit-log-content")).toBe("1");
      return Response.json({ error: { code: "context_length_exceeded", message: "example-private-response https://test:fakepass@example.test" } }, { status: 400 });
    }) as typeof fetch;
    await expect(summarizeCommitMessage(oauth, prompt, fixtureFetcher)).rejects.toMatchObject({ code: "context_limit" });
    const diagnostics = await readFile(getUpstreamLogFilePath(), "utf8");
    expect(diagnostics).toContain('"failure": "context_limit"');
    for (const data of ["example-private-source-line", "example-private-response", "example-sensitive-account", "private fixture provider name", "fakepass", "example.test", "/v1/responses"])
      expect(diagnostics).not.toContain(data);
  } finally {
    if (previous === undefined) delete process.env.ECO_UPSTREAM_LOG_DIR;
    else process.env.ECO_UPSTREAM_LOG_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
