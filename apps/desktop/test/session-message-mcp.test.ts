import { DatabaseSync } from "node:sqlite";
import { expect, test } from "bun:test";
import type { ConversationMessage } from "@eco/shared";
import { ComposerReferenceService, type ComposerReferenceDeps } from "../src/main/composer-reference-service";
import { ContextReferenceMcpGateway } from "../src/main/context-reference-mcp-gateway";
import { McpHubGateway } from "../src/main/mcp-hub-gateway";
import {
  SessionMessageBus,
  type SessionDeliverToThreadRequest,
  type SessionDeliverToThreadResult,
  type SessionMessageHost,
  type SessionSpawnThreadRequest,
  type SessionThreadInfo,
  type SessionThreadLiveState,
} from "../src/main/session-message-bus";
import { SessionMessageStore } from "../src/main/session-message-store";
import {
  CONTEXT_MCP_SERVER,
  composerReferenceToken,
} from "../src/shared/composer-references";
import type { ThreadSummary } from "../src/shared/ipc";
import type { SessionMessagingChangedEvent } from "../src/shared/session-messaging";

class FakeClock {
  nowMs = Date.parse("2026-12-24T02:00:00.000Z");
  private nextId = 1;
  private timers = new Map<number, { fireAt: number; fn: () => void }>();

  now = () => this.nowMs;

  setTimeout = (fn: () => void, ms: number) => {
    const id = this.nextId++;
    this.timers.set(id, { fireAt: this.nowMs + ms, fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  };

  clearTimeout = (handle: ReturnType<typeof setTimeout>) => {
    this.timers.delete(handle as unknown as number);
  };

  async waitForTimers(minCount = 1, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    while (this.timers.size < minCount) {
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for ${minCount} fake timer(s); got ${this.timers.size}.`);
      }
      await new Promise((resolve) => globalThis.setTimeout(resolve, 2));
    }
  }

  async advance(ms: number) {
    this.nowMs += ms;
    while (true) {
      const ready = [...this.timers.entries()]
        .filter(([, entry]) => entry.fireAt <= this.nowMs)
        .sort((a, b) => a[1].fireAt - b[1].fireAt);
      if (ready.length === 0) break;
      const [id, entry] = ready[0]!;
      this.timers.delete(id);
      entry.fn();
      await Promise.resolve();
    }
  }
}

function createReferenceService(threads: ThreadSummary[]): ComposerReferenceService {
  const deps: ComposerReferenceDeps = {
    todos: {
      references: () => [],
      resolveReference: () => {
        throw new Error("No test todos");
      },
      invoke: () => {
        throw new Error("No test todos");
      },
      disposeThread() {},
    },
    listThreads: () => threads,
    getThread: (id) => threads.find((item) => item.id === id),
    listPlans: () => [],
    readPlan: () => {
      throw new Error("No test plans");
    },
    listSsh: () => [],
    listBrowsers: () => [],
    listCapabilities: async () => [],
    readHistory: () => ({ messages: [], historyRevision: 1, hasMore: false }),
    readMessage: () => undefined as ConversationMessage | undefined,
    readTools: () => ({ tools: [] }),
    browserTool: async () => ({ content: [] }),
  };
  return new ComposerReferenceService(deps);
}

interface HarnessOptions {
  clock?: FakeClock;
  circuitMaxExchanges?: number;
  steerCoalesceMs?: number;
  deliverImpl?: (request: SessionDeliverToThreadRequest) => Promise<SessionDeliverToThreadResult>;
}

function createHarness(options: HarnessOptions = {}) {
  const clock = options.clock ?? new FakeClock();
  const db = new DatabaseSync(":memory:");
  const store = new SessionMessageStore(db);

  const threadInfos: SessionThreadInfo[] = [
    {
      conversationId: "thr_alpha",
      title: "Alpha API",
      workspacePath: "/projects/alpha",
      projectName: "alpha",
      coreKind: "claude",
      updatedAt: "2026-12-24T01:59:00.000Z",
      permissionProfile: { sandboxMode: "workspace-write", approvalPolicy: "on-request" },
    },
    {
      conversationId: "thr_beta",
      title: "Beta Web",
      workspacePath: "/projects/beta",
      projectName: "beta",
      coreKind: "codex",
      updatedAt: "2026-12-24T01:58:00.000Z",
      permissionProfile: { sandboxMode: "workspace-write", approvalPolicy: "on-request" },
    },
    {
      conversationId: "thr_gamma",
      title: "Gamma Docs",
      workspacePath: "/projects/gamma",
      projectName: "gamma",
      coreKind: "pi",
      updatedAt: "2026-12-24T01:57:00.000Z",
      permissionProfile: { sandboxMode: "read-only", approvalPolicy: "on-request" },
    },
  ];

  const liveStates = new Map<string, SessionThreadLiveState>([
    ["thr_alpha", { busy: false, awaitingUser: false }],
    ["thr_beta", { busy: true, awaitingUser: false }],
    ["thr_gamma", { busy: false, awaitingUser: true, awaitingReason: "pending_bash_approval" }],
  ]);

  const spawned: SessionSpawnThreadRequest[] = [];
  const deliveries: SessionDeliverToThreadRequest[] = [];
  const events: SessionMessagingChangedEvent[] = [];

  const host: SessionMessageHost = {
    listThreads: () => threadInfos,
    getThread: (id) => threadInfos.find((item) => item.conversationId === id),
    getThreadLiveState: (id) => liveStates.get(id) ?? { busy: false, awaitingUser: false },
    spawnThread: async (request) => {
      spawned.push(request);
      const id = `thr_spawn_${spawned.length}`;
      const info: SessionThreadInfo = {
        conversationId: id,
        title: request.title ?? "Spawned",
        workspacePath: request.workspacePath,
        projectName: request.workspacePath.split("/").pop() ?? "spawned",
        ...(request.coreKind !== undefined ? { coreKind: request.coreKind } : {}),
        updatedAt: new Date(clock.now()).toISOString(),
        ...(request.permissionProfile !== undefined
          ? { permissionProfile: request.permissionProfile }
          : {}),
      };
      threadInfos.push(info);
      liveStates.set(id, { busy: false, awaitingUser: false });
      return {
        conversationId: info.conversationId,
        title: info.title,
        workspacePath: info.workspacePath,
        ...(info.projectName !== undefined ? { projectName: info.projectName } : {}),
        ...(info.coreKind !== undefined ? { coreKind: info.coreKind } : {}),
        status: "running",
        startedMessageId: `v2_start_${spawned.length}`,
        updatedAt: info.updatedAt,
      };
    },
    deliverToThread: async (request) => {
      deliveries.push(request);
      if (options.deliverImpl) {
        return await options.deliverImpl(request);
      }
      const live = liveStates.get(request.conversationId) ?? { busy: false, awaitingUser: false };
      if (!live.busy && request.delivery === "steer") {
        return { status: "started_turn", v2MessageId: `v2_${deliveries.length}`, turnId: "turn_1" };
      }
      if (request.delivery === "queue") {
        return { status: "queued", v2MessageId: `v2_${deliveries.length}`, followUpId: `tfu_${deliveries.length}` };
      }
      return { status: "steered", v2MessageId: `v2_${deliveries.length}`, followUpId: `tfu_${deliveries.length}` };
    },
    notifyChanged: (event) => events.push(event),
  };

  const bus = new SessionMessageBus(store, host, {
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    steerCoalesceMs: options.steerCoalesceMs ?? 1500,
    ...(options.circuitMaxExchanges !== undefined
      ? { circuitMaxExchanges: options.circuitMaxExchanges }
      : {}),
  });

  const referenceService = createReferenceService(
    threadInfos.map(
      (item) =>
        ({
          id: item.conversationId,
          title: item.title,
          workspacePath: item.workspacePath,
          updatedAt: item.updatedAt,
        }) as ThreadSummary,
    ),
  );

  const gateway = new ContextReferenceMcpGateway(referenceService, undefined, bus);

  const mcpClient = async (threadId: string) => {
    const injection = await gateway.resolveInjection(threadId);
    const url = injection.sdkEntry.url as string;
    const headers = injection.sdkEntry.headers as Record<string, string>;
    const send = async (
      method: string,
      params?: unknown,
      headerOverrides?: Record<string, string | undefined>,
    ) => {
      const mergedHeaders: Record<string, string> = {
        ...headers,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      if (headerOverrides) {
        for (const [k, v] of Object.entries(headerOverrides)) {
          if (v === undefined) delete mergedHeaders[k];
          else mergedHeaders[k] = v;
        }
      }
      const response = await fetch(url, {
        method: "POST",
        headers: mergedHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", id: "req", method, ...(params ? { params } : {}) }),
      });
      return { status: response.status, json: (await response.json()) as any };
    };
    return { injection, send };
  };

  const close = async () => {
    bus.dispose();
    await gateway.close();
    db.close();
  };

  return {
    clock,
    store,
    bus,
    host,
    gateway,
    referenceService,
    liveStates,
    spawned,
    deliveries,
    events,
    mcpClient,
    close,
  };
}

test("discovers all 4 session messaging tools with strict schemas and readOnly annotations", async () => {
  const harness = createHarness();
  try {
    const client = await harness.mcpClient("thr_alpha");
    const { json } = await client.send("tools/list");
    const tools = json.result.tools as Array<any>;
    const byName = new Map(tools.map((item) => [item.name, item]));

    const listConversations = byName.get("list_conversations");
    expect(listConversations).toBeDefined();
    expect(listConversations.annotations.readOnlyHint).toBe(true);
    expect(listConversations.inputSchema.additionalProperties).toBe(false);
    expect(listConversations.inputSchema.required).toEqual([]);

    const spawnConversation = byName.get("spawn_conversation");
    expect(spawnConversation).toBeDefined();
    expect(spawnConversation.annotations.readOnlyHint).toBe(false);
    expect(spawnConversation.inputSchema.additionalProperties).toBe(false);
    expect(spawnConversation.inputSchema.required).toEqual(["prompt"]);
    expect(Object.keys(spawnConversation.inputSchema.properties)).not.toContain("elevatePermissions");
    expect(Object.keys(spawnConversation.inputSchema.properties)).not.toContain("permissionProfile");

    const sendMessage = byName.get("send_conversation_message");
    expect(sendMessage).toBeDefined();
    expect(sendMessage.annotations.readOnlyHint).toBe(false);
    expect(sendMessage.inputSchema.additionalProperties).toBe(false);
    expect(sendMessage.inputSchema.required).toEqual(["toConversationId", "content", "delivery"]);
    expect(sendMessage.inputSchema.properties.delivery.enum).toEqual(["steer", "queue", "log_only"]);

    const listMessages = byName.get("list_conversation_messages");
    expect(listMessages).toBeDefined();
    expect(listMessages.annotations.readOnlyHint).toBe(true);
    expect(listMessages.inputSchema.additionalProperties).toBe(false);
    expect(Object.keys(listMessages.inputSchema.properties)).not.toContain("threadId");

    // Verify discoverability through MCP Hub as well.
    const hub = new McpHubGateway();
    try {
      hub.registerThreadServerEntry({
        name: CONTEXT_MCP_SERVER,
        threadId: "thr_alpha",
        sdkEntry: client.injection.sdkEntry,
      });
      const hubInjection = await hub.prepareThreadFromSdkConfig({
        threadId: "thr_alpha",
        config: { mcpServers: {}, allowedTools: [] },
        allowedServers: [CONTEXT_MCP_SERVER],
      });
      if (!hubInjection) throw new Error("Expected hubInjection to be defined");
      const hubHeaders = {
        ...(hubInjection.sdkEntry.headers as Record<string, string>),
        "content-type": "application/json",
      };
      const sendHub = async (body: object, sessionId?: string) => {
        const res = await fetch(hubInjection.sdkEntry.url as string, {
          method: "POST",
          headers: { ...hubHeaders, ...(sessionId ? { "mcp-session-id": sessionId } : {}) },
          body: JSON.stringify(body),
        });
        return { res, body: (await res.json().catch(() => ({}))) as any };
      };
      const init = await sendHub({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } },
      });
      const sessionId = init.res.headers.get("mcp-session-id")!;
      await sendHub({ jsonrpc: "2.0", method: "notifications/initialized" }, sessionId);
      const search = await sendHub(
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "search_tools", arguments: { query: "mori_context conversation" } },
        },
        sessionId,
      );
      const names = search.body.result.structuredContent.tools.map((t: { name: string }) => t.name);
      expect(names).toContain("mori_context:list_conversations");
      expect(names).toContain("mori_context:spawn_conversation");
      expect(names).toContain("mori_context:send_conversation_message");
      expect(names).toContain("mori_context:list_conversation_messages");
    } finally {
      await hub.close();
    }
  } finally {
    await harness.close();
  }
});

test("enforces authentication, token revocation, and uninitialized service errors", async () => {
  const harness = createHarness();
  try {
    const client = await harness.mcpClient("thr_alpha");

    const missingAuth = await client.send(
      "tools/call",
      { name: "list_conversations", arguments: {} },
      { Authorization: undefined, authorization: undefined },
    );
    expect(
      missingAuth.status !== 200 ||
        Boolean(missingAuth.json?.error) ||
        missingAuth.json?.result?.isError === true,
    ).toBe(true);

    const badAuth = await client.send(
      "tools/call",
      { name: "list_conversations", arguments: {} },
      { Authorization: "Bearer invalid-token", authorization: undefined },
    );
    expect(badAuth.json.result.isError).toBe(true);

    // Revoking thread immediately blocks further calls.
    harness.gateway.revokeThread("thr_alpha");
    const revoked = await client.send("tools/call", {
      name: "list_conversations",
      arguments: {},
    });
    expect(revoked.json.result.isError).toBe(true);

    // Uninitialized service fails loudly.
    const uninitialized = new ContextReferenceMcpGateway(harness.referenceService);
    try {
      const inj = await uninitialized.resolveInjection("thr_alpha");
      const res = await fetch(inj.sdkEntry.url as string, {
        method: "POST",
        headers: {
          ...(inj.sdkEntry.headers as Record<string, string>),
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "u1",
          method: "tools/call",
          params: { name: "list_conversations", arguments: {} },
        }),
      });
      const json = (await res.json()) as any;
      expect(json.result.isError).toBe(true);
      expect(json.result.content[0].text).toContain("尚未初始化");
    } finally {
      await uninitialized.close();
    }
  } finally {
    await harness.close();
  }
});

test("rejects unknown fields, privilege escalation fields, and invalid parameter types", async () => {
  const harness = createHarness();
  try {
    const client = await harness.mcpClient("thr_alpha");
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const { json } = await client.send("tools/call", { name, arguments: args });
      return json.result as { isError?: boolean; content: Array<{ text: string }> };
    };

    const cases: Array<[string, Record<string, unknown>]> = [
      ["list_conversations", { extra: true }],
      ["list_conversations", { limit: 0 }],
      ["list_conversations", { limit: 201 }],
      ["list_conversations", { includeCurrent: "yes" }],
      ["spawn_conversation", {}],
      ["spawn_conversation", { prompt: "   " }],
      ["spawn_conversation", { prompt: "ok", elevatePermissions: true }],
      ["spawn_conversation", { prompt: "ok", permissionProfile: { sandboxMode: "danger-full-access" } }],
      ["send_conversation_message", { toConversationId: "thr_beta", content: "hi" }],
      ["send_conversation_message", { toConversationId: "thr_beta", content: "hi", delivery: "urgent" }],
      ["send_conversation_message", { toConversationId: "thr_beta", content: "hi", delivery: "queue", fromConversationId: "thr_gamma" }],
      ["send_conversation_message", { toConversationId: "thr_beta", content: "hi", delivery: "queue", meta: ["bad"] }],
      ["send_conversation_message", { toConversationId: "thr_beta", content: "", delivery: "log_only" }],
      ["list_conversation_messages", { threadId: "thr_beta" }],
      ["list_conversation_messages", { direction: "sideways" }],
      ["list_conversation_messages", { limit: -5 }],
    ];

    for (const [name, args] of cases) {
      const result = await callTool(name, args);
      expect(result.isError).toBe(true);
    }

    expect(harness.spawned).toHaveLength(0);
    expect(harness.deliveries).toHaveLength(0);
  } finally {
    await harness.close();
  }
});

test("routes cross-project list, spawn, send (all statuses), and scoped message listing", async () => {
  const harness = createHarness({ circuitMaxExchanges: 3, steerCoalesceMs: 1000 });
  try {
    const alpha = await harness.mcpClient("thr_alpha");
    const beta = await harness.mcpClient("thr_beta");
    const gamma = await harness.mcpClient("thr_gamma");

    const invoke = async (
      client: Awaited<ReturnType<typeof harness.mcpClient>>,
      name: string,
      args: Record<string, unknown>,
    ) => {
      const { json } = await client.send("tools/call", { name, arguments: args });
      return json.result as { isError?: boolean; content: Array<{ text: string }> };
    };

    // 1. Cross-project list_conversations returns currentConversationId, items, pagination, and status filter.
    const listedPage = JSON.parse((await invoke(alpha, "list_conversations", {})).content[0]!.text);
    expect(listedPage.currentConversationId).toBe("thr_alpha");
    expect(listedPage.hasMore).toBe(false);
    expect(listedPage.items.map((item: any) => item.conversationId)).toEqual(["thr_beta", "thr_gamma"]);
    expect(listedPage.items.find((item: any) => item.conversationId === "thr_beta").busyState).toBe("running");
    expect(listedPage.items.find((item: any) => item.conversationId === "thr_gamma").busyState).toBe("awaiting_user");

    const awaitingOnly = JSON.parse(
      (await invoke(alpha, "list_conversations", { status: "awaiting_user" })).content[0]!.text,
    );
    expect(awaitingOnly.items.map((item: any) => item.conversationId)).toEqual(["thr_gamma"]);

    const paged1 = JSON.parse(
      (await invoke(alpha, "list_conversations", { limit: 1 })).content[0]!.text,
    );
    expect(paged1.items).toHaveLength(1);
    expect(paged1.hasMore).toBe(true);
    expect(paged1.nextCursor).toBe("1");
    const paged2 = JSON.parse(
      (await invoke(alpha, "list_conversations", { limit: 1, cursor: paged1.nextCursor })).content[0]!.text,
    );
    expect(paged2.items).toHaveLength(1);
    expect(paged2.items[0].conversationId).not.toBe(paged1.items[0].conversationId);

    // 2. spawn_conversation inherits caller workspacePath, coreKind, permissionProfile, supports useWorktree, and returns status/startedMessageId.
    const spawned = JSON.parse(
      (
        await invoke(alpha, "spawn_conversation", {
          prompt: "Run unit tests",
          title: "Alpha Worker",
          useWorktree: true,
        })
      ).content[0]!.text,
    );
    expect(spawned.workspacePath).toBe("/projects/alpha");
    expect(spawned.coreKind).toBe("claude");
    expect(spawned.status).toBe("running");
    expect(spawned.startedMessageId).toBe("v2_start_1");
    expect(harness.spawned[0]!.useWorktree).toBe(true);
    expect(harness.spawned[0]!.permissionProfile).toEqual({
      sandboxMode: "workspace-write",
      approvalPolicy: "on-request",
    });

    // 3. log_only persists without waking target.
    const logged = JSON.parse(
      (
        await invoke(alpha, "send_conversation_message", {
          toConversationId: "thr_beta",
          content: "FYI build green",
          delivery: "log_only",
          meta: { kind: "status" },
        })
      ).content[0]!.text,
    );
    expect(logged.status).toBe("logged_only");
    expect(harness.deliveries).toHaveLength(0);

    // 4. Self-send and missing target fail loudly as isError.
    expect(
      (
        await invoke(alpha, "send_conversation_message", {
          toConversationId: "thr_alpha",
          content: "self",
          delivery: "queue",
        })
      ).isError,
    ).toBe(true);
    expect(
      (
        await invoke(alpha, "send_conversation_message", {
          toConversationId: "thr_missing",
          content: "hello",
          delivery: "queue",
        })
      ).isError,
    ).toBe(true);

    // 5. steer to awaiting_user fails honestly (never downgraded to queue).
    const awaitingSteer = JSON.parse(
      (
        await invoke(alpha, "send_conversation_message", {
          toConversationId: "thr_gamma",
          content: "please check",
          delivery: "steer",
        })
      ).content[0]!.text,
    );
    expect(awaitingSteer.status).toBe("failed");
    expect(awaitingSteer.error).toContain("pending_bash_approval");

    // 6. queue to busy beta succeeds immediately.
    const queued = JSON.parse(
      (
        await invoke(alpha, "send_conversation_message", {
          toConversationId: "thr_beta",
          content: "next task",
          delivery: "queue",
        })
      ).content[0]!.text,
    );
    expect(queued.status).toBe("queued");
    expect(queued.followUpId).toBeDefined();

    // 7. steer to busy beta coalesces and resolves with honest delivery status.
    const steerPromise = invoke(alpha, "send_conversation_message", {
      toConversationId: "thr_beta",
      content: "adjust plan",
      delivery: "steer",
    });
    await harness.clock.waitForTimers(1);
    await harness.clock.advance(1000);
    const steered = JSON.parse((await steerPromise).content[0]!.text);
    expect(steered.status).toBe("steered");
    expect(harness.deliveries[harness.deliveries.length - 1]!.origin.fromConversationId).toBe(
      "thr_alpha",
    );

    // 8. Circuit breaker triggers after reaching max pair exchanges (3rd wake already sent above: queue #1, steer #2).
    const thirdWake = JSON.parse(
      (
        await invoke(beta, "send_conversation_message", {
          toConversationId: "thr_alpha",
          content: "ack",
          delivery: "steer",
        })
      ).content[0]!.text,
    );
    expect(thirdWake.status).toBe("started_turn");

    const tripped = JSON.parse(
      (
        await invoke(alpha, "send_conversation_message", {
          toConversationId: "thr_beta",
          content: "looping",
          delivery: "queue",
        })
      ).content[0]!.text,
    );
    expect(tripped.status).toBe("blocked_circuit_open");
    expect(tripped.circuitOpenUntil).toBeDefined();

    // 9. Muted target returns blocked_muted.
    harness.bus.setMuted("thr_gamma", true);
    const muted = JSON.parse(
      (
        await invoke(alpha, "send_conversation_message", {
          toConversationId: "thr_gamma",
          content: "ping",
          delivery: "queue",
        })
      ).content[0]!.text,
    );
    expect(muted.status).toBe("blocked_muted");

    // 10. list_conversation_messages is scoped to the authenticated thread and omits internal fields.
    const page1 = JSON.parse(
      (
        await invoke(alpha, "list_conversation_messages", {
          direction: "outbox",
          peerConversationId: "thr_beta",
          limit: 2,
        })
      ).content[0]!.text,
    );
    expect(page1.items).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeDefined();
    expect(page1.items[0]).not.toHaveProperty("pairKey");
    expect(page1.items[0]).not.toHaveProperty("metaJson");
    expect(page1.items[0]).not.toHaveProperty("createdAtMs");

    const page2 = JSON.parse(
      (
        await invoke(alpha, "list_conversation_messages", {
          direction: "outbox",
          peerConversationId: "thr_beta",
          beforeCursor: page1.nextCursor,
          limit: 5,
        })
      ).content[0]!.text,
    );
    expect(page2.items.length).toBeGreaterThanOrEqual(1);

    // Gamma cannot see alpha <-> beta exchanges.
    const gammaPair = JSON.parse(
      (
        await invoke(gamma, "list_conversation_messages", {
          peerConversationId: "thr_beta",
        })
      ).content[0]!.text,
    );
    expect(gammaPair.items).toEqual([]);
  } finally {
    await harness.close();
  }
});

test("@conversation reference expansion exposes messageTool alongside read_conversation", async () => {
  const harness = createHarness();
  try {
    const token = composerReferenceToken({
      kind: "conversation",
      id: "thr_beta",
      label: "Beta Web",
      detail: "/projects/beta",
    });
    const resolved = await harness.referenceService.resolvePrompt("thr_alpha", `请协同 ${token}`);
    const payload = JSON.parse(
      resolved.split("<mori_references>\n")[1]!.split("\n</mori_references>")[0]!,
    );
    expect(payload).toEqual([
      {
        type: "conversation",
        conversationId: "thr_beta",
        title: "Beta Web",
        workspacePath: "/projects/beta",
        tool: "mori_context.read_conversation",
        messageTool: "mori_context.send_conversation_message",
      },
    ]);
  } finally {
    await harness.close();
  }
});

test("mori_context removes legacy Multi-Agents pipeline tools and forwards spawn_conversation memberId", async () => {
  const harness = createHarness();
  try {
    const alpha = await harness.mcpClient("thr_alpha");
    const list = await alpha.send("tools/list");
    const toolNames = new Set((list.json.result.tools as Array<{ name: string }>).map((item) => item.name));

    expect(toolNames.has("multi_agents_start")).toBe(true);
    expect(toolNames.has("multi_agents_status")).toBe(true);
    expect(toolNames.has("multi_agents_stop")).toBe(true);
    expect(toolNames.has("spawn_conversation")).toBe(true);
    for (const removed of [
      "multi_agents_submit_tasks",
      "multi_agents_report",
      "multi_agents_retry",
      "multi_agents_integrate",
      "multi_agents_resolve_integration",
      "multi_agents_accept",
    ]) {
      expect(toolNames.has(removed)).toBe(false);
    }

    const spawned = await alpha.send("tools/call", {
      name: "spawn_conversation",
      arguments: {
        prompt: "并行子任务",
        memberId: "coder-1",
        useWorktree: true,
      },
    });
    const parsed = JSON.parse(spawned.json.result.content[0].text);
    expect(parsed.conversationId).toBeDefined();
    expect(harness.spawned.at(-1)?.memberId).toBe("coder-1");
    expect(harness.spawned.at(-1)?.useWorktree).toBe(true);
  } finally {
    await harness.close();
  }
});
