import { createHash } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ANTIGRAVITY_ACCOUNT_AGENT_ROOTS,
  ANTIGRAVITY_WORKSPACE_AGENT_ROOTS,
  type AntigravityAgentInfo,
} from "../shared/antigravity-agents";
import {
  listDiscoveredAntigravityAgents,
  resolveWorkspaceDiscoveryChain,
  scanAntigravityAgentsDir,
} from "./antigravity-agents-discovery";

export interface AntigravityAgentFilesContext {
  projectPath: string;
  workspacePath: string;
  accountDir?: string;
  accountId?: string;
  exclusiveWorktree: boolean;
}
export type AntigravityAgentFileScope = "project" | "session";
export type AntigravityAgentFileAction = "delete" | "disable" | "restore";
export type AntigravityRoleWriteGuard = <T>(
  write: () => Promise<T>, options?: { atomicNoOverwrite?: true; recheckSessionReservation?: true },
) => Promise<T>;
const unguardedRoleWrite: AntigravityRoleWriteGuard = (write) => write();
export interface AntigravityAgentFileRole { id: string; name: string; description: string; prompt: string }
export interface AntigravityAgentFileRow extends AntigravityAgentInfo {
  ref: string;
  shadowed: boolean;
  outsideWorktree?: true;
  disabled: boolean;
  draftOnly?: true;
  conflictsWith?: readonly { source: AntigravityAgentInfo["source"] | "builtin"; filePath?: string }[];
  canDelete: boolean;
  canDisable: boolean;
  canRestore: boolean;
}
const STANDARD = path.join(".agents", "agents");
const DRAFT = path.join(".mori", "agy-drafts");
const PARK = path.join(".mori", "agy-disabled");
const inDirectory = (entry: string | undefined, directory: string) =>
  Boolean(entry?.startsWith(path.normalize(directory) + path.sep));
function inside(root: string, file: string): string | undefined {
  const rel = path.relative(root, file);
  return rel && !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep) ? rel : undefined;
}
function missing(e: unknown): boolean { return (e as NodeJS.ErrnoException)?.code === "ENOENT"; }
async function stat(file: string) { return fs.lstat(file).catch(e => { if (missing(e)) return undefined; throw e; }); }
/** Check each app-owned component before any enumeration or mutation. */
async function checkedDirectory(root: string, rel: string, create: boolean): Promise<string> {
  const resolved = await fs.realpath(root);
  const target = path.resolve(resolved, rel);
  if (target === resolved) return resolved;
  const relative = inside(resolved, target);
  if (!relative) throw new Error("Antigravity agent file is outside its selected directory.");
  let current = resolved;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    let s = await stat(current);
    if (!s && create) {
      await fs.mkdir(current, { mode: 0o700 }).catch(e => { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; });
      s = await stat(current);
    }
    if (!s?.isDirectory() || s.isSymbolicLink()) throw new Error("Antigravity agent folder is unavailable or symlinked.");
  }
  return target;
}

async function checked(root: string, rel: string, create: boolean): Promise<string> {
  const relative = path.normalize(rel);
  if (!rel || relative === "." || relative === ".." || path.isAbsolute(relative))
    throw new Error("Antigravity agent file is outside its selected directory.");
  const dir = await checkedDirectory(root, path.dirname(relative), create);
  const target = path.join(dir, path.basename(relative));
  const leaf = await stat(target);
  if (leaf && (!leaf.isFile() || leaf.isSymbolicLink() || leaf.nlink !== 1)) {
    throw new Error("Antigravity agent must be an unlinked regular file.");
  }
  return target;
}
const normalized = (name: string) => name.trim().toLowerCase();
async function reference(agent: AntigravityAgentInfo, disabled: boolean): Promise<string> {
  const s = await stat(agent.filePath);
  let content: string | undefined;
  if (s?.isFile() && s.nlink === 1 && s.size <= 1_000_000) {
    const f = await fs.open(agent.filePath, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(() => undefined);
    if (f) try {
      const current = await f.stat();
      if (current.isFile() && current.ino === s.ino && current.dev === s.dev && current.size === s.size) {
        const bytes = Buffer.alloc(s.size);
        const read = await f.read(bytes, 0, bytes.length, 0);
        if (read.bytesRead === bytes.length) content = createHash("sha256").update(bytes).digest("hex");
      }
    } finally { await f.close(); }
  }
  return createHash("sha256").update(JSON.stringify(
    [agent.source, agent.filePath, disabled, s?.dev, s?.ino, s?.mtimeMs, s?.ctimeMs, s?.size, content],
  )).digest("hex");
}
async function simpleDiscovery(context: AntigravityAgentFilesContext, workspace: string): Promise<boolean> {
  if (!context.accountDir || !context.accountId) return false;
  for (const base of await resolveWorkspaceDiscoveryChain(workspace)) {
    for (const rel of ANTIGRAVITY_WORKSPACE_AGENT_ROOTS) {
      const dir = path.join(base, rel);
      if ((await stat(path.dirname(dir)))?.isSymbolicLink() || (await stat(dir))?.isSymbolicLink() ||
          await stat(path.join(path.dirname(dir), "agents.json"))) return false;
    }
    // Workspace user-specific discovery can introduce a fallback not present in the simple roster.
    if (await stat(path.join(base, ".gemini", "config.json"))) return false;
  }
  for (const rel of ANTIGRAVITY_ACCOUNT_AGENT_ROOTS) {
    const dir = path.join(context.accountDir, rel);
    if ((await stat(path.dirname(dir)))?.isSymbolicLink() || (await stat(dir))?.isSymbolicLink() ||
        await stat(path.join(path.dirname(dir), "agents.json"))) return false;
  }
  return true;
}
async function inventory(context: AntigravityAgentFilesContext) {
  const workspace = await fs.realpath(context.workspacePath);
  const project = await fs.realpath(context.projectPath);
  const exclusive = context.exclusiveWorktree && workspace !== project;
  const discovered = await listDiscoveredAntigravityAgents({ ...context, workspacePath: workspace, includeShadowed: true });
  const all = discovered.agents;
  const supplemental = workspace === project ? [] :
    (await listDiscoveredAntigravityAgents({ workspacePath: project, includeShadowed: true })).agents
      .filter(row => !all.some(other => other.filePath === row.filePath));
  const canPark = exclusive && await simpleDiscovery(context, workspace);
  const scanManagedDirectory = async (root: string, rel: string, rootRel: string) => {
    const dir = await checkedDirectory(root, rel, false).catch(() => undefined);
    return dir ? scanAntigravityAgentsDir(dir, "project", rootRel) : [];
  };
  const retired = exclusive ? (await Promise.all(ANTIGRAVITY_WORKSPACE_AGENT_ROOTS.map(rel =>
    scanManagedDirectory(workspace, path.join(PARK, rel), rel)))).flat() : [];
  const drafts = (await Promise.all((workspace === project ? [project] : [workspace, project]).map(root =>
    scanManagedDirectory(root, DRAFT, DRAFT)))).flat();
  const winners = new Map(all.map(row => [normalized(row.name), row.filePath]));
  const rows = await Promise.all([...all, ...supplemental, ...retired, ...drafts].map(async (row): Promise<AntigravityAgentFileRow> => {
    const disabled = retired.includes(row);
    const draftOnly = drafts.includes(row);
    const outsideWorktree = supplemental.includes(row) || draftOnly && workspace !== project && Boolean(inside(project, row.filePath)) && !inside(workspace, row.filePath);
    const fromWorkspace = inside(workspace, row.filePath);
    const fromProject = inside(project, row.filePath);
    const safe = row.source === "project" && await checked(disabled || !fromProject ? workspace : project,
      (disabled || !fromProject ? fromWorkspace : fromProject) ?? "", false).then(() => true, () => false);
    const conflicts = [...all, ...supplemental].filter(other =>
      other.filePath !== row.filePath && normalized(other.name) === normalized(row.name))
      .map(other => ({ source: other.source, filePath: other.filePath }));
    const hasBuiltin = discovered.builtins.some(name => name === normalized(row.name));
    const conflictsWith = [...conflicts, ...(hasBuiltin ? [{source:"builtin" as const}] : [])];
    return {
      ...row, ...(draftOnly ? { draftOnly: true as const } : {}), ...(conflictsWith.length ? { conflictsWith } : {}), ref: await reference(row, disabled), disabled,
      shadowed: !draftOnly && !disabled && !outsideWorktree && winners.get(normalized(row.name)) !== row.filePath,
      ...(outsideWorktree ? { outsideWorktree: true as const } : {}),
      canDelete: safe && !disabled && Boolean((fromProject && (workspace === project || !fromWorkspace)) ||
        (draftOnly && exclusive && inDirectory(fromWorkspace, DRAFT))),
      canDisable: safe && row.subagent && canPark && !disabled && inDirectory(fromWorkspace, row.rootRel) &&
        all.filter(other => normalized(other.name) === normalized(row.name)).length === 1 &&
        !discovered.builtins.some(name => name === normalized(row.name)),
      canRestore: safe && disabled,
    };
  }));
  return { workspace, project, exclusive, discovered, rows };
}
export async function listAntigravityAgentFiles(context: AntigravityAgentFilesContext) {
  const { discovered, rows, exclusive, project, workspace } = await inventory(context);
  return { ...discovered, workspacePath: workspace, projectPath: project, agents: rows, exclusiveWorktree: exclusive };
}

/** File scope is derived from the actual reserved directory, not from a
 * reusable library role that may have been renamed/deleted since export. */
export function isAntigravitySessionDraft(
  context: AntigravityAgentFilesContext, row: AntigravityAgentFileRow,
): boolean {
  return Boolean(context.exclusiveWorktree && context.workspacePath !== context.projectPath &&
    row.source === "project" && row.draftOnly &&
    inDirectory(inside(context.workspacePath, row.filePath), DRAFT));
}

/** Called under the worktree lock after a successful removal. Empty folders
 * are harmless; unknown files, custom discovery, and linked paths keep the
 * reservation. Native files identical to the registered project are shared. */
export async function canReleaseAntigravitySessionRoles(worktree: string, project: string): Promise<boolean> {
  const resolvedProject = await fs.realpath(project);
  if (worktree === resolvedProject || await fs.realpath(worktree) !== worktree) return false;
  const worktreeIdentity = await fs.lstat(worktree);
  if (!worktreeIdentity.isDirectory()) return false;

  const entry = async (base: string, rel: string) => {
    let current = base;
    const parts = path.normalize(rel).split(path.sep);
    for (const [index, part] of parts.entries()) {
      current = path.join(current, part);
      const info = await stat(current);
      if (!info) return;
      if (info.isSymbolicLink() || (index < parts.length - 1 && !info.isDirectory()))
        throw new Error("Cannot verify Antigravity role directory.");
      if (index === parts.length - 1) return info;
    }
  };
  const digest = async (base: string, rel: string, info: NonNullable<Awaited<ReturnType<typeof entry>>>) => {
    if (!info.isFile() || info.nlink !== 1 || info.size > 1_000_000) return;
    const handle = await fs.open(path.join(base, rel), constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
      const current = await handle.stat();
      if (!current.isFile() || current.nlink !== 1 || current.ino !== info.ino ||
          current.dev !== info.dev || current.size !== info.size) return;
      const bytes = Buffer.alloc(info.size);
      if ((await handle.read(bytes, 0, bytes.length, 0)).bytesRead !== bytes.length) return;
      const after = await handle.stat();
      if (after.ctimeMs !== info.ctimeMs || after.mtimeMs !== info.mtimeMs) return;
      return createHash("sha256").update(bytes).digest("hex");
    } finally { await handle.close(); }
  };
  let remaining = 4096;
  const clear = async (rel: string, compareProject: boolean, depth = 0): Promise<boolean> => {
    if (--remaining < 0 || depth > 12) return false;
    const info = await entry(worktree, rel);
    if (!info) return true;
    if (info.isDirectory()) {
      for (const name of await fs.readdir(path.join(worktree, rel))) {
        if (!await clear(path.join(rel, name), compareProject, depth + 1)) return false;
      }
      return true;
    }
    if (!compareProject) return false;
    const shared = await entry(resolvedProject, rel);
    if (!shared) return false;
    const ownHash = await digest(worktree, rel, info);
    return Boolean(ownHash && ownHash === await digest(resolvedProject, rel, shared));
  };

  try {
    if (!await clear(DRAFT, false) || !await clear(PARK, false)) return false;
    if (await entry(worktree, path.join(".gemini", "config.json"))) return false;
    for (const root of ANTIGRAVITY_WORKSPACE_AGENT_ROOTS) {
      if (await entry(worktree, path.join(path.dirname(root), "agents.json")) || !await clear(root, true))
        return false;
    }
    const after = await fs.lstat(worktree);
    return after.isDirectory() && after.dev === worktreeIdentity.dev && after.ino === worktreeIdentity.ino;
  } catch {
    return false;
  }
}

export function antigravityExportName(roleId: string): string {
  return "mori-" + createHash("sha256").update(roleId).digest("hex").slice(0, 16);
}

/** Display association only. Mutations must still validate the current file reference. */
export function antigravityExportScope(context: AntigravityAgentFilesContext, row: AntigravityAgentFileRow) {
  if (row.source !== "project" || !/^mori-[0-9a-f]{16}$/u.test(row.name)) return;
  const relative = path.join(row.draftOnly ? DRAFT : STANDARD, row.name + ".md");
  if (!row.disabled && row.filePath === path.join(context.projectPath, relative)) return "project";
  if (context.exclusiveWorktree &&
      row.filePath === path.join(context.workspacePath, row.disabled ? PARK : "", relative)) return "session";
}

export async function exportAntigravityAgentFile(
  context: AntigravityAgentFilesContext, scope: AntigravityAgentFileScope, role: AntigravityAgentFileRole,
  commit: AntigravityRoleWriteGuard = unguardedRoleWrite,
) {
  if (scope !== "project" && scope !== "session") throw new Error("Invalid Antigravity agent export scope.");
  if (!role.id.trim() || !role.name.trim() || !role.prompt.trim() || role.prompt.length > 500_000) {
    throw new Error("Antigravity agent role is incomplete or too large.");
  }
  const state = await inventory(context);
  if (scope === "session" && !state.exclusive) throw new Error("This session needs an exclusive worktree.");
  const root = scope === "project" ? state.project : state.workspace;
  const name = antigravityExportName(role.id);
  const conflicts = state.rows.filter(row => normalized(row.name) === name);
  if (conflicts.length || state.discovered.builtins.some(role => role === name))
    throw new Error("An Antigravity role with this name already exists (" +
      [...new Set(conflicts.map(row => row.source))].join(", ") + "). No file was replaced.");
  const filePath = await checked(root, path.join(DRAFT, name + ".md"), true);
  const quote = (s: string) => JSON.stringify(s).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const description = (role.name.trim() + (role.description.trim() ? ": " + role.description.trim() : "")).replace(/[\r\n]+/g, " ").slice(0, 320);
  // This is deliberately inert until a supported runtime proves the isolation.
  // The advertised schema is a candidate, not an observed permission boundary.
  const data = ["---", "name: " + quote(name), "description: " + quote(description), "mainAgent: false",
    "subagent: false", "model: inherit", "excludeDefaultComponents: true",
    "tools:", "  - read_file", "  - send_message", "commandExecutionPolicy: off", "mcpServers: []",
    "---", "", role.prompt.trim(), ""].join("\n");
  // Write fully before publishing. Hard-link is atomic and fails if the destination already exists.
  const tmp = filePath + ".mori-tmp-" + globalThis.crypto.randomUUID();
  await fs.writeFile(tmp, data, { flag: "wx", mode: 0o600 });
  try {
    await commit(() => fs.link(tmp, filePath), { atomicNoOverwrite: true });
  } finally {
    await fs.unlink(tmp);
  }
  return {filePath, name, draftOnly: true as const};
}

export async function mutateAntigravityAgentFile(
  context: AntigravityAgentFilesContext, action: AntigravityAgentFileAction, ref: string,
  commit: AntigravityRoleWriteGuard = unguardedRoleWrite,
) {
  const state = await inventory(context);
  const row = state.rows.find(item => item.ref === ref);
  if (!row) throw new Error("This Antigravity agent changed. Refresh the list and try again.");
  if (action === "delete" && row.canDelete) {
    const sessionDraft = isAntigravitySessionDraft({
      workspacePath: state.workspace, projectPath: state.project, exclusiveWorktree: state.exclusive,
    }, row);
    const deleteRoot = sessionDraft ? state.workspace : state.project;
    const source = await checked(deleteRoot, inside(deleteRoot, row.filePath)!, false);
    if (await reference(row, false) !== ref) throw new Error("Antigravity agent changed.");
    await commit(() => fs.unlink(source), sessionDraft ? { recheckSessionReservation: true } : undefined);
    return { filePath: source };
  }
  if (action === "disable" && row.canDisable) {
    const rel = inside(state.workspace, row.filePath)!;
    const src = await checked(state.workspace, rel, false);
    const dest = await checked(state.workspace, path.join(PARK, rel), true);
    if (await reference(row, false) !== ref) throw new Error("Antigravity agent changed.");
    await moveWithoutOverwrite(src, dest, commit);
    return { filePath: dest };
  }
  if (action === "restore" && row.canRestore) {
    const rel = inside(path.join(state.workspace, PARK), row.filePath);
    if (!rel || !inDirectory(rel, row.rootRel)) throw new Error("Invalid parked Antigravity role.");
    const src = await checked(state.workspace, path.join(PARK, rel), false);
    const dest = await checked(state.workspace, rel, true);
    if (await reference(row, true) !== ref) throw new Error("Antigravity agent changed.");
    await moveWithoutOverwrite(src, dest, commit, true);
    return { filePath: dest };
  }
  throw new Error("Antigravity agent operation is not available for this file or workspace.");
}
async function moveWithoutOverwrite(
  src: string, dest: string, commit: AntigravityRoleWriteGuard, restored = false,
) {
  await commit(() => fs.link(src, dest), {
    atomicNoOverwrite: true, ...(restored && { recheckSessionReservation: true }),
  });
  try { await fs.unlink(src); } catch (e) { await fs.unlink(dest); throw e; }
}
