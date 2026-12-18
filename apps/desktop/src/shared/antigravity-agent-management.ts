import type { AntigravityAgentInfo, AntigravityBuiltinSubagentType } from "./antigravity-agents";

/** Lives in the verified Git worktree administration directory, outside the checkout. */
export const ANTIGRAVITY_SESSION_AGENTS_MARKER = "mori-antigravity-session-agents-owner";

export interface AntigravityAgentsViewRequest {
  threadId?: string;
  /** Mori's project registry is keyed by the absolute project root (not the active worktree). */
  projectId?: string;
  /** A scope witness only; the desktop resolves the actual project and cwd. */
  projectPath?: string;
  accountId?: string;
}
export interface AntigravityManagedAgentFile extends AntigravityAgentInfo {
  ref: string;
  /** Present only for a discovered, named export in its expected folder. Not an execution grant. */
  moriExport?: { roleId: string; scope: "session" | "project"; legacyName?: string };
  shadowed: boolean;
  /** Same-name entries from known file sources or built-ins; precedence may include unverified sources. */
  conflictsWith?: readonly { source: AntigravityAgentInfo["source"] | "builtin"; filePath?: string }[];
  draftOnly?: true;
  outsideWorktree?: true;
  disabled: boolean;
  canDelete: boolean;
  canDisable: boolean;
  canRestore: boolean;
}
/** An explanatory view field, never trusted for write permission. */
export type AntigravitySessionRoleBlocker = "noThread" | "noExclusiveWorktree" | "differentDirectory" | "running" | "noAccount";

export interface AntigravityAgentsManagedView {
  workspacePath: string;
  projectPath: string;
  accountId?: string;
  exclusiveWorktree: boolean;
  canWriteSession: boolean;
  sessionRoleBlocker?: AntigravitySessionRoleBlocker;
  canWriteProject: boolean;
  agents: AntigravityManagedAgentFile[];
  builtins: readonly AntigravityBuiltinSubagentType[];
  moriRoles: Array<{ id: string; name: string; description: string }>;
}
export type AntigravityAgentManagementRequest =
  | { context: AntigravityAgentsViewRequest; action: "export"; roleId: string; scope: "session" | "project" }
  | { context: AntigravityAgentsViewRequest; action: "delete" | "disable" | "restore"; ref: string };
export interface AntigravityAgentManagementResult {
  changed: boolean;
  view: AntigravityAgentsManagedView;
  /** Explicit export result; display the native name that can be requested. */
  exported?: { name: string; filePath: string; draftOnly?: true };
}
