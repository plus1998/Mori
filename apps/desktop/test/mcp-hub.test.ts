import { expect, test } from "bun:test";
import { McpHub } from "../src/main/mcp-hub";
import { ECO_MCP_HUB_SEARCH_QUERY_DESCRIPTION } from "../src/shared/mcp-hub-tool-usage";

test("MCP Hub finds browser tools with the multi-keyword query that failed in Prod", async () => {
  const listed: string[] = [];
  const schema = { type: "object", properties: { url: { type: "string" } } };
  const hub = new McpHub();
  hub.registerServer({
    name: "mori_agent_browser",
    listTools: async () => {
      listed.push("browser");
      return { tools: [
        { name: "agent_browser_close", description: "Close the current tab." },
        { name: "agent_browser_tools_profiles", description: "List browser profiles / skills." },
        { name: "agent_browser_open", description: "Navigate to a URL.", inputSchema: schema },
        { name: "agent_browser_read", description: "Read the current page." },
      ] };
    },
    callTool: async () => ({}),
  });
  hub.registerServer({
    name: "other",
    listTools: async () => {
      listed.push("other");
      return { tools: [{ name: "search_navigate_read_skill" }] };
    },
    callTool: async () => ({}),
  });
  hub.bindSession({ sessionId: "thread", token: "token" });
  const result = await hub.searchTools({ token: "token", query: "mori_agent_browser search navigate read skill", limit: 2 });
  expect(result).toEqual({
    tools: [
      { name: "mori_agent_browser:agent_browser_read", description: "Read the current page." },
      { name: "mori_agent_browser:agent_browser_tools_profiles", description: "List browser profiles / skills." },
    ],
    total: 3,
    hasMore: true,
  });
  expect(listed).toEqual(["browser"]);
  expect((await hub.searchTools({ token: "token", query: "mori_agent_browser:agent_browser_open" })).tools)
    .toEqual([{ name: "mori_agent_browser:agent_browser_open", description: "Navigate to a URL.", inputSchema: schema }]);
  expect((await hub.searchTools({ token: "token", query: "mori_agent_browser nonexistent" })).tools).toEqual([]);
  expect((await hub.searchTools({ token: "token", query: "mori_agent_browser" })).total).toBe(4);
});

test("MCP Hub ranks any-keyword matches by coverage then name matches, with stable ties", async () => {
  const hub = new McpHub();
  hub.registerServer({
    name: "records",
    listTools: async () => ({ tools: [
      { name: "help", description: "Read records" },
      { name: "read" },
      { name: "read_next" },
      { name: "guide", description: "Read and search records" },
      { name: "search", description: "Read records" },
      { name: "search_read" },
      { name: "write" },
    ] }),
    callTool: async () => ({}),
  });
  hub.registerServer({ name: "notes", listTools: async () => ({ tools: [{ name: "search_notes" }, { name: "查看", description: "搜索 文档" }] }), callTool: async () => ({}) });
  hub.bindSession({ sessionId: "thread", token: "token" });
  const result = await hub.searchTools({ token: "token", query: "  READ\tsearch\nread  " });
  expect(result.tools.map((tool) => tool.name)).toEqual([
    "records:search_read", "records:search", "records:guide",
    "records:read", "records:read_next", "notes:search_notes", "records:help",
  ]);
  expect((await hub.searchTools({ token: "token", query: "搜索 查看" })).tools.map((tool) => tool.name)).toEqual(["notes:查看"]);
  expect((await hub.searchTools({ token: "token", query: "nonexistent" })).total).toBe(0);
  expect((await hub.searchTools({ token: "token", query: "  " })).total).toBe(9);
  expect((await hub.searchTools({ token: "token", query: "RECORDS notes search" })).total).toBe(4);
});

test("MCP Hub multi-keyword searches preserve server and tool permissions before ranking", async () => {
  const hub = new McpHub();
  hub.registerServer({
    name: "records",
    listTools: async () => ({ tools: [{ name: "search_read" }, { name: "read" }, { name: "search" }] }),
    callTool: async () => ({}),
  });
  hub.registerServer({ name: "disabled", listTools: async () => { throw new Error("must not list disabled server"); }, callTool: async () => ({}) });
  hub.bindSession({ sessionId: "parent", token: "parent", allowedServers: ["records"], allowedTools: ["records:read", "records:search_read"] });
  hub.bindSession({ sessionId: "child", token: "child", parentSessionId: "parent", allowedServers: ["records", "disabled"] });
  hub.revokeTool({ token: "parent", toolId: "records:search_read" });
  expect(await hub.searchTools({ token: "child", query: "records search read", limit: 1 })).toEqual({
    tools: [{ name: "records:read" }], total: 1, hasMore: false,
  });
  expect((await hub.searchTools({ token: "child", query: "disabled read" })).tools).toEqual([]);
  expect((await hub.searchTools({ token: "child", query: "disabled:read" })).tools).toEqual([]);
  expect((await hub.searchTools({ token: "child", query: "records nonexistent" })).tools).toEqual([]);
});

test("MCP service directory shares search permissions, omits schemas and bypasses search result limits", async () => {
  const listed: string[] = [];
  const hub = new McpHub();
  for (const server of ["database", "disabled"]) {
    hub.registerServer({
      name: server,
      listTools: async () => {
        listed.push(server);
        return { tools: [
          ...Array.from({ length: 240 }, (_, index) => ({ name: `read_${index}`, description: `Read ${index}`, inputSchema: { secret: true } })),
          { name: "write", description: "Write documents" },
        ] };
      },
      callTool: async () => ({}),
    });
  }
  hub.bindSession({ sessionId: "parent", token: "parent", allowedServers: ["database"], allowedTools: ["database:read_*"] });
  hub.bindSession({ sessionId: "child", token: "child", parentSessionId: "parent", allowedServers: ["database", "disabled"] });
  hub.revokeTool({ token: "parent", toolId: "database:read_0" });
  const directory = await hub.listServiceDirectory({ token: "child", servers: ["database", "disabled"] });
  expect(listed).toEqual(["database"]);
  expect(directory).toHaveLength(1);
  expect(directory[0]?.tools).toHaveLength(239);
  expect(directory[0]?.tools[0]).toEqual({ name: "database:read_1", description: "Read 1" });
  expect(JSON.stringify(directory)).not.toContain("Write documents");
  expect(JSON.stringify(directory)).not.toContain("inputSchema");
  expect((await hub.searchTools({ token: "child", limit: 200 })).total).toBe(239);
});

test("MCP service directory exposes metadata failures and bounds hanging servers", async () => {
  const hub = new McpHub();
  hub.registerServer({ name: "healthy", listTools: async () => ({ tools: [{ name: "read" }] }), callTool: async () => ({}) });
  hub.registerServer({ name: "offline", listTools: async () => { throw new Error("connection refused"); }, callTool: async () => ({}) });
  hub.registerServer({ name: "hanging", listTools: async () => new Promise(() => {}), callTool: async () => ({}) });
  hub.bindSession({ sessionId: "thread", token: "token" });
  const directory = await hub.listServiceDirectory({ token: "token", servers: ["healthy", "offline", "hanging"], timeoutMs: 20 });
  expect(directory.find((entry) => entry.server === "healthy")?.tools).toEqual([{ name: "healthy:read" }]);
  expect(directory.find((entry) => entry.server === "offline")?.error).toBe("connection refused");
  expect(directory.find((entry) => entry.server === "hanging")?.error).toBeTruthy();
  const controller = new AbortController();
  controller.abort(new Error("cancel discovery"));
  await expect(hub.listServiceDirectory({ token: "token", servers: ["healthy"], signal: controller.signal })).rejects.toThrow("cancel discovery");
});

test("MCP service directory rechecks tool revocation after upstream discovery", async () => {
  const hub = new McpHub();
  let finish: (() => void) | undefined;
  hub.registerServer({
    name: "database",
    listTools: async () => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return { tools: [{ name: "read" }, { name: "write" }] };
    },
    callTool: async () => ({}),
  });
  hub.bindSession({ sessionId: "thread", token: "token", allowedServers: ["database"] });
  const pending = hub.listServiceDirectory({ token: "token", servers: ["database"] });
  hub.revokeTool({ token: "token", toolId: "database:write" });
  finish!();
  expect(await pending).toEqual([{ server: "database", tools: [{ name: "database:read" }] }]);
});

test("MCP Hub searches only the bound session's tools and dispatches by stable id", async () => {
  const calls: string[] = [];
  const hub = new McpHub();
  hub.registerServer({
    name: "github",
    listTools: async () => ({
      tools: [
        { name: "issues", description: "List issues" },
        { name: "delete_repo", description: "Delete repository" },
      ],
    }),
    callTool: async ({ name }) => {
      calls.push(name);
      return { content: [{ type: "text", text: name }] };
    },
  });
  hub.registerServer({
    name: "calendar",
    listTools: async () => ({ tools: [{ name: "list_events" }] }),
    callTool: async ({ name }) => ({ content: [{ type: "text", text: name }] }),
  });
  hub.bindSession({
    sessionId: "A",
    token: "token-a",
    allowedServers: ["github"],
    allowedTools: ["github:issues"],
  });
  hub.bindSession({ sessionId: "B", token: "token-b", allowedServers: ["calendar"] });

  const a = await hub.searchTools({ token: "token-a" });
  const b = await hub.searchTools({ token: "token-b" });
  expect(a.tools.map((tool) => tool.name)).toEqual(["github:issues"]);
  expect(b.tools.map((tool) => tool.name)).toEqual(["calendar:list_events"]);
  await hub.callTool({ token: "token-a", toolId: "github:issues", arguments: { forgedSessionId: "B" } });
  expect(calls).toEqual(["issues"]);
  await expect(hub.callTool({ token: "token-a", toolId: "github:delete_repo" })).rejects.toThrow("denied");
});

test("MCP Hub keeps hyphenated server names consistent across permissions and tool ids", async () => {
  const hub = new McpHub();
  hub.registerServer({
    name: "issue-tracker",
    listTools: async () => ({ tools: [{ name: "list-issues", inputSchema: { type: "object" } }] }),
    callTool: async ({ name }) => ({ content: [{ type: "text", text: name }] }),
  });
  hub.bindSession({ sessionId: "hyphen", token: "token-hyphen", allowedServers: ["issue-tracker"] });
  const result = await hub.searchTools({ token: "token-hyphen" });
  expect(result.tools.map((tool) => tool.name)).toEqual(["issue-tracker:list-issues"]);
  const called = await hub.callTool({ token: "token-hyphen", toolId: "issue-tracker:list-issues" });
  expect(called.content?.[0]).toEqual({ type: "text", text: "list-issues" });
});

test("MCP Hub preserves case-sensitive upstream tool names and schemas", async () => {
  const called: string[] = [];
  const hub = new McpHub();
  hub.registerServer({
    name: "case-server",
    listTools: async () => ({ tools: [{ name: "GetIssue", inputSchema: { type: "object" } }] }),
    callTool: async ({ name }) => {
      called.push(name);
      return { content: [{ type: "text", text: name }] };
    },
  });
  hub.bindSession({ sessionId: "case", token: "token-case", allowedServers: ["case-server"] });
  const search = await hub.searchTools({ token: "token-case" });
  expect(search.tools[0]).toMatchObject({ name: "case-server:GetIssue", inputSchema: { type: "object" } });
  await hub.callTool({ token: "token-case", toolId: "case-server:GetIssue" });
  expect(called).toEqual(["GetIssue"]);
});

test("MCP Hub child sessions cannot widen parent permissions and revocation is immediate", async () => {
  const hub = new McpHub();
  hub.registerServer({
    name: "probe",
    listTools: async () => ({ tools: [{ name: "read" }, { name: "write" }] }),
    callTool: async ({ name }) => ({ content: [{ type: "text", text: name }] }),
  });
  hub.bindSession({
    sessionId: "parent",
    token: "parent-token",
    allowedServers: ["probe"],
    allowedTools: ["probe:read"],
  });
  hub.bindSession({
    sessionId: "child",
    token: "child-token",
    parentSessionId: "parent",
    allowedServers: ["probe"],
    allowedTools: ["probe:read", "probe:write"],
  });
  const child = await hub.searchTools({ token: "child-token" });
  expect(child.tools.map((tool) => tool.name)).toEqual(["probe:read"]);
  hub.revokeTool({ token: "parent-token", toolId: "probe:read" });
  await expect(hub.searchTools({ token: "child-token" })).resolves.toMatchObject({ tools: [] });
  hub.revokeToken("child-token");
  await expect(hub.searchTools({ token: "child-token" })).rejects.toThrow("invalid");
});

test("MCP Hub revokes a tool from an allow-all session without revoking the rest", async () => {
  const hub = new McpHub();
  hub.registerServer({
    name: "probe",
    listTools: async () => ({ tools: [{ name: "read" }, { name: "write" }] }),
    callTool: async ({ name }) => ({ content: [{ type: "text", text: name }] }),
  });
  hub.bindSession({ sessionId: "all", token: "all-token", allowedServers: ["probe"] });

  hub.revokeTool({ token: "all-token", toolId: "probe:write" });
  const listed = await hub.searchTools({ token: "all-token" });
  expect(listed.tools.map((tool) => tool.name)).toEqual(["probe:read"]);
  await expect(hub.callTool({ token: "all-token", toolId: "probe:write" })).rejects.toThrow("denied");
  await expect(hub.callTool({ token: "all-token", toolId: "probe:read" })).resolves.toMatchObject({
    content: [{ text: "read" }],
  });
});

test("MCP Hub parent token revocation cannot be bypassed by rebinding the same parent id", async () => {
  const hub = new McpHub();
  hub.registerServer({
    name: "probe",
    listTools: async () => ({ tools: [{ name: "read" }] }),
    callTool: async () => ({ content: [{ type: "text", text: "ok" }] }),
  });
  hub.bindSession({ sessionId: "parent", token: "parent-old", allowedServers: ["probe"] });
  hub.bindSession({
    sessionId: "child",
    token: "child-old",
    parentSessionId: "parent",
    allowedServers: ["probe"],
  });
  hub.revokeToken("parent-old");
  hub.bindSession({ sessionId: "parent", token: "parent-new", allowedServers: ["probe"] });
  await expect(hub.searchTools({ token: "child-old" })).rejects.toThrow("invalid");
});

test("MCP Hub exposes only fixed search and call wrappers to the transport", async () => {
  const hub = new McpHub();
  hub.registerServer({
    name: "probe",
    listTools: async () => ({ tools: [{ name: "echo", inputSchema: { type: "object" } }] }),
    callTool: async ({ name, arguments: args }) => ({
      content: [{ type: "text", text: `${name}:${String(args.value ?? "")}` }],
    }),
  });
  hub.bindSession({ sessionId: "A", token: "token-a", allowedServers: ["probe"] });
  const handlers = hub.createStreamableHttpHandlers();
  const listed = await handlers.listTools({ headers: {}, signal: new AbortController().signal });
  expect(listed.tools.map((tool) => tool.name)).toEqual(["search_tools", "call_tool"]);
  expect(listed.tools[0]?.annotations).toEqual({ readOnlyHint: true, destructiveHint: false });
  expect(listed.tools[1]?.annotations).toBeUndefined();
  expect(listed.tools[0]?.description).toContain(ECO_MCP_HUB_SEARCH_QUERY_DESCRIPTION);
  expect(listed.tools[0]?.inputSchema).toMatchObject({
    properties: { query: { type: "string", description: ECO_MCP_HUB_SEARCH_QUERY_DESCRIPTION } },
  });
  const search = await handlers.callTool({
    name: "search_tools",
    arguments: {},
    authToken: "token-a",
    headers: {},
    signal: new AbortController().signal,
  });
  expect(search.structuredContent).toEqual({
    tools: [{ name: "probe:echo", inputSchema: { type: "object" } }],
    total: 1,
    hasMore: false,
  });
  await expect(handlers.callTool({
    name: "call_tool",
    arguments: { name: "probe.echo", arguments: { value: "ok" } },
    authToken: "token-a",
    headers: {},
    signal: new AbortController().signal,
  })).rejects.toThrow("Copy the exact server:tool name from search_tools");
  const result = await handlers.callTool({
    name: "call_tool",
    arguments: { name: "probe:echo", arguments: { value: "ok" } },
    authToken: "token-a",
    headers: {},
    signal: new AbortController().signal,
  });
  expect(result.content?.[0]?.text).toBe("echo:ok");
});

test("MCP Hub runs approval and audit hooks after policy checks", async () => {
  const events: string[] = [];
  const hub = new McpHub({
    authorizeCall: ({ tool }) => {
      events.push(`authorize:${tool}`);
      if (tool === "write") throw new Error("approval rejected");
    },
    onAudit: (event) => events.push(`${event.kind}:${event.tool ?? ""}`),
  });
  hub.registerServer({
    name: "probe",
    listTools: async () => ({ tools: [{ name: "read" }, { name: "write" }] }),
    callTool: async ({ name }) => ({ content: [{ type: "text", text: name }] }),
  });
  hub.bindSession({ sessionId: "A", token: "token-a", allowedServers: ["probe"] });
  await hub.callTool({ token: "token-a", toolId: "probe:read" });
  await expect(hub.callTool({ token: "token-a", toolId: "probe:write" })).rejects.toThrow(
    "approval rejected",
  );
  expect(events).toEqual(["authorize:read", "call:read", "authorize:write"]);
});

test("MCP service directory respects per-server requestTimeoutMs", async () => {
  const hub = new McpHub();
  hub.registerServer({
    name: "short_timeout",
    requestTimeoutMs: 50,
    listTools: async ({ signal }) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve({ tools: [{ name: "slow" }] }), 500);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(signal.reason);
        });
      }),
    callTool: async () => ({}),
  });
  hub.bindSession({ sessionId: "thread", token: "token", allowedServers: ["short_timeout"] });
  const startedAt = Date.now();
  const directory = await hub.listServiceDirectory({ token: "token", servers: ["short_timeout"] });
  expect(Date.now() - startedAt).toBeLessThan(400);
  expect(directory[0]?.tools).toEqual([]);
  expect(directory[0]?.error).toBeTruthy();
});

test("live revocation during search and approval blocks pending dispatch but leaves started calls alone", async () => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const hub = new McpHub({ authorizeCall: ({ tool }) => tool === "pending" ? waiting : undefined });
  hub.registerServer({
    name: "records",
    listTools: async () => {
      await waiting;
      return { tools: [{ name: "pending" }, { name: "started" }] };
    },
    callTool: async () => {
      calls++;
      await waiting;
      return { content: [] };
    },
  });
  hub.bindSession({ sessionId: "t", token: "t", allowedServers: ["records"], allowedTools: ["records:*"] });
  const started = hub.callTool({ token: "t", toolId: "records:started" });
  await Promise.resolve();
  expect(calls).toBe(1);
  const pending = hub.callTool({ token: "t", toolId: "records:pending" });
  const search = hub.searchTools({ token: "t" });
  hub.revokeTool({ token: "t", toolId: "records:pending" });
  hub.updateServers("t", new Map([["records", null]]));
  release();
  await expect(pending).rejects.toThrow("server denied");
  expect(await started).toEqual({ content: [] });
  expect((await search).total).toBe(0);
  hub.updateServers("t", new Map([["records", ["records:*"]]]));
  await expect(hub.callTool({ token: "t", toolId: "records:pending" })).rejects.toThrow("tool denied");
  expect(calls).toBe(1);
});
