import { expect, test } from "bun:test";
import type { ConversationMessage } from "@eco/shared";
import { createElement } from "react";
import { MORI_TRAY_COMPACT_HEIGHT, MORI_TRAY_EXPANDED_HEIGHT } from "../src/shared/mori-tray";
import { MoriTrayMessage } from "../src/renderer/MoriTrayChat";
import {
  composeTrayQuestionAnswer,
  createTrayWheelGesture,
  isTrayExpandedHeight,
  isTrayGlassSearch,
  mergeTrayMessages,
  normalizeTrayWheelDelta,
  readTrayDraft,
  readTrayLastThread,
  readTraySelectedAssistant,
  resolveTrayFileReferencePath,
  selectTrayAssistant,
  shouldMarkTrayRead,
  trayCurrentSessionTitle,
  trayDesktopSessions,
  trayDraftKey,
  trayDragShouldCollapse,
  trayDragShouldExpand,
  trayMessageImages,
  trayRestoreScrollTop,
  traySendTargetId,
  traySnapshotMatchesSelection,
  trayUnreadForAssistant,
  trayVisibleMessageKind,
  writeTrayDraft,
  writeTrayLastThread,
  writeTraySelectedAssistant,
} from "../src/renderer/mori-tray-api";
import { MORI_TRAY_TEXT, moriTrayText } from "../src/renderer/mori-tray-i18n";
import { renderLocalized } from "./i18n-test";

function message(overrides: Partial<ConversationMessage>): ConversationMessage {
  return {
    messageId: "m1",
    conversationId: "thread-1",
    turnId: "turn-1",
    role: "assistant",
    channel: "answer",
    createdSeq: 1,
    versionSeq: 1,
    contentVersion: 1,
    body: "你好",
    status: "completed",
    isDeleted: false,
    ...overrides,
  };
}

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  } as Storage;
}

test("remembered assistant is read back before the first snapshot", () => {
  const storage = memoryStorage();
  expect(readTraySelectedAssistant(storage)).toBeUndefined();
  writeTraySelectedAssistant(storage, "work_yu");
  expect(readTraySelectedAssistant(storage)).toBe("work_yu");
});

test("tray drafts and remembered threads are isolated per assistant and thread", () => {
  const storage = memoryStorage();
  writeTrayDraft(storage, "personal", undefined, "默认草稿");
  writeTrayDraft(storage, "personal", "thread-1", "线程草稿");
  writeTrayDraft(storage, "work_default", "thread-1", "工作草稿");
  expect(readTrayDraft(storage, "personal", undefined)).toBe("默认草稿");
  expect(readTrayDraft(storage, "personal", "thread-1")).toBe("线程草稿");
  expect(readTrayDraft(storage, "work_default", "thread-1")).toBe("工作草稿");
  expect(trayDraftKey("personal", undefined)).not.toBe(trayDraftKey("personal", "thread-1"));

  writeTrayLastThread(storage, "personal", "thread-1");
  expect(readTrayLastThread(storage, "personal")).toBe("thread-1");
  expect(readTrayLastThread(storage, "work_default")).toBeUndefined();
  writeTrayLastThread(storage, "personal", undefined);
  expect(readTrayLastThread(storage, "personal")).toBeUndefined();
});

test("tray history excludes IM sessions and keeps desktop sessions", () => {
  const sessions = trayDesktopSessions({
    sessions: [
      { threadId: "desktop-1", title: "桌面", createdAt: "2026-01-01" },
      { threadId: "feishu-1", title: "飞书群", createdAt: "2026-01-01", imPlatform: "feishu" },
      { threadId: "wechat-1", title: "微信", createdAt: "2026-01-01", imPlatform: "wechat" },
    ],
  });
  expect(sessions.map((item) => item.threadId)).toEqual(["desktop-1"]);
});

test("older tray pages merge without duplicates and stay in sequence order", () => {
  const merged = mergeTrayMessages(
    [message({ messageId: "old", createdSeq: 1, body: "旧" })],
    [
      message({ messageId: "new", createdSeq: 3, body: "新" }),
      message({ messageId: "old", createdSeq: 1, body: "旧" }),
    ],
  );
  expect(merged.map((item) => item.messageId)).toEqual(["old", "new"]);
});

test("only user and assistant answer/commentary messages are tray-visible", () => {
  expect(trayVisibleMessageKind({ role: "user", channel: "answer" })).toBe("user");
  expect(trayVisibleMessageKind({ role: "assistant", channel: "commentary" })).toBe("assistant");
  expect(trayVisibleMessageKind({ role: "assistant", channel: "thinking" })).toBe("hidden");
  expect(trayVisibleMessageKind({ role: "tool", channel: "tool" })).toBe("hidden");
  expect(trayVisibleMessageKind({ role: "system", channel: "system" })).toBe("hidden");
});

test("tray message images accept data and contentRef attachments only", () => {
  const images = trayMessageImages(
    message({
      role: "user",
      attachments: [
        { mediaType: "image/png", data: "AAAA" },
        { mediaType: "image/jpeg", contentRef: `sha256:${"a".repeat(64)}` },
        { mediaType: "image/svg+xml", data: "AAAA" },
        { mediaType: "image/png" },
        "not-an-object",
      ],
    }),
  );
  expect(images).toHaveLength(2);
  expect(images[0]?.data).toBe("AAAA");
  expect(images[1]?.contentRef).toBe(`sha256:${"a".repeat(64)}`);
});

test("mark-read requires focus, a present and visible node, and a near-bottom list", () => {
  const base = { focused: true, hasNode: true, visible: true, hasOverflow: false, distanceFromBottom: 0 };
  expect(shouldMarkTrayRead({ ...base, focused: false })).toBe(false);
  expect(shouldMarkTrayRead({ ...base, hasNode: false })).toBe(false);
  expect(shouldMarkTrayRead({ ...base, visible: false })).toBe(false);
  expect(shouldMarkTrayRead(base)).toBe(true);
  expect(shouldMarkTrayRead({ ...base, hasOverflow: true, distanceFromBottom: 40 })).toBe(true);
  expect(shouldMarkTrayRead({ ...base, hasOverflow: true, distanceFromBottom: 400 })).toBe(false);
});

test("snapshot must match the current assistant and explicit thread before use", () => {
  const snapshot = { assistantId: "personal", currentThreadId: "thread-1" };
  expect(traySnapshotMatchesSelection(snapshot, "personal", "thread-1")).toBe(true);
  expect(traySnapshotMatchesSelection(snapshot, "personal", undefined)).toBe(true);
  expect(traySnapshotMatchesSelection(snapshot, "personal", "thread-2")).toBe(false);
  expect(traySnapshotMatchesSelection(snapshot, "work_default", "thread-1")).toBe(false);
  expect(traySnapshotMatchesSelection(undefined, "personal", undefined)).toBe(false);
});

test("send target prefers the explicit thread, then the resolved default, never a stale one", () => {
  expect(traySendTargetId("thread-1", { currentThreadId: "thread-2" })).toBe("thread-1");
  expect(traySendTargetId(undefined, { currentThreadId: "thread-2" })).toBe("thread-2");
  expect(traySendTargetId(undefined, { currentThreadId: undefined })).toBeUndefined();
  expect(traySendTargetId(undefined, undefined)).toBeUndefined();
});

test("current session title distinguishes histories of the same assistant", () => {
  const snapshot = {
    sessions: [
      { threadId: "thread-1", title: "检查稿件", createdAt: "" },
      { threadId: "thread-2", title: "周报整理", createdAt: "" },
    ],
  };
  expect(trayCurrentSessionTitle(snapshot, "thread-1")).toBe("检查稿件");
  expect(trayCurrentSessionTitle(snapshot, "thread-2")).toBe("周报整理");
  expect(trayCurrentSessionTitle(snapshot, undefined)).toBeUndefined();
});

test("multi-question answers compose selections and custom text", () => {
  const questions = [
    { id: "q1", header: "范围", question: "检查哪些稿件？" },
    { id: "q2", header: "格式", question: "输出格式？" },
  ];
  expect(composeTrayQuestionAnswer(questions, { q1: "全部" }, {})).toBe("范围: 全部");
  expect(composeTrayQuestionAnswer(questions, { q1: "全部", q2: "表格" }, { q2: "含链接" })).toBe(
    "范围: 全部\n格式: 表格（含链接）",
  );
  const firstQuestion = questions[0];
  if (!firstQuestion) throw new Error("test fixture missing question");
  expect(composeTrayQuestionAnswer([firstQuestion], {}, { q1: "只看第三章" })).toBe("只看第三章");
  expect(composeTrayQuestionAnswer(questions, {}, {})).toBe("");
});

test("assistant selection falls back to the first enabled assistant", () => {
  const assistants = [
    {
      id: "personal",
      name: "Mori",
      roleTitle: "",
      description: "",
      createdAt: "",
      updatedAt: "",
      enabled: true,
      status: "idle" as const,
      hasFeishuChannel: false,
    },
    {
      id: "work_default",
      name: "Kai",
      roleTitle: "",
      description: "",
      createdAt: "",
      updatedAt: "",
      enabled: true,
      status: "idle" as const,
      hasFeishuChannel: false,
    },
  ];
  expect(selectTrayAssistant(assistants, "work_default")).toBe("work_default");
  expect(selectTrayAssistant(assistants, "removed")).toBe("personal");
  expect(selectTrayAssistant([], "personal")).toBeUndefined();
});

test("unread is derived from assistant ids and the current thread", () => {
  const state = { unreadAssistantIds: ["work_default"], unreadThreadIds: ["thread-9"] };
  expect(trayUnreadForAssistant(state, "work_default", undefined)).toBe(true);
  expect(trayUnreadForAssistant(state, "personal", "thread-9")).toBe(true);
  expect(trayUnreadForAssistant(state, "personal", "thread-1")).toBe(false);
});

test("glass mode requires the explicit glass=1 URL parameter", () => {
  expect(isTrayGlassSearch("?mori=tray&glass=1")).toBe(true);
  expect(isTrayGlassSearch("?mori=tray")).toBe(false);
  expect(isTrayGlassSearch("?mori=tray&glass=0")).toBe(false);
  expect(isTrayGlassSearch("")).toBe(false);
});

test("expanded height is any real growth past the compact size (small-display safe)", () => {
  expect(MORI_TRAY_COMPACT_HEIGHT).toBe(126);
  expect(MORI_TRAY_EXPANDED_HEIGHT).toBe(640);
  expect(isTrayExpandedHeight(126)).toBe(false);
  expect(isTrayExpandedHeight(150)).toBe(false);
  expect(isTrayExpandedHeight(151)).toBe(true);
  expect(isTrayExpandedHeight(383)).toBe(true);
  expect(isTrayExpandedHeight(640)).toBe(true);
});

test("wheel deltas normalise line and page modes to pixels", () => {
  expect(normalizeTrayWheelDelta(-3, 0)).toBe(-3);
  expect(normalizeTrayWheelDelta(-3, 1)).toBe(-48);
  expect(normalizeTrayWheelDelta(-1, 2)).toBe(-400);
});

test("wheel gesture accumulates small upward deltas and resets on down or idle", () => {
  const gesture = createTrayWheelGesture(60, 300);
  expect(gesture.push(-20, 0, 0)).toBe(false);
  expect(gesture.push(-20, 0, 50)).toBe(false);
  expect(gesture.push(-20, 0, 100)).toBe(true);
  // Downward scroll cancels a partial pull-up.
  expect(gesture.push(-30, 0, 200)).toBe(false);
  expect(gesture.push(10, 0, 250)).toBe(false);
  expect(gesture.push(-30, 0, 300)).toBe(false);
  // An idle gap discards stale accumulation.
  expect(gesture.push(-30, 0, 1000)).toBe(false);
  expect(gesture.push(-30, 0, 1050)).toBe(true);
});

test("drag thresholds expand upward and collapse downward", () => {
  expect(trayDragShouldExpand(200, 152)).toBe(true);
  expect(trayDragShouldExpand(200, 160)).toBe(false);
  expect(trayDragShouldCollapse(100, 148)).toBe(true);
  expect(trayDragShouldCollapse(100, 140)).toBe(false);
});

test("scroll restore follows the bottom, otherwise uses the remembered offset", () => {
  expect(trayRestoreScrollTop({ followEnd: true, saved: 120, scrollHeight: 900 })).toBe(900);
  expect(trayRestoreScrollTop({ followEnd: false, saved: 120, scrollHeight: 900 })).toBe(120);
  expect(trayRestoreScrollTop({ followEnd: false, saved: undefined, scrollHeight: 900 })).toBe(0);
});

test("mark-read is blocked while compact or before the expand animation settles", () => {
  const base = { focused: true, hasNode: true, visible: true, hasOverflow: false, distanceFromBottom: 0 };
  expect(shouldMarkTrayRead({ ...base, expanded: false })).toBe(false);
  expect(shouldMarkTrayRead({ ...base, expanded: true })).toBe(true);
});

test("tray text covers both locales for every key", () => {
  const zhKeys = Object.keys(MORI_TRAY_TEXT["zh-CN"]).sort();
  const enKeys = Object.keys(MORI_TRAY_TEXT["en-US"]).sort();
  expect(enKeys).toEqual(zhKeys);
  expect(moriTrayText("zh-CN", "send")).toBe("发送");
  expect(moriTrayText("en-US", "send")).toBe("Send");
  expect(moriTrayText("fr-FR", "send")).toBe("Send");
});

test("tray bubbles render user on the right and assistant on the left, hiding thinking", () => {
  const userMarkup = renderLocalized(
    createElement(MoriTrayMessage, {
      message: message({ role: "user", body: "你好，助理" }),
      hydrated: {},
      onOpenImage: () => {},
    }),
    "zh-CN",
  );
  expect(userMarkup).toContain("is-user");
  expect(userMarkup).toContain("你好，助理");

  const assistantMarkup = renderLocalized(
    createElement(MoriTrayMessage, {
      message: message({ role: "assistant", channel: "answer", body: "收到" }),
      hydrated: {},
      onOpenImage: () => {},
    }),
    "zh-CN",
  );
  expect(assistantMarkup).toContain("is-assistant");
  expect(assistantMarkup).toContain("收到");

  const thinkingMarkup = renderLocalized(
    createElement(MoriTrayMessage, {
      message: message({ role: "assistant", channel: "thinking", body: "思考中" }),
      hydrated: {},
      onOpenImage: () => {},
    }),
    "zh-CN",
  );
  expect(thinkingMarkup).toBe("");
});

test("tray bubbles render inline data images", () => {
  const markup = renderLocalized(
    createElement(MoriTrayMessage, {
      message: message({
        role: "user",
        body: "",
        attachments: [{ mediaType: "image/png", data: "AAAA" }],
      }),
      hydrated: {},
      onOpenImage: () => {},
    }),
    "zh-CN",
  );
  expect(markup).toContain("data:image/png;base64,AAAA");
});

test("tray assistant messages render markdown and fenced code blocks with unified structure", () => {
  const markup = renderLocalized(
    createElement(MoriTrayMessage, {
      message: message({
        role: "assistant",
        channel: "answer",
        body: [
          "### 检查结果",
          "",
          "请运行 `bun test` 并查看 **日志**：",
          "",
          "```ts",
          "const answer = 42;",
          "```",
          "",
          "| 项 | 状态 |",
          "| --- | --- |",
          "| 测试 | 通过 |",
        ].join("\n"),
      }),
      hydrated: {},
      onOpenImage: () => {},
    }),
    "zh-CN",
  );
  expect(markup).toContain("markdown-content");
  expect(markup).toContain("<h3>检查结果</h3>");
  expect(markup).toContain('<code class="markdown-inline-code">bun test</code>');
  expect(markup).toContain("<strong>日志</strong>");
  expect(markup).toContain("markdown-code-block");
  expect(markup).toContain('<span class="markdown-code-block__language">ts</span>');
  expect(markup).toContain('<code class="language-ts">const answer = 42;</code>');
  expect(markup).toContain('<table class="markdown-table">');
});

test("tray streaming assistant messages hold open code fences via streaming markdown", () => {
  const markup = renderLocalized(
    createElement(MoriTrayMessage, {
      message: message({
        role: "assistant",
        channel: "answer",
        status: "streaming",
        body: "开始输出：\n\n```python\nprint(1)",
      }),
      hydrated: {},
      onOpenImage: () => {},
    }),
    "zh-CN",
  );
  expect(markup).toContain("markdown-content--streaming-wrap");
  expect(markup).toContain("markdown-content--streaming-plain");
  expect(markup).toContain("print(1)");
});

test("tray user messages render markdown code and preserve line breaks", () => {
  const markup = renderLocalized(
    createElement(MoriTrayMessage, {
      message: message({
        role: "user",
        body: "第一行\n第二行 `npm run build`\n\n```sh\necho hi\n```",
      }),
      hydrated: {},
      onOpenImage: () => {},
    }),
    "zh-CN",
  );
  expect(markup).toContain("is-user");
  expect(markup).toContain("markdown-content");
  expect(markup).toContain("<br/>");
  expect(markup).toContain('<code class="markdown-inline-code">npm run build</code>');
  expect(markup).toContain("markdown-code-block");
  expect(markup).toContain('<code class="language-sh">echo hi</code>');
});

test("resolveTrayFileReferencePath resolves relative and absolute paths", () => {
  expect(resolveTrayFileReferencePath("/tmp/a.ts", "/workspace")).toBe("/tmp/a.ts");
  expect(resolveTrayFileReferencePath("src/app.ts", "/workspace/")).toBe("/workspace/src/app.ts");
  expect(resolveTrayFileReferencePath("./src/app.ts", "/workspace")).toBe("/workspace/src/app.ts");
  expect(resolveTrayFileReferencePath("src/app.ts", undefined)).toBeUndefined();
  expect(resolveTrayFileReferencePath("   ", "/workspace")).toBeUndefined();
});
