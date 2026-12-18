import { expect, test } from "bun:test";
import { AntigravityAgentsRosterCardBody } from "../src/renderer/AntigravityAgentsRosterCardBody";
import type { AntigravityManagedAgentFile } from "../src/shared/antigravity-agent-management";
import { renderLocalized } from "./i18n-test";

const project: AntigravityManagedAgentFile = {
  ref: "p1", name: "review", description: "project description", source: "project", rootRel: ".agents/agents",
  filePath: "/fixture/project/.agents/agents/review.md", mainAgent: false, subagent: true,
  shadowed: false, disabled: false, canDelete: true, canDisable: false, canRestore: false,
};
const account: AntigravityManagedAgentFile = {
  ...project, ref: "a1", source: "account", rootRel: "config/agents",
  filePath: "/fixture/account/config/agents/review.md", shadowed: true,
};

test("the Antigravity roster shows one heading, groups sources without row badges, and hides actions by default", () => {
  const output = renderLocalized(
    <AntigravityAgentsRosterCardBody heading="SubAgents" agents={[project, account]} builtins={[]} accountName="Fixture Account"
      moriRoles={[{ id: "m1", name: "Reviewer" }]} projectPath="/fixture/project"
      workspacePath="/fixture/current-worktree" canEditProject onAction={async () => {}} />, "zh-CN",
  );
  expect(output).toContain("Fixture Account");
  expect(output.match(/<span title="SubAgents">SubAgents<\/span>/g)).toHaveLength(1);
  expect(output).not.toContain("agy-roster-tag");
  expect(output).not.toContain("<input");
  expect(output).toContain("工作目录与扫描");
  expect(output).not.toContain("/fixture/current-worktree");
  expect(output).toContain("同名配置覆盖");
  expect(output).toContain("Reviewer");
  expect(output).not.toContain("删除项目文件");
  expect(output.match(/review 的操作/g)).toHaveLength(1);
  expect(output).not.toContain("aria-checked");
  expect(output).toContain("agy-roster-select");
  expect(output).not.toContain("仅此会话");
});

test("the existing project-file deletion is not used for a disabled role and restore is session-scoped", () => {
  const output = renderLocalized(
    <AntigravityAgentsRosterCardBody agents={[{ ...project, disabled: true, canDelete: false, canRestore: true }]} builtins={[]}
      canEditSession onAction={async () => {}} />, "en-US",
  );
  expect(output).toContain("Role file removed from the exclusive worktree");
  expect(output).toContain("Actions for review");
  expect(output).not.toContain("Restore to exclusive worktree");
  expect(output).not.toContain("Delete project file");
});

test("original project files are marked outside an isolated worktree, not as shadowed", () => {
  const output = renderLocalized(
    <AntigravityAgentsRosterCardBody agents={[{ ...project, outsideWorktree: true, shadowed: true }]} builtins={[]}
      projectPath="/fixture/project" workspacePath="/fixture/tree" onAction={async () => {}} />, "en-US",
  );
  expect(output).toContain("Original project file · not loaded in this worktree");
  expect(output).not.toContain("Shadowed by a same-name definition");
});

test("saved roles reopen above long lists with their names and no misleading selection state", () => {
  const roles = Array.from({ length: 22 }, (_, index) => ({
    id: "role-" + index, name: index < 2 ? "Coder" : "Author " + index, description: "Task " + index,
  }));
  const output = renderLocalized(
    <AntigravityAgentsRosterCardBody heading="SubAgents" builtins={[]} moriRoles={roles}
      agents={[{ ...project, name: "mori-abcd", moriExport: { roleId: "role-1", scope: "session" } }]}
      canEditSession onAction={async () => {}} />, "zh-CN",
  );
  expect(output).toContain('type="search"');
  expect(output).toContain("独占工作树试用");
  expect(output).toContain("未验证加载、调用、模型和权限");
  expect(output).toContain("已写入");
  expect(output).toContain("Task 0");
  expect(output).toContain("Task 1");
  expect(output).not.toContain("mori-abcd");
  expect(output).not.toContain("aria-checked");
  expect(output.match(/agy-roster-select/g)).toHaveLength(21);
  expect(output.indexOf("已写入")).toBeLessThan(output.indexOf("agy-roster-select"));
});

test("an empty native roster does not look like a failed search", () => {
  const output = renderLocalized(<AntigravityAgentsRosterCardBody agents={[]} builtins={[]}
    workspacePath="/fixture/project" />, "zh-CN");
  expect(output).toContain("此工作目录和账号未发现 SubAgents");
  expect(output).not.toContain("没有匹配的角色");
});

test("draft and same-name collision remain visible without disclosing a conflicting file path", () => {
  const output = renderLocalized(<AntigravityAgentsRosterCardBody agents={[{
    ...project, draftOnly: true, conflictsWith: [{ source: "account", filePath: "/fixture/private/conflict.md" }],
  }]} builtins={[]} />, "zh-CN");
  expect(output).toContain(">草案<");
  expect(output).toContain("有同名角色");
  expect(output).not.toContain("/fixture/private/conflict.md");
});
