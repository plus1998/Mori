import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FollowUpQueuePanel } from "../src/renderer/FollowUpQueuePanel";
import type { ThreadPendingFollowUp } from "../src/shared/ipc";
import type { ScheduleDefinition } from "../src/shared/scheduling";
import { encodeMergedFollowUpEnvelope } from "../src/shared/thread-follow-up-merge";
import { renderLocalized } from "./i18n-test";

const followUp: ThreadPendingFollowUp = {
  id: "queued", threadId: "thread", prompt: "下一条消息", priority: "normal", status: "queued", deliveryMode: "queued",
  createdAt: "2026-11-13T00:00:00Z", updatedAt: "2026-11-13T00:00:00Z",
};

const scheduledMessage: ScheduleDefinition = {
  id: "scheduled",
  kind: "session_message",
  name: "定时提醒",
  prompt: "定时提醒",
  trigger: { type: "at", at: "2026-12-25T12:30:00Z" },
  enabled: true,
  maxLatenessSeconds: 0,
  source: "user",
  threadId: "thread",
  revision: 1,
  nextRunAt: "2026-12-25T12:30:00Z",
  createdAt: "2026-12-25T00:00:00Z",
  updatedAt: "2026-12-25T00:00:00Z",
};

const makeFollowUps = (count: number): ThreadPendingFollowUp[] =>
  Array.from({ length: count }, (_, index) => ({
    ...followUp,
    id: `queued-${index + 1}`,
    prompt: `排队消息 ${index + 1}`,
  }));
const props = {
  followUps: [followUp], editingFollowUpId: undefined, queuePaused: false, threadActive: true,
  pauseBusy: false, cancelBusyId: undefined, escalateBusyId: undefined, moveToTodoBusyId: undefined,
  onMoveToTodo() {}, onCancel() {}, onEscalate() {}, onEdit() {}, onReorder() {}, onTogglePause() {},
};

const styles = readFileSync(fileURLToPath(new URL("../src/renderer/styles.css", import.meta.url)), "utf8");
const floatingStyles = readFileSync(
  fileURLToPath(new URL("../src/renderer/floating-conversation.css", import.meta.url)),
  "utf8",
);

test("floating queue exposes direct delete while keeping the normal queue's controls unchanged", () => {
  const floating = renderLocalized(<FollowUpQueuePanel {...props} variant="floating" />, "zh-CN");
  expect(floating).toContain('aria-label="删除引导消息"');
  expect(floating).toContain('aria-label="拖动调整消息顺序"');
  expect(floating).not.toContain("follow-up-queue-header");
  const normal = renderLocalized(<FollowUpQueuePanel {...props} />, "zh-CN");
  expect(normal).toContain('aria-label="暂停排队自动发送"');
  expect(normal).not.toContain('aria-label="删除引导消息"');
});

test("floating queue keeps pause and editing status visible", () => {
  const paused = renderLocalized(<FollowUpQueuePanel {...props} variant="floating" queuePaused />, "zh-CN");
  expect(paused).toContain("排队已暂停");
  expect(paused).toContain('aria-label="恢复排队自动发送"');
  const editing = renderLocalized(<FollowUpQueuePanel {...props} variant="floating" editingFollowUpId="queued" />, "zh-CN");
  expect(editing).toContain("排队已暂停，完成编辑后继续发送");
  expect(editing).not.toContain('aria-label="删除引导消息"');
});

test("floating queue disables deletion while another row action is in progress", () => {
  const markup = renderLocalized(<FollowUpQueuePanel {...props} variant="floating" cancelBusyId="queued" />, "zh-CN");
  expect(markup).toMatch(/<button[^>]*disabled=""[^>]*aria-label="删除引导消息"/);
});

test("expand toggle only appears when more than 3 messages are queued", () => {
  const threeDefault = renderLocalized(<FollowUpQueuePanel {...props} followUps={makeFollowUps(3)} />, "zh-CN");
  expect(threeDefault).not.toContain("follow-up-queue-expand-toggle");
  expect(threeDefault).not.toContain("has-expand-toggle");

  const threeFloating = renderLocalized(
    <FollowUpQueuePanel {...props} variant="floating" followUps={makeFollowUps(3)} />,
    "zh-CN",
  );
  expect(threeFloating).not.toContain("follow-up-queue-expand-toggle");
  expect(threeFloating).not.toContain("follow-up-queue-header");

  const fourDefaultZh = renderLocalized(<FollowUpQueuePanel {...props} followUps={makeFollowUps(4)} />, "zh-CN");
  expect(fourDefaultZh).toContain("follow-up-queue-header has-expand-toggle");
  expect(fourDefaultZh).toContain('class="follow-up-queue-expand-toggle"');
  expect(fourDefaultZh).toContain('aria-expanded="false"');
  expect(fourDefaultZh).toContain('aria-label="展开排队消息"');
  expect(fourDefaultZh).toContain(">展开<");

  const fourDefaultEn = renderLocalized(<FollowUpQueuePanel {...props} followUps={makeFollowUps(4)} />, "en-US");
  expect(fourDefaultEn).toContain('aria-label="Expand queued messages"');
  expect(fourDefaultEn).toContain(">Expand<");

  const fourFloating = renderLocalized(
    <FollowUpQueuePanel {...props} variant="floating" followUps={makeFollowUps(4)} />,
    "zh-CN",
  );
  expect(fourFloating).toContain("follow-up-queue-header has-expand-toggle");
  expect(fourFloating).toContain('aria-label="展开排队消息"');
});

test("expanded queue grows upward behind the composer while keeping its surface and overlay height", () => {
  const elevatedRule = styles.match(/\.follow-up-queue\.is-elevated\s*\{[^}]*\}/)?.[0] ?? "";
  expect(elevatedRule).toContain("position: absolute;");
  expect(elevatedRule).toContain("bottom: 0;");
  expect(elevatedRule).not.toContain("background:");
  expect(elevatedRule).not.toContain("border-radius:");
  expect(styles).not.toContain(".composer-input-overlays:has(.follow-up-queue");
  expect(styles).toContain(".follow-up-queue-rows.is-animating");
  expect(styles).toContain(".codex-composer-wrap:has(.follow-up-queue.is-elevated)");
  expect(styles).toContain(".composer-input-overlays .follow-up-queue:not(.is-elevated) .follow-up-queue-rows");

  const floatingElevatedRule =
    floatingStyles.match(/\.is-floating-conversation \.follow-up-queue\.is-floating\.is-elevated\s*\{[^}]*\}/)?.[0] ?? "";
  expect(floatingElevatedRule).toContain("position: absolute;");
  expect(floatingElevatedRule).toContain("bottom: 0;");
});

test("both main conversation and Mori assistant wire composer overlay height to the shared chat shell", () => {
  const appSource = readFileSync(fileURLToPath(new URL("../src/renderer/App.tsx", import.meta.url)), "utf8");
  const moriSource = readFileSync(fileURLToPath(new URL("../src/renderer/MoriAssistant.tsx", import.meta.url)), "utf8");

  expect(appSource).toContain("useComposerInputOverlaysHeight()");
  expect(appSource).toContain('<div ref={composerInputOverlaysRef} className="composer-input-overlays">');
  expect(appSource).toContain('"--composer-input-overlays-height": `${composerInputOverlaysHeight}px`');

  expect(moriSource).toContain("useComposerInputOverlaysHeight()");
  expect(moriSource).toContain('<div ref={composerInputOverlaysRef} className="composer-input-overlays mori-input-overlays">');
  expect(moriSource).toMatch(/className="composer-input-overlays mori-input-overlays">[\s\S]*?<FollowUpQueuePanel[\s\S]*?<TopicActivity/);
  expect(styles).toContain(".follow-up-queue,\n.mori-input-overlays > .ma-panel");
  expect(moriSource).toContain('"--composer-input-overlays-height": `${floating ? 0 : composerInputOverlaysHeight}px`');
  expect(moriSource).toContain("<ConversationChatShell style={composerInputOverlaysStyle}>");
});

test("scheduled messages share the queue row style and expose the next execution time on hover", () => {
  const markup = renderLocalized(
    <FollowUpQueuePanel {...props} followUps={[]} scheduledMessages={[scheduledMessage]} />,
    "zh-CN",
  );
  expect(markup).toContain("follow-up-row--scheduled");
  expect(markup).toContain("定时提醒");
  expect(markup).toContain("12:30");
  expect(markup).toContain("follow-up-scheduled-time");
  expect(markup).toContain("lucide-clock3");
});

test("queued text edits the message and thumbnails open separate image dialogs", () => {
  const attachments = [
    { mediaType: "image/png", data: "AQ==" },
    { mediaType: "image/jpeg", data: "Ag==" },
  ] as const;
  const item = { ...followUp, prompt: "这些都改了吗", attachments: [...attachments] };
  const html = renderLocalized(<FollowUpQueuePanel {...props} followUps={[item]} />, "zh-CN");
  expect(html).toContain('<div class="follow-up-card-main">');
  expect(html).toMatch(/<button[^>]*class="follow-up-card-text"[^>]*aria-label="重新编辑引导消息"[^>]*>这些都改了吗<\/button>/);
  expect(html).not.toContain("(2 张图片)");
  expect(html).toContain('aria-label="2 张图片"');
  const strip = html.slice(html.indexOf('class="follow-up-thumbnails"'), html.indexOf('class="follow-up-card-actions"'));
  expect(strip).toContain('src="data:image/png;base64,AQ=="');
  expect(strip).toContain('src="data:image/jpeg;base64,Ag=="');
  expect(strip.match(/draggable="false"/g)).toHaveLength(2);
  expect(strip.match(/<button[^>]*class="follow-up-thumbnail"[^>]*aria-haspopup="dialog"/g)).toHaveLength(2);
  expect(strip).toContain('aria-label="放大查看图片 1"');
  expect(strip).toContain('aria-label="放大查看图片 2"');
  expect(strip).not.toContain("重新编辑引导消息");
});

test("image-only floating rows reserve space for referenced images without an empty prompt", () => {
  const item: ThreadPendingFollowUp = {
    ...followUp, prompt: "", attachments: [{ mediaType: "image/png", contentRef: `sha256:${"a".repeat(64)}` }],
  };
  const html = renderLocalized(<FollowUpQueuePanel {...props} variant="floating" followUps={[item]} />, "zh-CN");
  expect(html).toContain('class="follow-up-thumbnail"');
  expect(html).not.toContain('class="follow-up-card-text"');
  expect(html).toContain('aria-label="放大查看图片 1"');
  expect(html).not.toContain('aria-label="重新编辑引导消息"');
  expect(html).not.toContain("sha256:");
});

test("merge button appears when >=2 messages are queued and merged bundles render split controls", () => {
  const oneItem = renderLocalized(<FollowUpQueuePanel {...props} onMerge={() => true} followUps={[followUp]} />, "zh-CN");
  expect(oneItem).not.toContain("follow-up-queue-merge-toggle");

  const twoItems = renderLocalized(
    <FollowUpQueuePanel {...props} onMerge={() => true} followUps={makeFollowUps(2)} />,
    "zh-CN",
  );
  expect(twoItems).toContain('class="follow-up-queue-merge-toggle"');
  expect(twoItems).toContain(">合并<");

  const bundleFollowUp: ThreadPendingFollowUp = {
    ...followUp,
    id: "bundle-1",
    prompt: encodeMergedFollowUpEnvelope({
      note: "打包处理",
      items: [
        { id: "c1", prompt: "第一条修改", imageCount: 0 },
        { id: "c2", prompt: "第二条带图修改", imageCount: 1 },
      ],
    }),
    attachments: [{ mediaType: "image/png", data: "AQ==" }],
  };
  const bundleHtml = renderLocalized(
    <FollowUpQueuePanel {...props} onSplit={() => {}} followUps={[bundleFollowUp]} />,
    "zh-CN",
  );
  expect(bundleHtml).toContain("follow-up-bundle");
  expect(bundleHtml).toContain("合并 2 条 · 1图");
  expect(bundleHtml).toContain("拆分");
  expect(bundleHtml).not.toContain("<mori_merged_followups>");
});
