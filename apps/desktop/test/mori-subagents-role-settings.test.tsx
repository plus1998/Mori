import { expect, test } from "bun:test";
import { MoriSubagentRoleEditor, MoriSubagentsRoleSettings } from "../src/renderer/MoriSubagentsRoleSettings";
import { renderLocalized } from "./i18n-test";

test("new SubAgents page is a standalone role registry rather than the Agent library", () => {
  const html = renderLocalized(<MoriSubagentsRoleSettings onChange={() => {}} />, "zh-CN");
  expect(html).toContain("SubAgents");
  expect(html).toContain("新建角色");
  expect(html).toContain("正在读取角色");
  expect(html).not.toMatch(/模板 ID|Agent 库|Claude|Codex|权限预设/);
});

test("new roles ask only for their name, brief role and instructions in both languages", () => {
  const editor = <MoriSubagentRoleEditor busy={false} error={false} onSave={() => {}} onCancel={() => {}} />;
  const zh = renderLocalized(editor, "zh-CN");
  const en = renderLocalized(editor, "en-US");
  expect(zh).toContain("简短职责");
  expect(zh).toContain("工作指令");
  expect(zh).toContain("仅提供工作区读取权限");
  expect(en).toContain("Brief role");
  expect(en).toContain("Instructions");
  expect(en.match(/ required=""/g)).toHaveLength(3);
  expect(en.match(/<input/g)).toHaveLength(2);
  expect(en.match(/<textarea/g)).toHaveLength(1);
  expect(en).toMatch(/type="submit"[^>]*disabled/);
  expect(en).not.toContain("Agent template");
});

test("editing renders only the user's role content, not its stable internal identity", () => {
  const html = renderLocalized(<MoriSubagentRoleEditor role={{
    id: "unrendered-internal-id", name: "Reviewer", description: "Check the diff", instructions: "Read before reporting.",
    updatedAt: "2026-12-17T03:00:00.000Z",
  }} busy={false} error={false} onSave={() => {}} onCancel={() => {}} />, "en-US");
  expect(html).toContain("Reviewer");
  expect(html).toContain("Check the diff");
  expect(html).toContain("Read before reporting.");
  expect(html).not.toContain("unrendered-internal-id");
  expect(html).not.toMatch(/type="submit"[^>]*disabled/);
});


test("SubAgents shows one connected cloud control in both languages, with no legacy role library", () => {
  const panel = <MoriSubagentsRoleSettings onChange={() => {}} sync={{ visible: true, onSync: async () => { throw new Error("SSR only"); } }} />;
  for (const locale of ["zh-CN", "en-US"] as const) {
    const html = renderLocalized(panel, locale);
    expect(html.match(/settings-sync-trigger/g)).toHaveLength(1);
    expect(html).not.toMatch(/旧角色库|Legacy roles|Agent Library/);
  }
});

test("migrated local permissions are preserved and not described as read-only", () => {
  const editor = <MoriSubagentRoleEditor role={{
    id: "retained-role", name: "Reviewer", description: "Check the diff", instructions: "Read before reporting.",
    updatedAt: "2026-12-17T03:00:00.000Z", usesLocalCompatibility: true,
  }} busy={false} error={false} onSave={() => {}} onCancel={() => {}} />;
  const zh = renderLocalized(editor, "zh-CN");
  const en = renderLocalized(editor, "en-US");
  expect(zh).toContain("原有权限和技能保持不变");
  expect(zh).not.toContain("仅提供工作区读取权限");
  expect(en).toContain("existing permissions and skills on this device");
  expect(en).not.toContain("only gets workspace read access");
});

test("built-in roles show their fields but cannot be edited or saved", () => {
  const editor = <MoriSubagentRoleEditor role={{
    id: "builtin-architect", name: "Architect", description: "Review structure", instructions: "Read before reporting.",
    updatedAt: "2026-12-17T03:00:00.000Z", builtIn: true,
  }} busy={false} error={false} onSave={() => {}} onCancel={() => {}} />;
  const zh = renderLocalized(editor, "zh-CN");
  const en = renderLocalized(editor, "en-US");
  expect(zh).toContain("内置角色可以查看，不能修改或删除");
  expect(en).toContain("Architect");
  expect(en.match(/readonly=""/gi)).toHaveLength(3);
  expect(en).not.toContain('type="submit"');
  expect(en).not.toContain("builtin-architect");
});
