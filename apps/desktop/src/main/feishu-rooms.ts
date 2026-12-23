import { GROUP_IGNORE_MIN_CONFIDENCE } from "../shared/im-operator";
import type { FeishuGroup, FeishuRoomView, GroupPost } from "../shared/feishu-rooms";
import type { ManagedAssistantInstance } from "./mori-assistant-manager";
import { normalizeFeishuChannelConfig } from "./operator-host";

import type { OutboundMessageRecord } from "./operator-store";

function groupSource(inst: ManagedAssistantInstance) {
  const { operator, service } = inst;
  const channel = operator.store.getChannelPublic(operator.defaultFeishuChannelId);
  if (inst.kind !== "work" || channel?.platform !== "feishu") return;
  const config = normalizeFeishuChannelConfig(channel.config);
  const names = operator.store.listChatNames();
  const prefix = channel.id + ":";
  const ids = new Set(
    config.groupScopeMode === "allowlist"
      ? config.allowedChatIds
      : [
          ...Object.keys(names)
            .filter((key) => key.startsWith(prefix))
            .map((key) => key.slice(prefix.length)),
          ...operator.store.groupChatIds(channel.id),
        ],
  );
  return { inst, channel, config, ids, names, prefix, service, store: operator.store };
}
type Source = NonNullable<ReturnType<typeof groupSource>>;

type GroupEvent = ReturnType<Source["store"]["groupHistory"]>["inbound"][number];

function responseStatus(event: GroupEvent) {
  if (event.gateOutcome === "block_injection") return "block_injection";
  if (event.gateOutcome === "drop_ignore") {
    // Older builds dropped messages even below the group threshold.
    if (event.scopeConfidence !== null && event.scopeConfidence < GROUP_IGNORE_MIN_CONFIDENCE)
      return "low_confidence_ignore";
    return "drop_ignore";
  }
  return event.batchStatus ?? "accepted";
}

function inbound(
  source: Source,
  current: boolean,
  event: GroupEvent,
): GroupPost {
  const meta = event.rawMeta;
  const peer = typeof meta.peerBotAssistantId === "string" ? meta.peerBotAssistantId : "";
  const text =
    typeof meta.groupDisplayText === "string" && meta.groupDisplayText.trim()
      ? meta.groupDisplayText
      : peer
        ? event.textContent.replace(/^\[同群同伴助理协作[^\n]*\]\n/, "")
        : event.textContent;
  const isMergeForward = meta.messageType === "merge_forward";
  const attachments = event.attachments
    .filter((a) => !a.platformMessageId || a.platformMessageId === event.platformMessageId)
    .filter((a) => !(text && (a.kind === "unsupported" || isMergeForward)))
    .map((a) =>
      a.kind === "image"
        ? "[图片]"
        : a.kind === "audio"
          ? a.fileName ? "[语音: " + a.fileName + "]" : "[语音]"
          : a.kind === "video"
            ? a.fileName ? "[视频: " + a.fileName + "]" : "[视频]"
            : a.fileName
              ? "[" + a.fileName + "]"
              : a.kind === "unsupported" && a.unsupportedReason
                ? "[" + a.unsupportedReason + "]"
                : "[附件]",
    );
  const parent = meta.parentId ?? meta.rootId;
  const sender =
    typeof meta.peerBotName === "string" ? meta.peerBotName : event.sender || event.senderPlatformId;

  return {
    id: event.platformMessageId || event.id,
    at: event.receivedAt,
    text: [text, ...attachments].filter(Boolean).join(" ") || "[非文本消息]",
    sender,
    ...(current && event.isOwner && !peer && meta.senderType !== "app" ? { isOwner: true } : {}),
    bot: meta.senderType === "app",
    ...(peer ? { assistantId: peer } : {}),
    ...(typeof parent === "string" && parent !== event.platformMessageId ? { replyTo: parent } : {}),
    responses:
      event.ingestStatus === "accepted"
        ? [
            {
              assistantId: source.inst.id,
              status: responseStatus(event),
              ...(peer && typeof meta.peerBotHopCount === "number" ? { hop: meta.peerBotHopCount } : {}),
            },
          ]
        : [],
  };
}

function outbound(source: Source, event: OutboundMessageRecord): GroupPost {
  return {
    id: event.platformMessageId || event.id,
    at: event.createdAt,
    sender: source.service.settings.name,
    text: event.recalledAt
      ? "消息已撤回"
      : event.contentPreview.length === 1200
        ? event.contentPreview + "…"
        : event.contentPreview || (event.msgType === "card" ? "[卡片]" : event.msgType === "image" ? "[图片]" : event.msgType === "file" ? "[文件]" : "[非文本消息]"),
    assistantId: source.inst.id,
    bot: true,
    sent: true,
    recalled: Boolean(event.recalledAt),
    ...(event.replyToMessageId ? { replyTo: event.replyToMessageId } : {}),
    responses: [],
  };
}

function merge(posts: Map<string, GroupPost>, post: GroupPost) {
  const last = posts.get(post.id);
  if (!last) {
    posts.set(post.id, post);
    return;
  }
  // The outbound receipt carries the updated preview and recall state.
  const best =
    post.recalled ||
    (!last.recalled && (post.sent || (!last.sent && (post.assistantId || post.responses.length))))
      ? post
      : last;
  const responses = [
    ...new Map([...last.responses, ...post.responses].map((r) => [r.assistantId, r])).values(),
  ];
  // Only the selected assistant's own binding confers the badge. A peer may
  // also receive this post but have a different owner or no sender name.
  const identity = last.isOwner && !best.bot && !best.assistantId
    ? { isOwner: true, sender: last.sender }
    : {};
  posts.set(post.id, { ...best, ...identity, responses });
}

function collect(sources: Source[], ids: string[], recent: boolean) {
  const groups = new Map<string, Map<string, GroupPost>>();
  function add(id: string, post: GroupPost) {
    let posts = groups.get(id);
    if (!posts) {
      posts = new Map();
      groups.set(id, posts);
    }
    merge(posts, post);
  }
  for (const source of sources) {
    const allowed = ids.filter((id) => source.ids.has(id));
    if (!allowed.length) continue;
    const history = source.store.groupHistory(source.channel.id, allowed, recent);
    for (const event of history.inbound) add(event.chatId, inbound(source, source === sources[0], event));
    for (const event of history.outbound) add(event.chatId, outbound(source, event));
  }
  return groups;
}

// This projection belongs to the desktop owner. Do not pass other assistants'
// receipts or conversations into the model, IM tools or an assistant session.
export function readFeishuRooms(
  current: ManagedAssistantInstance,
  instances: Iterable<ManagedAssistantInstance>,
  selected?: string,
): FeishuRoomView {
  if (current.kind !== "work") throw new Error("仅工作助理支持飞书群聊。");
  const source = groupSource(current);
  if (!source) return { groups: [], posts: [], connected: false, more: false };
  const sources = [source];
  for (const instance of instances) {
    if (instance.id === current.id || instance.kind !== "work") continue;
    const peer = groupSource(instance);
    if (peer && peer.config.domain === source.config.domain) sources.push(peer);
  }
  const previews = collect(sources, [...source.ids], false);
  const groups: FeishuGroup[] = [];
  for (const chatId of source.ids) {
    if (!chatId) continue;
    const name = source.names[source.prefix + chatId] || source.config.allowedChatNames?.[chatId] || chatId;
    const sessionId = current.service.store.state.imSessionByKey?.[source.channel.id + "::" + chatId];
    const recent = [...(previews.get(chatId)?.values() ?? [])].sort((a, b) => b.at.localeCompare(a.at))[0];
    groups.push({
      chatId,
      name,
      at: recent?.at ?? "",
      ...(recent?.isOwner ? { previewOwner: true } : {}),
      preview: recent ? (recent.sender + " · " + recent.text).slice(0, 130) : "",
      ...(sessionId ? { sessionId } : {}),
    });
  }
  groups.sort((a, b) => b.at.localeCompare(a.at) || a.name.localeCompare(b.name, "zh"));
  const selectedId = selected && source.ids.has(selected) ? selected : groups[0]?.chatId;
  const merged = selectedId ? collect(sources, [selectedId], true).get(selectedId) : undefined;
  const all = [...(merged?.values() ?? [])].sort((a, b) => a.at.localeCompare(b.at));
  const more = all.length >= 100;
  return {
    groups,
    ...(selectedId ? { selectedId } : {}),
    posts: all.slice(-100),
    connected: source.channel.status === "connected",
    more,
  };
}
