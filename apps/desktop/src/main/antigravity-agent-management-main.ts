import fs from "node:fs/promises";
import path from "node:path";
import { CODING_AGENT_TEMPLATE_IDS, isRetiredMoriTemplateId, type AgentTemplate } from "../shared/agent-orchestration";
import type { ThreadSummary } from "../shared/ipc";
import type {
  AntigravityAgentManagementRequest, AntigravityAgentManagementResult, AntigravityAgentsManagedView,
  AntigravityAgentsViewRequest, AntigravitySessionRoleBlocker,
} from "../shared/antigravity-agent-management";
import {
  antigravityExportName, antigravityExportScope, exportAntigravityAgentFile, isAntigravitySessionDraft,
  listAntigravityAgentFiles, mutateAntigravityAgentFile,
  type AntigravityAgentFilesContext, type AntigravityRoleWriteGuard,
} from "./antigravity-agent-files";

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const own = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every(key => keys.includes(key));
const ident = (value: unknown, limit = 256): value is string => typeof value === "string" &&
  value.length > 0 && value.length <= limit && !/[\x00-\x1f]/u.test(value) && value.trim() === value;

export function parseAntigravityAgentsViewRequest(value: unknown): AntigravityAgentsViewRequest {
  if (!record(value) || !own(value, ["threadId", "projectId", "projectPath", "accountId"]) ||
      (value.threadId !== undefined && !ident(value.threadId)) ||
      (value.accountId !== undefined && (!ident(value.accountId) || !/^agy_[0-9a-f-]{36}$/u.test(value.accountId))) ||
      (value.projectId !== undefined && (!ident(value.projectId, 4096) || !path.isAbsolute(value.projectId))) ||
      (value.projectPath !== undefined && (!ident(value.projectPath, 4096) || !path.isAbsolute(value.projectPath)))) {
    throw new Error("Invalid Antigravity role scope.");
  }
  return {
    ...(typeof value.threadId === "string" ? { threadId: value.threadId } : {}),
    ...(typeof value.projectId === "string" ? { projectId: value.projectId } : {}),
    ...(typeof value.projectPath === "string" ? { projectPath: value.projectPath } : {}),
    ...(typeof value.accountId === "string" ? { accountId: value.accountId } : {}),
  };
}

export function parseAntigravityAgentManagementRequest(value: unknown): AntigravityAgentManagementRequest {
  if (!record(value)) throw new Error("Invalid Antigravity role request.");
  const context = parseAntigravityAgentsViewRequest(value.context);
  if (value.action === "export" && own(value, ["action", "scope", "roleId", "context"]) &&
      (value.scope === "project" || value.scope === "session") && ident(value.roleId, 512)) {
    return { context, action: value.action, scope: value.scope, roleId: value.roleId };
  }
  if ((value.action === "delete" || value.action === "disable" || value.action === "restore") &&
      own(value, ["action", "ref", "context"]) && typeof value.ref === "string" && /^[0-9a-f]{64}$/u.test(value.ref)) {
    return { context, action: value.action, ref: value.ref };
  }
  throw new Error("Invalid Antigravity role operation.");
}

export type AntigravityAgentsManagementDeps = {
  /** Returns the registered root for an exact project identity. Never substitutes the active workspace. */
  registeredProject: (projectId: string) => string | undefined;
  assertProjectAccess: (projectPath: string, threadId?: string) => Promise<void>;
  getThread: (threadId: string) => ThreadSummary | undefined;
  resolveThreadWorktree: (threadId: string) => Promise<{ cwd: string; isolated: boolean }>;
  worktreeIsExclusive: (thread: ThreadSummary) => boolean;
  getSessionCwd: (threadId: string) => string | undefined;
  isIdle: (threadId: string) => boolean;
  isProjectIdle: (projectPath: string) => boolean | Promise<boolean>;
  accountDirectory: (id: string) => string | undefined;
  agentTemplates: () => Pick<AgentTemplate, "id" | "name" | "description" | "prompt">[];
  withSessionChange: <T>(threadId: string, cwd: string,
    run: (commitRoleWrite: AntigravityRoleWriteGuard) => Promise<T>) => Promise<T>;
  reviewDelete: (filePath: string) => Promise<boolean>;
  didChange: (scope: AntigravityAgentFilesContext, threadId: string | undefined, sessionOnly: boolean, nativeDiscoveryChanged: boolean) => void;
};

export function createAntigravityAgentsManagement(deps: AntigravityAgentsManagementDeps) {
  function boundProject(request: AntigravityAgentsViewRequest) {
    const thread = request.threadId ? deps.getThread(request.threadId) : undefined;
    if (request.threadId && (!thread || thread.coreKind !== "acp" || thread.acpAgentId !== "antigravity"))
      throw new Error("This conversation is not an Antigravity ACP conversation.");
    // Before first send, the draft refers to a sidebar project. After first send the
    // stored conversation is authoritative, regardless of which sidebar row is selected.
    // Older renderers only send projectPath; look it up as an identity, never use it as a root directly.
    const key = thread?.workspacePath ?? request.projectId ?? request.projectPath;
    if (!key) throw new Error("Open a project before managing its Antigravity roles.");
    const id = path.resolve(key);
    if ([request.projectId, request.projectPath].some(witness => witness && path.resolve(witness) !== id))
      throw new Error("The selected Antigravity project has changed.");
    const hostProject = thread?.workspacePath ?? deps.registeredProject(id);
    if (!hostProject) throw new Error("The selected Antigravity project is not registered. Refresh the project list.");
    if (path.resolve(hostProject) !== id) throw new Error("The selected Antigravity project has changed.");
    return { thread, hostProject };
  }
  const oldExports = new Map(Object.entries(CODING_AGENT_TEMPLATE_IDS).map(([key, id]) =>
    [antigravityExportName(id), { id, name: key[0]!.toUpperCase() + key.slice(1) }]));
  const selectable = () => deps.agentTemplates().filter(t => !isRetiredMoriTemplateId(t.id));
  async function state(request: AntigravityAgentsViewRequest) {
    const { thread, hostProject } = boundProject(request);
    const projectPath = await fs.realpath(hostProject);
    const location = thread ? await deps.resolveThreadWorktree(thread.id) : undefined;
    const workspacePath = location ? await fs.realpath(location.cwd) : projectPath;
    // resolveThreadWorktree already checks the actual cwd. The supplemental
    // project scan and the sidebar path without a conversation also need a check.
    if (!location || workspacePath !== projectPath) await deps.assertProjectAccess(projectPath, thread?.id);
    const ownedAccountId = thread?.runtimeConfig?.antigravityAccountId;
    if (thread && request.accountId !== undefined && request.accountId !== ownedAccountId)
      throw new Error("The Antigravity account bound to this conversation has changed.");
    const accountId = thread ? ownedAccountId : request.accountId;
    const candidate = accountId ? deps.accountDirectory(accountId) : undefined;
    const accountDir = candidate && await fs.lstat(candidate).then(result => result.isDirectory() && !result.isSymbolicLink(), () => false)
      ? candidate : undefined;
    if (accountId && !accountDir) throw new Error("The selected Antigravity account directory is unavailable.");
    const exclusiveWorktree = Boolean(thread && location?.isolated && workspacePath !== projectPath && deps.worktreeIsExclusive(thread));
    const storedCwd = thread && deps.getSessionCwd(thread.id);
    const sameNativeSession = !storedCwd || await fs.realpath(storedCwd).catch(() => undefined) === workspacePath;
    const idle = !thread || deps.isIdle(thread.id);
    const sessionRoleBlocker: AntigravitySessionRoleBlocker | undefined = !thread ? "noThread"
      : !exclusiveWorktree ? "noExclusiveWorktree"
      : !sameNativeSession ? "differentDirectory"
      : !idle ? "running"
      : !accountDir ? "noAccount"
      : undefined;
    const canWriteSession = sessionRoleBlocker === undefined;
    const files: AntigravityAgentFilesContext = {
      projectPath,
      workspacePath,
      exclusiveWorktree,
      ...(accountId ? { accountId } : {}),
      ...(accountDir ? { accountDir } : {}),
    };
    const listing = await listAntigravityAgentFiles(files);
    const moriRoles = selectable().filter(t => t.name.trim() && t.prompt.trim()).map(({ id, name, description }) => ({ id, name, description }));
    const exportIds = new Map(moriRoles.map(role => [antigravityExportName(role.id), role.id]));
    // Previously exported files keep their original scope / mutation checks, but
    // the catalog above will never offer the retired roles for a new export.
    const canWriteProject = idle && await deps.isProjectIdle(projectPath);
    const view: AntigravityAgentsManagedView = {
      ...listing, exclusiveWorktree, canWriteSession, canWriteProject, moriRoles,
      ...(sessionRoleBlocker ? { sessionRoleBlocker } : {}),
      agents: listing.agents.map(row => {
        const legacy = oldExports.get(row.name);
        const roleId = exportIds.get(row.name) ?? legacy?.id;
        const scope = roleId && antigravityExportScope(files, row);
        return {
          ...row, ...(roleId && scope ? { moriExport: { roleId, scope, ...(legacy ? { legacyName: legacy.name } : {}) } } : {}),
          canDisable: row.canDisable && canWriteSession,
          canRestore: row.canRestore && canWriteSession,
          canDelete: row.canDelete && (isAntigravitySessionDraft(files, row) ? canWriteSession : canWriteProject),
        };
      }),
    };
    return { files, view };
  }
  function sameScope(a: AntigravityAgentFilesContext, b: AntigravityAgentFilesContext) {
    return a.projectPath === b.projectPath && a.workspacePath === b.workspacePath && a.accountId === b.accountId;
  }
  async function apply(payload: unknown): Promise<AntigravityAgentManagementResult> {
    const request = parseAntigravityAgentManagementRequest(payload);
    const original = await state(request.context);
    const sessionOnly = request.action === "disable" || request.action === "restore" ||
      (request.action === "export" && request.scope === "session") ||
      (request.action === "delete" && original.view.agents.some(
        row => row.ref === request.ref && isAntigravitySessionDraft(original.files, row),
      ));
    if (sessionOnly ? !original.view.canWriteSession : !original.view.canWriteProject)
      throw new Error("The Antigravity role scope is busy or not exclusive.");
    if (request.action === "delete") {
      const target = original.view.agents.find(row => row.ref === request.ref && row.canDelete);
      if (!target || target.source !== "project") throw new Error("That project role file cannot be deleted.");
      if (!await deps.reviewDelete(target.filePath)) return { changed: false, view: (await state(request.context)).view };
    }
    const current = await state(request.context);
    if (!sameScope(original.files, current.files) ||
        (sessionOnly ? !current.view.canWriteSession : !current.view.canWriteProject)) {
      throw new Error("The Antigravity role scope changed. Reopen it and try again.");
    }
    // Reject stale/unknown controls before marking a worktree as session-owned.
    if (request.action === "export") {
      if (!selectable().some(t => t.id === request.roleId && t.prompt.trim() && t.name.trim()))
        throw new Error("That Mori role is no longer available.");
    } else {
      const row = current.view.agents.find(item => item.ref === request.ref);
      if (!row || (request.action === "delete" && !row.canDelete) ||
          (request.action === "disable" && !row.canDisable) || (request.action === "restore" && !row.canRestore)) {
        throw new Error("That Antigravity role changed. Refresh the list and try again.");
      }
    }
    const perform = async (commitRoleWrite?: AntigravityRoleWriteGuard) => {
      const folder = current.files;
      if (!sessionOnly && !await deps.isProjectIdle(folder.projectPath))
        throw new Error("Another Antigravity conversation is running in this project. No file was changed.");
      // The project might have been removed/rebound while the confirmation or busy checks ran.
      const { hostProject } = boundProject(request.context);
      if (await fs.realpath(hostProject) !== folder.projectPath)
        throw new Error("The selected Antigravity project has changed.");
      await deps.assertProjectAccess(folder.projectPath, request.context.threadId);
      if (request.context.threadId) {
        const thread = deps.getThread(request.context.threadId);
        if (!thread || thread.coreKind !== "acp" || thread.acpAgentId !== "antigravity" ||
            thread.runtimeConfig?.antigravityAccountId !== folder.accountId || !deps.isIdle(thread.id)) {
          throw new Error("The Antigravity account or conversation changed. Try again.");
        }
      }
      let exported: AntigravityAgentManagementResult["exported"];
      let nativeDiscoveryChanged = false;
      if (request.action === "export") {
        const role = selectable().find(t => t.id === request.roleId);
        if (!role) throw new Error("That Mori role is no longer available.");
        exported = await exportAntigravityAgentFile(folder, request.scope, role, commitRoleWrite);
      } else {
        const row = current.view.agents.find(item => item.ref === request.ref);
        if (!row || (request.action === "delete" && !row.canDelete) ||
            (request.action === "disable" && !row.canDisable) || (request.action === "restore" && !row.canRestore)) {
          throw new Error("That Antigravity role changed. Refresh the list and try again.");
        }
        await mutateAntigravityAgentFile(folder, request.action, request.ref, commitRoleWrite);
        nativeDiscoveryChanged = !row.draftOnly;
      }
      deps.didChange(folder, request.context.threadId, sessionOnly, nativeDiscoveryChanged);
      return exported;
    };
    // Worktree resolution itself takes the worktree lock. Refresh the view only outside that lock.
    const exported = sessionOnly
      ? await deps.withSessionChange(request.context.threadId!, current.files.workspacePath, perform)
      : await perform();
    return { changed: true, view: (await state(request.context)).view, ...(exported ? { exported } : {}) };
  }
  return { get: async (payload: unknown) => (await state(parseAntigravityAgentsViewRequest(payload))).view, apply };
}
