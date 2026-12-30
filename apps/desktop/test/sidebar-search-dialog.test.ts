import { expect, test } from "bun:test";
import {
  ALL_VIEW_GROUP_LIMITS,
  CATEGORY_VIEW_GROUP_LIMITS,
  buildSidebarSearchResults,
  capResultsByGroup,
  type SidebarSearchProject,
} from "../src/renderer/SidebarSearchDialog";
import { buildProjectSearchTerms } from "../src/shared/project-pinyin";
import type { ThreadSummary } from "../src/shared/ipc";
import type { ScheduleDefinition } from "../src/shared/scheduling";
import type { ProjectTodo } from "../src/shared/project-todos";
import type { SshBookmarkView } from "../src/shared/ssh-bookmarks";
import type { WebChatItem } from "../src/shared/web-chat-list";

const projects: SidebarSearchProject[] = [
  { path: "/workspace/eco-coding", name: "eco-coding" },
  { path: "/workspace/notes", name: "Notes" },
];

function thread(
  id: string,
  title: string,
  workspacePath: string,
  updatedAt: string,
  status: ThreadSummary["status"] = "completed",
): ThreadSummary {
  return {
    id,
    title,
    prompt: title,
    workspacePath,
    status,
    createdAt: updatedAt,
    updatedAt,
    message: "",
  };
}

const threads = [
  thread("older", "修复回退重聊裁剪逻辑", "/workspace/eco-coding", "2026-01-01T00:00:00.000Z"),
  thread("newer", "排查接口报错差异", "/workspace/notes", "2026-01-02T00:00:00.000Z"),
];

test("sidebar search matches thread titles and project names separately", () => {
  expect(buildSidebarSearchResults(threads, projects, "接口").map((result) => result.key)).toEqual([
    "thread:newer",
  ]);
  expect(buildSidebarSearchResults(threads, projects, "eco-coding").map((result) => result.key)).toEqual([
    "project:/workspace/eco-coding",
  ]);
});

test("sidebar search finds a Chinese project name through its stored pinyin", () => {
  const pinyinProjects: SidebarSearchProject[] = [
    { path: "/workspace/chat", name: "会话存档", searchTerms: buildProjectSearchTerms("会话存档") },
    { path: "/workspace/eco-coding", name: "eco-coding" },
  ];
  for (const query of ["huihua", "huihuacundang", "cundang", "hhcd", "会话"]) {
    expect(buildSidebarSearchResults(threads, pinyinProjects, query).map((result) => result.key)).toEqual([
      "project:/workspace/chat",
    ]);
  }
  expect(buildSidebarSearchResults(threads, pinyinProjects, "huihuacundangg").length).toBe(0);
});

test("empty sidebar search lists recent threads before projects", () => {
  expect(buildSidebarSearchResults(threads, projects, "").map((result) => result.key)).toEqual([
    "thread:newer",
    "thread:older",
    "project:/workspace/eco-coding",
    "project:/workspace/notes",
  ]);
});

test("sidebar search derives Windows project names for threads outside the project list", () => {
  const workspacePath = "C:\\work\\项目\\";
  const results = buildSidebarSearchResults(
    [thread("windows", "检查", workspacePath, "2026-01-02T00:00:00.000Z")],
    [],
    "",
  );
  expect(results[0]).toMatchObject({ kind: "thread", projectName: "项目" });
  expect(
    buildSidebarSearchResults(
      [thread("windows", "检查", workspacePath, "2026-01-02T00:00:00.000Z")],
      [{ path: workspacePath, name: "重命名项目" }],
      "",
    )[0],
  ).toMatchObject({
    kind: "thread",
    projectName: "重命名项目",
  });
});

test("sidebar search puts running threads first", () => {
  const activeThreads = [
    ...threads,
    thread("running", "实现搜索分组", "/workspace/eco-coding", "2026-01-01T12:00:00.000Z", "running"),
    thread("queued", "等待执行", "/workspace/notes", "2025-12-31T12:00:00.000Z", "queued"),
  ];

  expect(buildSidebarSearchResults(activeThreads, projects, "").map((result) => result.key)).toEqual([
    "thread:running",
    "thread:queued",
    "thread:newer",
    "thread:older",
    "project:/workspace/eco-coding",
    "project:/workspace/notes",
  ]);
});

test("thread statuses precede ordinary conversations and overlapping statuses share a row", () => {
  const results = buildSidebarSearchResults(
    [
      ...threads,
      { ...thread("active", "执行", "/workspace/notes", "2025-01-01", "running"), hasQueuedFollowUps: true },
      { ...thread("pending", "等待", "/workspace/notes", "2025-01-02"), hasQueuedFollowUps: true },
    ],
    [],
    "",
    [],
    { draftThreadIds: new Set(["active", "older"]) },
  );
  expect(results.map((item) => item.kind === "thread" && [item.thread.id, item.statuses])).toEqual([
    ["active", ["running", "queued", "drafts"]],
    ["pending", ["queued"]],
    ["older", ["drafts"]],
    ["newer", []],
  ]);
  expect(capResultsByGroup(results, { ...ALL_VIEW_GROUP_LIMITS, thread: 0 })).toEqual(results.slice(0, 3));
});

test("new thread drafts appear in the drafts group, match prompt/project/pinyin, and stay uncapped", () => {
  const pinyinProjects: SidebarSearchProject[] = [
    ...projects,
    { path: "/workspace/xdd-agents", name: "xdd-agents" },
    { path: "/workspace/chat", name: "会话存档", searchTerms: buildProjectSearchTerms("会话存档") },
  ];
  const newThreadDrafts = [
    {
      projectPath: "/workspace/xdd-agents",
      prompt: "你参考h5-activity，做一个checkin的skills和说明\n1. 打开活动页",
      hasAttachments: false,
      updatedAt: "2026-01-03T00:00:00.000Z",
    },
    {
      projectPath: "/workspace/chat",
      prompt: "   ",
      hasAttachments: true,
      updatedAt: "2025-12-31T00:00:00.000Z",
    },
    {
      projectPath: "/workspace/notes",
      prompt: "   ",
      hasAttachments: false,
      updatedAt: "2026-01-04T00:00:00.000Z",
    },
    {
      projectPath: "/workspace/removed",
      prompt: "hidden project draft",
      hasAttachments: false,
      updatedAt: "2026-01-05T00:00:00.000Z",
    },
  ];

  const allResults = buildSidebarSearchResults(threads, pinyinProjects, "", [], {
    draftThreadIds: new Set(["older"]),
    newThreadDrafts,
  });
  expect(allResults.slice(0, 4).map((item) => item.key)).toEqual([
    "new_thread_draft:/workspace/xdd-agents",
    "thread:older",
    "new_thread_draft:/workspace/chat",
    "thread:newer",
  ]);
  expect(capResultsByGroup(allResults, { ...ALL_VIEW_GROUP_LIMITS, thread: 0, project: 0 }).map((item) => item.key)).toEqual([
    "new_thread_draft:/workspace/xdd-agents",
    "thread:older",
    "new_thread_draft:/workspace/chat",
  ]);

  expect(
    buildSidebarSearchResults(threads, pinyinProjects, "checkin", [], { newThreadDrafts }).map((item) => item.key),
  ).toEqual(["new_thread_draft:/workspace/xdd-agents"]);
  expect(
    buildSidebarSearchResults(threads, pinyinProjects, "xdd-agents", [], { newThreadDrafts }).map((item) => item.key),
  ).toEqual(["new_thread_draft:/workspace/xdd-agents", "project:/workspace/xdd-agents"]);
  expect(
    buildSidebarSearchResults(threads, pinyinProjects, "huihua", [], { newThreadDrafts }).map((item) => item.key),
  ).toEqual(["new_thread_draft:/workspace/chat", "project:/workspace/chat"]);
});

function scheduledMessage(
  id: string,
  threadId: string,
  name: string,
  prompt: string,
  at: string,
): ScheduleDefinition {
  return {
    id,
    threadId,
    name,
    prompt,
    kind: "session_message",
    trigger: { type: "at", at },
    nextRunAt: at,
    enabled: true,
    source: "user",
    revision: 1,
    maxLatenessSeconds: 86400,
    createdAt: at,
    updatedAt: at,
  };
}

test("scheduled messages are searchable by name, body, and target conversation", () => {
  const messages = [scheduledMessage("check", "older", "稍后检查", "检查构建进度", "2026-10-08T09:00:00Z")];
  for (const query of ["稍后", "构建", "回退"]) {
    const results = buildSidebarSearchResults(threads, projects, query, messages);
    const result = results.find((item) => item.kind === "scheduled_message");
    expect(result?.key).toBe("scheduled_message:check");
    if (result?.kind === "scheduled_message") expect(result.thread.id).toBe("older");
  }
});

test("scheduled messages appear between running and recent conversations, with earliest first and no orphan targets", () => {
  const running = thread("active", "进行中", "/workspace/eco-coding", "2026-01-03T00:00:00Z", "running");
  const messages = [
    scheduledMessage("later", "older", "稍后", "稍后检查", "2026-10-08T10:00:00Z"),
    scheduledMessage("first", "newer", "最早", "先检查", "2026-10-08T09:00:00Z"),
    scheduledMessage("missing", "deleted", "删除会话", "无目标", "2026-10-08T08:00:00Z"),
  ];
  expect(
    buildSidebarSearchResults([...threads, running], projects, "", messages).map((item) => item.key),
  ).toEqual([
    "thread:active",
    "scheduled_message:first",
    "scheduled_message:later",
    "thread:newer",
    "thread:older",
    "project:/workspace/eco-coding",
    "project:/workspace/notes",
  ]);
});

test("sidebar search includes todos, custom websites, SSH bookmarks, and browser pages", () => {
  const todos: ProjectTodo[] = [
    {
      id: "todo-1",
      revision: 1,
      projectPath: "/workspace/eco-coding",
      text: "整理搜索分类",
      images: [],
      completed: false,
      status: "pending",
      createdAt: "2026-01-03T00:00:00Z",
      updatedAt: "2026-01-03T00:00:00Z",
    },
  ];
  const websites: WebChatItem[] = [
    { id: "site-1", title: "内部站点", url: "https://internal.example", builtin: false, order: 0 },
  ];
  const sshBookmarks: SshBookmarkView[] = [
    {
      id: "ssh-1",
      name: "开发机",
      host: "dev.example",
      port: 22,
      username: "root",
      authType: "key",
      order: 0,
      hasPassword: false,
      hasStoredKey: false,
    },
  ];
  const results = buildSidebarSearchResults(threads, projects, "", [], {
    todos,
    websites,
    sshBookmarks,
    browserPages: [{ id: "page-1", title: "项目文档", url: "https://docs.example" }],
  });
  expect(results.map((result) => result.key)).toEqual(
    expect.arrayContaining(["todo:todo-1", "web_chat:site-1", "ssh_bookmark:ssh-1", "browser_page:page-1"]),
  );
  expect(
    buildSidebarSearchResults(threads, projects, "dev.example", [], { sshBookmarks }).map(
      (result) => result.key,
    ),
  ).toEqual(["ssh_bookmark:ssh-1"]);
});

test("buildSidebarSearchResults returns uncapped matches and capResultsByGroup applies view budgets", () => {
  const manyRunning = Array.from({ length: 12 }, (_, index) =>
    thread(
      `run-${index}`,
      `运行中 ${index}`,
      "/workspace/eco-coding",
      `2026-02-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
      "running",
    ),
  );
  const manyRecent = Array.from({ length: 60 }, (_, index) =>
    thread(
      `recent-${index}`,
      `会话 ${index}`,
      "/workspace/eco-coding",
      `2026-01-${String((index % 28) + 1).padStart(2, "0")}T${String(Math.floor(index / 28)).padStart(2, "0")}:00:00.000Z`,
    ),
  );
  const manyProjects: SidebarSearchProject[] = Array.from({ length: 15 }, (_, index) => ({
    path: `/workspace/project-${index}`,
    name: `Project ${index}`,
  }));
  const manyMessages = Array.from({ length: 55 }, (_, index) =>
    scheduledMessage(
      `msg-${index}`,
      "recent-0",
      `提醒 ${index}`,
      `内容 ${index}`,
      `2026-10-08T${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}:00Z`,
    ),
  );
  const manyTodos: ProjectTodo[] = Array.from({ length: 55 }, (_, index) => ({
    id: `todo-${index}`,
    revision: 1,
    projectPath: "/workspace/eco-coding",
    text: `待办 ${index}`,
    images: [],
    completed: false,
    status: "pending",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: `2026-01-${String((index % 28) + 1).padStart(2, "0")}T00:00:00Z`,
  }));
  const manyWebsites: WebChatItem[] = Array.from({ length: 12 }, (_, index) => ({
    id: `site-${index}`,
    title: `站点 ${index}`,
    url: `https://site-${index}.example`,
    builtin: false,
    order: index,
  }));
  const manySsh: SshBookmarkView[] = Array.from({ length: 12 }, (_, index) => ({
    id: `ssh-${index}`,
    name: `主机 ${index}`,
    host: `host-${index}.example`,
    port: 22,
    username: "root",
    authType: "key",
    order: index,
    hasPassword: false,
    hasStoredKey: false,
  }));
  const manyPages = Array.from({ length: 12 }, (_, index) => ({
    id: `page-${index}`,
    title: `页面 ${index}`,
    url: `https://page-${index}.example`,
  }));

  const allMatches = buildSidebarSearchResults([...manyRunning, ...manyRecent], manyProjects, "", manyMessages, {
    todos: manyTodos,
    websites: manyWebsites,
    sshBookmarks: manySsh,
    browserPages: manyPages,
  });

  const countByKind = (items: typeof allMatches) => ({
    running: items.filter((r) => r.kind === "thread" && r.thread.status === "running").length,
    thread: items.filter((r) => r.kind === "thread" && r.thread.status !== "running").length,
    project: items.filter((r) => r.kind === "project").length,
    scheduled_message: items.filter((r) => r.kind === "scheduled_message").length,
    todo: items.filter((r) => r.kind === "todo").length,
    web_chat: items.filter((r) => r.kind === "web_chat").length,
    ssh_bookmark: items.filter((r) => r.kind === "ssh_bookmark").length,
    browser_page: items.filter((r) => r.kind === "browser_page").length,
  });

  expect(countByKind(allMatches)).toEqual({
    running: 12,
    thread: 60,
    project: 15,
    scheduled_message: 55,
    todo: 55,
    web_chat: 12,
    ssh_bookmark: 12,
    browser_page: 12,
  });

  expect(countByKind(capResultsByGroup(allMatches, ALL_VIEW_GROUP_LIMITS))).toEqual({
    running: 12,
    thread: 10,
    project: 8,
    scheduled_message: 10,
    todo: 10,
    web_chat: 8,
    ssh_bookmark: 8,
    browser_page: 8,
  });

  expect(countByKind(capResultsByGroup(allMatches, CATEGORY_VIEW_GROUP_LIMITS))).toEqual({
    running: 12,
    thread: 50,
    project: 15,
    scheduled_message: 50,
    todo: 50,
    web_chat: 12,
    ssh_bookmark: 12,
    browser_page: 12,
  });
});
