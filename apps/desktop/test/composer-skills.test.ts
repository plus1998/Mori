import { expect, test } from "bun:test";
import {
  applySlashCommandSelection,
  applySlashSkillSelection,
  fileAttachmentToken,
  filterAcpCommandsForSlash,
  formatSkillDisplayName,
  parsePromptSegments,
  parseSlashQuery,
  skillToken,
} from "../src/renderer/composer-skills";
import { skillScopeLabel } from "../src/renderer/composer-skills-ui";
import { withTestLanguage } from "./support/test-language";

withTestLanguage("en-US");

test("parseSlashQuery finds slash token before cursor", () => {
  expect(parseSlashQuery("/uT", 3)).toEqual({ start: 0, query: "uT" });
  expect(parseSlashQuery("hello /vue", 10)).toEqual({ start: 6, query: "vue" });
  expect(parseSlashQuery("no slash", 8)).toBeNull();
});

test("parseSlashQuery returns null when cursor is before slash token", () => {
  expect(parseSlashQuery("/vue", 0)).toBeNull();
});

test("applySlashSkillSelection inserts $skill-name token", () => {
  const result = applySlashSkillSelection("prefix /ut suffix", { start: 7, end: 10 }, "utools-plugin-dev");
  expect(result.next).toBe("prefix $utools-plugin-dev  suffix");
  expect(result.cursor).toBe(7 + "$utools-plugin-dev ".length);
});

test("applySlashCommandSelection inserts literal /command token and filterAcpCommandsForSlash ranks prefix matches", () => {
  const result = applySlashCommandSelection("run /us now", { start: 4, end: 7 }, "/usage");
  expect(result.next).toBe("run /usage  now");
  expect(result.cursor).toBe(4 + "/usage ".length);

  const commands = [
    { name: "compact", description: "Summarize conversation" },
    { name: "usage", description: "Show quota and usage" },
    { name: "status", description: "Check current usage status" },
  ];
  expect(filterAcpCommandsForSlash("us", commands).map((c) => c.name)).toEqual(["usage", "status"]);
  expect(filterAcpCommandsForSlash("", commands).map((c) => c.name)).toEqual(["compact", "usage", "status"]);
});

test("parsePromptSegments splits text, skill, and file tokens", () => {
  expect(parsePromptSegments("hello $vue-best $pdf end")).toEqual([
    { type: "text", value: "hello " },
    { type: "skill", name: "vue-best" },
    { type: "text", value: " " },
    { type: "skill", name: "pdf" },
    { type: "text", value: " end" },
  ]);
  expect(parsePromptSegments("see @file{/tmp/a.ts} and $pdf")).toEqual([
    { type: "text", value: "see " },
    { type: "file", path: "/tmp/a.ts" },
    { type: "text", value: " and " },
    { type: "skill", name: "pdf" },
  ]);
  expect(parsePromptSegments(String.raw`open @file{C:\work\App.tsx}`)).toEqual([
    { type: "text", value: "open " },
    { type: "file", path: String.raw`C:\work\App.tsx` },
  ]);
});

test("fileAttachmentToken", () => {
  expect(fileAttachmentToken("/tmp/a.ts")).toBe("@file{/tmp/a.ts}");
});

test("skillToken", () => {
  expect(skillToken("pdf")).toBe("$pdf");
});

test("formatSkillDisplayName humanizes kebab-case ids", () => {
  expect(formatSkillDisplayName("vue-router-best-practices")).toBe("Vue Router Best Practices");
  expect(formatSkillDisplayName("pdf")).toBe("pdf");
});

test("skillScopeLabel follows the active locale", () => {
  expect(skillScopeLabel("project")).toBe("Project");
  expect(skillScopeLabel("user")).toBe("Personal");
});

test("slash menu highlights query on display label", async () => {
  const { highlightQueryInLabel } = await import("../src/renderer/skill-fuzzy");
  const parts = highlightQueryInLabel("vr", "Vue Router Best Practices");
  expect(parts.some((part) => part.match)).toBe(true);
  expect(parts.map((part) => part.text).join("")).toBe("Vue Router Best Practices");
});
