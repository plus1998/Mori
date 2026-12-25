import { expect, jest, mock, test } from "bun:test";
import type { AcpAgentDriver, AcpElicitationOutcome, AcpElicitationRequest } from "@eco/runtime";
import type { WorktreePlan } from "@eco/workspace";
import { buildEcoAgentBrowserPromptAppend } from "../src/shared/browser";
import { buildEcoMcpHubDirectoryPrompt } from "../src/shared/mcp-hub-tool-usage";
import {
  ACP_MAX_ATTEMPTS,
  acpThreadHasInFlightTurn,
  type AcpRuntimeOrchestrationDeps,
  type AcpThreadStartRunInput,
  MAX_ACP_AUTORETRIES,
  resolveAcprAutoRetry,
  startAcpThreadRunWithDriver,
} from "../src/main/acp-runtime-run";
import type { RequestAttemptResult } from "../src/main/request-retry";
import { consumeSdkRunEvents, type SdkRunEventLike } from "../src/main/sdk-run-event-loop";
import { createAcpElicitationHandler } from "../src/main/acp-elicitation-bridge";
import { submitClarification } from "../src/main/clarification-bridge";

const KEEPALIVE_ERROR = "Error: RetriableError: [internal] HTTP/2 keepalive ping timed out after 5000ms";
const AGY_NOT_FOUND = "NOT_FOUND (code 404): Requested entity was not found.";
const AGY_NETWORK_ISSUE = "There was a network issue connecting to the server, please try again.";

/** Unstarted retriable failure result (the keepalive ping timeout case). */
const retriableUnstarted: RequestAttemptResult = {
  ok: false,
  reason: KEEPALIVE_ERROR,
  unstarted: true,
};

test("resolveAcprAutoRetry gates on unstarted retriable failures only", () => {
  const base = { attempt: 1, maxAttempts: ACP_MAX_ATTEMPTS, aborted: false };
  expect(resolveAcprAutoRetry({ ...base, result: retriableUnstarted })).toBe(true);
  expect(
    resolveAcprAutoRetry({
      ...base,
      attempt: ACP_MAX_ATTEMPTS,
      result: retriableUnstarted,
    }),
  ).toBe(false);
  expect(resolveAcprAutoRetry({ ...base, aborted: true, result: retriableUnstarted })).toBe(false);
  expect(resolveAcprAutoRetry({ ...base, result: { ok: true } })).toBe(false);
  expect(
    resolveAcprAutoRetry({
      ...base,
      result: { ok: false, reason: "cancelled by user", aborted: true, unstarted: true },
    }),
  ).toBe(false);
  expect(
    resolveAcprAutoRetry({
      ...base,
      result: { ok: false, reason: KEEPALIVE_ERROR, incomplete: true, unstarted: true },
    }),
  ).toBe(false);
  expect(
    resolveAcprAutoRetry({
      ...base,
      result: { ok: false, reason: KEEPALIVE_ERROR },
    }),
  ).toBe(false);
  expect(
    resolveAcprAutoRetry({
      ...base,
      result: { ok: false, reason: "Grok ACP session/new failed: boom", unstarted: true },
    }),
  ).toBe(false);
  expect(
    resolveAcprAutoRetry({
      ...base,
      result: {
        ok: false,
        reason: "Error: RetriableError: [resource_exhausted] Error",
        unstarted: true,
      },
    }),
  ).toBe(true);
});

type FakeTerminalPayload = { status: "completed" } | { status: "failed"; error: string; unstarted?: boolean };

type FakeDriver = {
  run(input: { threadId: string; signal?: AbortSignal }): AsyncGenerator<SdkRunEventLike, void, unknown>;
  runs: number;
  disposed: number;
};

function terminalEvent(
  threadId: string,
  index: number,
  payload: SdkRunEventLike["payload"],
): SdkRunEventLike {
  return {
    id: `${threadId}:acp:fake:${index}`,
    threadId,
    agentId: "main",
    role: "main",
    type: "run.terminal",
    payload,
  };
}

/** Fake ACP driver: replays the given terminals per run; records dispose calls. */
function makeFakeDriver(terminals: FakeTerminalPayload[]): AcpAgentDriver {
  const state = { runs: 0, disposed: 0, prompts: [] as string[], userPromptsForPlan: [] as string[], envs: [] as Array<NodeJS.ProcessEnv | undefined>, proxyEndpoints: [] as Array<string | undefined>, mcpServers: [] as Array<Parameters<AcpAgentDriver["run"]>[0]["mcpServers"]>, systemPromptAppends: [] as Array<string | undefined>, attachments: [] as Array<Parameters<AcpAgentDriver["run"]>[0]["attachments"]> };
  const fake = {
    run(input: Parameters<AcpAgentDriver["run"]>[0]): AsyncGenerator<SdkRunEventLike, void, unknown> {
      const index = state.runs;
      state.runs += 1;
      state.prompts.push(input.prompt);
      state.userPromptsForPlan.push(input.userPromptForPlan ?? "");
      state.envs.push(input.env);
      state.proxyEndpoints.push(input.proxyEndpoint);
      state.mcpServers.push(input.mcpServers);
      state.systemPromptAppends.push(input.systemPromptAppend);
      state.attachments.push(input.attachments);
      const payload: SdkRunEventLike["payload"] = input.signal?.aborted
        ? { status: "cancelled", reason: "cancelled by user" }
        : (terminals[Math.min(index, terminals.length - 1)] ?? { status: "completed" });
      return (async function* () {
        yield terminalEvent(input.threadId, index, payload);
      })();
    },
    cancel(): boolean {
      return true;
    },
    dispose(): boolean {
      state.disposed += 1;
      return true;
    },
    disposeAll(): number {
      return 0;
    },
  };
  // Expose run counters for assertions; the driver API cast is test-only.
  (fake as unknown as { state: typeof state }).state = state;
  return fake as unknown as AcpAgentDriver & { state: typeof state };
}

type Calls = {
  runOnce: number;
  retryIndices: number[];
  notify: { threadId: string; attempt: number; maxAttempts: number; reason: string; delayMs?: number }[];
  markInterrupted: string[];
  discard: { restorePrompt: string; recordedUserActivityLineId?: string } | undefined;
  decision: { kind: string } | undefined;
};

function makeDeps(calls: Calls, driver: AcpAgentDriver): AcpRuntimeOrchestrationDeps {
  return {
    requireThreadCore: () => {},
    resolveSessionMode: () => "agent",
    startActiveRun: () => {},
    resolveThreadWorktree: async (workspace) => ({
      cwd: workspace.path,
      worktreePlan: { workspacePath: workspace.path, worktreePath: workspace.path, branchName: "" } as WorktreePlan,
    }),
    runThreadRequestOnce: async (_threadId, _phase, _signal, run, retryIndex = 0) => {
      calls.runOnce += 1;
      calls.retryIndices.push(retryIndex);
      return run();
    },
    consumeEvents: ({ events, threadId, worktreePath, signal }) =>
      consumeSdkRunEvents({
        events: events as AsyncIterable<SdkRunEventLike>,
        threadId,
        worktreePath,
        signal,
        onUsageRecorded: () => {},
        captureSession: () => {},
        emitActivity: () => {},
      }),
    updateThread: () => {},
    markInterrupted: (_threadId, reason) => {
      calls.markInterrupted.push(reason);
    },
    finalizeCleanup: async () => {},
    captureSession: () => {},
    getThreadCoreSession: () => undefined,
    resolveAcpPrompt: async ({ prompt }) => ({ prompt }),
    hasStoredPendingPlan: () => false,
    releasePlanBridgeKeepPending: () => {},
    applyRunDecision: async (input) => {
      calls.decision = input.decision;
    },
    discardUnstartedTurn: async (input) => {
      calls.discard = {
        restorePrompt: input.restorePrompt,
        ...(input.recordedUserActivityLineId
          ? { recordedUserActivityLineId: input.recordedUserActivityLineId }
          : {}),
      };
    },
    errorMessage: (error) => String(error),
    loadSessionFailedMessage: (detail) => detail,
    cannotResumeWithoutSessionMessage: () => "cannot resume",
    threadHasPriorAgentOutput: () => false,
    notifyAcprAutoRetry: (input) => {
      calls.notify.push(input);
    },
  };
}

function makeInput(overrides: Partial<AcpThreadStartRunInput> = {}): AcpThreadStartRunInput {
  return {
    thread: { id: "t1", coreKind: "acp" } as AcpThreadStartRunInput["thread"],
    workspace: { path: "/tmp/ws" } as AcpThreadStartRunInput["workspace"],
    prompt: "hello",
    ...overrides,
  };
}

test("ACP passes the conversation's Grok key as ENV on initial run and retry", async () => {
  const driver = makeFakeDriver([
    { status: "failed", error: KEEPALIVE_ERROR, unstarted: true },
    { status: "completed" },
  ]);
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  deps.resolveAcpGrokProxy = async (threadId) => {
    expect(threadId).toBe("t1");
    return { env: { CURSOR_API_KEY: "conversation-key" } };
  };
  await startAcpThreadRunWithDriver(makeInput(), deps, driver);
  const state = (driver as unknown as { state: { envs: NodeJS.ProcessEnv[] } }).state;
  expect(state.envs).toEqual([{ CURSOR_API_KEY: "conversation-key" }, { CURSOR_API_KEY: "conversation-key" }]);
});

test("ACP injects the selected account's access token for each conversation", async () => {
  const driver = makeFakeDriver([{ status: "completed" }, { status: "completed" }]);
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  deps.resolveAcpGrokProxy = async (threadId, accountId) => {
    expect(accountId).toBe(`account-${threadId}`);
    // The child env holds Mori's loopback forwarder; the report must carry the account's upstream.
    return {
      env: { CURSOR_AUTH_TOKEN: `access-${accountId}`, HTTPS_PROXY: "http://127.0.0.1:55098" },
      endpoint: "socks5://proxy.example.test:1080",
    };
  };
  for (const id of ["t1", "t2"]) {
    const runtimeConfig = { grokAccountId: `account-${id}`, sessionMode: "agent", subagentEnabled: {}, bashReviewMode: "auto" } as const;
    const thread = { ...makeInput().thread, id, runtimeConfig } as AcpThreadStartRunInput["thread"];
    await startAcpThreadRunWithDriver(makeInput({ thread }), deps, driver);
  }
  const state = (driver as unknown as { state: { envs: NodeJS.ProcessEnv[] } }).state;
  expect(state.envs).toEqual([
    { CURSOR_AUTH_TOKEN: "access-account-t1", HTTPS_PROXY: "http://127.0.0.1:55098" },
    { CURSOR_AUTH_TOKEN: "access-account-t2", HTTPS_PROXY: "http://127.0.0.1:55098" },
  ]);
  const routes = driver as unknown as { state: { proxyEndpoints: (string | undefined)[] } };
  expect(routes.state.proxyEndpoints).toEqual(["socks5://proxy.example.test:1080", "socks5://proxy.example.test:1080"]);
});

test.each(["grok", "antigravity"] as const)("%s ACP keeps MCP guidance out of the user prompt when needed", async (acpAgentId) => {
  const driver = makeFakeDriver([{ status: "completed" }]);
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  const hub = { name: "mori_mcp", type: "http", url: "http://127.0.0.1/mcp", headers: [] } as const;
  deps.resolveAcpMcpResources = async input => {
    expect(input).toEqual({ acpAgentId, threadId: "t1", workspacePath: "/tmp/ws", prompt: "hello" });
    return { mcpServers: [{ ...hub, headers: [] }], promptAppend: "External MCP: database — query records" };
  };
  deps.resolveAcpPrompt = async () => ({ prompt: "resolved user prompt" });
  const input = makeInput();
  await startAcpThreadRunWithDriver({ ...input, thread: { ...input.thread, acpAgentId } }, deps, driver);
  const state = (driver as unknown as { state: { prompts: string[]; userPromptsForPlan: string[]; mcpServers: unknown[]; systemPromptAppends: Array<string | undefined> } }).state;
  expect(state.mcpServers).toEqual([[hub]]);
  expect(state.prompts).toEqual([
    acpAgentId === "grok" ? "External MCP: database — query records\n\nresolved user prompt" : "resolved user prompt",
  ]);
  expect(state.systemPromptAppends).toEqual([
    acpAgentId === "antigravity" ? "External MCP: database — query records" : undefined,
  ]);
  expect(state.userPromptsForPlan).toEqual(["hello"]);
});

test("Grok adds the bundled browser skill only to enabled threads and keeps one Hub protocol", async () => {
  const driver = makeFakeDriver([{ status: "completed" }, { status: "completed" }]);
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  const browserSkillPath = "/Applications/Mori App/plugins/mori/skills/mori-agent-browser/SKILL.md";
  const directory = buildEcoMcpHubDirectoryPrompt([{ server: "database", tools: [{ name: "query" }] }])!;
  deps.resolveAcpMcpResources = async ({ threadId }) => ({
    mcpServers: [],
    promptAppend: directory,
    ...(threadId === "enabled" ? { browserSkillPath } : {}),
  });
  const input = makeInput();
  for (const id of ["enabled", "disabled"]) {
    await startAcpThreadRunWithDriver({ ...input, thread: { ...input.thread, id, acpAgentId: "grok" } }, deps, driver);
  }
  const { state } = driver as unknown as { state: { prompts: string[]; userPromptsForPlan: string[] } };
  const [enabled, disabled] = state.prompts;
  expect(enabled).toContain(directory);
  expect(enabled?.match(/Mori MCP Hub:/g)).toHaveLength(1);
  expect(enabled).toContain("Hub target: `mori_agent_browser`");
  expect(enabled).toContain("Skill `mori-agent-browser`");
  expect(enabled).toContain(JSON.stringify(browserSkillPath));
  expect(enabled?.endsWith("\n\nhello")).toBe(true);
  expect(disabled).toBe(directory + "\n\nhello");
  expect(state.userPromptsForPlan).toEqual(["hello", "hello"]);
});

test("Antigravity keeps its existing browser instructions and native Hub names", async () => {
  const driver = makeFakeDriver([{ status: "completed" }]);
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  const promptAppend = buildEcoAgentBrowserPromptAppend("t1").replaceAll("mcp__mori_mcp__", "mcp_mori_mcp_");
  const browserSkillPath = "/tmp/mori-agent-browser/SKILL.md";
  deps.resolveAcpMcpResources = async () => ({ mcpServers: [], promptAppend, browserSkillPath });
  const input = makeInput();
  await startAcpThreadRunWithDriver({ ...input, thread: { ...input.thread, acpAgentId: "antigravity" } }, deps, driver);
  const { state } = driver as unknown as { state: { prompts: string[]; systemPromptAppends: Array<string | undefined> } };
  expect(state.prompts).toEqual(["hello"]);
  expect(state.systemPromptAppends).toEqual([
    `${promptAppend}\n\nMori's bundled browser skill is at ${JSON.stringify(browserSkillPath)}.`,
  ]);
});

test.each(["grok", "antigravity"] as const)("%s ACP sends resolved image-only attachments again on retry", async acpAgentId => {
  const driver = makeFakeDriver([
    { status: "failed", error: KEEPALIVE_ERROR, unstarted: true },
    { status: "completed" },
  ]);
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  const stored = { mediaType: "image/png", contentRef: "stored-image" } as const;
  const resolved = { ...stored, data: "aW1hZ2U=" };
  const resolveAcpPrompt = mock(async ({ prompt, attachments }: Parameters<typeof deps.resolveAcpPrompt>[0]) => {
    expect(attachments).toEqual([stored]);
    return { prompt, attachments: [resolved] };
  });
  deps.resolveAcpPrompt = resolveAcpPrompt;
  const input = makeInput({ prompt: "", attachments: [stored] });
  await startAcpThreadRunWithDriver({ ...input, thread: { ...input.thread, acpAgentId } }, deps, driver);
  const { state } = driver as unknown as { state: { prompts: string[]; attachments: unknown[] } };
  expect(resolveAcpPrompt).toHaveBeenCalledTimes(1);
  expect(state.prompts).toEqual(["", ""]);
  expect(state.attachments).toEqual([[resolved], [resolved]]);
});

test("AGY keeps a native slash command at the start of the prompt", async () => {
  const driver = makeFakeDriver([{ status: "completed" }]);
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  deps.resolveAcpMcpResources = async () => ({ mcpServers: [], promptAppend: "Hub tools", browserSkillPath: "/tmp/mori-agent-browser/SKILL.md" });
  const input = makeInput({ prompt: "/usage" });
  await startAcpThreadRunWithDriver({ ...input, thread: { ...input.thread, acpAgentId: "antigravity" } }, deps, driver);
  const state = (driver as unknown as { state: { prompts: string[] } }).state;
  expect(state.prompts).toEqual(["/usage"]);
});

test("auto-retries once on unstarted keepalive failure, then completes", async () => {
  const driver = makeFakeDriver([
    { status: "failed", error: KEEPALIVE_ERROR, unstarted: true },
    { status: "completed" },
  ]);
  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  await startAcpThreadRunWithDriver(makeInput(), makeDeps(calls, driver), driver);

  expect(calls.runOnce).toBe(2);
  expect(calls.retryIndices).toEqual([0, 1]);
  expect(calls.notify).toEqual([
    { attempt: 1, maxAttempts: ACP_MAX_ATTEMPTS, reason: KEEPALIVE_ERROR, threadId: "t1" },
  ]);
  expect(calls.decision).toEqual({ kind: "completed" });
  expect(calls.discard).toBeUndefined();
  expect(calls.markInterrupted).toEqual([]);
  expect((driver as unknown as { state: { disposed: number } }).state.disposed).toBe(0);
});

test("a durable command dispatch never issues an ACP automatic retry", async () => {
  const driver = makeFakeDriver([
    { status: "failed", error: KEEPALIVE_ERROR, unstarted: true },
    { status: "completed" },
  ]);
  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  const deps = makeDeps(calls, driver);
  const originalRunOnce = deps.runThreadRequestOnce;
  deps.runThreadRequestOnce = async (...args) => {
    expect(args[5]).toEqual({
      plannedAttemptId: "attempt_command_1",
      commandDispatch: {
        principalId: "principal_1",
        clientCommandId: "command_1",
        dispatchId: "dispatch_1",
      },
    });
    return originalRunOnce(...args);
  };

  await startAcpThreadRunWithDriver(
    makeInput({
      runtimeDispatch: {
        plannedAttemptId: "attempt_command_1",
        commandDispatch: {
          principalId: "principal_1",
          clientCommandId: "command_1",
          dispatchId: "dispatch_1",
        },
      },
    }),
    deps,
    driver,
  );

  expect(calls.runOnce).toBe(1);
  expect(calls.retryIndices).toEqual([0]);
  expect(calls.notify).toEqual([]);
  expect(calls.discard).toBeUndefined();
  expect(calls.markInterrupted).toEqual([KEEPALIVE_ERROR]);
  expect((driver as unknown as { state: { runs: number } }).state.runs).toBe(1);
});

test.each([AGY_NOT_FOUND, AGY_NETWORK_ISSUE])("AGY continues in the same session after 15 seconds for %s", async (error) => {
  jest.useFakeTimers();
  try {
    const failure = { status: "failed", error } as const;
    const driver = makeFakeDriver([failure, { status: "completed" }, failure, { status: "completed" }]);
    const run = mock(driver.run.bind(driver));
    driver.run = run;
    const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
    const deps = makeDeps(calls, driver);
    deps.getThreadCoreSession = () => ({ coreKind: "acp", externalSessionId: "agy-session", cwd: "/tmp/ws" });
    const request = makeInput({
      runtimeDispatch: {
        plannedAttemptId: "attempt_command_1",
        commandDispatch: { principalId: "principal_1", clientCommandId: "command_1", dispatchId: "dispatch_1" },
      },
    });
    const dispatch = mock(deps.runThreadRequestOnce);
    deps.runThreadRequestOnce = dispatch;
    let ready = Promise.withResolvers<void>();
    const notify = deps.notifyAcprAutoRetry!;
    deps.notifyAcprAutoRetry = (notice) => {
      notify(notice);
      ready.resolve();
    };
    const input = { ...request, thread: { ...request.thread, acpAgentId: "antigravity" as const } };
    for (const laterTurn of [false, true]) {
      ready = Promise.withResolvers<void>();
      const running = startAcpThreadRunWithDriver(
        laterTurn ? { thread: input.thread, workspace: input.workspace, prompt: "new request", continuation: true } : input,
        deps,
        driver,
      );
      await ready.promise;
      const runsBeforeRetry = laterTurn ? 3 : 1;
      expect(acpThreadHasInFlightTurn(input.thread.id)).toBe(true);
      expect(run).toHaveBeenCalledTimes(runsBeforeRetry);
      jest.advanceTimersByTime(14_999);
      await Promise.resolve();
      expect(run).toHaveBeenCalledTimes(runsBeforeRetry);
      jest.advanceTimersByTime(1);
      await running;
      expect(run).toHaveBeenCalledTimes(runsBeforeRetry + 1);
      expect(run.mock.calls[runsBeforeRetry]?.[0]).toMatchObject({
        resumeSessionId: "agy-session",
        prompt: expect.stringContaining("Continue the interrupted request"),
      });
      expect(acpThreadHasInFlightTurn(input.thread.id)).toBe(false);
    }
    expect(dispatch.mock.calls.map(args => args[5])).toEqual([request.runtimeDispatch, undefined, undefined, undefined]);
    expect(calls.retryIndices).toEqual([0, 1, 0, 1]);
    const notice = { threadId: input.thread.id, attempt: 1, maxAttempts: 2, reason: error, delayMs: 15_000 };
    expect(calls.notify).toEqual([notice, notice]);
    expect(calls.decision).toEqual({ kind: "completed" });
  } finally {
    jest.useRealTimers();
  }
});

test.each([
  [AGY_NOT_FOUND, false],
  [AGY_NOT_FOUND, true],
  [AGY_NETWORK_ISSUE, false],
  [AGY_NETWORK_ISSUE, true],
] as const)("AGY limits retries for %s (cancelled: %s)", async (error, cancelled) => {
  jest.useFakeTimers();
  try {
    const driver = makeFakeDriver([
      { status: "failed", error },
      { status: "failed", error, unstarted: true },
    ]);
    const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
    const deps = makeDeps(calls, driver);
    deps.getThreadCoreSession = () => ({ coreKind: "acp", externalSessionId: "agy-session", cwd: "/tmp/ws" });
    const ready = Promise.withResolvers<void>();
    const notify = deps.notifyAcprAutoRetry!;
    deps.notifyAcprAutoRetry = (notice) => {
      notify(notice);
      ready.resolve();
    };
    let abortController: AbortController | undefined;
    deps.startActiveRun = (_id, { controller }) => { abortController = controller; };
    const input = makeInput();
    const running = startAcpThreadRunWithDriver(
      { ...input, thread: { ...input.thread, acpAgentId: "antigravity" } },
      deps,
      driver,
    );
    await ready.promise;
    if (cancelled) {
      abortController!.abort("cancelled by user");
    } else {
      jest.advanceTimersByTime(15_000);
    }
    await running;
    expect(calls.runOnce).toBe(cancelled ? 1 : 2);
    expect(calls.notify).toHaveLength(1);
    expect(calls.markInterrupted).toEqual(cancelled ? [] : [error]);
    expect(calls.discard).toBeUndefined();
    expect(calls.decision).toEqual(cancelled ? { kind: "cancelled", reason: "cancelled by user" } : undefined);
    expect(acpThreadHasInFlightTurn(input.thread.id)).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

test.each([
  ["grok", AGY_NOT_FOUND],
  ["grok", AGY_NETWORK_ISSUE],
  ["antigravity", "NOT_FOUND (code 404): Another resource was not found."],
] as const)("ACP does not schedule AGY recovery for %s reporting %s", async (acpAgentId, error) => {
  const driver = makeFakeDriver([{ status: "failed", error }]);
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  deps.getThreadCoreSession = () => ({ coreKind: "acp", externalSessionId: "session", cwd: "/tmp/ws" });
  const input = makeInput();
  await startAcpThreadRunWithDriver({ ...input, thread: { ...input.thread, acpAgentId } }, deps, driver);
  expect(calls.runOnce).toBe(1);
  expect(calls.notify).toEqual([]);
  expect(calls.markInterrupted).toEqual([error]);
});

test("exhausts retries then falls back to discardUnstartedTurn", async () => {
  const driver = makeFakeDriver([{ status: "failed", error: KEEPALIVE_ERROR, unstarted: true }]);
  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  await startAcpThreadRunWithDriver(
    makeInput({
      restorePrompt: "hello",
      recordedUserActivityLineId: "line-1",
    }),
    makeDeps(calls, driver),
    driver,
  );

  expect(calls.runOnce).toBe(ACP_MAX_ATTEMPTS);
  expect(calls.retryIndices).toEqual([0, 1, 2]);
  expect(calls.notify.length).toBe(MAX_ACP_AUTORETRIES);
  expect(calls.discard).toEqual({ restorePrompt: "hello", recordedUserActivityLineId: "line-1" });
  expect(calls.decision).toBeUndefined();
  expect(calls.markInterrupted).toEqual([]);
  expect((driver as unknown as { state: { disposed: number } }).state.disposed).toBe(0);
});

test("does not retry non-retriable failures (original discard path)", async () => {
  const driver = makeFakeDriver([
    { status: "failed", error: "Grok ACP session/new failed: boom", unstarted: true },
  ]);
  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  await startAcpThreadRunWithDriver(makeInput(), makeDeps(calls, driver), driver);

  expect(calls.runOnce).toBe(1);
  expect(calls.notify).toEqual([]);
  expect(calls.discard).toEqual({ restorePrompt: "hello" });
  expect(calls.decision).toBeUndefined();
});

test("does not retry failures with turn progress (blocked + manual retry)", async () => {
  const driver = makeFakeDriver([{ status: "failed", error: KEEPALIVE_ERROR }]);
  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  await startAcpThreadRunWithDriver(makeInput(), makeDeps(calls, driver), driver);

  expect(calls.runOnce).toBe(1);
  expect(calls.notify).toEqual([]);
  expect(calls.discard).toBeUndefined();
  expect(calls.markInterrupted).toEqual([KEEPALIVE_ERROR]);
  // failed → markInterrupted only (no applyRunDecision on the failure path).
  expect(calls.decision).toBeUndefined();
});

test.each([true, false])("AGY individual quota marks the thread failed (unstarted: %s)", async (unstarted) => {
  const error =
    "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h28m2s.";
  const driver = makeFakeDriver([{ status: "failed", error, ...(unstarted ? { unstarted: true } : {}) }]);
  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  const deps = makeDeps(calls, driver);
  deps.updateThread = mock(deps.updateThread);
  const input = makeInput();

  await startAcpThreadRunWithDriver(
    { ...input, thread: { ...input.thread, acpAgentId: "antigravity" } },
    deps,
    driver,
  );

  expect(deps.updateThread).toHaveBeenCalledWith(input.thread.id, { status: "failed", message: error });
  expect(calls.runOnce).toBe(1);
  expect(calls.notify).toEqual([]);
  expect(calls.discard).toBeUndefined();
  expect(calls.markInterrupted).toEqual([]);
});

test("aborted run (steer landed in the gap) is never retried", async () => {
  const controller = new AbortController();
  const driver = makeFakeDriver([{ status: "failed", error: KEEPALIVE_ERROR, unstarted: true }]);
  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  const deps = makeDeps(calls, driver);
  // Steer = cancel + resume: the in-flight run's signal aborts before the
  // attempt settles, so the retry gate must not fire.
  const realConsume = deps.consumeEvents;
  controller.abort();
  deps.consumeEvents = (entry) => realConsume({ ...entry, signal: controller.signal });
  await startAcpThreadRunWithDriver(makeInput(), deps, driver);

  expect(calls.runOnce).toBe(1);
  expect(calls.notify).toEqual([]);
  expect(calls.discard).toBeUndefined();
  expect(calls.markInterrupted).toEqual([]);
  expect(calls.decision).toEqual({ kind: "cancelled", reason: "cancelled by user" });
});

test("ACP starts and captures events in selected worktree, then rebuilds after location change", async () => {
  for (const continuation of [false, true]) {
    const driver = makeFakeDriver([{ status: "completed" }]);
    const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
    const deps = makeDeps(calls, driver);
    const cwd = "/tmp/isolated-selected";
    const previousRun = driver.run.bind(driver);
    let called = false;
    driver.run = input => {
      expect(input.workspacePath).toBe(cwd);
      expect(input.resumeSessionId).toBeUndefined();
      called = true;
      return previousRun(input);
    };
    deps.resolveThreadWorktree = async () => ({ cwd, worktreePlan: { workspacePath: "/tmp/ws", worktreePath: cwd, branchName: "mori/test" } });
    deps.getThreadCoreSession = () => ({ coreKind: "acp", externalSessionId: "old-session", cwd: "/tmp/deleted" });
    deps.threadHasPriorAgentOutput = () => true;
    const consume = deps.consumeEvents;
    deps.consumeEvents = input => { expect(input.worktreePath).toBe(cwd); return consume(input); };
    await startAcpThreadRunWithDriver(makeInput({ continuation,
      thread: { id: "t1", coreKind: "acp", workLocation: { mode: "direct", contextResetPending: true } } as AcpThreadStartRunInput["thread"],
    }), deps, driver);
    expect(called).toBe(true);
    expect(calls.markInterrupted).toEqual([]);
  }
});

test("Antigravity ACP forwards onMidTurnReady callback with threadId to the driver", async () => {
  const readyThreads: string[] = [];
  const driver = makeFakeDriver([{ status: "completed" }]);
  const previousRun = driver.run.bind(driver);
  driver.run = (input) => {
    input.onMidTurnReady?.();
    return previousRun(input);
  };
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  deps.onMidTurnReady = (threadId) => readyThreads.push(threadId);
  await startAcpThreadRunWithDriver(
    makeInput({
      thread: { id: "thr_agy_ready", coreKind: "acp", acpAgentId: "antigravity" } as AcpThreadStartRunInput["thread"],
    }),
    deps,
    driver,
  );
  expect(readyThreads).toEqual(["thr_agy_ready"]);
});

test("AGY elicitation returns selected schema values in the same ACP run and Grok stays unchanged", async () => {
  const driver = makeFakeDriver([{ status: "completed" }]);
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  let elicitationHandlerResolutions = 0;
  let outcome: AcpElicitationOutcome | undefined;
  deps.resolveAcpElicitationHandler = ({ threadId }) => {
    elicitationHandlerResolutions += 1;
    return createAcpElicitationHandler(threadId, {
      updateThreadRunning: () => {},
      emit: (type, _message, clarification) => {
        if (type === "clarification.requested") {
          expect(submitClarification(clarification.toolUseId, {
            toolUseId: clarification.toolUseId,
            selections: [["Blue"], ["Blue"]],
          })).toBe(true);
        }
      },
    });
  };

  const originalRun = driver.run.bind(driver);
  driver.run = (input) => {
    if (input.acpAgentId !== "antigravity") {
      expect(input.onElicitation).toBeUndefined();
      return originalRun(input);
    }
    expect(input.onElicitation).toBeDefined();
    const request: AcpElicitationRequest = {
      jsonRpcRequestId: "request-1",
      sessionId: "agy-session",
      mode: "form",
      message: "Choose one color.",
      requestedSchema: {
        type: "object",
        properties: {
          q1: {
            type: "string",
            title: "Which color?",
            oneOf: [{ const: "1", title: "Blue" }, { const: "2", title: "Green" }],
          },
          q1_other: { type: "string" },
        },
        required: ["q1"],
      },
      toolCallId: "call-1",
      signal: input.signal ?? new AbortController().signal,
    };
    return (async function* () {
      outcome = await input.onElicitation!(request);
      yield terminalEvent(input.threadId, 0, { status: "completed" });
    })();
  };

  await startAcpThreadRunWithDriver(
    makeInput({
      thread: { id: "thr_agy_elicitation", coreKind: "acp", acpAgentId: "antigravity" } as AcpThreadStartRunInput["thread"],
    }),
    deps,
    driver,
  );
  expect(outcome).toEqual({ action: "accept", content: { q1: "1", q1_other: "Blue" } });
  expect(elicitationHandlerResolutions).toBe(1);

  await startAcpThreadRunWithDriver(makeInput(), deps, driver);
  expect(elicitationHandlerResolutions).toBe(1);
});

test("AGY passes plan sessionMode to driver and rejects ask sessionMode explicitly", async () => {
  const driver = makeFakeDriver([{ status: "completed" }]);
  const seenModes: Array<string | undefined> = [];
  const originalRun = driver.run.bind(driver);
  driver.run = (input) => {
    seenModes.push(input.sessionMode);
    return originalRun(input);
  };
  const calls: Calls = { runOnce: 0, retryIndices: [], notify: [], markInterrupted: [], discard: undefined, decision: undefined };
  const deps = makeDeps(calls, driver);
  deps.resolveSessionMode = (runtimeConfig) => runtimeConfig?.sessionMode ?? "agent";

  await startAcpThreadRunWithDriver(
    makeInput({
      thread: {
        id: "thr_agy_plan",
        coreKind: "acp",
        acpAgentId: "antigravity",
        runtimeConfig: { sessionMode: "plan" },
      } as AcpThreadStartRunInput["thread"],
    }),
    deps,
    driver,
  );
  expect(seenModes).toEqual(["plan"]);

  await expect(
    startAcpThreadRunWithDriver(
      makeInput({
        thread: {
          id: "thr_agy_ask",
          coreKind: "acp",
          acpAgentId: "antigravity",
          runtimeConfig: { sessionMode: "ask" },
        } as AcpThreadStartRunInput["thread"],
      }),
      deps,
      driver,
    ),
  ).rejects.toThrow("Antigravity 不支持 Ask 模式。");
});

test("mid-turn consumeEvents exception after tool progress marks interrupted instead of discarding the turn", async () => {
  const driver = makeFakeDriver([]);
  driver.run = (input) =>
    (async function* () {
      yield {
        id: `${input.threadId}:acp:tool:start`,
        threadId: input.threadId,
        agentId: "main",
        role: "main",
        type: "tool.started",
        payload: { type: "tool_use", tool_name: "Bash", tool_use_id: "call_commit" },
      };
      yield {
        id: `${input.threadId}:acp:tool:boom`,
        threadId: input.threadId,
        agentId: "main",
        role: "main",
        type: "tool.completed",
        payload: { type: "tool_result", tool_name: "Bash", tool_use_id: "call_old" },
      };
    })();
  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  const deps = makeDeps(calls, driver);
  deps.consumeEvents = ({ events, threadId, worktreePath, signal }) =>
    consumeSdkRunEvents({
      events: events as AsyncIterable<SdkRunEventLike>,
      threadId,
      worktreePath,
      signal,
      onUsageRecorded: () => {},
      captureSession: () => {},
      emitActivity: (_threadId, event) => {
        if (event.type === "tool.completed") {
          throw new Error("Tool call call_old belongs to another run.");
        }
      },
    });

  await startAcpThreadRunWithDriver(
    makeInput({
      restorePrompt: "没问题提交代码",
      recordedUserActivityLineId: "user:commit-line",
    }),
    deps,
    driver,
  );

  expect(calls.discard).toBeUndefined();
  expect(calls.markInterrupted).toEqual(["Error: Tool call call_old belongs to another run."]);
});

test("pre-progress exception still discards unstarted turn unless runtimeDispatch exists", async () => {
  const driver = makeFakeDriver([]);
  driver.run = (input) =>
    (async function* () {
      yield {
        id: `${input.threadId}:acp:start`,
        threadId: input.threadId,
        agentId: "main",
        role: "main",
        type: "agent.started",
        payload: { source: "acp" },
      };
    })();
  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  const deps = makeDeps(calls, driver);
  deps.consumeEvents = async ({ events }) => {
    for await (const _event of events) {
      throw new Error("boom before turn progress");
    }
    return { ok: true };
  };

  await startAcpThreadRunWithDriver(
    makeInput({
      restorePrompt: "hello",
      recordedUserActivityLineId: "user:unstarted-line",
    }),
    deps,
    driver,
  );

  expect(calls.discard).toEqual({
    restorePrompt: "hello",
    recordedUserActivityLineId: "user:unstarted-line",
  });
  expect(calls.markInterrupted).toEqual([]);
});

test("Antigravity /compact sends bare command and emits manual compaction started/completed status", async () => {
  const seenPrompts: string[] = [];
  const compactionEvents: Array<{ stage: string; trigger: string; detail?: string }> = [];
  const driver = {
    async *run(runInput: { prompt: string }) {
      seenPrompts.push(runInput.prompt);
      yield {
        id: "ev-compact-done",
        threadId: "thr_acp",
        agentId: "agy-1",
        role: "main",
        type: "run.terminal",
        timestamp: new Date().toISOString(),
        payload: { status: "completed" },
      };
    },
    cancel() {},
    hasInFlightTurn: () => false,
    isMidTurnAccepting: () => false,
    listCancellableObservedSubagents: () => [],
    claimsObservedAgyAlias: () => false,
    listLiveObservedChildren: () => [],
    cancelObservedSubagent: async () => false,
  } as unknown as AcpAgentDriver;

  const calls: Calls = {
    runOnce: 0,
    retryIndices: [],
    notify: [],
    markInterrupted: [],
    discard: undefined,
    decision: undefined,
  };
  const deps = makeDeps(calls, driver);
  deps.resolveAcpMcpResources = async () => ({
    mcpServers: [],
    promptAppend: "SYSTEM HINT SHOULD NOT PREFIX /compact",
  });
  deps.onContextCompactionStatus = (_threadId, status) => {
    compactionEvents.push(status);
  };

  await startAcpThreadRunWithDriver(
    makeInput({
      continuation: true,
      prompt: "/compact",
      thread: { ...makeInput().thread, acpAgentId: "antigravity" },
    }),
    deps,
    driver,
  );

  expect(seenPrompts).toEqual(["/compact"]);
  expect(compactionEvents).toEqual([
    { stage: "started", trigger: "manual" },
    { stage: "completed", trigger: "manual" },
  ]);
});
