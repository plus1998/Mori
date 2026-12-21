# Mori MCP Hub Design

[简体中文](mcp-hub.md) · [Back to README](../README.en.md)

When a session mounts multiple MCP servers (browser, context references, scheduling, media, external tools, and more), dumping every tool's full JSON schema into the prompt burns context tokens quickly and hurts tool selection accuracy.

**Mori MCP Hub** collapses all MCP tools behind **two fixed entry points**—`search_tools` and `call_tool`—providing on-demand discovery, session isolation, and call auditing.

## Core design

Sources: `apps/desktop/src/main/mcp-hub.ts`, `packages/runtime/src/mori-mcp-hub-tool.ts`

### 1. Fixed two-tool wrapper

No matter how many MCP servers are enabled, the model sees only:

- **`search_tools`**: searches authorized tools for the current session by keywords and optional server scope, returning descriptions and full `inputSchema`.
- **`call_tool`**: invokes the exact `server:tool` ID returned by `search_tools` with `arguments`.

When rendering the activity feed, `packages/runtime/src/mori-mcp-hub-tool.ts` unwraps `call_tool` back into the canonical `mcp__<server>__<tool>` name and inner arguments so the UI displays the real operation rather than the wrapper.

For **Antigravity (`agy acp`)**, Mori pairs this with `_meta.antigravity.eagerMcpServers` so only the compact `mori_mcp` wrapper is eagerly loaded, avoiding tool eviction under Antigravity's eager token budget.

### 2. Schema-free initial directory

`listServiceDirectory()` exposes only lightweight directory metadata (server name, authorized tool count, and brief examples) without expanding full `inputSchema` objects upfront. Full schemas are loaded only when the model calls `search_tools`.

### 3. Scoped search & ranking

`searchTools()` follows clear rules:

- Whitespace-separated keywords are parsed first for registered server names acting as **scope filters**.
  - Even registered-but-unauthorized server names are recognized as scope filters so they never degrade into OR terms that broaden results to unrelated services.
- Remaining terms perform **OR matching** over tool IDs and descriptions, ranked by total matched terms, then tool-name matches.
- Passing only a server name lists all authorized tools for that server; an empty query lists all authorized tools (capped by `limit`, reporting `hasMore`).

### 4. Session credential binding & child inheritance

- `bindSession()` ties each session to a unique `token`, `allowedServers`, `allowedTools`, and `deniedTools`. **Model-supplied session identifiers are never accepted.**
- Child sessions (`parentSessionId`) can only narrow their parent's permissions; revoking a parent token cascades and invalidates all child tokens.
- `listServiceDirectory()` re-resolves the session after async metadata fetches to prevent stale permissions from leaking newly revoked tools.
- `callTool()` re-verifies server and tool policy, invokes `authorizeCall`, and emits `search` / `call` / `deny` audit events. Unauthorized or malformed `toolId` values fail loudly.

### 5. Per-server timeouts & honest errors

- Each server supports an explicit `requestTimeoutMs` (default `10s`) combined with caller `AbortSignal`.
- Metadata discovery failures are returned explicitly as `{ server, tools: [], error }` rather than masquerading as an empty tool list or breaking sibling servers.

## Source entry points

- `apps/desktop/src/main/mcp-hub.ts`: `McpHub` directory, search, policy checks, inheritance, and auditing
- `apps/desktop/src/main/mcp-hub-gateway.ts`: HTTP/session gateway wiring
- `packages/runtime/src/mori-mcp-hub-tool.ts`: runtime wrapper decoding and feed mapping
