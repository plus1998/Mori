# Antigravity (`agy acp`) Multi-Account Isolation & ACP Design

[简体中文](acp-isolation.md) · [Back to README](../README.en.md)

Mori runs **Antigravity (`agy acp`)**, **Grok ACP**, and **Codex (`codex app-server`)** as standalone official runtimes—not by turning subscription quotas into stateless LLM API proxies. This document covers how Mori implements multi-account isolation, fail-closed storage verification, process isolation, and protocol boundaries for `agy acp`.

> Everything here reflects the current codebase directly. When using multiple accounts, follow each provider's terms of service.

## Why not plug `agy acp` into an LLM provider interface?

Squeezing `agy acp` into a stateless `stream(messages) -> chunks` completion adapter causes two problems:

1. **Semantic mismatch**: `agy acp` owns its own agent loop, built-in tools, and stateful sessions. Forcing it behind a stateless LLM interface leads to dual-loop conflicts, lossy history/context syncing, unsafe retries on side-effecting turns, and auxiliary requests (like title generation or compaction) accidentally hitting an agent session.
2. **Compliance and anti-abuse risk**: Turning subscription quota into an API proxy consumed by another agent loop risks violating provider terms.

Mori instead acts as a **compliant ACP client**: `agy acp` keeps its own auth, agent loop, tools, and sandbox; Mori only handles user input, live streaming UI, permission/form interactions, and isolated account/process lifecycles.

## Five layers of isolation

### 1. Account directory & launch-flag isolation

Source: `apps/desktop/src/main/antigravity-accounts.ts`

Each Antigravity account gets its own directory (`agy_<uuid>`). When spawning `agy acp`, Mori explicitly passes:

- `--gemini-dir <accountDir>`: isolates config, sessions, and state from the global `~/.gemini`.
- `--app-data-dir antigravity-cli`: isolates the app data subdirectory.
- `--sandbox`: enables terminal sandboxing.
- `--disable-telemetry`: disables telemetry.
- `--log-file <logFile>`: writes a dedicated log file per launch (with bounded retention cleanup).
- Overridden `HOME` and `TMPDIR` (plus `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH`, `TEMP`, `TMP` on Windows).

Mori initializes `antigravity-cli/settings.json` with:

- `toolPermission: "request-review"`: routes tool executions through approval prompts;
- `permissions.deny`: blocks `read_file` and `write_file` against the account root directory to prevent cross-account credential reads or edits.

### 2. Forced file-based token storage with fail-closed verification

By default, a CLI may store credentials in a shared OS keyring (macOS Keychain / Linux Secret Service), which causes races or account bleed across multiple accounts and concurrent quota checks.

Mori sets:

```text
AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1
```

Setting an env var alone does not guarantee isolation on unsupported CLI versions. After the first authenticated RPC (a read-only `session/list`), `verifyStorage()` inspects the log:

- Without `--process-per-session`: checks `<logFile>`;
- With `--process-per-session`: checks worker logs matching `<logFile>.<workerPid>`;
- Requires the explicit marker:
  `Using file-based token storage because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set`
- **If the marker is missing, launch fails immediately** instead of falling back to the global keyring.

### 3. Process-per-session & connection reuse fingerprints

Source: `packages/runtime/src/acp-agent-driver.ts`

- Supports `--process-per-session` so each session is served by an isolated worker process.
- Connections are keyed by `threadId` and reused only when all fingerprints match; otherwise the connection is disposed and rebuilt:
  - `workspacePath`
  - `processKey` (agent ID + executable path)
  - `envFingerprint`
  - `mcpFingerprint` (including `eagerMcpServers`)
  - `elicitationEnabled`
  - `loginGeneration` (prevents stale sign-in state from surviving re-authentication)

### 4. CLI version gating & explicit `cannot_resume`

Sources: `packages/runtime/src/acp-client.ts`, `apps/desktop/src/main/acp-runtime-run.ts`

- **Version-gated features**:
  - Per-turn `session/fork` (`_meta.jetbrains.air.fork.messageId`) is enabled only on `agy >= 1.5.28`. Older versions silently ignore `_meta` and fork the entire tail.
  - `/usage` quota queries are enabled only on `agy >= 1.5.31`.
- **No fake resumes**: `decideAcpResume()` explicitly returns one of:
  - `fresh`: new run, or retry before any prior agent output;
  - `resume`: `externalSessionId` exists, calls `session/load`;
  - `cannot_resume`: prior agent output exists without an `externalSessionId`. **Refuses to proceed** instead of silently calling `session/new` and pretending context was preserved.

### 5. Host interactions & MCP eager budget

- **Permission prompts**: handles `session/request_permission` and preserves Antigravity's `_meta.antigravity.autoReview` metadata.
- **Form elicitation**: bridges form-mode `elicitation/create` with abort propagation tied to turn cancellation and `$/cancel_request`.
- **Mid-turn steering**: accepts steering input while an Antigravity `session/prompt` is in flight.
- **MCP eager loading**: uses `_meta.antigravity.eagerMcpServers` to avoid evicting tools from Antigravity's eager token budget (the Mori MCP Hub itself exposes only `search_tools` and `call_tool`).

## Alignment with other official runtimes

- **Codex**: `packages/runtime/src/codex-app-server-driver.ts` uses official OAuth and `codex app-server`—not an API proxy. Switching to custom providers automatically hands off context and isolates native sessions.
- **Grok ACP**: `packages/runtime/src/acp-cursor-agent.ts` launches the official Grok Build (`grok`) executable with account isolation, terminal launch, and quota checks.

## Source entry points

- `apps/desktop/src/main/antigravity-accounts.ts`: directory isolation, env vars, `settings.json`, `verifyStorage()`
- `apps/desktop/src/main/acp-runtime-run.ts`: `decideAcpResume()`, retry policy, error boundaries
- `packages/runtime/src/acp-client.ts`: ACP protocol calls and `agy` version gating
- `packages/runtime/src/acp-agent-driver.ts`: connection reuse fingerprints, `--process-per-session`, MCP & interaction bridges
- `packages/runtime/src/codex-app-server-driver.ts`: Codex `app-server` driver
- `packages/runtime/src/acp-cursor-agent.ts`: Grok ACP executable resolution and launch
