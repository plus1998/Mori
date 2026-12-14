import { describe, expect, test } from "bun:test";
import { Readable } from "node:stream";
import {
  buildFeishuCardJson,
  createRedactedFeishuLogger,
  detectFeishuBotMention,
  FeishuIMAdapter,
  parseFeishuCardText,
  parseFeishuMessageContent,
  redactFeishuLogValue,
} from "../src/main/feishu-im-adapter";

describe("feishu-im-adapter utilities", () => {
  test("extracts card 1.0 and 2.0 text in display order", () => {
    const header = { title: { tag: "plain_text", content: "退群报告" } };
    expect(parseFeishuCardText(JSON.stringify({
      header,
      elements: [{ tag: "div", text: { tag: "lark_md", content: "跟进记录" } }],
    }))).toBe("退群报告\n\n跟进记录");
    expect(parseFeishuCardText(JSON.stringify({
      schema: "2.0",
      header,
      body: {
        elements: [{
          tag: "collapsible_panel",
          header: { title: { tag: "plain_text", content: "详情" } },
          elements: [{ tag: "markdown", content: "**跟进记录**" }],
        }, {
          tag: "button",
          text: { tag: "plain_text", content: "查看详情" },
          behaviors: [{ type: "open_url", default_url: "https://example.com/detail" }],
          value: { tag: "plain_text", content: "回调参数" },
        }],
      },
    }))).toBe("退群报告\n\n详情\n\n**跟进记录**\n\n查看详情\n\nhttps://example.com/detail");

    expect(() => parseFeishuCardText(JSON.stringify({
      title: "退群报告",
      elements: [[{ tag: "text", text: "请升级至最新版本客户端，以查看内容" }]],
    }))).toThrow("缺少原始内容");
  });
  test("redacts plaintext app_secret and bearer tokens from Axios-like error objects and strings", () => {
    const secret = "super-secret-feishu-key-987654";
    const fakeAxiosError = Object.assign(new Error(`Request failed with app_secret=${secret}`), {
      code: "ECONNABORTED",
      config: {
        data: JSON.stringify({ app_id: "cli_test", app_secret: secret }),
        headers: { Authorization: "Bearer t-secret-token-abcdef123456" },
      },
      response: {
        status: 400,
        data: { code: 10003, msg: `invalid secret ${secret}` },
      },
    });

    const redactedErr = redactFeishuLogValue(fakeAxiosError, [secret]);
    expect(redactedErr).not.toContain(secret);
    expect(redactedErr).toContain("[REDACTED]");
    expect(redactedErr).toContain("feishuCode=10003");

    const logs: Array<{ level: string; message: string }> = [];
    const logger = createRedactedFeishuLogger([secret], (level, message) => {
      logs.push({ level, message });
    });
    logger.error(
      "token failed",
      fakeAxiosError,
      '{"app_secret":"another_secret_val","Authorization":"Bearer t-another-token-9999"}',
    );
    expect(logs.length).toBe(1);
    expect(logs[0]!.message).not.toContain(secret);
    expect(logs[0]!.message).not.toContain("another_secret_val");
    expect(logs[0]!.message).not.toContain("t-another-token-9999");
  });

  test("parses text, post, image, file, audio and surfaces unsupported message types honestly", () => {
    expect(parseFeishuMessageContent("text", JSON.stringify({ text: "  hello world  " }))).toEqual({
      text: "hello world",
      attachments: [],
    });

    const post = parseFeishuMessageContent(
      "post",
      JSON.stringify({
        title: "故障排查",
        content: [
          [
            { tag: "at", user_name: "Mori" },
            { tag: "text", text: " 请看日志 " },
            { tag: "a", text: "文档", href: "https://example.feishu.cn/docx/abc" },
          ],
          [{ tag: "img", image_key: "img_v3_123" }],
        ],
      }),
    );
    expect(post.text).toContain("故障排查");
    expect(post.text).toContain("@Mori");
    expect(post.text).toContain("https://example.feishu.cn/docx/abc");
    expect(post.attachments).toEqual([{ kind: "image", platformFileKey: "img_v3_123" }]);

    const file = parseFeishuMessageContent(
      "file",
      JSON.stringify({ file_key: "file_v3_1", file_name: "error.log" }),
    );
    expect(file.attachments).toEqual([
      { kind: "file", platformFileKey: "file_v3_1", fileName: "error.log" },
    ]);

    const unsupported = parseFeishuMessageContent("sticker", JSON.stringify({ file_key: "stk_1" }));
    expect(unsupported.attachments).toEqual([
      { kind: "unsupported", unsupportedReason: "暂不支持的飞书消息类型：sticker" },
    ]);
  });

  test("builds valid Feishu Card JSON 2.0 payloads with action buttons", () => {
    const card = buildFeishuCardJson({
      title: "外部需求审批",
      tone: "orange",
      markdownBody: "**项目**：pay-service\n**摘要**：修复超时重试",
      buttons: [
        {
          label: "同意并直发结果",
          style: "primary",
          actionName: "approve_direct",
          value: { requestCardId: "req_1" },
        },
        {
          label: "拒绝",
          style: "danger",
          actionName: "reject",
          value: { requestCardId: "req_1" },
        },
      ],
    });

    expect(card.schema).toBe("2.0");
    expect((card.header as Record<string, unknown>).template).toBe("orange");
    const body = card.body as { elements: Array<Record<string, unknown>> };
    expect(body.elements.length).toBe(2);
    expect(body.elements[0]?.tag).toBe("markdown");
    expect(body.elements[1]?.tag).toBe("column_set");
  });

  test("parses localized zh_cn post images and detects bot mentions from post at nodes when top-level mentions are absent", () => {
    const rawPost = JSON.stringify({
      zh_cn: {
        title: "截图反馈",
        content: [
          [
            { tag: "at", user_id: "ou_bot_123", user_name: "Mori" },
            { tag: "text", text: " 帮我看下这张图" },
          ],
          [{ tag: "img", image_key: "img_v3_locale_01" }],
        ],
      },
    });
    const parsed = parseFeishuMessageContent("post", rawPost);
    expect(parsed.text).toBe("截图反馈\n@Mori 帮我看下这张图");
    expect(parsed.attachments).toEqual([{ kind: "image", platformFileKey: "img_v3_locale_01" }]);

    expect(
      detectFeishuBotMention({
        botOpenId: "ou_bot_123",
        mentions: [],
        messageType: "post",
        rawContent: rawPost,
      }),
    ).toBe(true);
    expect(
      detectFeishuBotMention({
        botOpenId: "ou_other_bot",
        mentions: [],
        messageType: "post",
        rawContent: rawPost,
      }),
    ).toBe(false);
  });

  test("downloads inbound image bytes and surfaces permission / resource errors honestly", async () => {
    const adapter = new FeishuIMAdapter({
      channelId: "feishu:default",
      appId: "cli_test",
      appSecret: "sec_test_123456",
      domain: "feishu",
    });
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAD0lEQVR4nGNgKP+EQMRxADvSFpGmw3yXAAAAAElFTkSuQmCC",
      "base64",
    );
    const fakeClient = (adapter as unknown as {
      client: {
        im: {
          v1: {
            messageResource: { get: (req: unknown) => Promise<unknown> };
            message: { get: (req: unknown) => Promise<unknown> };
          };
        };
      };
    }).client;

    const getCalls: unknown[] = [];
    fakeClient.im.v1.messageResource.get = async (req: unknown) => {
      getCalls.push(req);
      return {
        headers: { "content-type": "image/png; charset=binary" },
        getReadableStream: () => Readable.from([pngBytes]),
      };
    };

    const downloaded = await adapter.downloadInboundImage("om_img_1", "img_v3_abc");
    expect(downloaded.bytes.equals(pngBytes)).toBe(true);
    expect(downloaded.mimeType).toBe("image/png");
    expect(getCalls).toEqual([
      {
        path: { message_id: "om_img_1", file_key: "img_v3_abc" },
        params: { type: "image" },
      },
    ]);

    // Stream Axios error with Feishu 234009 permission error
    fakeClient.im.v1.messageResource.get = async () => {
      throw Object.assign(new Error("Request failed with status code 400"), {
        response: {
          status: 400,
          data: Readable.from([
            Buffer.from(JSON.stringify({ code: 234009, msg: "Lack of necessary permissions" })),
          ]),
        },
      });
    };
    await expect(adapter.downloadInboundImage("om_img_1", "img_v3_abc")).rejects.toThrow(/im:resource|234009/);

    // HTTP 200 JSON error body with 234003 mismatch
    fakeClient.im.v1.messageResource.get = async () => ({
      headers: { "content-type": "application/json" },
      getReadableStream: () =>
        Readable.from([Buffer.from(JSON.stringify({ code: 234003, msg: "File not in message" }))]),
    });
    await expect(adapter.downloadInboundImage("om_wrong", "img_v3_abc")).rejects.toThrow(/234003/);

    // readInboundMessage attaches the quoted message's own platformMessageId for resource downloads
    fakeClient.im.v1.message.get = async () => ({
      code: 0,
      data: {
        items: [
          {
            message_id: "om_parent_img",
            msg_type: "image",
            body: { content: JSON.stringify({ image_key: "img_v3_parent" }) },
          },
        ],
      },
    });
    const detail = await adapter.readInboundMessage("om_parent_img");
    expect(detail).toEqual({
      messageId: "om_parent_img",
      messageType: "image",
      text: "",
      attachments: [
        {
          kind: "image",
          platformMessageId: "om_parent_img",
          platformFileKey: "img_v3_parent",
        },
      ],
    });
  });
});

describe("Feishu outbound message formatting", () => {
  const address = {
    channelId: "feishu:default", platform: "feishu", chatType: "group", chatId: "oc_test", threadKey: "group:oc_test",
  } as const;

  function fixture() {
    const adapter = new FeishuIMAdapter({
      channelId: address.channelId, appId: "cli_test", appSecret: "sec_test", domain: "feishu",
    });
    const sent: { msg_type: string; content: string; reply_in_thread?: boolean }[] = [];
    const send = async ({ data }: { data: (typeof sent)[number] }) => {
      sent.push(data);
      if (data.reply_in_thread) throw { response: { data: { code: 230072 } } };
      return { data: { message_id: "om_test" } };
    };
    Object.assign(adapter["client"].im.v1.message, { create: send, reply: send });
    return { adapter, sent };
  }

  test("keeps ordinary text, identifiers and literal symbols intact", async () => {
    const { adapter, sent } = fixture();
    const text = "已收到，task_id_1 的进度是 2 * 3。\n明天继续。";
    await adapter.sendText(address, text);
    await adapter.sendDirectToUser("ou_test", { text });
    for (const data of sent) {
      expect(data.msg_type).toBe("text");
      expect(JSON.parse(data.content)).toEqual({ text });
    }
  });

  test.each([
    "## 进展", "**已完成**", "- 第一项\n- 第二项", "提交 `abc`", "~~已取消~~", "> 说明",
    "|任务|状态|\n|---|---|\n|开发|完成|", "```ts\nconst n = 42;\n```", "[链接](https://example.com)",
  ])("sends formatted messages as native post.md in groups and DMs: %s", async (text) => {
    const { adapter, sent } = fixture();
    await adapter.sendText(address, text);
    await adapter.sendDirectToUser("ou_test", { text });
    expect(sent).toHaveLength(2);
    for (const data of sent) {
      expect(data.msg_type).toBe("post");
      expect(JSON.parse(data.content)).toEqual({ zh_cn: { content: [[{ tag: "md", text }]] } });
      expect(parseFeishuMessageContent("post", data.content).text).toBe(text);
    }
  });

  test("keeps mentions separate from headings and preserves post on a 230072 reply retry", async () => {
    const { adapter, sent } = fixture();
    await adapter.sendText({ ...address, replyToMessageId: "om_parent", inThread: true }, "## 更新", {
      mentions: [{ platformUserId: "ou_test", displayName: "小林" }],
    });
    expect(sent.map((data) => data.reply_in_thread)).toEqual([true, false]);
    expect(sent[1]).toEqual({ ...sent[0], reply_in_thread: false });
    expect(sent[0]?.msg_type).toBe("post");
    expect(parseFeishuMessageContent("post", sent[0]!.content).text).toBe('<at user_id="ou_test">小林</at>\n\n## 更新');
  });
});
