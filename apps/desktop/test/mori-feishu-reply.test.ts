import { expect, test } from "bun:test";
import { FeishuReplyDelivery, requestsNoFeishuReply } from "../src/main/mori-feishu-reply";

const meta = {
  platform: "feishu", channelId: "feishu:test", chatId: "oc_group", chatType: "group" as const,
  platformMessageId: "om_parent", senderIsOwner: true, requireFeishuReply: true, inThread: true,
};
const target = { channelId: meta.channelId, chatId: meta.chatId, replyToMessageId: meta.platformMessageId };
const receipt = { ...target, sent: true, messageId: "om_sent" };

test("explicit silence, non-owner traffic and unrelated turns do not trigger delivery", () => {
  expect(requestsNoFeishuReply("只记录，不用在飞书回复我。")).toBe(true);
  expect(requestsNoFeishuReply("无需回复")).toBe(true);
  expect(requestsNoFeishuReply("不用在飞书群里回复我了")).toBe(true);
  expect(requestsNoFeishuReply("No reply needed.")).toBe(true);
  expect(requestsNoFeishuReply("")).toBe(false);
  expect(requestsNoFeishuReply("怎么又不回复我")).toBe(false);
  expect(FeishuReplyDelivery.forMessage({ ...meta, requireFeishuReply: false })).toBeUndefined();
  expect(FeishuReplyDelivery.forMessage({ ...meta, senderIsOwner: false })).toBeUndefined();
  expect(FeishuReplyDelivery.forMessage()).toBeUndefined();
});

test.each(["mori_im_send_card", "mori_im_send_message", "mori_im_send_image"])("%s receipt completes without a second send", async (name) => {
  const guard = FeishuReplyDelivery.forMessage(meta)!;
  await guard.call(name, { replyToMessageId: meta.platformMessageId }, async (args) => {
    expect(args.chatId).toBe(meta.chatId);
    return receipt;
  });
  await guard.finish(async () => { throw Error("duplicate"); });
});

test("other chats and topics cannot count as replies, completion only permits the original destination", async () => {
  const guard = FeishuReplyDelivery.forMessage(meta)!;
  for (const args of [{ chatId: "oc_other" }, { ...target, replyToMessageId: "om_other" }, { chatId: meta.chatId }])
    await guard.call("mori_im_send_message", args, async () => ({ ...receipt, ...args }));
  let calls = 0;
  await guard.finish(async () => {
    expect(() => guard.checkTool("mori_run_project_bash")).toThrow("禁止重复执行");
    await expect(guard.call("mori_im_send_message", { chatId: "oc_other" }, async () => receipt)).rejects.toThrow("不一致");
    await guard.call("mori_im_send_message", { ...target, text: "收到" }, async (args) => {
      expect(args.replyInThread).toBe(true);
      calls++;
      return receipt;
    });
    expect(() => guard.checkTool("mori_im_send_message")).toThrow();
  });
  expect(calls).toBe(1);
});

test("a missed second turn fails visibly, uncertain sends are never replayed", async () => {
  const guard = FeishuReplyDelivery.forMessage(meta)!;
  await expect(guard.finish(async () => {})).rejects.toThrow("尚未回复");
  for (const result of [undefined, { ...receipt, messageId: "" }, { ...receipt, sent: false }]) {
    const next = FeishuReplyDelivery.forMessage(meta)!;
    await next.call("mori_im_send_message", target, async () => result);
    await expect(next.finish(async () => { throw Error("replayed"); })).rejects.toThrow("有效发送回执");
  }
  const failed = FeishuReplyDelivery.forMessage(meta)!;
  await expect(failed.call("mori_im_send_message", target, async () => { throw Error("timeout"); })).rejects.toThrow();
  await expect(failed.finish(async () => { throw Error("replayed"); })).rejects.toThrow("timeout");
});
