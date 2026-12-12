import { expect, test } from "bun:test";
import {
  collectRunningTerminals,
  isOpenableRunningTerminal,
  resolveRunningPageOpenTarget,
  resolveRunningTerminalOpenTarget,
  selectClaudeBackgroundTasksForThread,
  selectCodexBackgroundTerminalsForThread,
  selectPiBashTasksForThread,
} from "../src/renderer/running-resources";
import {
  type BrowserInstanceView,
  browserPersonalScopeId,
  ECO_BROWSER_PERSONAL_SCOPE_ID,
} from "../src/shared/browser";
import type { BackgroundTerminalTask } from "../src/shared/ipc";

function page(
  overrides: Partial<BrowserInstanceView> & { id: string; threadId: string },
): BrowserInstanceView {
  return {
    partition: "persist:test",
    url: "https://example.com",
    title: "Example",
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    focused: false,
    source: "human",
    createdAt: 0,
    ...overrides,
  };
}

function task(status: BackgroundTerminalTask["status"], sessionId = "background"): BackgroundTerminalTask {
  return {
    taskId: `task-${sessionId}`,
    sessionId,
    workspacePath: "/workspace/other",
    threadId: "thread-other",
    command: ["bun", "run", "dev"],
    label: "开发服务",
    status,
    startedAt: "2026-10-15T00:00:00Z",
  };
}

test("merges PTYs with background task ownership without duplicating the terminal", () => {
  const terminals = collectRunningTerminals(
    [
      { sessionId: "shell", workspacePath: "/workspace/one", kind: "local" },
      {
        sessionId: "ssh",
        workspacePath: "/workspace/two",
        kind: "ssh",
        label: "服务器",
        endpoint: "dev@host",
      },
      { sessionId: "background", workspacePath: "/workspace/other", kind: "command" },
    ],
    [task("running")],
  );
  expect(terminals).toHaveLength(3);
  expect(terminals.find((entry) => entry.sessionId === "background")).toMatchObject({
    taskId: "task-background",
    threadId: "thread-other",
    label: "开发服务",
  });
  expect(terminals.find((entry) => entry.sessionId === "ssh")).toMatchObject({
    kind: "ssh",
    endpoint: "dev@host",
  });
});

test("PI Bash resources use independent stop identities and stay scoped to their thread", () => {
  const task = {
    threadId: "pi-thread",
    taskId: "same-task",
    workspacePath: "/tmp",
    label: "sleep 60",
    status: "running" as const,
    taskType: "bash",
  };
  const terminals = collectRunningTerminals([], [], [], [task], [task]);
  expect(terminals).toHaveLength(2);
  expect(terminals[1]).toMatchObject({
    sessionId: "pi:pi-thread:same-task",
    piTaskId: "same-task",
    threadId: "pi-thread",
  });
  expect(terminals[1]?.claudeTaskId).toBeUndefined();
  expect(selectPiBashTasksForThread([task], "pi-thread")).toEqual([task]);
  expect(selectPiBashTasksForThread([task], "other-thread")).toEqual([]);
});

test("includes starting tasks and excludes finished task history across all workspaces", () => {
  expect(
    collectRunningTerminals(
      [],
      [
        task("starting", "starting"),
        task("running"),
        task("exited", "exited"),
        task("failed", "failed"),
        task("stopped", "stopped"),
      ],
    ).map((terminal) => terminal.sessionId),
  ).toEqual(["starting", "background"]);
});

test("includes Codex Unified Exec processes as Agent Bash resources", () => {
  const [terminal] = collectRunningTerminals(
    [],
    [],
    [
      {
        codexThreadId: "codex-thread",
        threadId: "thread-owner",
        itemId: "item-bash",
        processId: "process-bash",
        workspacePath: "/workspace/agent",
        command: "bun run dev\nVITE ready",
        osPid: 56282,
        cpuPercent: 2.5,
        rssKb: 208320,
      },
    ],
  );

  expect(terminal).toMatchObject({
    sessionId: "codex:codex-thread:process-bash",
    workspacePath: "/workspace/agent",
    kind: "command",
    label: "bun run dev",
    threadId: "thread-owner",
    codexThreadId: "codex-thread",
    codexProcessId: "process-bash",
    osPid: 56282,
    cpuPercent: 2.5,
    rssKb: 208320,
  });
});

test("selects Agent Bash processes for the active conversation, not the whole workspace", () => {
  const terminals = [
    {
      codexThreadId: "codex-thread-a",
      threadId: "thread-a",
      itemId: "item-a",
      processId: "process-a",
      workspacePath: "/workspace/shared",
      command: "bun run dev",
    },
    {
      codexThreadId: "codex-thread-b",
      threadId: "thread-b",
      itemId: "item-b",
      processId: "process-b",
      workspacePath: "/workspace/shared",
      command: "sleep 120",
    },
  ];

  expect(selectCodexBackgroundTerminalsForThread(terminals, "thread-a").map((item) => item.itemId)).toEqual([
    "item-a",
  ]);
  expect(selectCodexBackgroundTerminalsForThread(terminals, "thread-b").map((item) => item.itemId)).toEqual([
    "item-b",
  ]);
  expect(selectCodexBackgroundTerminalsForThread(terminals, undefined)).toEqual([]);
});

test("includes Claude background Bash tasks and scopes them by conversation", () => {
  const tasks = [
    {
      threadId: "thread-a",
      taskId: "claude-task-a",
      workspacePath: "/workspace/shared",
      label: "bun run dev",
      status: "running" as const,
      taskType: "local_bash",
    },
    {
      threadId: "thread-b",
      taskId: "claude-task-b",
      workspacePath: "/workspace/shared",
      label: "sleep 120",
      status: "running" as const,
      taskType: "local_bash",
    },
  ];

  expect(selectClaudeBackgroundTasksForThread(tasks, "thread-a")).toEqual([tasks[0]]);
  const [terminal] = collectRunningTerminals([], [], [], [tasks[0]!]);
  expect(terminal).toMatchObject({
    sessionId: "claude:thread-a:claude-task-a",
    threadId: "thread-a",
    claudeTaskId: "claude-task-a",
    workspacePath: "/workspace/shared",
    label: "bun run dev",
    kind: "command",
  });
});

test("only PTY-backed terminals can be opened in the workspace terminal panel", () => {
  const terminals = collectRunningTerminals(
    [
      { sessionId: "shell", workspacePath: "/workspace/one", kind: "local" },
      { sessionId: "ssh", workspacePath: "/workspace/one", kind: "ssh", label: "AI", endpoint: "g@host" },
    ],
    [task("running", "background")],
    [
      {
        codexThreadId: "codex-thread",
        threadId: "thread-owner",
        itemId: "item-bash",
        processId: "process-bash",
        workspacePath: "/workspace/agent",
        command: "bun run dev",
      },
    ],
    [
      {
        threadId: "thread-owner",
        taskId: "claude-task-a",
        workspacePath: "/workspace/agent",
        label: "sleep 120",
        status: "running" as const,
        taskType: "local_bash",
      },
    ],
    [
      {
        threadId: "thread-owner",
        taskId: "pi-task-a",
        workspacePath: "/workspace/agent",
        label: "sleep 120",
        status: "running" as const,
        taskType: "bash",
      },
    ],
  );

  expect(
    terminals.map((terminal) => ({
      sessionId: terminal.sessionId,
      openable: isOpenableRunningTerminal(terminal),
    })),
  ).toEqual([
    { sessionId: "shell", openable: true },
    { sessionId: "ssh", openable: true },
    { sessionId: "background", openable: true },
    { sessionId: "codex:codex-thread:process-bash", openable: false },
    { sessionId: "claude:thread-owner:claude-task-a", openable: false },
    { sessionId: "pi:thread-owner:pi-task-a", openable: false },
  ]);
});

test("resources popover resolves how to jump to each listed browser page", () => {
  const options = {
    browserScopeId: "thread-current",
    knownThreadIds: new Set(["thread-current", "thread-other"]),
    projectPaths: ["/workspace/one", "/workspace/two"],
  };

  // A standalone window can be focused without re-scoping the main window.
  expect(
    resolveRunningPageOpenTarget(page({ id: "win", threadId: "thread-other", windowed: true }), options),
  ).toEqual({ kind: "focus-window", browserId: "win" });

  expect(resolveRunningPageOpenTarget(page({ id: "same", threadId: "thread-current" }), options)).toEqual({
    kind: "select-tab",
    browserId: "same",
  });

  expect(resolveRunningPageOpenTarget(page({ id: "other", threadId: "thread-other" }), options)).toEqual({
    kind: "select-thread",
    threadId: "thread-other",
    browserId: "other",
  });

  // The owning conversation no longer exists: the row just vanishes on refresh.
  expect(resolveRunningPageOpenTarget(page({ id: "gone", threadId: "thread-gone" }), options)).toEqual({
    kind: "unavailable",
    browserId: "gone",
  });

  // A personal-scope page maps back to its project through the workspace partition.
  expect(
    resolveRunningPageOpenTarget(
      page({ id: "personal", threadId: browserPersonalScopeId("/workspace/two") }),
      options,
    ),
  ).toEqual({ kind: "switch-project", projectPath: "/workspace/two", browserId: "personal" });

  // Personal scope of an unknown project: leaving the active thread is the best effort.
  expect(
    resolveRunningPageOpenTarget(
      page({ id: "unknown-personal", threadId: `${ECO_BROWSER_PERSONAL_SCOPE_ID}:deadbeef` }),
      options,
    ),
  ).toEqual({ kind: "leave-thread", browserId: "unknown-personal" });
});

test("resources popover resolves project and worktree targets for running terminals", () => {
  const options = {
    activeWorkspacePath: "/workspace/one",
    projectPaths: ["/workspace/one", "/workspace/two"],
    threads: [
      { id: "thread-wt-a", worktreePath: "/worktrees/feat-a" },
      { id: "thread-wt-b", worktreePath: "/worktrees/feat-b" },
    ],
  };

  expect(resolveRunningTerminalOpenTarget({ workspacePath: "/workspace/one" }, options)).toEqual({
    kind: "current",
  });

  expect(resolveRunningTerminalOpenTarget({ workspacePath: "/workspace/two" }, options)).toEqual({
    kind: "switch-project",
    projectPath: "/workspace/two",
  });

  expect(
    resolveRunningTerminalOpenTarget(
      { workspacePath: "/worktrees/feat-b", threadId: "thread-wt-b" },
      options,
    ),
  ).toEqual({
    kind: "select-thread",
    threadId: "thread-wt-b",
  });

  // Worktree terminal without an explicit threadId still resolves via its worktree path.
  expect(resolveRunningTerminalOpenTarget({ workspacePath: "/worktrees/feat-a" }, options)).toEqual({
    kind: "select-thread",
    threadId: "thread-wt-a",
  });

  expect(resolveRunningTerminalOpenTarget({ workspacePath: "/workspace/removed" }, options)).toEqual({
    kind: "unavailable",
  });
});
