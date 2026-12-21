# Feishu Work Assistants & Multi-Assistant Isolation

[简体中文](feishu-assistants.md) · [Back to README](../README.en.md)

Mori evolves from a single personal assistant into a **unified-engine, multi-instance isolated architecture**: **1 built-in personal assistant + N independent work assistants**. The core rule is **hard isolation at the storage, process, credential, and channel layers—never prompt-only isolation**.

## 1. Multi-instance model

Sources: `apps/desktop/src/main/mori-assistant-manager.ts`, `apps/desktop/src/main/assistant-registry.ts`, `apps/desktop/src/main/operator-host.ts`

- **Personal assistant (`id = "personal"`)**: Built-in and non-deletable, with its own memory store, knowledge base, encrypted vault, browser session, MCP, Skills, and workspace. WeChat is bound exclusively to the personal assistant; work-assistant approvals and alerts never fall back to personal WeChat.
- **Work assistants (`id = "work_<shortId>"`)**: Create any number of role-specific assistants. Each instance gets:
  - Its own runtime process and workspace directory;
  - Its own `McpHubGateway` and Skills config;
  - Its own encrypted vault (`safeStorage` / `secretCodec`);
  - Its own browser session (partitioned by `scopeId`);
  - Its own SQLite store, semantic long-term memory, and knowledge base (full-text + vector search);
  - Its own Feishu app binding (global `appId` uniqueness prevents sharing one app across assistants).

## 2. Feishu integration & security boundaries

- **Independent Feishu apps**: Each assistant binds its own Feishu bot over `@larksuiteoapi/node-sdk` WebSocket long connections. Multiple role-specific assistants can join the same group chat and respond only when targeted.
- **Rich group workflows**: Maintains per-group sessions, expands forwarded message bundles, supports follow-up questions on historical images and cards, and separates progress notices from final replies in the original thread.
- **Credential safety & logging**:
  - `appSecret` is encrypted at rest and `write-only` over IPC—never returned to the renderer in plaintext;
  - Uses a custom redacted logger so SDK / Axios exceptions never leak secrets;
  - Keeps `@larksuiteoapi/node-sdk` external in the main-process bundle.

## 3. Triage, identity boundaries & dispatch loop

- **First-stage triage**: Configurable triage engine (with Dry-Run / Replay Diff) enforcing principal roles (`owner` / `trusted` / `colleague` / `guest`).
- **Background delegation**: Work assistants can coordinate background helper instances and accept completed results. Follow-up items support scheduled checks and send reminders back on the originating channel.
- **Isolated knowledge base**: Each assistant owns an isolated local knowledge base and Markdown directory; queries read the local copy first, with explicit refresh, remote version checks, and write-back approval.

## 4. Source entry points

- `apps/desktop/src/main/mori-assistant-manager.ts`: multi-instance lifecycle, registry coordination, and IPC routing
- `apps/desktop/src/main/assistant-registry.ts`: assistant catalog and isolated path allocation
- `apps/desktop/src/main/operator-host.ts`: work-assistant host, channels, and policy orchestration
- `apps/desktop/src/main/operator-store.ts`: `node:sqlite` persistence (channels, principals, projects, policies, dispatch jobs, traces)
- `apps/desktop/src/main/operator-knowledge-service.ts`: isolated knowledge base search and maintenance
- `apps/desktop/src/main/feishu-im-adapter.ts` / `feishu-rooms.ts`: Feishu long connections, redacted logging, and group rooms
- `apps/desktop/src/main/operator-colleague-agent.ts` / `inbound-image.ts`: colleague delegation and inbound image handling
