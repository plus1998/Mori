import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  exportAntigravityAgentFile, listAntigravityAgentFiles, mutateAntigravityAgentFile,
} from "../src/main/antigravity-agent-files";

async function fixture(run: (p: { root:string; projectPath:string; workspacePath:string; accountDir:string; accountId:string;
  exclusiveWorktree:boolean; put:(p:string,name:string)=>Promise<string> }) => Promise<void>) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"mori-agy-file-test-")));
  const projectPath = path.join(root,"project");
  const workspacePath = path.join(root,"worktree");
  const accountDir = path.join(root,"account");
  try {
    await Promise.all([projectPath, workspacePath, accountDir].map(d => fs.mkdir(d)));
    await fs.mkdir(path.join(projectPath,".git"));
    await fs.writeFile(path.join(workspacePath,".git"), "gitdir: fixture-only");
    await run({ root,projectPath,workspacePath,accountDir,accountId:"fixture",exclusiveWorktree:true, async put(p,name) {
      const loc=path.join(root,p); await fs.mkdir(path.dirname(loc),{recursive:true});
      await fs.writeFile(loc,["---","name: "+name,"description: Fixture","subagent: true","---","Test"].join("\n")); return loc;
    }});
  } finally { await fs.rm(root,{recursive:true,force:true}); }
}

test("source collisions are visible and cannot be disabled to reveal an account replacement", async () => fixture(async c => {
  await c.put("worktree/.agents/agents/role.md","shared");
  await c.put("account/config/agents/role.md","shared");
  await c.put("project/.agents/agents/real.md","mainfile");
  const r=await listAntigravityAgentFiles(c);
  expect(r.projectPath).toBe(c.projectPath);
  expect(r.agents.filter(a=>a.name==="shared").map(a=>[a.source,a.shadowed,a.canDisable])).toEqual([
    ["account",true,false],["project",false,false],
  ]);
  const account=r.agents.find(a=>a.source==="account")!;
  await expect(mutateAntigravityAgentFile(c,"delete",account.ref)).rejects.toThrow();
  expect(r.agents.find(a=>a.name==="mainfile")?.canDelete).toBe(true);
}));

test("worktree-only disabling moves the actual Markdown out of ordinary discovery, and restores", async () => fixture(async c => {
  const original=await c.put("project/.agents/agents/role.md","shared");
  const worktree=await c.put("worktree/.agents/agents/role.md","shared");
  const r=await listAntigravityAgentFiles(c);
  const active=r.agents.find(a=>a.filePath===worktree)!;
  expect(active.canDisable).toBe(true);
  await expect(mutateAntigravityAgentFile({...c,exclusiveWorktree:false},"disable",active.ref)).rejects.toThrow();
  await mutateAntigravityAgentFile(c,"disable",active.ref);
  expect(await fs.stat(original)).toBeDefined();
  await expect(fs.stat(worktree)).rejects.toThrow();
  const parked=(await listAntigravityAgentFiles(c)).agents.find(a=>a.disabled)!;
  expect(parked.canRestore).toBe(true);
  expect(parked.filePath).toContain("/.mori/agy-disabled/");
  await mutateAntigravityAgentFile(c,"restore",parked.ref);
  expect(await fs.stat(worktree)).toBeDefined();
  expect((await listAntigravityAgentFiles(c)).agents.some(a=>a.disabled)).toBe(false);
}));

test("manifest and path symlinks fail closed", async () => fixture(async c => {
  const visible=await c.put("worktree/.agents/agents/role.md","manifest-role");
  await fs.writeFile(path.join(c.workspacePath,".agents","agents.json"),"{}");
  expect((await listAntigravityAgentFiles(c)).agents.find(a=>a.filePath===visible)?.canDisable).toBe(false);
  await fs.symlink(path.join(c.workspacePath,".agents"),path.join(c.projectPath,".mori"));
  await expect(exportAntigravityAgentFile(c,"project",{id:"one",name:"Role",description:"Review",prompt:"Review."})).rejects.toThrow();
  expect((await listAntigravityAgentFiles(c)).agents.filter(a=>a.filePath.startsWith(c.projectPath)).every(a=>!a.canDelete)).toBe(true);
}));

test("valid export does not overwrite; stale confirmed delete references fail", async () => fixture(async c => {
  const role={id:"one",name:"Role",description:"Review\npermissionMode: bypass",prompt:"Review."};
  await expect(exportAntigravityAgentFile({...c,exclusiveWorktree:false},"session",role)).rejects.toThrow();
  const result=await exportAntigravityAgentFile(c,"project",role);
  expect((await fs.readFile(result.filePath,"utf8")).split("\n")).not.toContain("permissionMode: bypass");
  await expect(exportAntigravityAgentFile(c,"project",{...role,name:"Renamed"})).rejects.toThrow();
  const first=(await listAntigravityAgentFiles(c)).agents.find(a=>a.filePath===result.filePath)!;
  await fs.appendFile(result.filePath,"Changed");
  await expect(mutateAntigravityAgentFile(c,"delete",first.ref)).rejects.toThrow();
  const current=(await listAntigravityAgentFiles(c)).agents.find(a=>a.filePath===result.filePath)!;
  await mutateAntigravityAgentFile(c,"delete",current.ref);
  await expect(fs.stat(result.filePath)).rejects.toThrow();
}));
