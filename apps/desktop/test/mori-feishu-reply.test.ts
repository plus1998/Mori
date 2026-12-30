import { expect, test } from "bun:test";
import {
  FeishuReplyDelivery,
  formatFeishuAssistantFailureNotice,
  formatFeishuFollowUpFailureNotice,
  isFeishuReplyNotDispatchedError,
  markFeishuReplyNotDispatched,
  requestsNoFeishuReply,
  sanitizeFeishuFailureReason,
} from "../src/main/mori-feishu-reply";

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
  expect(requestsNoFeishuReply("请分析这句话：「不用回复」，是什么意思？")).toBe(false);
  expect(requestsNoFeishuReply('看看这段例子 "无需回复" 的语义')).toBe(false);
  expect(FeishuReplyDelivery.forMessage({ ...meta, requireFeishuReply: false })).toBeUndefined();
  expect(FeishuReplyDelivery.forMessage({ ...meta, senderIsOwner: false })).toBeUndefined();
  expect(FeishuReplyDelivery.forMessage()).toBeUndefined();
});

test.each(["mori_im_send_card", "mori_im_send_message", "mori_im_send_image", "mori_im_send_file"])("%s receipt completes without a second send", async (name) => {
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

test("failure notice formatters redact URLs, local paths, tokens and preserve actionable context", () => {
  const gatewayErr = new Error(
    'agent executor error: generating and executing: request failed: Post "https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse": Bad Gateway\n    at /Users/dev/secret/run.ts:42',
  );
  const notice = formatFeishuAssistantFailureNotice(gatewayErr);
  expect(notice).toContain("本轮处理异常中断");
  expect(notice).toContain("Bad Gateway");
  expect(notice).toContain("[URL_REDACTED]");
  expect(notice).not.toContain("daily-cloudcode-pa.googleapis.com");
  expect(notice).not.toContain("/Users/dev/secret");
  expect(notice).toContain("无需重复发送");

  expect(sanitizeFeishuFailureReason("")).toBe("未知错误");
  expect(sanitizeFeishuFailureReason("x".repeat(400)).endsWith("…")).toBe(true);
  expect(sanitizeFeishuFailureReason("x".repeat(400)).length).toBeLessThanOrEqual(301);

  const followUpNotice = formatFeishuFollowUpFailureNotice("排查登录", new Error("token=secret123 Bad Gateway"));
  expect(followUpNotice).toContain("排查登录");
  expect(followUpNotice).toContain("Bad Gateway");
  expect(followUpNotice).toContain("[REDACTED]");
  expect(followUpNotice).not.toContain("secret123");
});

test("pre-dispatch send failure (e.g. image upload missing im:resource) still allows one text-only follow-up reply", async () => {
  const guard = FeishuReplyDelivery.forMessage(meta)!;
  const uploadErr = markFeishuReplyNotDispatched(
    new Error("飞书应用缺少上传图片权限（im:resource），点击链接：https://open.feishu.cn/app/cli_xxx/auth?q=im:resource"),
  );
  expect(isFeishuReplyNotDispatchedError(uploadErr)).toBe(true);
  expect(isFeishuReplyNotDispatchedError(new Error("timeout"))).toBe(false);

  await expect(guard.call("mori_im_send_image", target, async () => { throw uploadErr; })).rejects.toThrow("im:resource");

  let followUpPrompt = "";
  let sentCount = 0;
  await guard.finish(async (prompt) => {
    followUpPrompt = prompt;
    expect(() => guard.checkTool("mori_im_send_image")).toThrow("只允许向原消息发送一次文本回复");
    expect(() => guard.checkTool("mori_im_send_file")).toThrow("只允许向原消息发送一次文本回复");
    await guard.call("mori_im_send_message", { ...target, text: "图片上传失败，请开通 im:resource 权限。" }, async (args) => {
      expect(args.replyInThread).toBe(true);
      sentCount += 1;
      return receipt;
    });
    expect(() => guard.checkTool("mori_im_send_message")).toThrow("只允许向原消息发送一次文本回复");
  });
  expect(sentCount).toBe(1);
  expect(followUpPrompt).toContain("im:resource");
  expect(followUpPrompt).toContain("[URL_REDACTED]");
  expect(followUpPrompt).not.toContain("open.feishu.cn");

  // If the text follow-up still does not send, finish fails visibly with the original pre-dispatch error.
  const missed = FeishuReplyDelivery.forMessage(meta)!;
  await expect(missed.call("mori_im_send_image", target, async () => { throw uploadErr; })).rejects.toThrow();
  await expect(missed.finish(async () => {})).rejects.toThrow(/飞书发送前失败.*im:resource/);

  // Once an uncertain send attempt has occurred, a subsequent pre-dispatch failure must still never replay.
  const uncertainThenPreDispatch = FeishuReplyDelivery.forMessage(meta)!;
  await expect(uncertainThenPreDispatch.call("mori_im_send_message", target, async () => { throw new Error("timeout"); })).rejects.toThrow("timeout");
  await expect(uncertainThenPreDispatch.call("mori_im_send_image", target, async () => { throw uploadErr; })).rejects.toThrow("im:resource");
  await expect(uncertainThenPreDispatch.finish(async () => { throw new Error("should not replay"); })).rejects.toThrow("有效发送回执");
});

test.each([true, false])("progress receipt still requires a final reply (explicit final = %s)", async (explicit) => {
  const guard = FeishuReplyDelivery.forMessage(meta)!;
  await guard.call("mori_im_send_message", { ...target, progressOnly: true }, async () => receipt);
  const sendFinal = () => guard.call("mori_im_send_message", target, async () => ({ ...receipt, messageId: "om_final" }));
  if (explicit) await sendFinal();
  let asked = false;
  await guard.finish(async () => {
    asked = true;
    await sendFinal();
  });
  expect(asked).toBe(!explicit);
});

test("只在原消息最终回复确认送达后回写验收，进度、无关答复和未知回执不关单", async () => {
  const applied: unknown[] = [];
  const entry = { code: "W-001", revision: 2, status: "done", summary: "已推送", nextAction: "" };
  const guard = FeishuReplyDelivery.forMessage(meta, {
    items: [{ code: entry.code, revision: 2, title: "订单修复" } as import("../src/shared/im-operator").AssistantWorkItemRecord],
    apply: (updates, ref) => applied.push({ updates, ref }),
  })!;
  expect(guard.workPrompt).toContain("订单修复");
  const send = (workUpdates: unknown, args: Record<string, unknown> = {}, sent = true) =>
    guard.call("mori_im_send_message", { ...target, workUpdates, ...args }, async input => {
      expect(input).not.toHaveProperty("workUpdates");
      return { ...receipt, sent };
    });
  await expect(send(undefined)).rejects.toThrow("workUpdates");
  await expect(send([{ ...entry, status: "waiting_owner" }])).rejects.toThrow("下一步");
  await expect(send([{ ...entry, code: "W-009" }])).rejects.toThrow("范围");
  await expect(send([entry, entry])).rejects.toThrow("重复");
  await send([entry], { progressOnly: true });
  await send([entry], { replyToMessageId: "other" });
  await send([entry], {}, false);
  await send([]);
  expect(applied).toEqual([]);
  await send([entry]);
  expect(applied).toEqual([{ updates: [entry], ref: expect.objectContaining({ messageId: "om_sent" }) }]);
});

test("pure mention result: a real original-business receipt completes without an extra mention reply",async()=>{
  const business={messageId:"om_business",sourceRef:"iev_business",inboxKey:"business-inbox",contentVersion:1};
  const guard=FeishuReplyDelivery.forMessage({...meta,inThread:false,platformMessageId:"om_wake",topicResultReply:true,businessReplyTarget:business})!;
  const sent:unknown[]=[];
  await expect(guard.call("mori_im_send_message",{...target,replyToMessageId:"om_other",text:"unrelated"},async()=>{throw Error("not invoked");})).rejects.toThrow("原业务消息");
  await guard.call("mori_im_send_message",{...target,replyToMessageId:"om_business",text:"已经修好，测试通过。"},async args=>{
    sent.push(args);return {...args,sent:true,messageId:"om_one"};
  });
  await guard.finish(async()=>{throw Error("must not reply to @ again");});
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({replyToMessageId:"om_business",replyInThread:false});
  // The actual prior receipt only satisfies the automatic reply obligation.
  // A new explicit Agent progress action still reaches its original address.
  // Result-event idempotency is exercised by the real Host/SQLite Outbox test.
  await guard.call("mori_im_send_message",{...target,replyToMessageId:"om_wake",progressOnly:true,text:"另一条独立进展"},async args=>{
    sent.push(args);return {...args,sent:true,messageId:"om_progress"};
  });
  expect(sent).toHaveLength(2);
  expect(sent[1]).toMatchObject({replyToMessageId:"om_business",replyInThread:false});
  await guard.finish(async()=>{throw Error("must not compensate");});
});

test("pure mention fallback uses only business target; unknown send never triggers compensation",async()=>{
  const business={messageId:"om_business",sourceRef:"iev_business",inboxKey:"business-inbox",contentVersion:1};
  const setup=()=>FeishuReplyDelivery.forMessage({...meta,inThread:false,platformMessageId:"om_wake",topicResultReply:true,businessReplyTarget:business})!;
  const fallback=setup();
  let count=0;
  await fallback.finish(async prompt=>{
    const address=JSON.parse(prompt.trim().split("\n").at(-1)!);
    expect(address.replyToMessageId).toBe("om_business");
    await fallback.call("mori_im_send_message",{...address,text:"简明结果"},async args=>{count++;return {...args,sent:true,messageId:"om_sent"};});
  });
  expect(count).toBe(1);
  const unknown=setup();
  await expect(unknown.call("mori_im_send_message",{...target,replyToMessageId:"om_wake"},async args=>{
    expect(args.replyToMessageId).toBe("om_business");throw Error("timeout");
  })).rejects.toThrow("timeout");
  expect(unknown.hasUncertainAttempt).toBeTrue();
  // Unknown delivery forbids automated compensation. The original durable
  // Outbox intent is not retried (tested at the Host transport boundary).
  // A separate explicit action is not prohibited just because another send
  // to the same original message is uncertain.
  await expect(unknown.finish(async()=>{throw Error("not replayed");})).rejects.toThrow("有效发送回执");
  let independentProgress=0;
  await unknown.call("mori_im_send_message",{...target,replyToMessageId:"om_wake",progressOnly:true,text:"独立进展（不冒称原结果送达）"},async args=>{
    expect(args.replyToMessageId).toBe("om_business");
    independentProgress++;return {...args,sent:true,messageId:"om_new_progress"};
  });
  expect(independentProgress).toBe(1);
  expect(unknown.hasUncertainAttempt).toBeTrue();
  await expect(unknown.finish(async()=>{throw Error("not replayed");})).rejects.toThrow("有效发送回执");
  const independent=FeishuReplyDelivery.forMessage({...meta,platformMessageId:"om_independent",topicResultReply:true})!;
  let separate=0;
  await independent.finish(async prompt=>{
    const address=JSON.parse(prompt.trim().split("\n").at(-1)!);
    expect(address.replyToMessageId).toBe("om_independent");
    await independent.call("mori_im_send_message",{...address,text:"独立请求"},async args=>{separate++;return {...args,sent:true,messageId:"om_own"};});
  });
  expect(separate).toBe(1);
});


test("ordinary Agent silence ends without forced reply; actual chosen send still records uncertainty",async()=>{
  const ordinary={...meta,requireFeishuReply:false,agentChoosesReply:true as const};
  const silent=FeishuReplyDelivery.forMessage(ordinary)!;
  expect(silent).toBeDefined();
  await silent.finish(async()=>{throw Error("no forced business reply");});
  expect(silent.isDelivered).toBe(false);
  expect(FeishuReplyDelivery.forMessage({...ordinary,explicitNoFeishuReply:true})).toBeUndefined();
  const decided=FeishuReplyDelivery.forMessage(ordinary)!;
  await expect(decided.call("mori_im_send_message",{...target,text:"Agent明确决定发送"},async()=>{throw Error("unknown transport");})).rejects.toThrow("unknown transport");
  await expect(decided.finish(async()=>{throw Error("cannot retry uncertain send");})).rejects.toThrow("有效发送回执");
  const result=FeishuReplyDelivery.forMessage({...ordinary,requireFeishuReply:true,topicResultReply:true})!;
  let recovered=0;await result.finish(async prompt=>{
    const address=JSON.parse(prompt.trim().split("\n").at(-1)!);
    await result.call("mori_im_send_message",{...address,text:"原事项真实结果"},async args=>{recovered++;return {...args,sent:true,messageId:"confirmed"};});
  });
  expect(recovered).toBe(1);
});
