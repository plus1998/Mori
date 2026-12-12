import { browserPersonalScopeId, isPersonalBrowserScopeId, type BrowserInstanceView } from "../shared/browser";
import type {
  BackgroundTerminalTask,
  PiBashTask,
  ClaudeBackgroundTask,
  CodexBackgroundTerminal,
  TerminalSessionView,
} from "../shared/ipc";

export interface RunningTerminal extends TerminalSessionView {
  taskId?: string;
  threadId?: string;
  codexThreadId?: string;
  codexProcessId?: string;
  osPid?: number;
  cpuPercent?: number;
  rssKb?: number;
  claudeTaskId?: string;
  piTaskId?: string;
}

export function selectCodexBackgroundTerminalsForThread(
  terminals: readonly CodexBackgroundTerminal[],
  threadId?: string,
): CodexBackgroundTerminal[] {
  const normalizedThreadId = threadId?.trim();
  return normalizedThreadId ? terminals.filter((terminal) => terminal.threadId === normalizedThreadId) : [];
}

export function selectClaudeBackgroundTasksForThread(
  tasks: readonly ClaudeBackgroundTask[],
  threadId?: string,
): ClaudeBackgroundTask[] {
  const normalizedThreadId = threadId?.trim();
  return normalizedThreadId ? tasks.filter((task) => task.threadId === normalizedThreadId) : [];
}

export function selectPiBashTasksForThread(tasks: readonly PiBashTask[], threadId?: string): PiBashTask[] {
  const id = threadId?.trim();
  return id ? tasks.filter((task) => task.threadId === id) : [];
}

/**
 * Codex / Claude / PI agent terminals are owned by the agent runtime and have no
 * interactive PTY the workspace terminal panel can attach to. Everything else
 * (local shells, SSH sessions, background-task PTYs) maps to a terminal tab.
 */
export function isOpenableRunningTerminal(terminal: RunningTerminal): boolean {
  return !terminal.codexProcessId && !terminal.claudeTaskId && !terminal.piTaskId;
}

export type RunningTerminalOpenTarget =
  /** The terminal belongs to the workspace that is already active. */
  | { kind: "current" }
  /** The terminal belongs to another registered project workspace. */
  | { kind: "switch-project"; projectPath: string }
  /** The terminal belongs to an isolated worktree conversation. */
  | { kind: "select-thread"; threadId: string }
  /** The terminal's workspace is not currently reachable from projects or threads. */
  | { kind: "unavailable" };

export interface RunningTerminalThreadLocation {
  id: string;
  worktreePath?: string | undefined;
}

/**
 * Resolve how clicking an openable terminal in the resources popover should
 * surface its owning workspace (current workspace, another project, or an
 * isolated worktree conversation).
 */
export function resolveRunningTerminalOpenTarget(
  terminal: Pick<RunningTerminal, "workspacePath" | "threadId">,
  options: {
    activeWorkspacePath: string | undefined;
    projectPaths: readonly string[];
    threads: readonly RunningTerminalThreadLocation[];
  },
): RunningTerminalOpenTarget {
  const workspacePath = terminal.workspacePath;
  if (!workspacePath) {
    return { kind: "unavailable" };
  }
  if (workspacePath === options.activeWorkspacePath) {
    return { kind: "current" };
  }
  if (options.projectPaths.includes(workspacePath)) {
    return { kind: "switch-project", projectPath: workspacePath };
  }
  const byThreadId = terminal.threadId
    ? options.threads.find(
        (thread) => thread.id === terminal.threadId && thread.worktreePath === workspacePath,
      )
    : undefined;
  const matchedThread =
    byThreadId ?? options.threads.find((thread) => thread.worktreePath === workspacePath);
  if (matchedThread) {
    return { kind: "select-thread", threadId: matchedThread.id };
  }
  return { kind: "unavailable" };
}

export type RunningPageOpenTarget =
  /** A standalone browser window can be focused from any UI scope. */
  | { kind: "focus-window"; browserId: string }
  /** The page already belongs to the current UI scope. */
  | { kind: "select-tab"; browserId: string }
  /** The page belongs to another conversation; select it first. */
  | { kind: "select-thread"; threadId: string; browserId: string }
  /** The page belongs to a project's personal scope; switch to that project. */
  | { kind: "switch-project"; projectPath: string; browserId: string }
  /** Personal scope without a known project: leaving the active thread is the best effort. */
  | { kind: "leave-thread"; browserId: string }
  /** The owning conversation is gone; the row disappears on the next refresh. */
  | { kind: "unavailable"; browserId: string };

/**
 * How the resources popover should jump to a listed browser page. Main rejects
 * `browserFocus` across UI scopes, so a page owned by another conversation or
 * personal scope needs the renderer to re-scope first; the caller then defers
 * the actual open until the new scope is ready.
 */
export function resolveRunningPageOpenTarget(
  page: BrowserInstanceView,
  options: {
    browserScopeId: string;
    knownThreadIds: ReadonlySet<string>;
    projectPaths: readonly string[];
  },
): RunningPageOpenTarget {
  if (page.windowed) {
    return { kind: "focus-window", browserId: page.id };
  }
  if (page.threadId === options.browserScopeId) {
    return { kind: "select-tab", browserId: page.id };
  }
  if (isPersonalBrowserScopeId(page.threadId)) {
    const projectPath = options.projectPaths.find((path) => browserPersonalScopeId(path) === page.threadId);
    return projectPath
      ? { kind: "switch-project", projectPath, browserId: page.id }
      : { kind: "leave-thread", browserId: page.id };
  }
  if (!options.knownThreadIds.has(page.threadId)) {
    return { kind: "unavailable", browserId: page.id };
  }
  return { kind: "select-thread", threadId: page.threadId, browserId: page.id };
}

/** A background task and its PTY describe the same running terminal. */
export function collectRunningTerminals(
  sessions: readonly TerminalSessionView[],
  tasks: readonly BackgroundTerminalTask[],
  codexTerminals: readonly CodexBackgroundTerminal[] = [],
  claudeTasks: readonly ClaudeBackgroundTask[] = [],
  piTasks: readonly PiBashTask[] = [],
): RunningTerminal[] {
  const terminals = new Map<string, RunningTerminal>(
    sessions.map((session) => [session.sessionId, { ...session }]),
  );
  for (const task of tasks) {
    if (task.status !== "starting" && task.status !== "running") continue;
    const session = terminals.get(task.sessionId);
    terminals.set(task.sessionId, {
      ...session,
      sessionId: task.sessionId,
      workspacePath: task.workspacePath,
      kind: session?.kind ?? "command",
      label: task.label,
      taskId: task.taskId,
      ...(task.threadId ? { threadId: task.threadId } : {}),
    });
  }
  for (const terminal of codexTerminals) {
    const key = `codex:${terminal.codexThreadId}:${terminal.processId}`;
    terminals.set(key, {
      sessionId: key,
      workspacePath: terminal.workspacePath,
      kind: "command",
      label: terminal.command.split(/\r?\n/, 1)[0]?.trim() || terminal.command,
      threadId: terminal.threadId,
      codexThreadId: terminal.codexThreadId,
      codexProcessId: terminal.processId,
      ...(terminal.osPid !== undefined && { osPid: terminal.osPid }),
      ...(terminal.cpuPercent !== undefined && { cpuPercent: terminal.cpuPercent }),
      ...(terminal.rssKb !== undefined && { rssKb: terminal.rssKb }),
    });
  }
  for (const task of claudeTasks) {
    const key = `claude:${task.threadId}:${task.taskId}`;
    terminals.set(key, {
      sessionId: key,
      workspacePath: task.workspacePath,
      kind: "command",
      label: task.label,
      threadId: task.threadId,
      claudeTaskId: task.taskId,
    });
  }
  for (const task of piTasks) {
    const key = `pi:${task.threadId}:${task.taskId}`;
    terminals.set(key, {
      sessionId: key,
      workspacePath: task.workspacePath,
      kind: "command",
      label: task.label,
      threadId: task.threadId,
      piTaskId: task.taskId,
    });
  }
  return [...terminals.values()];
}
