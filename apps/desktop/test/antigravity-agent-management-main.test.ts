import { createBuiltInAgentTemplates } from "../src/shared/agent-orchestration";
import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAntigravityAgentsManagement } from "../src/main/antigravity-agent-management-main";
import type { ThreadSummary } from "../src/shared/ipc";

const ACCOUNT = "agy_123e4567-e89b-12d3-a456-426614174000";
const ANOTHER = "agy_123e4567-e89b-12d3-a456-426614174001";
async function fixture(run: (item: Awaited<ReturnType<typeof make>>) => Promise<void>) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-management-")));
  try { await run(await make(root)); } finally { await fs.rm(root, { recursive: true, force: true }); }
}
async function make(root: string) {
  const projectPath = path.join(root, "project"), worktree = path.join(root, "isolated"), account = path.join(root, "current");
  for (const folder of [projectPath, worktree, account]) await fs.mkdir(folder);
  await fs.mkdir(path.join(projectPath, ".git"));
  await fs.writeFile(path.join(worktree, ".git"), "gitdir: fixture\n");
  const put = async (folder: string, name: string) => {
    const abs = path.join(folder, ".agents", "agents", name + ".md");
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, "---\nname: " + name + "\ndescription: fixture\nsubagent: true\n---\nexample\n");
    return abs;
  };
  const thread = { id: "t", workspacePath: projectPath, coreKind: "acp", acpAgentId: "antigravity",
    runtimeConfig: { antigravityAccountId: ACCOUNT } } as ThreadSummary;
  const request = { threadId: thread.id, projectId: projectPath, projectPath, accountId: ACCOUNT };
  const registry = new Map([[projectPath, projectPath]]);
  let cwd = worktree, owned = true, idle = true, deniedProject: string | undefined;
  let originalSession: string | undefined;
  let approve = async (_file: string) => true;
  const confirmations: string[] = [], locks: string[] = [], mutations: boolean[] = [], nativeChanges: boolean[] = [];
  const service = createAntigravityAgentsManagement({
    registeredProject: (id) => registry.get(id), getThread: id => id === thread.id ? thread : undefined,
    assertProjectAccess: async (project) => { if (project === deniedProject) throw new Error("private checkout"); },
    resolveThreadWorktree: async () => ({ cwd, isolated: cwd !== projectPath }),
    worktreeIsExclusive: () => owned, getSessionCwd: () => originalSession, isIdle: () => idle, isProjectIdle: () => idle,
    accountDirectory: id => id === ACCOUNT ? account : undefined,
    agentTemplates: () => [...createBuiltInAgentTemplates(), { id: "custom-role", name: "Code review", description: "Review changes", prompt: "Not sent to the renderer." }],
    withSessionChange: async (threadId, where, action) => {
      locks.push(`${threadId}/${where}`); return action(write => write());
    },
    reviewDelete: async file => { confirmations.push(file); return approve(file); },
    didChange: (_scope, _thread, session, nativeDiscoveryChanged) => {
      mutations.push(session);
      nativeChanges.push(nativeDiscoveryChanged);
    },
  });
  return {
    root, projectPath, worktree, account, request, registry, service, put, confirmations, locks, mutations, nativeChanges,
    sessionCwd: (next: string) => { originalSession = next; },
    busy: () => { idle = false; }, share: () => { owned = false; },
    select: (next: string) => { cwd = next; },
    deny: (project: string) => { deniedProject = project; },
    confirm: (next: typeof approve) => { approve = next; },
  };
}
test("managed list resolves the actual native cwd/account and does not return Mori prompt text", () => fixture(async f => {
  const original = await f.put(f.projectPath, "from-project");
  const local = await f.put(f.worktree, "from-worktree");
  const view = await f.service.get(f.request);
  expect(view.workspacePath).toBe(f.worktree);
  expect(view.agents.find(agent => agent.filePath === local)?.outsideWorktree).toBeUndefined();
  expect(view.agents.find(agent => agent.filePath === original)?.outsideWorktree).toBe(true);
  expect(view.moriRoles).toEqual([{ id: "custom-role", name: "Code review", description: "Review changes" }]);
  await expect(f.service.get({ ...f.request, accountId: ANOTHER })).rejects.toThrow("account bound");
  await expect(f.service.get({ ...f.request, workspacePath: f.root })).rejects.toThrow("Invalid");
  await expect(f.service.get({ ...f.request, projectPath: f.root })).rejects.toThrow("project has changed");
}));
test("Mori role exports to the selected scope, but never silently writes to the project when session is unavailable", () => fixture(async f => {
  f.sessionCwd(f.projectPath);
  expect((await f.service.get(f.request)).canWriteSession).toBe(false);
  await expect(f.service.apply({ context: f.request, action: "export", scope: "session", roleId: "custom-role" })).rejects.toThrow();
  expect(await fs.exists(path.join(f.projectPath, ".agents"))).toBe(false);
  f.sessionCwd(f.worktree);
  const result = await f.service.apply({ context: f.request, action: "export", scope: "session", roleId: "custom-role" });
  expect(result.exported!.filePath.startsWith(f.worktree + path.sep)).toBe(true);
  expect(await fs.exists(path.join(f.projectPath, ".agents"))).toBe(false);
  const draft = await fs.readFile(result.exported!.filePath, "utf8");
  expect(result.exported?.draftOnly).toBe(true);
  expect(draft).toContain("subagent: false");
  expect(draft).toContain("mainAgent: false");
  expect(draft).toContain("model: inherit");
  expect(draft).toContain("excludeDefaultComponents: true");
  expect(draft).toContain("  - read_file");
  expect(draft).not.toContain("run_command");
  expect(f.mutations).toEqual([true]);
  expect(f.locks).toEqual([`t/${f.worktree}`]);
}));
test("project deletion must be confirmed for the exact file; cancel and changed content do not delete", () => fixture(async f => {
  const target = await f.put(f.projectPath, "file");
  const initial = (await f.service.get(f.request)).agents.find(row => row.filePath === target)!;
  const request = { context: f.request, action: "delete", ref: initial.ref };
  f.confirm(async () => false);
  expect((await f.service.apply(request)).changed).toBe(false);
  expect(await fs.exists(target)).toBe(true);
  f.confirm(async pathToDelete => { await fs.appendFile(pathToDelete, "edited after review"); return true; });
  await expect(f.service.apply(request)).rejects.toThrow("role changed");
  expect(await fs.readFile(target, "utf8")).toContain("edited after review");
  expect(f.confirmations).toEqual([target, target]);
  expect(f.mutations).toEqual([]);
}));
test("role edits are unavailable during a turn, and scope drift while confirming cannot touch the new checkout", () => fixture(async f => {
  const target = await f.put(f.projectPath, "file");
  const initial = (await f.service.get(f.request)).agents.find(row => row.filePath === target)!;
  f.confirm(async () => { f.select(f.projectPath); return true; });
  await expect(f.service.apply({ context: f.request, action: "delete", ref: initial.ref })).rejects.toThrow("scope changed");
  expect(await fs.exists(target)).toBe(true);
  f.busy();
  expect((await f.service.get(f.request)).canWriteProject).toBe(false);
  await expect(f.service.apply({ context: f.request, action: "delete", ref: initial.ref })).rejects.toThrow("busy");
}));

for (const scope of ["session", "project"] as const) {
  test(`rescanning maps a ${scope} export to its original Mori role without leaking across scopes`, () => fixture(async f => {
    const result = await f.service.apply({ context: f.request, action: "export", scope, roleId: "custom-role" });
    const row = (await f.service.get(f.request)).agents.find(file => file.filePath === result.exported?.filePath);
    expect(row?.moriExport).toEqual({ roleId: "custom-role", scope });
    expect(row?.outsideWorktree).toBe(scope === "project" ? true : undefined);
    const draft = await f.service.get({ projectPath: f.projectPath, accountId: ACCOUNT });
    expect(draft.agents.map(agent => agent.moriExport)).toEqual(
      scope === "project" ? [{ scope: "project", roleId: "custom-role" }] : [],
    );
  }));
}

test("a session export is rejected without its exclusive checkout, with no project fallback", () => fixture(async f => {
  for (const switchScope of [() => f.select(f.projectPath), () => { f.select(f.worktree); f.share(); }]) {
    switchScope();
    const view = await f.service.get(f.request);
    expect(view.sessionRoleBlocker).toBe("noExclusiveWorktree");
    expect(view.canWriteSession).toBe(false);
    expect(view.canWriteProject).toBe(true);
    await expect(f.service.apply({
      context: f.request, action: "export", scope: "session", roleId: "custom-role",
    })).rejects.toThrow();
    expect(await fs.exists(path.join(f.projectPath, ".agents"))).toBe(false);
    expect(await fs.exists(path.join(f.worktree, ".agents"))).toBe(false);
    expect(f.mutations).toEqual([]);
    expect(f.locks).toEqual([]);
  }
}));

test("the scope reason follows the native cwd and running state, not just the checkout name", () => fixture(async f => {
  expect((await f.service.get({ projectPath: f.projectPath })).sessionRoleBlocker).toBe("noThread");
  f.sessionCwd(f.projectPath);
  expect((await f.service.get(f.request)).sessionRoleBlocker).toBe("differentDirectory");
  f.sessionCwd(f.worktree);
  expect((await f.service.get(f.request)).sessionRoleBlocker).toBeUndefined();
  f.busy();
  const view = await f.service.get(f.request);
  expect(view.sessionRoleBlocker).toBe("running");
  expect(view.canWriteSession).toBe(false);
  expect(view.canWriteProject).toBe(false);
}));

test("no-thread project exports stop when another Agy conversation is active", () => fixture(async f => {
  f.busy();
  const context = { projectPath: f.projectPath, accountId: ACCOUNT };
  expect((await f.service.get(context)).canWriteProject).toBeFalse();
  await expect(f.service.apply({ context, action: "export", scope: "project", roleId: "custom-role" })).rejects.toThrow("busy");
  expect(await fs.exists(path.join(f.projectPath, ".agents"))).toBeFalse();
}));

test("a draft never enters native discovery and can be removed only from its exact idle worktree", () => fixture(async f => {
  const { listDiscoveredAntigravityAgents } = await import("../src/main/antigravity-agents-discovery");
  const result = await f.service.apply({ context: f.request, action: "export", scope: "session", roleId: "custom-role" });
  const row = result.view.agents.find(file => file.filePath === result.exported?.filePath)!;
  expect(row.draftOnly).toBe(true);
  expect(row.filePath).toContain("/.mori/agy-drafts/");
  expect((await listDiscoveredAntigravityAgents({workspacePath:f.worktree})).agents.some(def => def.filePath === row.filePath)).toBeFalse();
  await expect(f.service.apply({ context: {projectPath:f.projectPath}, action: "delete", ref: row.ref })).rejects.toThrow();
  expect(await fs.exists(row.filePath)).toBeTrue();
  await f.service.apply({ context: f.request, action: "delete", ref: row.ref });
  expect(await fs.exists(row.filePath)).toBeFalse();
  expect(f.nativeChanges).toEqual([false, false]);
}));

test("before first send, reads, saves and retries stay with the selected registered project, not Home", () => fixture(async f => {
  const home = path.join(f.root, "Home");
  await fs.mkdir(home);
  f.registry.set(home, home);
  const b = { projectId: f.projectPath, projectPath: f.projectPath };
  const a = { projectId: home, projectPath: home };
  const [bv, av] = await Promise.all([f.service.get(b), f.service.get(a)]);
  expect(bv.projectPath).toBe(f.projectPath);
  expect(av.projectPath).toBe(home);
  const saved = await f.service.apply({ context: b, action: "export", scope: "project", roleId: "custom-role" });
  expect(saved.exported?.filePath.startsWith(f.projectPath + path.sep)).toBeTrue();
  expect((await f.service.get(b)).agents.some(item => item.draftOnly)).toBeTrue();
  expect((await f.service.get(a)).agents).toHaveLength(0);
  expect(await fs.exists(path.join(home, ".mori"))).toBeFalse();
  await expect(f.service.get({ threadId: "t", projectId: home })).rejects.toThrow("project has changed");
  expect((await f.service.get({ threadId: "t" })).projectPath).toBe(f.projectPath);
  await expect(f.service.get({ ...b, projectPath: home })).rejects.toThrow("project has changed");
  await expect(f.service.get({})).rejects.toThrow("Open a project");
  await expect(f.service.get({ projectId: f.root })).rejects.toThrow("not registered");
  await expect(f.service.get({ projectId: "relative/path" })).rejects.toThrow("Invalid");
  f.registry.set(f.projectPath, home);
  await expect(f.service.get(b)).rejects.toThrow("project has changed");
  f.registry.delete(f.projectPath);
  // A historical thread can be opened independently of the sidebar (e.g. a notification).
  expect((await f.service.get({ threadId: "t" })).projectPath).toBe(f.projectPath);
}));

test("forgetting a project while delete is open rejects it; another project is never substituted", () => fixture(async f => {
  const file = await f.put(f.projectPath, "old");
  const context = { projectId: f.projectPath };
  const target = (await f.service.get(context)).agents.find(row => row.filePath === file)!;
  f.confirm(async () => { f.registry.delete(f.projectPath); return true; });
  await expect(f.service.apply({ context, action: "delete", ref: target.ref })).rejects.toThrow("not registered");
  expect(await fs.exists(file)).toBeTrue();
  expect(f.mutations).toEqual([]);
}));


test("a stale Mori catalog cannot offer or re-export any retired preset, but same-name project and account files survive", () => fixture(async f => {
  await f.put(f.projectPath, "Coder");
  const accountFile = path.join(f.account, "agents", "Coder.md");
  await fs.mkdir(path.dirname(accountFile), { recursive: true });
  await fs.writeFile(accountFile, "---\\nname: Coder\\ndescription: account\\n---\\nUser role");
  const view = await f.service.get(f.request);
  expect(view.agents.filter(row => row.name === "Coder").map(row => row.source).sort()).toEqual(["account", "project"]);
  expect(view.moriRoles.map(role => role.id)).toEqual(["custom-role"]);
  for (const { id } of createBuiltInAgentTemplates()) {
    await expect(f.service.apply({ action: "export", scope: "project", roleId: id, context: f.request })).rejects.toThrow("no longer available");
  }
  expect(f.mutations).toEqual([]);
}));

test("reopening an old Agy draft preserves its file and scope without offering the preset as a new role", () => fixture(async f => {
  const { antigravityExportName } = await import("../src/main/antigravity-agent-files");
  const roleId = "builtin.coding.coder";
  const name = antigravityExportName(roleId);
  const dir = path.join(f.worktree, ".mori/agy-drafts");
  const file = path.join(dir, name + ".md");
  const content = "---\nname: " + name + "\ndescription: Old draft\nsubagent: false\n---\nSaved by the user.\n";
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, content);
  const view = await f.service.get(f.request);
  expect(view.agents.find(row => row.filePath === file)).toMatchObject({
    draftOnly: true, moriExport: { roleId, scope: "session", legacyName: "Coder" },
  });
  expect(view.moriRoles.some(role => role.id === roleId)).toBe(false);
  expect(await fs.readFile(file, "utf8")).toEqual(content);
}));

test("the registered sidebar project does not override a private worktree boundary", () => fixture(async f => {
  const nested = path.join(f.worktree, "nested");
  await fs.mkdir(nested);
  f.registry.set(nested, nested);
  f.deny(nested);
  await expect(f.service.get({ projectId: nested })).rejects.toThrow("private checkout");
  await expect(f.service.apply({ context: { projectId: nested }, action: "export", scope: "project", roleId: "custom-role" }))
    .rejects.toThrow("private checkout");
  expect(f.mutations).toEqual([]);
}));
