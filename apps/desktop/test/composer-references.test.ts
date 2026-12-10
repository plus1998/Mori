import { expect, test } from "bun:test";
import {
  composerReferences,
  composerReferenceToken,
  parseMentionQuery,
} from "../src/shared/composer-references";
import { parsePromptSegments } from "../src/renderer/composer-skills";
import { appendProjectTodoReference, projectTodoReference } from "../src/shared/project-todos";

const reference = {
  kind: "web" as const,
  id: "browser_1",
  label: "订单 @ work {预览}",
  detail: "https://example.com/?q=中文&x=1",
};
test("Multi-Agents references parse category aliases and survive draft/chip round-trips", () => {
  const reference = { kind: "multi_agents" as const, id: "pair", label: "开发协作", detail: "独立会话 · 并发 2" };
  const token = composerReferenceToken(reference);
  expect(composerReferences(token)).toEqual([reference]);
  expect(parsePromptSegments(token)).toEqual([{ type: "reference", reference }]);
  for (const category of ["Multi-Agents", "multi-agents", "multi_agents", "多代理", "多智能体"]) {
    const draft = `请用@${category}:开发`;
    expect(parseMentionQuery(draft, draft.length)).toEqual({ start: 2, kind: "multi_agents", query: "开发" });
  }
});
test("plan versions round-trip through drafts and atomic chips without a mode", () => {
  const reference = { kind: "plan" as const, id: "plan_thr_123_hash", label: "计划 v2", detail: "来源会话" };
  const token = composerReferenceToken(reference);
  expect(composerReferences(token)).toEqual([reference]);
  expect(parsePromptSegments(token)).toEqual([{ type: "reference", reference }]);
  expect(parseMentionQuery("@计划:重构", 6)).toEqual({ start: 0, query: "重构", kind: "plan" });
});
test("legacy execution markers are discarded when reading and copying plan references", () => {
  const plan = { kind: "plan" as const, id: "plan_1", label: "计划 v1", detail: "来源会话" };
  const legacyToken = `@plan{${encodeURIComponent(JSON.stringify({ ...plan, intent: "execute" }))}}`;
  expect(composerReferences(legacyToken)).toEqual([plan]);
  expect(parsePromptSegments(legacyToken)).toEqual([{ type: "reference", reference: plan, sourceToken: legacyToken }]);
  expect(composerReferenceToken(composerReferences(legacyToken)[0]!)).toBe(composerReferenceToken(plan));
});
test("legacy reference spans keep source offsets alongside discussion text", () => {
  const legacyToken = `@plan{${encodeURIComponent(JSON.stringify({ id: "plan_1", label: "计划 v1", detail: "", intent: "execute" }))}}`;
  const question = "这个计划有什么问题？ ";
  const segments = parsePromptSegments(question + legacyToken);
  expect(segments).toHaveLength(2);
  expect(segments[0]).toEqual({ type: "text", value: question });
  const segment = segments[1]!;
  expect(segment.type).toBe("reference");
  if (segment.type !== "reference") throw new Error("Expected a plan reference");
  expect(segment.sourceToken).toBe(legacyToken);
  expect(segment.reference).not.toHaveProperty("intent");
});
test("reference tokens survive copy, draft storage, and mixed file/skill parsing", () => {
  const token = composerReferenceToken(reference);
  expect(composerReferences(`请看 ${token} 和 @file{/tmp/a.ts} $pdf`)).toEqual([reference]);
  expect(
    parsePromptSegments(`请看 ${token} 和 @file{/tmp/a.ts} $pdf`).filter((item) => item.type !== "text"),
  ).toEqual([
    { type: "reference", reference },
    { type: "file", path: "/tmp/a.ts" },
    { type: "skill", name: "pdf" },
  ]);
});
test("mention queries filter by category without triggering on SSH endpoints or email", () => {
  expect(parseMentionQuery("@", 1)).toEqual({ start: 0, query: "" });
  expect(parseMentionQuery("请看 @网页:订单", 9)).toEqual({ start: 3, query: "订单", kind: "web" });
  expect(parseMentionQuery("@SSH：prod", 9)).toEqual({ start: 0, query: "prod", kind: "ssh" });
  expect(parseMentionQuery("@会话测试", 5)).toEqual({ start: 0, query: "测试", kind: "conversation" });
  expect(parseMentionQuery("@项目:订单", 6)).toEqual({ start: 0, query: "订单", kind: "project" });
  expect(parseMentionQuery("@project:app", 12)).toEqual({ start: 0, query: "app", kind: "project" });
  expect(parseMentionQuery("user@10.0.0.1", 13)).toBeNull();
  expect(parseMentionQuery("me@example.com", 14)).toBeNull();
  expect(parseMentionQuery(composerReferenceToken(reference), 500)).toBeNull();
});

test("project references retain long paths and render as atomic chips", () => {
  const project = { kind: "project" as const, id: `/work/${"a".repeat(300)}`, label: "项目", detail: "/work/project" };
  const token = composerReferenceToken(project);
  expect(composerReferences(token)).toEqual([project]);
  expect(parsePromptSegments(token)).toEqual([{ type: "reference", reference: project }]);
});

test("mentions work directly after Chinese text and punctuation, including in the middle of a draft", () => {
  for (const prefix of ["帮我看看", "处理：", "参考【", "请用/", "看看\n", "请看 "]) {
    const draft = `${prefix}@网页:订单，然后继续检查`;
    const cursor = draft.indexOf("，然后");
    expect(parseMentionQuery(draft, cursor)).toEqual({ start: prefix.length, query: "订单", kind: "web" });
    expect(parseMentionQuery(`${prefix}@`, prefix.length + 1)).toEqual({ start: prefix.length, query: "" });
  }
  const token = composerReferenceToken(reference);
  expect(parseMentionQuery(`${token}@待办:修复`, token.length + 6)).toEqual({
    start: token.length, query: "修复", kind: "todo",
  });
});

test("inline mention boundaries still exclude email and SSH usernames", () => {
  for (const text of ["请联系me@example.com", "first.last+tag@example.com", "ssh-name@host", "root@10.0.0.1"]) {
    expect(parseMentionQuery(text, text.length)).toBeNull();
  }
});
test("mention queries ignore cursors inside existing reference tokens", () => {
  const ssh = {
    kind: "ssh" as const,
    id: "ssh-1",
    label: "企微管理系统",
    detail: "root@8.138.129.96",
  };
  const token = composerReferenceToken(ssh);
  const draft = `${token} `;
  expect(parseMentionQuery(draft, 1)).toBeNull();
  expect(parseMentionQuery(draft, 4)).toBeNull();
  expect(parseMentionQuery(`前缀 ${draft}`, 4)).toBeNull();
  expect(parseMentionQuery(`前缀 ${draft}`, 7)).toBeNull();
  expect(parseMentionQuery(`${draft}@`, draft.length + 1)).toEqual({ start: draft.length, query: "" });
  expect(parseMentionQuery("@ssh{%broken}", 4)).toEqual({ start: 0, kind: "ssh", query: "" });
});

test("malformed reference encodings are not upgraded into chips", () => {
  expect(composerReferences("@ssh{%broken} @web{%7B%7D}")).toEqual([]);
});

test("todo references retain identity, preserve drafts, and round-trip as atomic chips", () => {
  const todo = { id: "todo-1", text: "修复 @ 标签\n完整待办内容", projectPath: "/project/a" };
  const prompt = appendProjectTodoReference("保留原草稿", todo);
  const reference = projectTodoReference(todo);
  expect(prompt.startsWith("保留原草稿\n")).toBe(true);
  expect(composerReferences(prompt)).toEqual([reference]);
  expect(parsePromptSegments(prompt).find(segment => segment.type === "reference")).toEqual({ type: "reference", reference });
  expect(appendProjectTodoReference(prompt, todo)).toBe(prompt);
  expect(composerReferences(appendProjectTodoReference(prompt, { ...todo, id: "todo-2" }))).toHaveLength(2);
  const query = "处理 @待办:修复";
  expect(parseMentionQuery(query, query.length)).toEqual({ start: 3, kind: "todo", query: "修复" });
  expect(parseMentionQuery("@todo", 5)).toEqual({ start: 0, kind: "todo", query: "" });
});
