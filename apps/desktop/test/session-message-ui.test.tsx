import i18next from "i18next";
import { expect, test } from "bun:test";
import type { ConversationMessage, ConversationMessageOrigin } from "@eco/shared";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import {
  ActivityLogView,
  formatSendConversationMessageActionLine,
  isNavigableSessionConversationId,
  isSessionMessageCircuitActive,
  parseSessionMessageEnvelope,
  SessionMessageCircuitBanner,
  SessionMessageMuteToggle,
  SessionMessageOriginBar,
  SessionMessageSendToolSummary,
  UserPromptBlock,
} from "../src/renderer/ActivityLogView";
import type { ConversationV2RendererState } from "../src/renderer/conversation-v2-renderer-state";
import { i18nCatalogs } from "../src/shared/i18n-catalogs";
import type { AppLocale } from "../src/shared/locale";
import type { SessionMessageControlState } from "../src/shared/session-messaging";
import { renderLocalized } from "./i18n-test";

function captureRendered<P>(
  Component: (props: P) => ReactElement,
  props: P,
  locale: AppLocale = "zh-CN",
): ReactElement {
  let captured: ReactElement | undefined;
  function Probe() {
    captured = Component(props);
    return captured;
  }
  renderLocalized(createElement(Probe), locale);
  if (!captured) throw new Error("Failed to capture rendered element");
  return captured;
}

function createTranslator(locale: AppLocale) {
  const instance = i18next.createInstance();
  void instance.init({
    resources: i18nCatalogs,
    lng: locale,
    fallbackLng: "en-US",
    initImmediate: false,
    interpolation: { escapeValue: false },
  });
  return (key: string, options?: Record<string, unknown>) =>
    options !== undefined ? instance.t(key, options) : instance.t(key);
}

function findElements(
  node: ReactNode,
  predicate: (el: { type: unknown; props: Record<string, unknown> }) => boolean,
): Array<{ type: unknown; props: Record<string, unknown> }> {
  const results: Array<{ type: unknown; props: Record<string, unknown> }> = [];
  const visit = (current: ReactNode): void => {
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    if (!isValidElement(current)) return;
    const props = (current.props ?? {}) as Record<string, unknown>;
    const entry = { type: current.type, props };
    if (predicate(entry)) results.push(entry);
    if (props.children !== undefined) visit(props.children as ReactNode);
  };
  visit(node);
  return results;
}

const singleEnvelope = (body: string, extraAttrs = "") =>
  `<mori_session_message id="msg_1" from="thr_src" from_title="Backend API" delivery="steer"${extraAttrs ? ` ${extraAttrs}` : ""} sent_at="2026-12-24T02:00:00.000Z">\n${body}\n</mori_session_message>`;

const batchEnvelope = () =>
  [
    '<mori_session_message_batch id="batch_1" count="2">',
    '<mori_session_message id="msg_1" from="thr_src" from_title="Backend API" delivery="steer" sent_at="2026-12-24T02:00:00.000Z">',
    "第一条进度更新",
    "</mori_session_message>",
    "",
    '<mori_session_message id="msg_2" from="thr_src" from_title="Backend API" delivery="steer" sent_at="2026-12-24T02:00:01.000Z">',
    "第二条补充细节",
    "</mori_session_message>",
    "</mori_session_message_batch>",
  ].join("\n");

const steerOrigin: Extract<ConversationMessageOrigin, { kind: "session_message" }> = {
  kind: "session_message",
  busMessageId: "msg_1",
  fromConversationId: "thr_src",
  fromTitle: "Backend API",
  fromProject: "/tmp/backend",
  delivery: "steer",
};

const queueOrigin: Extract<ConversationMessageOrigin, { kind: "session_message" }> = {
  kind: "session_message",
  busMessageId: "msg_2",
  fromConversationId: "thr_worker",
  fromTitle: "Worker Thread",
  delivery: "queue",
};

const scheduledOrigin: Extract<ConversationMessageOrigin, { kind: "scheduled_message" }> = {
  kind: "scheduled_message",
  scheduleId: "sched_1",
  name: "每日检查",
};

test("parseSessionMessageEnvelope unwraps single, batch, entities, and neutralized closing tags", () => {
  const single = parseSessionMessageEnvelope(
    singleEnvelope("请先确认接口字段\n示例：&lt;/mori_session_message>"),
  );
  expect(single).toEqual({
    items: [
      {
        id: "msg_1",
        fromConversationId: "thr_src",
        fromTitle: "Backend API",
        delivery: "steer",
        sentAt: "2026-12-24T02:00:00.000Z",
        body: "请先确认接口字段\n示例：</mori_session_message>",
      },
    ],
    displayBody: "请先确认接口字段\n示例：</mori_session_message>",
  });

  const batch = parseSessionMessageEnvelope(batchEnvelope());
  expect(batch?.batchId).toBe("batch_1");
  expect(batch?.items).toHaveLength(2);
  expect(batch?.displayBody).toBe("第一条进度更新\n\n第二条补充细节");

  const withQuotedAttr = parseSessionMessageEnvelope(
    '<mori_session_message id="m1" from="t1" from_title="A &amp; &quot;B&quot;" delivery="queue">\n正文内容\n</mori_session_message>',
  );
  expect(withQuotedAttr?.items[0]?.fromTitle).toBe('A & "B"');
  expect(withQuotedAttr?.displayBody).toBe("正文内容");
});

test("parseSessionMessageEnvelope leaves plain text and malformed envelopes untouched", () => {
  expect(parseSessionMessageEnvelope("普通用户消息")).toBeUndefined();
  expect(parseSessionMessageEnvelope(`前缀\n${singleEnvelope("内容")}`)).toBeUndefined();
  expect(parseSessionMessageEnvelope(`${singleEnvelope("内容")}\n后缀`)).toBeUndefined();
  expect(parseSessionMessageEnvelope('<mori_session_message id="m1">未闭合')).toBeUndefined();
  expect(
    parseSessionMessageEnvelope(
      '<mori_session_message_batch id="b1" count="1">多余文本<mori_session_message id="m1" from="t1" from_title="T" delivery="steer">\nhi\n</mori_session_message></mori_session_message_batch>',
    ),
  ).toBeUndefined();
});

test("UserPromptBlock renders session_message origin cleanly without raw XML tags", () => {
  const zhSteer = renderLocalized(
    createElement(UserPromptBlock, {
      text: singleEnvelope("请检查认证中间件的超时配置"),
      origin: steerOrigin,
      onOpenConversation: () => undefined,
    }),
    "zh-CN",
  );
  expect(zhSteer).toContain('data-origin-kind="session_message"');
  expect(zhSteer).toContain('data-delivery="steer"');
  expect(zhSteer).toContain("run-log-user-prompt--session-message");
  expect(zhSteer).toContain('data-session-message-card="true"');
  expect(zhSteer).toContain("run-log-message-meta--start");
  expect(zhSteer).not.toContain("run-log-user-prompt-bubble");
  expect(zhSteer).toContain("来自会话「Backend API」");
  expect(zhSteer).toContain("实时插话");
  expect(zhSteer).toContain("run-log-user-prompt-origin-link");
  expect(zhSteer).toContain("请检查认证中间件的超时配置");
  expect(zhSteer).not.toContain("<mori_session_message");
  expect(zhSteer).not.toContain("</mori_session_message>");
  expect(zhSteer).not.toContain("lucide-clock-3");

  const enQueue = renderLocalized(
    createElement(UserPromptBlock, {
      text: batchEnvelope(),
      origin: queueOrigin,
      onOpenConversation: () => undefined,
    }),
    "en-US",
  );
  expect(enQueue).toContain('data-origin-kind="session_message"');
  expect(enQueue).toContain('data-delivery="queue"');
  expect(enQueue).toContain("From conversation “Worker Thread”");
  expect(enQueue).toContain("Queue");
  expect(enQueue).toContain("2 batched");
  expect(enQueue).toContain("第一条进度更新");
  expect(enQueue).toContain("第二条补充细节");
  expect(enQueue).not.toContain("<mori_session_message_batch");
});

test("UserPromptBlock labels mobile and WeChat requests without adding delivery instructions to the bubble", () => {
  for (const [source, zh, en] of [["mobile", "来自手机端", "From mobile"], ["wechat", "来自微信", "From WeChat"]] as const) {
    const block = createElement(UserPromptBlock, { text: "查看预览", origin: { kind: "remote_message", source } });
    const html = renderLocalized(block, "zh-CN");
    expect(html).toContain(zh);
    expect(html).toContain("查看预览");
    expect(html).not.toContain("publish_html");
    expect(renderLocalized(block, "en-US")).toContain(en);
  }
});

test("UserPromptBlock preserves scheduled_message rendering and plain user prompts", () => {
  const scheduled = renderLocalized(
    createElement(UserPromptBlock, {
      text: "执行每日构建检查",
      origin: scheduledOrigin,
    }),
    "zh-CN",
  );
  expect(scheduled).toContain('data-origin-kind="scheduled_message"');
  expect(scheduled).toContain("lucide-clock3");
  expect(scheduled).toContain("定时消息");
  expect(scheduled).toContain("执行每日构建检查");
  expect(scheduled).not.toContain("run-log-user-prompt-origin--session");

  const plain = renderLocalized(
    createElement(UserPromptBlock, {
      text: "这是一条普通用户消息",
    }),
    "zh-CN",
  );
  expect(plain).toContain("这是一条普通用户消息");
  expect(plain).toContain("run-log-user-prompt-bubble");
  expect(plain).toContain("run-log-message-meta--end");
  expect(plain).not.toContain("run-log-user-prompt--session-message");
  expect(plain).not.toContain("data-session-message-card");
  expect(plain).not.toContain("run-log-user-prompt-origin");
});

test("SessionMessageOriginBar triggers onOpenConversation when clicking the source link", () => {
  const clicked: string[] = [];
  const bar = captureRendered(SessionMessageOriginBar, {
    origin: steerOrigin,
    batchCount: 2,
    onOpenConversation: (id) => clicked.push(id),
  });
  const [link] = findElements(
    bar,
    (el) => el.type === "button" && el.props.className === "run-log-user-prompt-origin-link",
  );
  if (!link || typeof link.props.onClick !== "function") {
    throw new Error("Expected clickable source link button in SessionMessageOriginBar");
  }
  (link.props.onClick as () => void)();
  expect(clicked).toEqual(["thr_src"]);

  const withoutCallback = captureRendered(SessionMessageOriginBar, { origin: steerOrigin });
  const linksWithoutCallback = findElements(withoutCallback, (el) => el.type === "button");
  expect(linksWithoutCallback).toHaveLength(0);
});

test("ActivityLogView renders V2 session_message and scheduled_message distinctly", () => {
  const sessionMsg: ConversationMessage = {
    messageId: "m_session",
    conversationId: "thr_target",
    turnId: "turn_1",
    role: "user",
    channel: "answer",
    createdSeq: 1,
    versionSeq: 1,
    contentVersion: 0,
    body: singleEnvelope("来自后台会话的协作通知"),
    origin: steerOrigin,
    status: "final",
    isDeleted: false,
  };
  const scheduledMsg: ConversationMessage = {
    messageId: "m_scheduled",
    conversationId: "thr_target",
    turnId: "turn_2",
    role: "user",
    channel: "answer",
    createdSeq: 2,
    versionSeq: 2,
    contentVersion: 0,
    body: "定时任务触发内容",
    origin: scheduledOrigin,
    status: "final",
    isDeleted: false,
  };
  const state: ConversationV2RendererState = {
    conversationId: "thr_target",
    storeEpoch: "epoch_1",
    appliedSeq: 2,
    historyRevision: 0,
    messages: new Map([
      [sessionMsg.messageId, sessionMsg],
      [scheduledMsg.messageId, scheduledMsg],
    ]),
    runs: new Map(),
    agents: new Map(),
    todos: new Map(),
    tools: new Map(),
    details: new Map(),
    effectHashes: new Map(),
    hasOlder: false,
  };

  const html = renderLocalized(
    createElement(ActivityLogView, {
      conversationV2: state,
      onOpenConversation: () => undefined,
    }),
    "zh-CN",
  );
  expect(html).toContain('data-origin-kind="session_message"');
  expect(html).toContain("来自会话「Backend API」");
  expect(html).toContain("实时插话");
  expect(html).toContain("来自后台会话的协作通知");
  expect(html).not.toContain("<mori_session_message");
  expect(html).toContain('data-origin-kind="scheduled_message"');
  expect(html).toContain("定时消息");
  expect(html).toContain("定时任务触发内容");
});

test("formatSendConversationMessageActionLine summarizes target and status for direct and Hub calls", () => {
  const resultJson = JSON.stringify({
    busMessageId: "bus_1",
    fromConversationId: "thr_a",
    toConversationId: "thr_b",
    delivery: "steer",
    status: "steered",
    record: {
      toConversationId: "thr_b",
      toTitle: "UI Refactor",
      delivery: "steer",
      status: "steered",
    },
  });

  renderLocalized(createElement("span"), "zh-CN");
  expect(
    formatSendConversationMessageActionLine(
      { toolName: "mori_context:send_conversation_message", label: "to=thr_b · steer", toolOutput: resultJson },
      "done",
    ),
  ).toBe("已向会话「UI Refactor」发送消息 · 实时插话 · 已插话");

  expect(
    formatSendConversationMessageActionLine(
      { toolName: "mcp_mori_mcp_call_tool", label: "mori_mcp_call_tool", toolOutput: resultJson },
      "done",
    ),
  ).toBe("已向会话「UI Refactor」发送消息 · 实时插话 · 已插话");

  expect(
    formatSendConversationMessageActionLine(
      { toolName: "send_conversation_message", label: "to=thr_b · queue" },
      "running",
    ),
  ).toBe("正在向会话「thr_b」发送消息 · 排队投递");

  expect(
    formatSendConversationMessageActionLine(
      { toolName: "mcp_mori_mcp_call_tool", label: "read_todo", toolOutput: '{"title":"Buy milk"}' },
      "done",
    ),
  ).toBeUndefined();

  const enT = createTranslator("en-US");
  expect(
    formatSendConversationMessageActionLine(
      { toolName: "mori_context:send_conversation_message", label: "to=thr_b · queue", toolOutput: JSON.stringify({ toConversationId: "thr_b", delivery: "queue", status: "blocked_muted", record: { toTitle: "Docs" } }) },
      "done",
      enT,
    ),
  ).toBe("Sent message to “Docs” · Queue · Target muted");
});

test("SessionMessageMuteToggle and SessionMessageCircuitBanner reflect control states and actions", () => {
  const now = Date.parse("2026-12-24T02:00:00.000Z");
  const openControl: SessionMessageControlState = {
    conversationId: "thr_1",
    muted: false,
    circuitOpen: true,
    circuitOpenUntil: "2026-12-24T02:05:00.000Z",
    circuitReason: "双向交换超过上限",
    recentExchangeCount: 25,
    updatedAt: "2026-12-24T02:00:00.000Z",
  };
  const expiredControl: SessionMessageControlState = {
    ...openControl,
    circuitOpen: false,
    circuitOpenUntil: "2026-12-24T01:59:00.000Z",
  };
  expect(isSessionMessageCircuitActive(openControl, now)).toBe(true);
  expect(isSessionMessageCircuitActive(expiredControl, now)).toBe(false);
  expect(isSessionMessageCircuitActive(null, now)).toBe(false);

  const unmutedHtml = renderLocalized(
    createElement(SessionMessageMuteToggle, { muted: false, onToggle: () => undefined }),
    "zh-CN",
  );
  expect(unmutedHtml).toContain('aria-pressed="false"');
  expect(unmutedHtml).toContain("静音跨会话唤醒");

  const mutedHtml = renderLocalized(
    createElement(SessionMessageMuteToggle, { muted: true, onToggle: () => undefined }),
    "zh-CN",
  );
  expect(mutedHtml).toContain('aria-pressed="true"');
  expect(mutedHtml).toContain("is-muted");
  expect(mutedHtml).toContain("已静音");

  const bannerHtml = renderLocalized(
    createElement(SessionMessageCircuitBanner, {
      control: openControl,
      onResume: () => undefined,
      onKeepMuted: () => undefined,
    }),
    "zh-CN",
  );
  expect(bannerHtml).toContain('role="alert"');
  expect(bannerHtml).toContain("跨会话通信已熔断");
  expect(bannerHtml).toContain("双向交换超过上限");
  expect(bannerHtml).toContain("25");
  expect(bannerHtml).toContain("恢复通信");
  expect(bannerHtml).toContain("保持静音");

  const mutedBannerHtml = renderLocalized(
    createElement(SessionMessageCircuitBanner, {
      control: { ...openControl, muted: true },
      onResume: () => undefined,
      onKeepMuted: () => undefined,
    }),
    "en-US",
  );
  expect(mutedBannerHtml).toContain("Session messaging circuit open");
  expect(mutedBannerHtml).toContain("Resume messaging");
  expect(mutedBannerHtml).toContain('disabled=""');

  let toggled = 0;
  const toggleEl = captureRendered(SessionMessageMuteToggle, {
    muted: false,
    onToggle: () => {
      toggled += 1;
    },
  });
  (toggleEl.props.onClick as () => void)();
  expect(toggled).toBe(1);

  let resumed = 0;
  let keptMuted = 0;
  const bannerEl = captureRendered(SessionMessageCircuitBanner, {
    control: openControl,
    onResume: () => {
      resumed += 1;
    },
    onKeepMuted: () => {
      keptMuted += 1;
    },
  });
  const buttons = findElements(bannerEl, (el) => el.type === "button");
  expect(buttons).toHaveLength(2);
  (buttons[0]!.props.onClick as () => void)();
  (buttons[1]!.props.onClick as () => void)();
  expect(resumed).toBe(1);
  expect(keptMuted).toBe(1);
});

test("UserPromptBlock does not unwrap plain user prompts and renders multi-sender batches & non-navigable origins safely", () => {
  // 1. Plain user message starting with XML envelope text must not be unwrapped when origin is absent
  const plainXml = renderLocalized(
    createElement(UserPromptBlock, {
      text: singleEnvelope("这是一段协议示例"),
    }),
    "zh-CN",
  );
  expect(plainXml).toContain("mori_session_message");

  // 2. Virtual origins (eco-multi-agents / operator:*) render without clickable navigation button
  expect(isNavigableSessionConversationId("eco-multi-agents")).toBe(false);
  expect(isNavigableSessionConversationId("operator:default")).toBe(false);
  expect(isNavigableSessionConversationId("thr_src")).toBe(true);

  const virtualBar = captureRendered(SessionMessageOriginBar, {
    origin: {
      kind: "session_message",
      busMessageId: "msg_v1",
      fromConversationId: "operator:default",
      fromTitle: "IM Operator",
      delivery: "queue",
    },
    onOpenConversation: () => undefined,
  });
  expect(findElements(virtualBar, (el) => el.type === "button")).toHaveLength(0);

  // 3. Multi-sender batch shows each sender separately with its own navigation header
  const multiSenderBatch = [
    '<mori_session_message_batch id="batch_multi" count="2">',
    '<mori_session_message id="m1" from="thr_a" from_title="Session A" delivery="steer" sent_at="2026-12-24T02:00:00.000Z">',
    "来自 A 的内容",
    "</mori_session_message>",
    "",
    '<mori_session_message id="m2" from="thr_c" from_title="Session C" delivery="steer" sent_at="2026-12-24T02:00:01.000Z">',
    "来自 C 的内容",
    "</mori_session_message>",
    "</mori_session_message_batch>",
  ].join("\n");
  const multiHtml = renderLocalized(
    createElement(UserPromptBlock, {
      text: multiSenderBatch,
      origin: { ...steerOrigin, fromConversationId: "thr_a", fromTitle: "Session A" },
      onOpenConversation: () => undefined,
    }),
    "zh-CN",
  );
  expect(multiHtml).toContain("session-message-batch-sections");
  expect(multiHtml).toContain("来自会话「Session A」");
  expect(multiHtml).toContain("来自会话「Session C」");
  expect(multiHtml).toContain("来自 A 的内容");
  expect(multiHtml).toContain("来自 C 的内容");

  // 4. Sender tool summary renders status badge, reason, and clickable target link
  const opened: string[] = [];
  const toolSummary = captureRendered(SessionMessageSendToolSummary, {
    meta: {
      targetConversationId: "thr_target",
      targetLabel: "Frontend UI",
      delivery: "steer",
      status: "queued",
      statusReason: "目标会话正在压缩上下文，已排队。",
    },
    onOpenConversation: (id) => opened.push(id),
  });
  const [openBtn] = findElements(
    toolSummary,
    (el) => el.type === "button" && el.props.className === "session-message-tool-open-link",
  );
  if (!openBtn || typeof openBtn.props.onClick !== "function") {
    throw new Error("Expected target navigation button in SessionMessageSendToolSummary");
  }
  (openBtn.props.onClick as () => void)();
  expect(opened).toEqual(["thr_target"]);

  const toolSummaryHtml = renderLocalized(
    createElement(SessionMessageSendToolSummary, {
      meta: {
        targetConversationId: "thr_target",
        targetLabel: "Frontend UI",
        delivery: "steer",
        status: "queued",
        statusReason: "目标会话正在压缩上下文，已排队。",
      },
      onOpenConversation: () => undefined,
    }),
    "zh-CN",
  );
  expect(toolSummaryHtml).toContain("session-message-tool-status-badge");
  expect(toolSummaryHtml).toContain("目标会话正在压缩上下文，已排队。");
  expect(toolSummaryHtml).toContain("打开会话「Frontend UI」");

  // 5. Circuit banner displays affected peer tags
  const peersBannerHtml = renderLocalized(
    createElement(SessionMessageCircuitBanner, {
      control: {
        conversationId: "thr_1",
        muted: false,
        circuitOpen: true,
        circuitOpenUntil: "2026-12-24T02:05:00.000Z",
        circuitPeers: ["thr_peer_1"],
        recentExchangeCount: 25,
        updatedAt: "2026-12-24T02:00:00.000Z",
      },
      onResume: () => undefined,
      onKeepMuted: () => undefined,
    }),
    "zh-CN",
  );
  expect(peersBannerHtml).toContain("thr_peer_1");
});
