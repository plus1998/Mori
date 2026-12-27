import { mkdtempSync, rmSync } from "node:fs";
import { PromptImageFileStore } from "../src/main/prompt-image-file-store";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { boundConversationFeedState } from "../src/renderer/conversation-v2-feed-window-state";
import { ActivityLogView } from "../src/renderer/ActivityLogView";
import {
  applyConversationV2Effects,
  installConversationV2Bootstrap,
} from "../src/renderer/conversation-v2-renderer-state";
import { describe, expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import {
  buildContextHandoff,
  computeHandoffByteBudget,
  escapeHistoricalSlashCommands,
  isLeadingSlashCommand,
} from "../src/main/context-handoff-builder";
import { finalizeAcceptedConversationV2Messages } from "../src/main/conversation-v2-accepted-finalization";
import { ConversationStore } from "../src/main/conversation-store";
import { decideAcpResume } from "../src/main/acp-runtime-run";
import {
  formatContextHandoffMessage,
  ThreadContextHandoffService,
} from "../src/main/thread-context-handoff-service";
import { resolveQuotaPoolSwitchPolicy } from "../src/renderer/quota-pool";
import { buildThreadRunTurnFeedSections } from "../src/renderer/conversation-v2-turn-feed";
import type { ThreadRunProjectionMainFeedEntry } from "../src/renderer/conversation-v2-projection-view";
import {
  buildContextHandoffEndpoint,
  isSameHandoffHarness,
  resolveHarnessBindingKey,
} from "../src/shared/thread-context-handoff";

function makeStore(): { db: DatabaseSync; store: ConversationStore } {
  const db = new DatabaseSync(":memory:");
  const store = new ConversationStore(db, { freshStorageMode: "v2_only" });
  store.initialize();
  return { db, store };
}

async function confirmDelivery(store: ConversationStore, conversationId: string, messageId: string) {
  await finalizeAcceptedConversationV2Messages({
    store: store.conversationV2(),
    conversationId,
    messageIds: [messageId],
    resolveAttachments: async attachments => [...attachments],
    createPreviews: attachments => attachments.map((attachment, index) => ({ ...attachment, id: String(index), data: "preview-only" })),
  });
}

describe("context-handoff-builder", () => {
  test("detects leading slash commands and escapes historical slash commands without touching file paths", () => {
    expect(isLeadingSlashCommand("/compact")).toBe(true);
    expect(isLeadingSlashCommand("  /plan do this")).toBe(true);
    expect(isLeadingSlashCommand("/usr/local/bin/node test.js")).toBe(false);
    expect(isLeadingSlashCommand("please run /compact later")).toBe(false);

    const escaped = escapeHistoricalSlashCommands("Run /compact or check /Users/me/file.ts and /review");
    expect(escaped).toContain("/\u2060compact");
    expect(escaped).toContain("/\u2060review");
    expect(escaped).toContain("/Users/me/file.ts");
  });

  test("transfers short conversations intact with workspace summary and structured Codex items", () => {
    const from = buildContextHandoffEndpoint({ coreKind: "claude" });
    const to = buildContextHandoffEndpoint({ coreKind: "codex" });
    const built = buildContextHandoff({
      threadId: "thr_1",
      from,
      to,
      strategy: "full",
      afterSeq: 0,
      latestSeq: 10,
      messages: [
        { messageId: "m1", runId: "r1", role: "user", channel: "answer", body: "Build login page", status: "final", createdSeq: 1 },
        { messageId: "m2", runId: "r1", role: "assistant", channel: "answer", body: "Created LoginForm.tsx", status: "final", createdSeq: 2 },
      ],
      tools: [
        {
          toolCallId: "t1",
          runId: "r1",
          name: "Write",
          status: "completed",
          inputJson: JSON.stringify({ file_path: "src/LoginForm.tsx" }),
          createdSeq: 3,
        },
        {
          toolCallId: "t2",
          runId: "r1",
          name: "Bash",
          status: "completed",
          inputJson: JSON.stringify({ command: "bun test" }),
          outputJson: JSON.stringify({ exitCode: 0, output: "all passed" }),
          createdSeq: 4,
        },
      ],
      workspaceSummary: "Branch: main\nUncommitted changes (1 files):\n M src/LoginForm.tsx",
      currentUserText: "Add password reset",
    });

    expect(built.budgetExhausted).toBe(false);
    expect(built.selectedItems.length).toBe(4);
    expect(built.omittedCount).toBe(0);
    expect(built.inlineText).toContain("<mori_context_handoff>");
    expect(built.inlineText).toContain("Build login page");
    expect(built.inlineText).toContain("src/LoginForm.tsx");
    expect(built.inlineText).toContain("mori_context:read_conversation");
    expect(built.codexInjectItems[0]?.role).toBe("user");
    expect(built.codexInjectItems.length).toBe(5);
  });

  test("prioritizes latest user/assistant, original goal, and latest tool output under tight budget", () => {
    const from = buildContextHandoffEndpoint({ coreKind: "claude" });
    const to = buildContextHandoffEndpoint({ coreKind: "codex" });
    const filler = "x".repeat(1200);
    const messages = [
      { messageId: "m_first", runId: "r1", role: "user" as const, channel: "answer", body: "ORIGINAL GOAL: migrate auth", status: "final", createdSeq: 1 },
      { messageId: "m_mid1", runId: "r2", role: "assistant" as const, channel: "answer", body: `MID1 ${filler}`, status: "final", createdSeq: 2 },
      { messageId: "m_mid2", runId: "r3", role: "user" as const, channel: "answer", body: `MID2 ${filler}`, status: "final", createdSeq: 3 },
      { messageId: "m_mid3", runId: "r4", role: "assistant" as const, channel: "answer", body: `MID3 ${filler}`, status: "final", createdSeq: 4 },
      { messageId: "m_last_u", runId: "r5", role: "user" as const, channel: "answer", body: "LATEST USER: fix 401 bug", status: "final", createdSeq: 5 },
      { messageId: "m_last_a", runId: "r5", role: "assistant" as const, channel: "answer", body: "LATEST ASSISTANT: found token header issue", status: "final", createdSeq: 6 },
    ];
    const longOutput = "head-noise\n".repeat(400) + "FINAL VERDICT: 2 tests failed";
    const tools = [
      {
        toolCallId: "t_last",
        runId: "r5",
        name: "Bash",
        status: "failed",
        inputJson: JSON.stringify({ command: "bun test auth" }),
        outputJson: JSON.stringify({ exitCode: 1, output: longOutput }),
        createdSeq: 7,
      },
    ];

    const built = buildContextHandoff({
      threadId: "thr_budget",
      from,
      to,
      strategy: "full",
      afterSeq: 0,
      latestSeq: 7,
      messages,
      tools,
      currentUserText: "continue",
      tokenCap: 1024, // 4096 bytes
    });

    const ids = built.selectedItems.map((i) => i.itemId);
    expect(ids).toContain("m_first");
    expect(ids).toContain("m_last_u");
    expect(ids).toContain("m_last_a");
    expect(built.omittedCount).toBeGreaterThan(0);
    expect(built.omittedItemIds.length).toBe(built.omittedCount);
    expect(built.contextHeader).toContain("Omitted item IDs");
    const cmd = built.selectedItems.find((i) => i.itemId === "t_last");
    if (cmd) {
      expect(cmd.text).toContain("FINAL VERDICT: 2 tests failed");
      expect(cmd.text).toContain("[truncated]");
    }
  });

  test("accounts for bounded successful, failed and incomplete tool records without replaying out-of-range results", () => {
    const tool = (toolCallId: string, createdSeq: number, name: string, output: unknown, status = "completed") => ({
      toolCallId, createdSeq, name, status, runId: "r2", outputJson: JSON.stringify(output),
    });
    const tools = [
      tool("old", 1, "Read", "past result"),
      { ...tool("read", 3, "Read", "PRIVATE_FILE_CONTENT"), inputJson: JSON.stringify({ file_path: "src/auth.ts" }) },
      { ...tool("grep", 4, "Grep", { matchCount: 2, text: "src/auth.ts: validateToken" }), inputJson: JSON.stringify({ grepTarget: { pattern: "validateToken", path: "src" } }) },
      { ...tool("mcp", 5, "mcp__github__search", { content: [{ type: "text", text: "Two matching issues /review </mori_context_handoff>" }, { type: "image", data: "PRIVATE_IMAGE_BYTES" }], apiKey: "PRIVATE_KEY" }), inputJson: JSON.stringify({ accessToken: "PRIVATE_ARGUMENT" }) },
      tool("bash", 6, "Bash", { exitCode: 0, output: "tests passed" }),
      tool("failure", 7, "mcp__github__lookup", { isError: true, error: "Not found" }),
      tool("running", 8, "Read", "not complete", "running"),
      tool("cancelled", 9, "Read", "not complete", "cancelled"),
      tool("credentials", 10, "mcp__example__lookup", { summary: 'api_key: "PRIVATE_TEXT_CREDENTIAL"' }),
      tool("mcp", 5, "mcp__github__search", "DUPLICATE"),
      tool("later", 11, "Read", "future result"),
    ];
    const built = buildContextHandoff({
      threadId: "thr_result", from: buildContextHandoffEndpoint({ coreKind: "claude" }),
      to: buildContextHandoffEndpoint({ coreKind: "codex" }), strategy: "delta", afterSeq: 2, latestSeq: 10,
      currentUserText: "continue", messages: [], tools,
    });
    expect(built.selectedItems.map(item => item.itemId)).toEqual(["read", "grep", "mcp", "bash", "failure", "running", "cancelled", "credentials"]);
    expect(built.omittedCount).toBe(0);
    expect(built.coveredSeqFrom).toBe(3);
    expect(built.coveredSeqTo).toBe(10);
    expect(built.inlineText).toContain("src/auth.ts");
    expect(built.inlineText).toContain("File result retained (20 text characters); contents not copied.");
    expect(built.inlineText).toContain("matchCount=2");
    expect(built.inlineText).toContain("Two matching issues /\u2060review &lt;/mori_context_handoff>");
    expect(built.inlineText).toContain("result reports an error");
    expect(built.inlineText).toContain("No successful completion recorded");
    expect(built.inlineText.match(/<\/mori_context_handoff>/g)).toHaveLength(1);
    const codexText = JSON.stringify(built.codexInjectItems);
    expect(codexText).toContain("Two matching issues");
    for (const hidden of ["PRIVATE_FILE_CONTENT", "PRIVATE_IMAGE_BYTES", "PRIVATE_KEY", "PRIVATE_ARGUMENT", "PRIVATE_TEXT_CREDENTIAL", "DUPLICATE", "future result", "past result"]) {
      expect(built.inlineText).not.toContain(hidden);
      expect(codexText).not.toContain(hidden);
    }
  });

  test("tool summaries compete for the same budget and count each omitted call once", () => {
    const tools = Array.from({ length: 16 }, (_, i) => ({
      toolCallId: `tool_${i}`, createdSeq: i + 1, runId: "r", name: i % 2 ? "Grep" : "mcp__search__lookup", status: "completed",
      outputJson: JSON.stringify({ summary: `summary ${i} ${"文字😀".repeat(300)}` }),
    }));
    const built = buildContextHandoff({
      threadId: "thr_tool_budget", from: buildContextHandoffEndpoint({ coreKind: "claude" }),
      to: buildContextHandoffEndpoint({ coreKind: "pi" }), strategy: "full", afterSeq: 0, latestSeq: tools.length,
      currentUserText: "continue", messages: [], tools, tokenCap: 1024,
    });
    expect(built.selectedItems.length).toBeGreaterThan(0);
    expect(built.selectedItems.some(item => item.itemId === "tool_15")).toBe(true);
    expect(built.selectedItems.some(item => item.text.includes("[truncated]"))).toBe(true);
    expect(built.omittedCount).toBeGreaterThan(0);
    expect(built.omittedItemIds).toHaveLength(built.omittedCount);
    expect(new Set([...built.selectedItems.map(item => item.itemId), ...built.omittedItemIds]).size).toBe(tools.length);
    expect(built.selectedItems.length + built.omittedCount).toBe(tools.length);
    expect(built.contextHeader).toContain(`omitted ${built.omittedCount}`);
    expect(Buffer.byteLength(built.inlineText)).toBeLessThanOrEqual(4096);
    expect(Buffer.byteLength(JSON.stringify(built.codexInjectItems))).toBeLessThanOrEqual(4096);
  });

  test("signals budgetExhausted when nativeUsedTokens leaves no room", () => {
    const budget = computeHandoffByteBudget({
      tokenCap: 16_000,
      currentUserText: "hello",
      modelContextWindow: 128_000,
      nativeUsedTokens: 120_000,
    });
    expect(budget).toBe(0);
  });
});

describe("ConversationStore multi-Harness switching & ThreadContextHandoffService", () => {
  test("actual V2 runtime writer and cross-provider handoff preserve successful tool records and terminal deltas", async () => {
    const { db, store } = makeStore();
    const threadId = "thr_tool_handoff";
    const runId = "run_tools";
    const cwd = "/tmp/mori-handoff-ws";
    const now = new Date().toISOString();
    try {
      store.saveThread({ id: threadId, title: "Tool work", prompt: "Inspect source", workspacePath: cwd, status: "idle", createdAt: now, updatedAt: now, coreKind: "claude", coreLockedAt: now, message: "", runtimeConfig: { sessionMode: "agent" } });
      store.saveSdkSession(threadId, "claude_tool_session", cwd);
      const v2 = store.conversationV2();
      const initial = v2.sendMessage({ principalId: "desktop", conversationId: threadId, clientCommandId: "tool_goal", text: "Inspect source" });
      await confirmDelivery(store, threadId, initial.messageId);
      store.upsertRunAttempt({ threadId, attemptId: runId, phase: "execution", retryIndex: 0, status: "running", startedAt: now });
      const recordTool = (id: string, name: string, eventType: "tool.started" | "tool.completed" | "tool.failed", tool: Record<string, unknown>) => store.appendConversationRuntimeEvent({
        threadId, id: `${id}_${eventType}`, runAttemptId: runId, eventType, role: "tool", scope: "main", streamState: "final", message: `Tool: ${name}`, observedAt: now,
        metadata: { tool: { toolUseId: id, name, ...tool } },
      });
      recordTool("read_call", "Read", "tool.started", { readTarget: { filePath: "src/auth.ts" } });
      const readStartedAt = v2.latestStreamSeq(threadId);
      recordTool("read_call", "Read", "tool.completed", { readTarget: { filePath: "src/auth.ts" }, outputPreview: "PRIVATE_FILE_TEXT" });
      const readCompletedAt = v2.latestStreamSeq(threadId);
      v2.append({ conversationId: threadId, eventId: "read_metadata", type: "tool.updated", runId, toolCallId: "read_call", occurredAt: now,
        payload: { name: "Read", status: "running", input: { readTarget: { filePath: "src/auth.ts" } } },
      });
      recordTool("grep_call", "Grep", "tool.completed", { grepTarget: { pattern: "validateToken", path: "src" }, outputPreview: "PRIVATE_SEARCH_BODY" });
      recordTool("mcp_call", "mcp__github__lookup", "tool.completed", {});
      recordTool("bash_call", "Bash", "tool.completed", { detail: "bun test", outputPreview: "all tests passed", exitCode: 0 });
      recordTool("bad_call", "mcp__github__lookup", "tool.failed", {});
      // Direct V2 producers can also retain structured MCP output (unlike the
      // legacy tool activity projection), so exercise that shape in the same store.
      v2.append({ conversationId: threadId, eventId: "mcp_result", type: "tool.completed", runId, toolCallId: "mcp_result_call", occurredAt: now,
        payload: { name: "mcp__github__search", status: "completed", output: { count: 2, summary: "Two findings", password: "PRIVATE_SECRET" } },
      });
      expect(v2.readHandoffSourceItems(threadId, readStartedAt).tools.map(item => item.toolCallId)).toContain("read_call");
      expect(v2.readHandoffSourceItems(threadId, readCompletedAt).tools.map(item => item.toolCallId)).not.toContain("read_call");
      const switched = store.switchThreadHarness({ threadId, target: buildContextHandoffEndpoint({ coreKind: "codex" }), runtimeConfig: { sessionMode: "agent" }, currentCwd: cwd, currentStreamSeq: v2.latestStreamSeq(threadId) });
      const service = new ThreadContextHandoffService({ conversationStore: store, resolveCurrentRunAttemptId: () => "run_target", scheduleProjectionUpdated: () => {} });
      const prep = await service.prepareForTurn({ thread: switched, cwd, prompt: "Continue on Codex" });
      expect(prep.kind).toBe("ready");
      if (prep.kind !== "ready") throw new Error("Missing prepared handoff");
      const built = prep.prepared.built;
      expect(built.selectedItems.filter(item => item.runId === runId).map(item => item.itemId)).toEqual(["read_call", "grep_call", "mcp_call", "bash_call", "bad_call", "mcp_result_call"]);
      expect(built.inlineText).toContain("Path: src/auth.ts");
      expect(built.inlineText).toContain("Pattern: validateToken");
      expect(built.inlineText).toContain("Result content not retained in history");
      expect(built.inlineText).toContain("Two findings");
      expect(built.inlineText).toContain("all tests passed");
      expect(built.inlineText).not.toContain("PRIVATE_");
      expect(JSON.stringify(built.codexInjectItems)).not.toContain("PRIVATE_");
      expect(built.omittedCount).toBe(0);
      const stored = store.listContextHandoffs(threadId).at(-1);
      expect(stored?.selectedCount).toBe(built.selectedItems.length);
      expect(stored?.omittedCount).toBe(0);
    } finally {
      db.close();
    }
  });

  test("preserves per-Harness bindings across A -> B -> A and switches full -> delta cleanly", async () => {
    const { db, store } = makeStore();
    try {
      const now = new Date().toISOString();
      const cwd = "/tmp/mori-handoff-ws";
      store.saveThread({
        id: "thr_switch",
        title: "Test switch",
        prompt: "Initial task",
        workspacePath: cwd,
        status: "idle",
        createdAt: now,
        updatedAt: now,
        coreKind: "claude",
        coreLockedAt: now,
        message: "",
        runtimeConfig: { sessionMode: "agent" },
      });
      store.saveSdkSession("thr_switch", "claude_sess_1", cwd);
      const v2 = store.conversationV2();
      const initial = v2.sendMessage({
        principalId: "desktop",
        conversationId: "thr_switch",
        clientCommandId: "cmd_1",
        text: "Initial task",
      });
      await confirmDelivery(store, "thr_switch", initial.messageId);
      const queued = v2.sendMessage({
        principalId: "desktop", conversationId: "thr_switch", clientCommandId: "later", text: "Only after delivery",
      });
      const followUp = store.enqueueThreadFollowUp({
        threadId: "thr_switch", prompt: "Only after delivery", conversationMessageId: queued.messageId,
      });
      const seqAfterClaude = v2.latestStreamSeq("thr_switch");

      // 1. Switch Claude -> Codex
      const switchedToCodex = store.switchThreadHarness({
        threadId: "thr_switch",
        target: buildContextHandoffEndpoint({ coreKind: "codex" }),
        runtimeConfig: { sessionMode: "agent" },
        currentCwd: cwd,
        currentStreamSeq: seqAfterClaude,
      });
      expect(switchedToCodex.coreKind).toBe("codex");
      expect(switchedToCodex.pendingContextHandoff?.strategy).toBe("full");
      expect(switchedToCodex.pendingContextHandoff?.from.coreKind).toBe("claude");
      expect(switchedToCodex.pendingContextHandoff?.to.coreKind).toBe("codex");
      expect(store.getThreadCoreSession("thr_switch")).toBeUndefined();
      expect(store.getThreadHarnessBinding("thr_switch", "claude")?.externalSessionId).toBe("claude_sess_1");
      expect(store.getThreadHarnessBinding("thr_switch", "claude")?.lastDeliveredSeq).toBe(seqAfterClaude);

      // 2. Switch back Codex -> Claude BEFORE sending anything -> pendingContextHandoff clears & Claude restores!
      const switchedBackIdle = store.switchThreadHarness({
        threadId: "thr_switch",
        target: buildContextHandoffEndpoint({ coreKind: "claude" }),
        runtimeConfig: { sessionMode: "agent" },
        currentCwd: cwd,
        currentStreamSeq: seqAfterClaude,
      });
      expect(switchedBackIdle.coreKind).toBe("claude");
      expect(switchedBackIdle.pendingContextHandoff).toBeUndefined();
      expect(store.getSdkSession("thr_switch")?.sessionId).toBe("claude_sess_1");

      // 3. Switch Claude -> Codex again, deliver handoff via ThreadContextHandoffService, then run Codex
      const switchedToCodex2 = store.switchThreadHarness({
        threadId: "thr_switch",
        target: buildContextHandoffEndpoint({ coreKind: "codex" }),
        runtimeConfig: { sessionMode: "agent" },
        currentCwd: cwd,
        currentStreamSeq: seqAfterClaude,
      });
      const service = new ThreadContextHandoffService({
        conversationStore: store,
        resolveCurrentRunAttemptId: () => "run_codex_1",
        scheduleProjectionUpdated: () => {},
      });
      const prep = await service.prepareForTurn({
        thread: switchedToCodex2,
        cwd,
        prompt: "Continue on Codex",
        inlineOnly: false,
      });
      expect(prep.kind).toBe("ready");
      if (prep.kind === "ready") {
        expect(prep.prepared.built.inlineText).toContain("Initial task");
        expect(prep.prepared.built.inlineText).not.toContain("Only after delivery");
        expect(JSON.stringify(prep.prepared.built.codexInjectItems)).not.toContain("Only after delivery");
        store.saveThreadCoreSession({
          threadId: "thr_switch",
          coreKind: "codex",
          externalSessionId: "codex_thread_1",
          cwd,
        });
        prep.prepared.markDelivered({
          mode: "codex_inject_items",
          targetExternalSessionId: "codex_thread_1",
          runAttemptId: "run_codex_1",
        });
      }
      expect(store.getThread("thr_switch")?.pendingContextHandoff).toBeUndefined();
      const handoffSeq = v2.latestContextHandoffSeq("thr_switch");
      expect(handoffSeq).toBeGreaterThan(0);
      // Verify bootstrap returns the context.handoff.completed detail item for the Feed
      const bootstrap = v2.bootstrap("thr_switch");
      expect(bootstrap.details.some((d) => d.type === "context.handoff.completed")).toBe(true);

      const request = { conversationId: "thr_switch", skeleton: true };
      const skeleton = v2.feedWindow(request);
      // A live handoff arrives outside the active run. Reopening loads the same boundary.
      for (const snapshot of [bootstrap, skeleton]) {
        const state = boundConversationFeedState({
          ...installConversationV2Bootstrap(snapshot),
          feedWindow: { mode: "latest", request, skeleton: true, toolPages: skeleton.toolPages },
        });
        const html = renderToStaticMarkup(createElement(ActivityLogView, { conversationV2: state }));
        expect(html.match(/上下文已由/g)).toHaveLength(1);
        expect(html).not.toContain("上下文将由");
      }

      // Add a Codex-era message
      const work = v2.sendMessage({
        principalId: "desktop",
        conversationId: "thr_switch",
        clientCommandId: "cmd_2",
        text: "Codex work message",
      });
      await confirmDelivery(store, "thr_switch", work.messageId);
      expect(store.getThreadFollowUp("thr_switch", followUp.id)?.status).toBe("queued");
      const claimed = store.claimQueuedThreadFollowUps("thr_switch", {
        deliveryMode: "resume", deliveryBoundary: "safe_boundary",
      });
      expect(claimed.map(row => row.conversationMessageId)).toEqual([queued.messageId]);
      await confirmDelivery(store, "thr_switch", queued.messageId);
      const deliveredSeq = v2.latestStreamSeq("thr_switch");
      v2.appendRuntime({
        conversationId: "thr_switch", eventId: "later_target", type: "message.history_targeted",
        occurredAt: now, messageId: queued.messageId,
        payload: { historyTarget: { activityLineId: "sdk:later" } },
      });
      expect(v2.readHandoffSourceItems("thr_switch", deliveredSeq).messages).toEqual([]);
      v2.sendMessage({
        principalId: "desktop", conversationId: "thr_switch", clientCommandId: "waiting", text: "Still waiting",
      });
      const seqAfterCodex = v2.latestStreamSeq("thr_switch");

      // 4. Switch Codex -> Claude (ping-pong back) -> should restore Claude session with DELTA strategy!
      const switchedBackClaude = store.switchThreadHarness({
        threadId: "thr_switch",
        target: buildContextHandoffEndpoint({ coreKind: "claude" }),
        runtimeConfig: { sessionMode: "agent" },
        currentCwd: cwd,
        currentStreamSeq: seqAfterCodex,
      });
      expect(switchedBackClaude.coreKind).toBe("claude");
      expect(switchedBackClaude.pendingContextHandoff?.strategy).toBe("delta");
      expect(switchedBackClaude.pendingContextHandoff?.from.coreKind).toBe("codex");
      expect(store.getSdkSession("thr_switch")?.sessionId).toBe("claude_sess_1");

      // Leading slash command defers inline handoff
      const deferred = await service.prepareForTurn({
        thread: switchedBackClaude,
        cwd,
        prompt: "/compact",
        inlineOnly: true,
      });
      expect(deferred.kind).toBe("deferred");

      // Normal message prepares delta handoff covering only seq > seqAfterClaude
      const deltaPrep = await service.prepareForTurn({
        thread: switchedBackClaude,
        cwd,
        prompt: "Review what Codex did",
        inlineOnly: true,
      });
      expect(deltaPrep.kind).toBe("ready");
      if (deltaPrep.kind === "ready") {
        expect(deltaPrep.prepared.built.selectedItems.map(item => item.text)).toEqual([
          "Codex work message", "Only after delivery",
        ]);
        expect(deltaPrep.prepared.built.strategy).toBe("delta");
        expect(deltaPrep.prepared.built.inlineText).toContain("Codex work message");
        expect(deltaPrep.prepared.built.inlineText).not.toContain("Initial task");
      }
    } finally {
      db.close();
    }
  });

  test("isolates Antigravity bindings by accountId and loginGeneration and performs full/delta takeover across account switches", async () => {
    const keyA = resolveHarnessBindingKey({
      coreKind: "acp",
      acpAgentId: "antigravity",
      accountId: "acc_1",
      loginGeneration: "gen_1",
    });
    const keyB = resolveHarnessBindingKey({
      coreKind: "acp",
      acpAgentId: "antigravity",
      accountId: "acc_2",
      loginGeneration: "gen_1",
    });
    expect(keyA).not.toBe(keyB);

    const { db, store } = makeStore();
    const imageDir = mkdtempSync("/tmp/mori-handoff-images-");
    try {
      const imageStore = new PromptImageFileStore(imageDir);
      const original = await imageStore.persistImageBytes(Buffer.from("original"), "image/png");
      const now = new Date().toISOString();
      const cwd = "/tmp/mori-agy-handoff";
      store.saveThread({
        id: "thr_agy_switch",
        title: "Agy switch",
        prompt: "Task on Account A",
        workspacePath: cwd,
        status: "idle",
        createdAt: now,
        updatedAt: now,
        coreKind: "acp",
        acpAgentId: "antigravity",
        coreLockedAt: now,
        message: "",
        runtimeConfig: {
          sessionMode: "agent",
          antigravityAccountId: "acc_1",
          antigravityLoginGeneration: "gen_1",
        },
      });
      store.saveThreadCoreSession({
        threadId: "thr_agy_switch",
        coreKind: "acp",
        externalSessionId: "agy_sess_a",
        cwd,
      });
      const v2 = store.conversationV2();
      const previous = v2.sendMessage({
        principalId: "desktop",
        conversationId: "thr_agy_switch",
        clientCommandId: "agy_cmd_1",
        text: "",
        attachments: [
          { ...original, data: "preview-only" },
          { mediaType: "image/png", contentRef: "sha256:" + "b".repeat(64) },
        ],
      });
      await confirmDelivery(store, "thr_agy_switch", previous.messageId);
      const pendingImage = await imageStore.persistImageBytes(Buffer.from("queued"), "image/png");
      const pending = v2.sendMessage({
        principalId: "desktop", conversationId: "thr_agy_switch", clientCommandId: "agy_pending",
        text: "Waiting for later", attachments: [pendingImage],
      });
      const seqA = v2.latestStreamSeq("thr_agy_switch");
      // Simulate Account A finishing a turn without accountLabel cached on last_executed_binding
      store.recordThreadLastExecutedBinding(
        "thr_agy_switch",
        buildContextHandoffEndpoint({
          coreKind: "acp",
          acpAgentId: "antigravity",
          accountId: "acc_1",
          loginGeneration: "gen_1",
        }),
        seqA,
      );

      // Switch Antigravity Account A -> Account B
      const switched = store.switchThreadHarness({
        threadId: "thr_agy_switch",
        target: buildContextHandoffEndpoint({
          coreKind: "acp",
          acpAgentId: "antigravity",
          accountId: "acc_2",
          accountLabel: "Work Gmail",
          loginGeneration: "gen_1",
        }),
        runtimeConfig: {
          sessionMode: "agent",
          antigravityAccountId: "acc_2",
          antigravityLoginGeneration: "gen_1",
        },
        currentCwd: cwd,
        currentStreamSeq: seqA,
        outgoingAccountLabel: "Personal Gmail",
      });

      expect(switched.coreKind).toBe("acp");
      expect(switched.acpAgentId).toBe("antigravity");
      expect(switched.runtimeConfig?.antigravityAccountId).toBe("acc_2");
      expect(switched.pendingContextHandoff?.strategy).toBe("full");
      expect(switched.pendingContextHandoff?.from.accountLabel).toBe("Personal Gmail");
      expect(switched.pendingContextHandoff?.to.accountLabel).toBe("Work Gmail");
      expect(store.getThreadCoreSession("thr_agy_switch")).toBeUndefined();
      expect(store.getThreadHarnessBinding("thr_agy_switch", keyA)?.externalSessionId).toBe("agy_sess_a");

      // Live skeleton feed shows pending takeover before markDelivered, then updates in-place via sync effects.
      const request = { conversationId: "thr_agy_switch", skeleton: true };
      const beforeSkeleton = v2.feedWindow(request);
      const mountedState = {
        ...installConversationV2Bootstrap(beforeSkeleton),
        feedWindow: { mode: "latest" as const, request, skeleton: true, toolPages: beforeSkeleton.toolPages },
      };
      const pendingHtml = renderToStaticMarkup(
        createElement(ActivityLogView, {
          conversationV2: mountedState,
          pendingContextHandoff: switched.pendingContextHandoff,
        }),
      );
      expect(pendingHtml).toContain("上下文将由");
      expect(pendingHtml.replace(/<[^>]+>/g, "")).toContain("Personal Gmail的上下文将由Work Gmail接管");

      const service = new ThreadContextHandoffService({
        conversationStore: store,
        imageStore,
        resolveCurrentRunAttemptId: () => undefined,
        scheduleProjectionUpdated: () => {},
      });
      const accepted = v2.sendMessage({
        principalId: "desktop",
        conversationId: "thr_agy_switch",
        clientCommandId: "agy_cmd_2",
        text: "Continue on Account B",
        attachments: [{ mediaType: "image/png", contentRef: "sha256:" + "d".repeat(64) }],
      });
      const prep = await service.prepareForTurn({
        thread: switched,
        cwd,
        prompt: "Continue on Account B",
        excludeMessageIds: [accepted.messageId],
        inlineOnly: true,
      });
      expect(prep.kind).toBe("ready");
      if (prep.kind === "ready") {
        expect(prep.prepared.inlinePrompt("continue")).toContain(original.path);
        expect(prep.prepared.built.inlineText).toContain(previous.messageId);
        expect(JSON.stringify(prep.prepared.built)).not.toContain(pending.messageId);
        expect(JSON.stringify(prep.prepared.built)).not.toContain(pendingImage.path);
        expect(v2.getMessage("thr_agy_switch", pending.messageId)?.status).toBe("queued");
        expect(JSON.stringify(prep.prepared.built.codexInjectItems)).toContain(original.path);
        expect(prep.prepared.built.inlineText).toContain("image 2 original unavailable");
        expect(prep.prepared.built.inlineText).not.toContain(accepted.messageId);
        expect(JSON.stringify(prep.prepared.built)).not.toContain("preview-only");
        prep.prepared.markDelivered({ mode: "inline_prompt" });
      }
      const synced = v2.sync("thr_agy_switch", mountedState.storeEpoch, mountedState.appliedSeq);
      const liveState = applyConversationV2Effects(mountedState, synced.effects);
      const liveHtml = renderToStaticMarkup(
        createElement(ActivityLogView, {
          conversationV2: liveState,
          pendingContextHandoff: store.getThread("thr_agy_switch")?.pendingContextHandoff,
        }),
      );
      expect(liveHtml.match(/上下文已由/g)).toHaveLength(1);
      expect(liveHtml.replace(/<[^>]+>/g, "")).toContain("Personal Gmail的上下文已由Work Gmail接管");
      expect(liveHtml).not.toContain("上下文将由");
      expect(liveHtml).not.toContain('<button type="button" class="context-handoff-pill"');
      expect(liveHtml).not.toContain("mori_context");
    } finally {
      rmSync(imageDir, { recursive: true, force: true });
      db.close();
    }
  });

  test("decideAcpResume allows fresh start only when allowFreshForHandoff is explicitly true", () => {
    expect(
      decideAcpResume({
        continuation: true,
        externalSessionId: undefined,
        hasPriorAgentOutput: true,
        allowFreshForHandoff: false,
      }),
    ).toEqual({ kind: "cannot_resume" });

    expect(
      decideAcpResume({
        continuation: true,
        externalSessionId: undefined,
        hasPriorAgentOutput: true,
        allowFreshForHandoff: true,
      }),
    ).toEqual({ kind: "fresh" });
  });

  test("quota pool policy allows switching harness and Antigravity accounts on idle existing threads", () => {
    const idleAntigravityThread = {
      id: "thr_agy",
      title: "Agy",
      prompt: "hi",
      workspacePath: "/tmp/ws",
      status: "idle" as const,
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
      message: "",
      coreKind: "acp" as const,
      acpAgentId: "antigravity" as const,
      runtimeConfig: { sessionMode: "agent" as const, antigravityAccountId: "agy_1" },
    };
    const policy = resolveQuotaPoolSwitchPolicy({
      activeThread: idleAntigravityThread,
      composerCoreKind: "acp",
      composerAntigravity: true,
      composerAntigravityAccountId: "agy_1",
      composerRuntimeConfig: idleAntigravityThread.runtimeConfig,
      canEditComposerConfig: true,
      canEditComposerModel: true,
      isStarting: false,
      isSavingSettings: false,
      coreAvailability: {
        claude: { available: true },
        codex: { available: true },
        pi: { available: true },
        grok: { available: true },
        antigravity: { available: true },
      },
    });
    expect(policy.canSwitchHarness).toBe(true);
    expect(policy.blockedByTab.antigravity).toBeUndefined();
    expect(policy.blockedByTab.codex).toBeUndefined();
    expect(policy.blockedByTab.grok).toBeUndefined();
  });

  test("prepareForTurn excludes current turn V2 message via excludeMessageIds and cleans up on failure", async () => {
    const { db, store } = makeStore();
    try {
      const now = new Date().toISOString();
      const cwd = "/tmp/mori-handoff-exclude-msg";
      store.saveThread({
        id: "thr_failed_agy",
        title: "Failed Agy -> Claude",
        prompt: "Initial bug report",
        workspacePath: cwd,
        status: "failed",
        createdAt: now,
        updatedAt: now,
        coreKind: "acp",
        acpAgentId: "antigravity",
        coreLockedAt: now,
        message: "Individual quota reached.",
        runtimeConfig: {
          sessionMode: "agent",
          antigravityAccountId: "agy_quota_hit",
          antigravityLoginGeneration: "gen_1",
        },
      });
      const v2 = store.conversationV2();
      const previous = v2.sendMessage({
        principalId: "desktop",
        conversationId: "thr_failed_agy",
        clientCommandId: "cmd_old_1",
        text: "页面内点击图片会触发下载",
      });
      await confirmDelivery(store, "thr_failed_agy", previous.messageId);
      const seqBeforeSwitch = v2.latestStreamSeq("thr_failed_agy");

      const switched = store.switchThreadHarness({
        threadId: "thr_failed_agy",
        target: buildContextHandoffEndpoint({ coreKind: "claude" }),
        runtimeConfig: { sessionMode: "agent" },
        currentCwd: cwd,
        currentStreamSeq: seqBeforeSwitch,
        outgoingAccountLabel: "11-31-pro",
      });
      expect(switched.coreKind).toBe("claude");
      expect(switched.status).toBe("failed");
      expect(switched.pendingContextHandoff?.from.accountLabel).toBe("11-31-pro");

      // Simulate V2 message.accepted written right before prepareForTurn
      const accepted = v2.sendMessage({
        principalId: "desktop",
        conversationId: "thr_failed_agy",
        clientCommandId: "cmd_new_2",
        text: "看下修复了没",
      });
      const seqAfterAccept = v2.latestStreamSeq("thr_failed_agy");
      expect(seqAfterAccept).toBeGreaterThan(seqBeforeSwitch);

      const service = new ThreadContextHandoffService({
        conversationStore: store,
        resolveCurrentRunAttemptId: () => undefined,
        scheduleProjectionUpdated: () => {},
      });

      const prep = await service.prepareForTurn({
        thread: switched,
        cwd,
        prompt: "看下修复了没",
        excludeMessageIds: [accepted.messageId],
        inlineOnly: true,
      });
      expect(prep.kind).toBe("ready");
      if (prep.kind !== "ready") return;

      // Current accepted message must NOT be duplicated in historical context or coveredSeqTo.
      expect(prep.prepared.built.selectedItems.some((item) => item.text.includes("看下修复了没"))).toBe(false);
      expect(prep.prepared.built.selectedItems.some((item) => item.text.includes("页面内点击图片会触发下载"))).toBe(true);
      expect(prep.prepared.built.coveredSeqTo).toBeLessThanOrEqual(seqBeforeSwitch);

      // If dispatch fails before runtime starts, markFailed settles the handoff record and keeps pendingContextHandoff intact.
      prep.prepared.markFailed({ error: new Error("Simulated preflight failure") });
      expect(service.getArmedHandoff("thr_failed_agy")).toBeUndefined();
      const afterFail = store.getThread("thr_failed_agy");
      expect(afterFail?.pendingContextHandoff).toBeDefined();
      const latestRecord = store.listContextHandoffs("thr_failed_agy").at(-1);
      expect(latestRecord?.deliveryStatus).toBe("failed");
      expect(latestRecord?.errorMessage).toContain("Simulated preflight failure");
      const failedHtml = renderToStaticMarkup(
        createElement(ActivityLogView, {
          conversationV2: installConversationV2Bootstrap(v2.bootstrap("thr_failed_agy")),
        }),
      );
      expect(failedHtml).toContain("Simulated preflight failure");
      expect(failedHtml).not.toContain("mori_context");
    } finally {
      db.close();
    }
  });

  test("Codex Login <-> Codex API switches produce separate bindings and authMode endpoints", () => {
    const loginConfig = {
      sessionMode: "agent" as const,
      orchestrationSelection: {
        mainModel: { providerId: "openai", modelId: "gpt-5.4", accountId: "acct_1" },
        mainPrompt: { mode: "builtin" as const },
        subagents: { mode: "none" as const },
      },
    };
    const apiConfig = {
      sessionMode: "agent" as const,
      orchestrationSelection: {
        mainModel: { providerId: "provider_custom", modelId: "gpt-5.4" },
        mainPrompt: { mode: "builtin" as const },
        subagents: { mode: "none" as const },
      },
    };
    const apiConfigB = {
      sessionMode: "agent" as const,
      orchestrationSelection: {
        mainModel: { providerId: "provider_custom_b", modelId: "gpt-5.4" },
        mainPrompt: { mode: "builtin" as const },
        subagents: { mode: "none" as const },
      },
    };
    const loginEndpoint = buildContextHandoffEndpoint({ coreKind: "codex", runtimeConfig: loginConfig });
    const apiEndpoint = buildContextHandoffEndpoint({ coreKind: "codex", runtimeConfig: apiConfig });
    const apiEndpointB = buildContextHandoffEndpoint({ coreKind: "codex", runtimeConfig: apiConfigB });
    expect(loginEndpoint.bindingKey).toBe("codex:login");
    expect(loginEndpoint.codexAuthMode).toBe("login");
    expect(apiEndpoint.bindingKey).toBe("codex:api:provider_custom");
    expect(apiEndpoint.codexAuthMode).toBe("api");
    expect(apiEndpoint.codexProviderId).toBe("provider_custom");
    expect(apiEndpointB.bindingKey).toBe("codex:api:provider_custom_b");
    expect(apiEndpointB.codexAuthMode).toBe("api");
    expect(apiEndpointB.codexProviderId).toBe("provider_custom_b");

    const { db, store } = makeStore();
    try {
      const now = new Date().toISOString();
      const cwd = "/tmp/mori-codex-auth-switch";
      store.saveThread({
        id: "thr_codex_auth",
        title: "Codex auth switch",
        prompt: "Initial prompt",
        workspacePath: cwd,
        status: "idle",
        createdAt: now,
        updatedAt: now,
        coreKind: "codex",
        coreLockedAt: now,
        message: "",
        runtimeConfig: loginConfig,
      });
      store.saveThreadCoreSession({
        threadId: "thr_codex_auth",
        coreKind: "codex",
        externalSessionId: "codex_login_sess",
        cwd,
      });

      const toApi = store.switchThreadHarness({
        threadId: "thr_codex_auth",
        target: apiEndpoint,
        runtimeConfig: apiConfig,
        currentCwd: cwd,
        currentStreamSeq: 5,
      });
      expect(toApi.pendingContextHandoff?.from.codexAuthMode).toBe("login");
      expect(toApi.pendingContextHandoff?.to.codexAuthMode).toBe("api");
      expect(store.getThreadCoreSession("thr_codex_auth")).toBeUndefined();
      expect(store.getThreadHarnessBinding("thr_codex_auth", "codex:login")?.externalSessionId).toBe("codex_login_sess");

      // Switching back to Codex Login before sending cancels pending handoff and restores the login session
      const backToLogin = store.switchThreadHarness({
        threadId: "thr_codex_auth",
        target: loginEndpoint,
        runtimeConfig: loginConfig,
        currentCwd: cwd,
        currentStreamSeq: 5,
      });
      expect(backToLogin.pendingContextHandoff).toBeUndefined();
      expect(store.getThreadCoreSession("thr_codex_auth")?.externalSessionId).toBe("codex_login_sess");

      // Switching between two distinct custom Codex API providers also isolates native sessions
      store.switchThreadHarness({
        threadId: "thr_codex_auth",
        target: apiEndpoint,
        runtimeConfig: apiConfig,
        currentCwd: cwd,
        currentStreamSeq: 6,
      });
      store.saveThreadCoreSession({
        threadId: "thr_codex_auth",
        coreKind: "codex",
        externalSessionId: "codex_api_a_sess",
        cwd,
      });
      store.recordThreadLastExecutedBinding("thr_codex_auth", apiEndpoint, 8);
      const toApiB = store.switchThreadHarness({
        threadId: "thr_codex_auth",
        target: apiEndpointB,
        runtimeConfig: apiConfigB,
        currentCwd: cwd,
        currentStreamSeq: 8,
      });
      expect(toApiB.pendingContextHandoff?.from.bindingKey).toBe("codex:api:provider_custom");
      expect(toApiB.pendingContextHandoff?.to.bindingKey).toBe("codex:api:provider_custom_b");
      expect(toApiB.pendingContextHandoff?.strategy).toBe("full");
      expect(store.getThreadCoreSession("thr_codex_auth")).toBeUndefined();
      expect(store.getThreadHarnessBinding("thr_codex_auth", "codex:api:provider_custom")?.externalSessionId).toBe(
        "codex_api_a_sess",
      );
    } finally {
      db.close();
    }
  });

  test("Feed turn sections keep a single handoff capsule anchored before the new turn and replace pending in-place", () => {
    const fromEndpoint = buildContextHandoffEndpoint({
      coreKind: "acp",
      acpAgentId: "antigravity",
      accountId: "agy_1",
      accountLabel: "11-31-pro",
    });
    const toEndpoint = buildContextHandoffEndpoint({ coreKind: "claude" });
    const pendingHandoff = {
      from: fromEndpoint,
      to: toEndpoint,
      strategy: "full" as const,
      switchedAt: "2026-12-11T10:26:00.000Z",
      anchorSeq: 10,
    };

    const oldUserEntry: ThreadRunProjectionMainFeedEntry = {
      kind: "timeline",
      key: "msg-old",
      sequence: 8,
      at: "2026-12-11T10:20:00.000Z",
      item: {
        id: "conversation-v2:msg-old",
        eventType: "message.final",
        scope: "main",
        role: "user",
        text: "Old question",
        at: "2026-12-11T10:20:00.000Z",
        sequence: 8,
        metadata: {
          liveType: "thread.user_prompt",
          conversationV2MessageId: "m_old",
          conversationV2Status: "completed",
        },
      },
    };
    const failedUserEntry: ThreadRunProjectionMainFeedEntry = {
      kind: "timeline",
      key: "msg-failed",
      sequence: 11,
      at: "2026-12-11T10:25:00.000Z",
      item: {
        id: "conversation-v2:msg-failed",
        eventType: "message.final",
        scope: "main",
        role: "user",
        text: "Undelivered prompt",
        at: "2026-12-11T10:25:00.000Z",
        sequence: 11,
        metadata: {
          liveType: "thread.user_prompt",
          conversationV2MessageId: "m_failed",
          conversationV2Status: "failed",
        },
      },
    };
    const newUserEntry: ThreadRunProjectionMainFeedEntry = {
      kind: "timeline",
      key: "msg-new",
      sequence: 12,
      at: "2026-12-11T10:27:00.000Z",
      item: {
        id: "conversation-v2:msg-new",
        eventType: "message.final",
        scope: "main",
        role: "user",
        text: "Follow up on new harness",
        at: "2026-12-11T10:27:00.000Z",
        sequence: 12,
        metadata: {
          liveType: "thread.user_prompt",
          conversationV2MessageId: "m_new",
          conversationV2Status: "completed",
        },
      },
    };
    const newAttempt = {
      attemptId: "att_new",
      phase: "initial" as const,
      retryIndex: 0,
      status: "running" as const,
      startedAt: "2026-12-11T10:27:00.500Z",
      openingPromptMessageId: "m_new",
    };

    // 1. Before sending: single pending capsule sits at the tail of the Feed (even after a failed prompt).
    const beforeSend = buildThreadRunTurnFeedSections(
      [oldUserEntry, failedUserEntry],
      { attempts: [], timeline: [oldUserEntry.item, failedUserEntry.item] },
      pendingHandoff,
    );
    expect(beforeSend.map((s) => (s.kind === "entry" ? s.entry.key : s.kind))).toEqual([
      "msg-old",
      "msg-failed",
      "pending-handoff",
    ]);

    // 2. Right after sending (before markDelivered): pending capsule stays ABOVE new user prompt & running turn.
    const midDispatch = buildThreadRunTurnFeedSections(
      [oldUserEntry, failedUserEntry, newUserEntry],
      { attempts: [newAttempt], timeline: [oldUserEntry.item, failedUserEntry.item, newUserEntry.item] },
      pendingHandoff,
    );
    expect(midDispatch.map((s) => (s.kind === "entry" ? s.entry.key : s.kind))).toEqual([
      "msg-old",
      "msg-failed",
      "pending-handoff",
      "msg-new",
      "turn",
    ]);

    // 3. After markDelivered (even if handoff.completed has a later timestamp & sequence AND pendingHandoff hasn't cleared yet):
    //    only ONE capsule renders (completed replaces pending in-place), strictly BEFORE new user prompt & running turn!
    const completedHandoffEntry: ThreadRunProjectionMainFeedEntry = {
      kind: "timeline",
      key: "handoff-done",
      sequence: 15,
      at: "2026-12-11T10:27:02.000Z",
      item: {
        id: "conversation-v2:detail:handoff-done",
        eventType: "context.handoff.completed",
        scope: "main",
        role: "system",
        text: "Antigravity 的上下文已由 Claude Code 接管",
        at: "2026-12-11T10:27:02.000Z",
        sequence: 15,
        metadata: {
          handoff: {
            handoffId: "ch_1",
            from: fromEndpoint,
            to: toEndpoint,
            strategy: "full",
            deliveryMode: "inline_prompt",
            selectedCount: 10,
            omittedCount: 0,
            estimatedTokens: 1200,
            coveredSeqFrom: 1,
            coveredSeqTo: 10,
            observedAt: "2026-12-11T10:27:02.000Z",
          },
        },
      },
    };
    const afterDelivered = buildThreadRunTurnFeedSections(
      [oldUserEntry, failedUserEntry, newUserEntry, completedHandoffEntry],
      {
        attempts: [newAttempt],
        timeline: [oldUserEntry.item, failedUserEntry.item, newUserEntry.item, completedHandoffEntry.item],
      },
      pendingHandoff,
    );
    expect(afterDelivered.some((s) => s.kind === "pending-handoff")).toBe(false);
    expect(
      afterDelivered.map((s) => (s.kind === "entry" ? s.entry.key : s.kind)),
    ).toEqual(["msg-old", "msg-failed", "handoff-done", "msg-new", "turn"]);
  });

  test("isolates Grok (acp:grok) binding keys per accountId so account switches trigger context handoff", () => {
    const endpointA = buildContextHandoffEndpoint({
      coreKind: "acp",
      acpAgentId: "grok",
      runtimeConfig: { grokAccountId: "grok:key:acctA" },
      accountLabel: "Account A",
    });
    const endpointB = buildContextHandoffEndpoint({
      coreKind: "acp",
      acpAgentId: "grok",
      runtimeConfig: { grokAccountId: "grok-oauth-acctB" },
      accountLabel: "Account B",
    });
    expect(endpointA.bindingKey).toBe("acp:grok:grok:key:acctA");
    expect(endpointA.accountId).toBe("grok:key:acctA");
    expect(endpointB.bindingKey).toBe("acp:grok:grok-oauth-acctB");
    expect(endpointB.accountId).toBe("grok-oauth-acctB");
    expect(endpointA.bindingKey).not.toBe(endpointB.bindingKey);
    expect(
      resolveHarnessBindingKey({
        coreKind: "acp",
        acpAgentId: "grok",
        runtimeConfig: { grokAccountId: "grok:key:acctA" },
      }),
    ).toBe("acp:grok:grok:key:acctA");
  });

  test("renders Harness names without account labels for cross-Harness handoffs and keeps account labels for same-Harness switches", () => {
    const grokA = buildContextHandoffEndpoint({
      coreKind: "acp",
      acpAgentId: "grok",
      accountId: "grok:acctA",
      accountLabel: "CarlyBlack1394@outlook.com",
    });
    const grokB = buildContextHandoffEndpoint({
      coreKind: "acp",
      acpAgentId: "grok",
      accountId: "grok:acctB",
      accountLabel: "SecondGrok@outlook.com",
    });
    const grokNoLabelA = buildContextHandoffEndpoint({
      coreKind: "acp",
      acpAgentId: "grok",
      accountId: "grok:acctA",
    });
    const grokNoLabelB = buildContextHandoffEndpoint({
      coreKind: "acp",
      acpAgentId: "grok",
      accountId: "grok:acctB",
    });
    const codexLogin = buildContextHandoffEndpoint({
      coreKind: "codex",
      codexAuthMode: "login",
    });
    const codexApi = buildContextHandoffEndpoint({
      coreKind: "codex",
      codexAuthMode: "api",
      codexProviderId: "openrouter",
      accountLabel: "OpenRouter",
    });
    const agyNoLabel = buildContextHandoffEndpoint({
      coreKind: "acp",
      acpAgentId: "antigravity",
      accountId: "agy_1",
    });
    const claude = buildContextHandoffEndpoint({ coreKind: "claude" });

    expect(isSameHandoffHarness(grokA, codexLogin)).toBe(false);
    expect(isSameHandoffHarness(grokA, agyNoLabel)).toBe(false);
    expect(isSameHandoffHarness(grokA, grokB)).toBe(true);
    expect(isSameHandoffHarness(codexLogin, codexApi)).toBe(true);

    const { db, store } = makeStore();
    try {
      const now = "2026-12-16T02:00:00.000Z";
      store.saveThread({
        id: "thr_handoff_labels",
        title: "Handoff labels",
        prompt: "hi",
        workspacePath: "/tmp/ws",
        status: "idle",
        createdAt: now,
        updatedAt: now,
        coreKind: "acp",
        acpAgentId: "grok",
        message: "",
      });
      const v2 = store.conversationV2();
      v2.sendMessage({
        principalId: "desktop",
        conversationId: "thr_handoff_labels",
        clientCommandId: "cmd_label_1",
        text: "hello",
      });
      const baseState = installConversationV2Bootstrap(v2.bootstrap("thr_handoff_labels"));

      const renderPending = (from: typeof grokA, to: typeof grokA) =>
        renderToStaticMarkup(
          createElement(ActivityLogView, {
            conversationV2: baseState,
            pendingContextHandoff: {
              from,
              to,
              strategy: "full",
              switchedAt: now,
            },
          }),
        ).replace(/<[^>]+>/g, "");

      // Cross-Harness: show Harness names only, never account emails or auth mode labels.
      expect(renderPending(grokA, codexLogin)).toContain("Grok的上下文将由Codex接管");
      expect(renderPending(grokA, codexLogin)).not.toContain("CarlyBlack1394@outlook.com");
      expect(renderPending(grokA, codexLogin)).not.toContain("ChatGPT");
      expect(renderPending(grokA, codexApi)).toContain("Grok的上下文将由Codex接管");
      expect(renderPending(grokA, codexApi)).not.toContain("OpenRouter");
      expect(renderPending(grokA, agyNoLabel)).toContain("Grok的上下文将由Antigravity接管");
      expect(renderPending(agyNoLabel, claude)).toContain("Antigravity的上下文将由Claude Code接管");
      expect(renderPending(agyNoLabel, claude)).not.toContain("原账号");

      // Same-Harness: show account / auth-mode / provider labels.
      expect(renderPending(grokA, grokB)).toContain("CarlyBlack1394@outlook.com的上下文将由SecondGrok@outlook.com接管");
      expect(renderPending(grokNoLabelA, grokNoLabelB)).toContain("原账号的上下文将由新账号接管");
      expect(renderPending(codexLogin, codexApi)).toContain("ChatGPT的上下文将由OpenRouter接管");

      // Main-process persisted message formatting matches cross- vs same-Harness rule.
      expect(formatContextHandoffMessage({ stage: "completed", from: grokA, to: codexLogin })).toBe(
        "Grok 的上下文已由 Codex 接管",
      );
      expect(formatContextHandoffMessage({ stage: "completed", from: grokA, to: grokB })).toBe(
        "Grok (CarlyBlack1394@outlook.com) 的上下文已由 Grok (SecondGrok@outlook.com) 接管",
      );
      expect(formatContextHandoffMessage({ stage: "completed", from: codexLogin, to: codexApi })).toBe(
        "Codex (ChatGPT) 的上下文已由 Codex (OpenRouter) 接管",
      );
    } finally {
      db.close();
    }
  });

  test("hydrates missing account labels during handoff preparation, turn completion, and multi-hop switches", async () => {
    const { db, store } = makeStore();
    try {
      const now = "2026-12-23T02:35:00.000Z";
      const labels: Record<string, string> = {
        agy_a: "11-30-pro",
        agy_b: "tanglingshan290@gmail.com",
      };
      store.saveThread({
        id: "thr_hydrate_labels",
        title: "Hydrate labels",
        prompt: "hi",
        workspacePath: "/tmp/ws",
        status: "idle",
        createdAt: now,
        updatedAt: now,
        coreKind: "acp",
        acpAgentId: "antigravity",
        runtimeConfig: {
          antigravityAccountId: "agy_a",
          antigravityLoginGeneration: "gen-a",
        },
        message: "",
      });
      const v2 = store.conversationV2();
      const first = v2.sendMessage({
        principalId: "desktop",
        conversationId: "thr_hydrate_labels",
        clientCommandId: "cmd_h1",
        text: "first turn",
      });
      await confirmDelivery(store, "thr_hydrate_labels", first.messageId);

      const service = new ThreadContextHandoffService({
        conversationStore: store,
        resolveCurrentRunAttemptId: () => undefined,
        scheduleProjectionUpdated: () => {},
        resolveEndpointAccountLabel: async (endpoint) =>
          endpoint.accountId ? labels[endpoint.accountId] : undefined,
        resolveEndpointAccountLabelSync: (endpoint) =>
          endpoint.accountId ? labels[endpoint.accountId] : undefined,
      });

      // 1. Completing a turn automatically records the resolved account label.
      service.recordCompletedTurnBinding(store.getThread("thr_hydrate_labels")!);
      expect(store.getThreadLastExecutedBinding("thr_hydrate_labels")).toMatchObject({
        coreKind: "acp",
        acpAgentId: "antigravity",
        accountId: "agy_a",
        accountLabel: "11-30-pro",
      });

      // 2. Legacy pending handoff missing labels on both endpoints is hydrated on display and on prepareForTurn.
      const legacyFrom = buildContextHandoffEndpoint({
        coreKind: "acp",
        acpAgentId: "antigravity",
        accountId: "agy_a",
        loginGeneration: "gen-a",
      });
      const legacyTo = buildContextHandoffEndpoint({
        coreKind: "acp",
        acpAgentId: "antigravity",
        accountId: "agy_b",
        loginGeneration: "gen-b",
      });
      store.recordThreadLastExecutedBinding("thr_hydrate_labels", legacyFrom, 1);
      store.switchThreadHarness({
        threadId: "thr_hydrate_labels",
        target: legacyTo,
        currentCwd: "/tmp/ws",
        currentStreamSeq: 1,
      });
      const rawPending = store.getThread("thr_hydrate_labels")!.pendingContextHandoff!;
      expect(rawPending.from.accountLabel).toBeUndefined();
      expect(rawPending.to.accountLabel).toBeUndefined();

      const hydratedPending = await service.hydratePendingHandoff(rawPending);
      expect(hydratedPending.from.accountLabel).toBe("11-30-pro");
      expect(hydratedPending.to.accountLabel).toBe("tanglingshan290@gmail.com");

      const prep = await service.prepareForTurn({
        thread: store.getThread("thr_hydrate_labels")!,
        cwd: "/tmp/ws",
        prompt: "next turn",
      });
      expect(prep.kind).toBe("ready");
      if (prep.kind !== "ready") throw new Error("expected ready");
      expect(prep.prepared.pending.from.accountLabel).toBe("11-30-pro");
      expect(prep.prepared.pending.to.accountLabel).toBe("tanglingshan290@gmail.com");
      expect(prep.prepared.built.inlineText).toContain(
        "From: Antigravity (11-30-pro) -> To: Antigravity (tanglingshan290@gmail.com)",
      );
      prep.prepared.markDelivered({ mode: "inline_prompt" });
      expect(store.getThreadLastExecutedBinding("thr_hydrate_labels")?.accountLabel).toBe(
        "tanglingshan290@gmail.com",
      );

      // 3. Multi-hop switch with explicit lastExecutedAccountLabel backfills lastExecuted without cross-binding mismatch.
      store.recordThreadLastExecutedBinding("thr_hydrate_labels", legacyFrom, 2);
      store.switchThreadHarness({
        threadId: "thr_hydrate_labels",
        target: buildContextHandoffEndpoint({ coreKind: "codex", codexAuthMode: "login" }),
        currentCwd: "/tmp/ws",
        currentStreamSeq: 2,
      });
      const afterSecondHop = store.switchThreadHarness({
        threadId: "thr_hydrate_labels",
        target: { ...legacyTo, accountLabel: "tanglingshan290@gmail.com" },
        currentCwd: "/tmp/ws",
        currentStreamSeq: 2,
        lastExecutedAccountLabel: "11-30-pro",
      });
      expect(afterSecondHop.pendingContextHandoff?.from.accountLabel).toBe("11-30-pro");
      expect(afterSecondHop.pendingContextHandoff?.to.accountLabel).toBe("tanglingshan290@gmail.com");
    } finally {
      db.close();
    }
  });
});
