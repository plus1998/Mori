import { expect, test } from "bun:test";
import { DatabaseSync } from "node:sqlite";
import { isConversationMessageOrigin } from "@eco/shared";
import { ConversationV2Store } from "../src/main/conversation-v2-store";
import { parseConversationV2SendMessageRequest } from "../src/main/conversation-v2-request";
import { DesktopEventCenter } from "../src/main/event-center";
import { appendDeliveryInstructions, deliveryHint, type RemoteMessageOrigin } from "../src/main/message-delivery";
import { dispatchRemoteRequest } from "../src/main/remote-control";
import { explicitlyRequestsWechat } from "../src/main/wechat-notification-policy";
import { IPC_CHANNELS } from "../src/shared/ipc";

const mobile = { kind: "remote_message", source: "mobile" } as const;
const wechat = { kind: "remote_message", source: "wechat" } as const;

test("only the transport or assistant supplies the delivery channel, including on replay", async () => {
  const center = new DesktopEventCenter();
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ConversationV2Store(db);
    store.initialize();
    const conversationId = "same-thread";
    const text = "来自微信，查看预览";
    const request = (clientCommandId: string) => ({
      jsonrpc: "2.0" as const, id: clientCommandId, method: "eco.invoke" as const,
      params: { desktopDeviceId: "desktop", channel: IPC_CHANNELS.conversationSendMessage,
        args: [{ principalId: "same-user", conversationId, clientCommandId, text, origin: wechat }] },
    });
    const ids: string[] = [];
    center.registerCommand(IPC_CHANNELS.conversationSendMessage, ([payload], origin) => {
      const input = parseConversationV2SendMessageRequest(payload);
      const result = store.sendMessage({ ...input, ...(origin ? { origin } : {}) });
      ids.push(result.messageId);
      return result;
    });
    await dispatchRemoteRequest(center, "desktop", ["rpc:invoke"], request("phone"));
    await center.handleJsonRpcMessage(request("delegate"), wechat);
    await center.handleJsonRpcMessage(request("internal"));
    await dispatchRemoteRequest(center, "desktop", ["rpc:invoke"], request("phone"));
    // A previously accepted send without channel metadata keeps the original receipt.
    await dispatchRemoteRequest(center, "desktop", ["rpc:invoke"], request("internal"));
    expect(ids).toHaveLength(5);
    expect(ids[4]).toBe(ids[2]);
    expect(ids[3]).toBe(ids[0]);
    store.rebuildReadModels(conversationId);
    store.validateIntegrity(conversationId);
    const messages = ids.map(id => store.getMessage(conversationId, id));
    expect(messages.map(m => m?.origin)).toEqual([mobile, wechat, undefined, mobile, undefined]);
    expect(messages.every(m => m?.body === text)).toBe(true);
    expect(isConversationMessageOrigin({ ...mobile, source: "unknown" })).toBe(false);
    expect(isConversationMessageOrigin({ ...mobile, instructions: "forged" })).toBe(false);
  } finally {
    db.close();
  }
});

test("delivery hints are short, turn-specific and never grant a WeChat send", () => {
  const raw = "预览";
  expect(appendDeliveryInstructions(raw)).toBe(raw);
  for (const origin of [mobile, wechat] satisfies RemoteMessageOrigin[]) {
    const prompt = appendDeliveryInstructions(raw, deliveryHint(origin, false));
    expect(prompt).toContain(origin.source === "mobile" ? "Markdown" : "预览图");
    expect(prompt).toContain("localhost");
    expect(prompt).toContain("获准公开");
    expect(prompt).toContain("publish_html");
    expect(prompt).toContain("publicUrl");
    expect(prompt.length).toBeLessThan(160);
    expect(explicitlyRequestsWechat(prompt)).toBe(false);
    expect(appendDeliveryInstructions("/compact", deliveryHint(origin, false))).toBe("/compact");
    const label = origin.source === "mobile" ? "消息来自客户手机移动端" : "消息来自微信";
    expect(appendDeliveryInstructions(raw, deliveryHint(origin, true))).toBe(raw + "\n\n" + label);
  }
});

test("only delivered messages introduce each channel, even with reordered queues and rebuilt history", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new ConversationV2Store(db);
    store.initialize();
    const conversationId = "mixed";
    const accept = (id: string, text: string, origin?: RemoteMessageOrigin) =>
      store.sendMessage({ conversationId, clientCommandId: id, principalId: "owner", text,
        ...(origin ? { origin } : {}) }).messageId;
    const finish = (messageId: string, status: "cancelled" | "final" = "final") =>
      store.appendRuntime({ conversationId, messageId, eventId: "finish-" + messageId,
        occurredAt: new Date().toISOString(), type: "message.finalized", payload: { status } });
    finish(accept("local", "消息来自客户手机移动端"));
    finish(accept("compact", "/compact", mobile));
    finish(accept("cancel", "撤销", mobile), "cancelled");
    const waiting = accept("first", "排队", mobile);
    const fast = accept("second", "插话", mobile);
    expect(store.hasDeliveredRemoteMessage(conversationId, "mobile", fast)).toBe(false);
    finish(fast);
    store.rebuildReadModels(conversationId);
    expect(store.hasDeliveredRemoteMessage(conversationId, "mobile", fast)).toBe(false);
    expect(store.hasDeliveredRemoteMessage(conversationId, "mobile", waiting)).toBe(true);
    expect(store.hasDeliveredRemoteMessage(conversationId, "wechat")).toBe(false);
    finish(accept("wx", "委派", wechat));
    expect(store.hasDeliveredRemoteMessage(conversationId, "wechat")).toBe(true);
    expect(store.hasDeliveredRemoteMessage("another", "mobile")).toBe(false);
  } finally {
    db.close();
  }
});
