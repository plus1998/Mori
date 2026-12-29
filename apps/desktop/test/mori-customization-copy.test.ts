import { expect, test } from "bun:test";
import { assistantCustomizationGroups, customizationDescription, customizationTitle } from "../src/renderer/mori-assistant-customizations";
import { moriOperatorUiKey, moriOperatorUiTranslations } from "../src/shared/mori-operator-ui-i18n";

test("short customization menu preserves all personal and work destinations without duplicate entries", () => {
  const personal = assistantCustomizationGroups(true);
  const work = assistantCustomizationGroups(false);
  const groups = ["助理", "工具", "资料", "消息与权限"];
  expect(personal.map(group => group.title)).toEqual(groups);
  expect(work.map(group => group.title)).toEqual(groups);
  const personalIds = personal.flatMap(group => group.entries.map(entry => entry.id));
  const workIds = work.flatMap(group => group.entries.map(entry => entry.id));
  expect(personalIds).toEqual([
    "instructions", "conversation", "setup", "desktop", "skills", "mcp", "browser", "computer", "workspace",
    "vault", "knowledge", "memory", "feishu", "wechat", "policy", "projects", "members",
  ]);
  expect(workIds).toEqual([
    "instructions", "conversation", "setup", "work_rules", "skills", "mcp", "browser", "computer", "workspace",
    "vault", "knowledge", "memory", "feishu", "policy", "projects", "members", "collaboration",
  ]);
  for (const menu of [personal, work]) {
    const entries = menu.flatMap(group => group.entries);
    expect(new Set(entries.map(entry => entry.label)).size).toBe(17);
    for (const name of [...menu.map(group => group.title), ...entries.map(entry => entry.label)]) {
      expect(name).toMatch(/^\p{Script=Han}{2,5}$/u);
    }
    for (const entry of entries) {
      expect(customizationTitle(entry.id)).toBe(entry.label);
      expect(customizationDescription(entry.id)).toBe(entry.description);
      expect(entry.description.length).toBeGreaterThan(entry.label.length);
    }
  }
  expect(customizationTitle("policy")).toBe("消息规则");
  expect(customizationDescription("policy")).toContain("发送前审核");
  expect(customizationTitle("projects")).toBe("项目授权");
  expect(customizationTitle("members")).toBe("成员权限");
  expect(customizationDescription("directory")).toBeUndefined();
});

test("all customization labels, groups, state and modal descriptions have Chinese and English copy", () => {
  const all = [...assistantCustomizationGroups(true), ...assistantCustomizationGroups(false)];
  const phrases = new Set([
    "自定义", "跟进", "已配置", "全部自定义", "关闭", "新增", "移除", "确认移除",
    "内置个人助理不可移除。", "仅从助理列表移除，本地资料会保留。",
    ...all.map(group => group.title),
    ...all.flatMap(group => group.entries.flatMap(entry => [entry.label, entry.description])),
  ]);
  for (const phrase of phrases) {
    const key = moriOperatorUiKey(phrase);
    expect(moriOperatorUiTranslations["zh-CN"][key]).toBe(phrase);
    const english = moriOperatorUiTranslations["en-US"][key];
    expect(english).toBeTruthy();
    expect(english).not.toMatch(/\p{Script=Han}/u);
  }
});
