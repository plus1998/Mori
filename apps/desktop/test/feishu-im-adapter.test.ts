import { describe, expect, test } from "bun:test";
import { isFeishuReplyNotDispatchedError } from "../src/main/mori-feishu-reply";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import {
  buildFeishuCardJson,
  checkSensitiveCredentialFilePath,
  createRedactedFeishuLogger,
  detectFeishuBotMention,
  FeishuIMAdapter,
  formatFeishuMergeForwardMessages,
  parseContentDispositionFileName,
  parseFeishuCardText,
  parseFeishuMessageContent,
  redactFeishuLogValue,
  resolveDownloadedInboundFileName,
  resolveFeishuFileType,
  sanitizeInboundFileName,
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

    const audio = parseFeishuMessageContent(
      "audio",
      JSON.stringify({ file_key: " audio_v3_1 ", duration: 3200 }),
    );
    expect(audio.attachments).toEqual([
      { kind: "audio", platformFileKey: "audio_v3_1" },
    ]);

    const video = parseFeishuMessageContent(
      "media",
      JSON.stringify({ file_key: "media_v3_1", file_name: "demo.mp4", image_key: "img_cover" }),
    );
    expect(video.attachments).toEqual([
      { kind: "video", platformFileKey: "media_v3_1", fileName: "demo.mp4" },
    ]);

    const postWithMedia = parseFeishuMessageContent(
      "post",
      JSON.stringify({
        content: [[
          { tag: "media", file_key: "media_post_1", file_name: "clip.mov" },
          { tag: "media" },
        ]],
      }),
    );
    expect(postWithMedia.text).toBe("[视频]");
    expect(postWithMedia.attachments).toEqual([
      { kind: "video", platformFileKey: "media_post_1", fileName: "clip.mov" },
    ]);

    const sticker = parseFeishuMessageContent("sticker", JSON.stringify({ file_key: "stk_1" }));
    expect(sticker.attachments).toEqual([
      { kind: "unsupported", unsupportedReason: "飞书开放平台暂不支持下载表情包资源" },
    ]);

    const unsupported = parseFeishuMessageContent("share_chat", JSON.stringify({ chat_id: "oc_1" }));
    expect(unsupported.attachments).toEqual([
      { kind: "unsupported", unsupportedReason: "暂不支持的飞书消息类型：share_chat" },
    ]);

    const mergeForward = parseFeishuMessageContent("merge_forward", "Merged and Forwarded Message");
    expect(mergeForward.text).toBe("");
    expect(mergeForward.attachments).toEqual([
      { kind: "unsupported", unsupportedReason: "合并转发消息需通过飞书消息接口展开子消息内容" },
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

  test("expands merge_forward messages chronologically with sender names, mentions, cards, nested forwards, and outer-container image attachments", async () => {
    const adapter = new FeishuIMAdapter({
      channelId: "feishu:default",
      appId: "cli_test",
      appSecret: "sec_test_123456",
      domain: "feishu",
    });
    const fakeClient = (adapter as unknown as {
      client: {
        im: {
          v1: {
            message: { get: (req: unknown) => Promise<unknown> };
          };
        };
      };
    }).client;

    const getCalls: unknown[] = [];
    fakeClient.im.v1.message.get = async (req: unknown) => {
      getCalls.push(req);
      const id = (req as { path?: { message_id?: string } }).path?.message_id;
      if (id === "om_merge_root") {
        return {
          code: 0,
          data: {
            items: [
              {
                message_id: "om_merge_root",
                msg_type: "merge_forward",
                body: { content: "Merged and Forwarded Message" },
              },
              // Deliberately out of chronological order to verify sorting
              {
                message_id: "om_sub_2",
                upper_message_id: "om_merge_root",
                msg_type: "post",
                create_time: "1734228060000",
                sender: { id: "ou_local_user", sender_type: "user" },
                body: {
                  content: JSON.stringify({
                    zh_cn: {
                      title: "排查进展",
                      content: [
                        [{ tag: "text", text: "@_user_1 已定位到连接池超时" }],
                        [{ tag: "img", image_key: "img_v3_nested_post" }],
                      ],
                    },
                  }),
                },
                mentions: [{ key: "@_user_1", id: "ou_zhang", name: "张三" }],
              },
              {
                message_id: "om_sub_1",
                upper_message_id: "om_merge_root",
                msg_type: "text",
                create_time: "1734228000000",
                sender: { id: "ou_zhang", sender_type: "user", sender_name: "张三" },
                body: { content: JSON.stringify({ text: "@_user_1 帮看下报错" }) },
                mentions: [{ key: "@_user_1", id: "ou_local_user", name: "李四" }],
              },
              {
                message_id: "om_sub_3",
                upper_message_id: "om_merge_root",
                msg_type: "image",
                create_time: "1734228120000",
                sender: { id: "ou_wang", sender_type: "user", sender_i18n_names: { zh_cn: "王五" } },
                body: { content: JSON.stringify({ image_key: "img_v3_direct" }) },
              },
              {
                message_id: "om_sub_4",
                upper_message_id: "om_merge_root",
                msg_type: "interactive",
                create_time: "1734228180000",
                sender: { id: "cli_alert_bot", sender_type: "app" },
                body: {
                  content: JSON.stringify({
                    schema: "2.0",
                    header: { title: { tag: "plain_text", content: "告警通知" } },
                    body: { elements: [{ tag: "markdown", content: "数据库延迟 520ms" }] },
                  }),
                },
              },
              {
                message_id: "om_sub_5",
                upper_message_id: "om_merge_root",
                msg_type: "file",
                create_time: "1734228240000",
                sender: { id: "ou_zhang", sender_type: "user", sender_name: "张三" },
                body: { content: JSON.stringify({ file_key: "file_1", file_name: "trace.log" }) },
              },
              {
                message_id: "om_sub_6",
                upper_message_id: "om_merge_root",
                msg_type: "text",
                deleted: true,
                create_time: "1734228300000",
                sender: { id: "ou_zhang", sender_type: "user", sender_name: "张三" },
                body: { content: JSON.stringify({ text: "secret" }) },
              },
              // Nested merge_forward already flattened in items (no extra API call needed)
              {
                message_id: "om_sub_nested_flat",
                upper_message_id: "om_merge_root",
                msg_type: "merge_forward",
                create_time: "1734228360000",
                sender: { id: "ou_zhang", sender_type: "user", sender_name: "张三" },
                body: { content: "Merged and Forwarded Message" },
              },
              {
                message_id: "om_flat_leaf",
                upper_message_id: "om_sub_nested_flat",
                msg_type: "text",
                create_time: "1734227900000",
                sender: { id: "ou_customer", sender_type: "user", sender_name: "客户A" },
                body: { content: JSON.stringify({ text: "导出页面一直转圈" }) },
              },
              // Nested merge_forward NOT flattened -> triggers recursive message.get
              {
                message_id: "om_sub_nested_remote",
                upper_message_id: "om_merge_root",
                msg_type: "merge_forward",
                create_time: "1734228420000",
                sender: { id: "ou_local_user", sender_type: "user" },
                body: { content: "Merged and Forwarded Message" },
              },
            ],
          },
        };
      }
      if (id === "om_sub_nested_remote") {
        return {
          code: 0,
          data: {
            items: [
              {
                message_id: "om_sub_nested_remote",
                msg_type: "merge_forward",
                body: { content: "Merged and Forwarded Message" },
              },
              {
                message_id: "om_remote_leaf",
                upper_message_id: "om_sub_nested_remote",
                msg_type: "audio",
                create_time: "1734227950000",
                sender: { id: "ou_ops", sender_type: "user", sender_name: "运维" },
                body: { content: JSON.stringify({ file_key: "audio_1" }) },
              },
              {
                message_id: "om_remote_img",
                upper_message_id: "om_sub_nested_remote",
                msg_type: "image",
                create_time: "1734227960000",
                sender: { id: "ou_ops", sender_type: "user", sender_name: "运维" },
                body: { content: JSON.stringify({ image_key: "img_v3_nested_deep" }) },
              },
            ],
          },
        };
      }
      return { code: 0, data: { items: [] } };
    };

    const detail = await adapter.readInboundMessage("om_merge_root", {
      resolveSenderName: (uid) => (uid === "ou_local_user" ? "李四" : undefined),
    });

    expect(getCalls).toEqual([
      {
        path: { message_id: "om_merge_root" },
        params: {
          user_id_type: "open_id",
          card_msg_content_type: "user_card_content",
          with_sender_name: true,
        },
      },
      {
        path: { message_id: "om_sub_nested_remote" },
        params: {
          user_id_type: "open_id",
          card_msg_content_type: "user_card_content",
          with_sender_name: true,
        },
      },
    ]);

    expect(detail.messageType).toBe("merge_forward");
    expect(detail.text).toContain("[合并转发消息（共 8 条）]");
    const idx1 = detail.text.indexOf("张三：@李四 帮看下报错");
    const idx2 = detail.text.indexOf("李四：");
    expect(idx1).toBeGreaterThan(0);
    expect(idx2).toBeGreaterThan(idx1);
    expect(detail.text).toContain("排查进展");
    expect(detail.text).toContain("@张三 已定位到连接池超时");
    expect(detail.text).toContain("王五：[图片]");
    expect(detail.text).toContain("应用(cli_alert_bot)：");
    expect(detail.text).toContain("告警通知");
    expect(detail.text).toContain("数据库延迟 520ms");
    expect(detail.text).toContain("张三：[文件: trace.log]");
    expect(detail.text).toContain("张三：[该消息已撤回]");
    expect(detail.text).toContain("  [合并转发消息（共 1 条）]");
    expect(detail.text).toContain("客户A：导出页面一直转圈");
    expect(detail.text).toContain("运维：[语音]");
    expect(detail.text).toContain("运维：[图片]");

    // All forwarded downloadable resources (post img, file, image, nested audio and image)
    // must attach to the outermost merge_forward container ID so messageResource.get can locate them.
    expect(detail.attachments).toEqual([
      {
        kind: "image",
        platformMessageId: "om_merge_root",
        platformFileKey: "img_v3_nested_post",
      },
      {
        kind: "image",
        platformMessageId: "om_merge_root",
        platformFileKey: "img_v3_direct",
      },
      {
        kind: "file",
        platformMessageId: "om_merge_root",
        platformFileKey: "file_1",
        fileName: "trace.log",
      },
      {
        kind: "audio",
        platformMessageId: "om_merge_root",
        platformFileKey: "audio_1",
      },
      {
        kind: "image",
        platformMessageId: "om_merge_root",
        platformFileKey: "img_v3_nested_deep",
      },
    ]);
  });

  test("sanitizes inbound file names, parses Content-Disposition, and streams all Feishu resource types to disk", async () => {
    expect(parseContentDispositionFileName(`attachment; filename*=UTF-8''%E6%9C%88%E5%BA%A6%E6%8A%A5%E8%A1%A8.xlsx`)).toBe("月度报表.xlsx");
    expect(parseContentDispositionFileName(`attachment; filename="report.pdf"`)).toBe("report.pdf");
    expect(sanitizeInboundFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeInboundFileName("..")).toBeUndefined();
    expect(resolveDownloadedInboundFileName({
      hintFileName: "dir/合同.pdf",
      fileKey: "file_1",
      mimeType: "application/pdf",
    })).toBe("合同.pdf");
    expect(resolveDownloadedInboundFileName({
      fileKey: "audio_v3_1",
      mimeType: "audio/ogg",
    })).toBe("audio_v3_1.ogg");
    expect(resolveDownloadedInboundFileName({
      fileKey: "unknown_key",
      mimeType: "application/octet-stream",
    })).toBe("unknown_key");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "feishu-inbound-file-"));
    try {
      const adapter = new FeishuIMAdapter({
        channelId: "feishu:default",
        appId: "cli_test",
        appSecret: "sec_test_123456",
        domain: "feishu",
      });
      const fakeClient = (adapter as unknown as {
        client: {
          im: {
            v1: {
              messageResource: { get: (req: unknown) => Promise<unknown> };
            };
          };
        };
      }).client;

      const calls: unknown[] = [];
      fakeClient.im.v1.messageResource.get = async (req: unknown) => {
        calls.push(req);
        return {
          headers: {
            "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "content-disposition": `attachment; filename*=UTF-8''%E6%9C%88%E5%BA%A6%E6%8A%A5%E8%A1%A8.xlsx`,
          },
          getReadableStream: () => Readable.from([Buffer.from("xlsx-bytes")]),
        };
      };

      const first = await adapter.downloadInboundFile("om_file_1", "file_v3_xlsx", {
        resourceType: "file",
        saveToDir: tmpDir,
      });
      expect(first.fileName).toBe("月度报表.xlsx");
      expect(first.byteLength).toBe(10);
      expect(fs.readFileSync(first.localPath, "utf8")).toBe("xlsx-bytes");

      // Duplicate file name in the same directory gets deduplicated instead of overwriting
      const second = await adapter.downloadInboundFile("om_file_2", "file_v3_xlsx_2", {
        resourceType: "file",
        fileName: "月度报表.xlsx",
        saveToDir: tmpDir,
      });
      expect(second.fileName).toBe("月度报表-1.xlsx");
      expect(fs.readFileSync(second.localPath, "utf8")).toBe("xlsx-bytes");

      // Audio and video both query Feishu with type="file"
      fakeClient.im.v1.messageResource.get = async (req: unknown) => {
        calls.push(req);
        return {
          headers: { "content-type": "video/mp4" },
          getReadableStream: () => Readable.from([Buffer.from("mp4-data")]),
        };
      };
      const video = await adapter.downloadInboundFile("om_vid_1", "media_v3_1", {
        resourceType: "file",
        fileName: "../evil/demo.mp4",
        saveToDir: tmpDir,
      });
      expect(video.fileName).toBe("demo.mp4");
      expect(video.mimeType).toBe("video/mp4");
      expect(calls).toEqual([
        { path: { message_id: "om_file_1", file_key: "file_v3_xlsx" }, params: { type: "file" } },
        { path: { message_id: "om_file_2", file_key: "file_v3_xlsx_2" }, params: { type: "file" } },
        { path: { message_id: "om_vid_1", file_key: "media_v3_1" }, params: { type: "file" } },
      ]);

      // HTTP 200 JSON error body (234037 size limit) cleans up temp file and surfaces explicit error
      fakeClient.im.v1.messageResource.get = async () => ({
        headers: { "content-type": "application/json" },
        getReadableStream: () =>
          Readable.from([Buffer.from(JSON.stringify({ code: 234037, msg: "Downloaded file size exceeds limit" }))]),
      });
      await expect(
        adapter.downloadInboundFile("om_big", "file_big", { saveToDir: tmpDir }),
      ).rejects.toThrow(/100 MB|234037/);

      // 234043 merge_forward child / card limitation surfaced honestly
      fakeClient.im.v1.messageResource.get = async () => ({
        headers: { "content-type": "application/json" },
        getReadableStream: () =>
          Readable.from([Buffer.from(JSON.stringify({ code: 234043, msg: "Unsupported message resource" }))]),
      });
      await expect(
        adapter.downloadInboundFile("om_merge", "file_in_merge", { saveToDir: tmpDir }),
      ).rejects.toThrow(/234043|合并转发/);

      // Empty stream rejected and no .part files left behind
      fakeClient.im.v1.messageResource.get = async () => ({
        headers: { "content-type": "application/octet-stream" },
        getReadableStream: () => Readable.from([]),
      });
      await expect(
        adapter.downloadInboundFile("om_empty", "file_empty", { saveToDir: tmpDir }),
      ).rejects.toThrow(/空/);

      expect(fs.readdirSync(tmpDir).filter((name) => name.endsWith(".part"))).toEqual([]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("handles empty merge_forward, nested fetch failure, and max nesting depth honestly", async () => {
    await expect(
      formatFeishuMergeForwardMessages({
        rootMessageId: "om_empty",
        items: [{ message_id: "om_empty", msg_type: "merge_forward", body: { content: "Merged and Forwarded Message" } }],
      }),
    ).rejects.toThrow("未返回该合并转发消息的子消息内容");

    const failedNested = await formatFeishuMergeForwardMessages({
      rootMessageId: "om_outer",
      items: [
        { message_id: "om_outer", msg_type: "merge_forward", body: { content: "Merged and Forwarded Message" } },
        {
          message_id: "om_child_ok",
          upper_message_id: "om_outer",
          msg_type: "text",
          sender: { id: "ou_1", sender_name: "甲" },
          body: { content: JSON.stringify({ text: "正常消息" }) },
        },
        {
          message_id: "om_child_nested_err",
          upper_message_id: "om_outer",
          msg_type: "merge_forward",
          sender: { id: "ou_2", sender_name: "乙" },
          body: { content: "Merged and Forwarded Message" },
        },
      ],
      loadNestedItems: async () => {
        throw new Error("无权限读取嵌套转发");
      },
    });
    expect(failedNested.text).toContain("甲：正常消息");
    expect(failedNested.text).toContain("乙：[嵌套合并转发读取失败：无权限读取嵌套转发]");

    // Depth > 5 must be surfaced honestly instead of silently omitted
    const deepItems = [
      { message_id: "m0", msg_type: "merge_forward", body: { content: "Merged and Forwarded Message" } },
      { message_id: "m1", upper_message_id: "m0", msg_type: "merge_forward", sender: { sender_name: "U1" } },
      { message_id: "m2", upper_message_id: "m1", msg_type: "merge_forward", sender: { sender_name: "U2" } },
      { message_id: "m3", upper_message_id: "m2", msg_type: "merge_forward", sender: { sender_name: "U3" } },
      { message_id: "m4", upper_message_id: "m3", msg_type: "merge_forward", sender: { sender_name: "U4" } },
      { message_id: "m5", upper_message_id: "m4", msg_type: "merge_forward", sender: { sender_name: "U5" } },
      { message_id: "m6", upper_message_id: "m5", msg_type: "merge_forward", sender: { sender_name: "U6" } },
      { message_id: "m7", upper_message_id: "m6", msg_type: "text", sender: { sender_name: "U7" }, body: { content: JSON.stringify({ text: "too deep" }) } },
    ];
    const deep = await formatFeishuMergeForwardMessages({ rootMessageId: "m0", items: deepItems });
    expect(deep.text).toContain("嵌套合并转发超过 5 层，未继续展开");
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

  test("keeps mentions separate from headings and refuses to widen a rejected original topic reply", async () => {
    const { adapter, sent } = fixture();
    await expect(adapter.sendText({ ...address, replyToMessageId: "om_parent", inThread: true }, "## 更新", {
      mentions: [{ platformUserId: "ou_test", displayName: "小林" }],
    })).rejects.toThrow();
    expect(sent.map((data) => data.reply_in_thread)).toEqual([true]);
    expect(sent[0]?.msg_type).toBe("post");
    expect(parseFeishuMessageContent("post", sent[0]!.content).text).toBe('<at user_id="ou_test">小林</at>\n\n## 更新');
  });

  test("uploads local images and sends image messages (chat, strict reply, DM) while surfacing validation and permission errors", async () => {
    const { adapter, sent } = fixture();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "feishu-img-send-"));
    const pngPath = path.join(tmpDir, "preview.png");
    const emptyPath = path.join(tmpDir, "empty.png");
    const txtPath = path.join(tmpDir, "note.txt");
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAD0lEQVR4nGNgKP+EQMRxADvSFpGmw3yXAAAAAElFTkSuQmCC",
      "base64",
    );
    fs.writeFileSync(pngPath, pngBytes);
    fs.writeFileSync(emptyPath, Buffer.alloc(0));
    fs.writeFileSync(txtPath, "not an image");

    try {
      const uploaded: Array<{ image_type: string; bytes: Buffer }> = [];
      const fakeImageApi = (adapter as unknown as {
        client: {
          im: {
            v1: {
              image: { create: (req: { data: { image_type: string; image: Readable } }) => Promise<unknown> };
            };
          };
        };
      }).client.im.v1.image;

      fakeImageApi.create = async ({ data }) => {
        const chunks: Buffer[] = [];
        for await (const chunk of data.image) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
        }
        uploaded.push({ image_type: data.image_type, bytes: Buffer.concat(chunks) });
        return { image_key: `img_v3_uploaded_${uploaded.length}` };
      };

      // 1. Send image to group chat
      const chatRes = await adapter.sendImage(address, { path: pngPath });
      expect(chatRes).toEqual({ messageId: "om_test", imageKey: "img_v3_uploaded_1" });
      expect(uploaded[0]?.image_type).toBe("message");
      expect(uploaded[0]?.bytes.equals(pngBytes)).toBe(true);
      expect(sent[0]).toEqual({
        receive_id: "oc_test",
        msg_type: "image",
        content: JSON.stringify({ image_key: "img_v3_uploaded_1" }),
      });

      // 2. Reply with image in thread -> retries reply_in_thread=false on 230072
      await expect(adapter.sendImage(
        { ...address, replyToMessageId: "om_parent", inThread: true },
        { path: pngPath },
      )).rejects.toThrow();
      expect(sent.slice(1).map((item) => item.reply_in_thread)).toEqual([true]);
      expect(sent[1]).toEqual({
        msg_type: "image",
        content: JSON.stringify({ image_key: "img_v3_uploaded_2" }),
        reply_in_thread: true,
      });

      // 3. Direct message image to user
      const dmRes = await adapter.sendDirectToUser("ou_target", { image: { path: pngPath } });
      expect(dmRes).toEqual({ messageId: "om_test", imageKey: "img_v3_uploaded_3" });
      expect(sent[2]).toEqual({
        receive_id: "ou_target",
        msg_type: "image",
        content: JSON.stringify({ image_key: "img_v3_uploaded_3" }),
      });

      // 4. Local validation errors are marked as pre-dispatch (message never sent)
      for (const bad of [
        { path: "relative/preview.png" },
        { path: emptyPath },
        { path: txtPath },
        { path: pngPath, url: "https://example.com/a.png" },
      ]) {
        let caught: unknown;
        try {
          await adapter.sendImage(address, bad);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        expect(isFeishuReplyNotDispatchedError(caught)).toBe(true);
      }

      // 5. Missing im:resource permission error is surfaced honestly and marked as pre-dispatch
      fakeImageApi.create = async () => {
        throw { response: { status: 400, data: { code: 99991672, msg: "Access denied: im:resource required" } } };
      };
      let permErr: unknown;
      try {
        await adapter.sendImage(address, { path: pngPath });
      } catch (err) {
        permErr = err;
      }
      expect(permErr).toBeInstanceOf(Error);
      expect((permErr as Error).message).toMatch(/im:resource/);
      expect(isFeishuReplyNotDispatchedError(permErr)).toBe(true);

      // 6. Failure during message.create after upload succeeds is NOT pre-dispatch (delivery uncertain)
      fakeImageApi.create = async () => ({ image_key: "img_v3_after_upload" });
      const fakeMsgApi = (adapter as unknown as {
        client: { im: { v1: { message: { create: () => Promise<unknown> } } } };
      }).client.im.v1.message;
      fakeMsgApi.create = async () => {
        throw new Error("socket hang up");
      };
      let sendErr: unknown;
      try {
        await adapter.sendImage(address, { path: pngPath });
      } catch (err) {
        sendErr = err;
      }
      expect(sendErr).toBeInstanceOf(Error);
      expect(isFeishuReplyNotDispatchedError(sendErr)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("maps file extensions to Feishu file_type and blocks sensitive credential paths", () => {
    expect(resolveFeishuFileType("report.xlsx")).toBe("xls");
    expect(resolveFeishuFileType("legacy.XLS")).toBe("xls");
    expect(resolveFeishuFileType("brief.docx")).toBe("doc");
    expect(resolveFeishuFileType("brief.doc")).toBe("doc");
    expect(resolveFeishuFileType("deck.pptx")).toBe("ppt");
    expect(resolveFeishuFileType("deck.ppt")).toBe("ppt");
    expect(resolveFeishuFileType("invoice.pdf")).toBe("pdf");
    expect(resolveFeishuFileType("data.csv")).toBe("stream");
    expect(resolveFeishuFileType("archive.zip")).toBe("stream");
    expect(resolveFeishuFileType("clip.mp4")).toBe("stream");
    expect(resolveFeishuFileType("voice.opus")).toBe("stream");
    expect(resolveFeishuFileType("README")).toBe("stream");

    for (const blocked of [
      "/Users/demo/.ssh/id_rsa",
      "/Users/demo/.ssh/config",
      "/Users/demo/.aws/credentials",
      "/Users/demo/.gnupg/secring.gpg",
      "/Users/demo/.docker/config.json",
      "/Users/demo/project/.env",
      "/Users/demo/project/.env.production",
      "/Users/demo/project/certs/server.key",
      "/Users/demo/project/certs/priv.pem",
      "/Users/demo/project/certs/cert.p12",
      "/Users/demo/project/certs/cert.pfx",
      "/Users/demo/project/credentials.json",
      "/Users/demo/project/service-account-prod.json",
      "/Users/demo/project/client_secret_123.json",
      "/Users/demo/project/secrets.yaml",
      "/Users/demo/project/terraform.tfstate",
      "/Users/demo/project/prod.tfvars",
      "/Users/demo/project/id_ed25519",
      "/Users/demo/project/.npmrc",
      "/Users/demo/project/.git-credentials",
    ]) {
      expect(checkSensitiveCredentialFilePath(blocked)).toBeTruthy();
    }

    for (const allowed of [
      "/Users/demo/project/report.xlsx",
      "/Users/demo/project/.env.example",
      "/Users/demo/project/.env.template",
      "/Users/demo/project/public/id_rsa.pub",
      "/Users/demo/project/data/export.csv",
      "/Users/demo/project/docs/design.pdf",
      "/Users/demo/project/bundle.zip",
      "/Users/plus/Desktop/notes.txt",
    ]) {
      expect(checkSensitiveCredentialFilePath(allowed)).toBeUndefined();
    }
  });

  test("uploads arbitrary non-secret files via im.v1.file.create, blocks secrets/symlinks/key content, and sends msg_type=file", async () => {
    const adapter = new FeishuIMAdapter({
      channelId: "feishu:test",
      appId: "cli_test",
      appSecret: "sec_test",
      domain: "feishu",
    });

    const sent: Array<Record<string, unknown>> = [];
    (adapter as unknown as {
      client: {
        im: {
          v1: {
            message: {
              create: (req: { data: Record<string, unknown> }) => Promise<{ data: { message_id: string } }>;
              reply: (req: { data: Record<string, unknown> }) => Promise<{ data: { message_id: string } }>;
            };
          };
        };
      };
    }).client.im.v1.message = {
      create: async ({ data }) => {
        sent.push(data);
        return { data: { message_id: `om_file_${sent.length}` } };
      },
      reply: async ({ data }) => {
        sent.push(data);
        return { data: { message_id: `om_file_reply_${sent.length}` } };
      },
    };

    const address = {
      channelId: "feishu:test",
      platform: "feishu" as const,
      chatType: "group" as const,
      chatId: "oc_test",
      threadKey: "om_1",
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "feishu-send-file-"));
    const xlsxPath = path.join(tmpDir, "sales.xlsx");
    const csvPath = path.join(tmpDir, "metrics.csv");
    const emptyPath = path.join(tmpDir, "empty.xlsx");
    const envPath = path.join(tmpDir, ".env");
    const symlinkToEnvPath = path.join(tmpDir, "innocent.txt");
    const disguisedKeyPath = path.join(tmpDir, "notes.txt");
    const xlsxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00]);
    fs.writeFileSync(xlsxPath, xlsxBytes);
    fs.writeFileSync(csvPath, "a,b\n1,2\n");
    fs.writeFileSync(emptyPath, Buffer.alloc(0));
    fs.writeFileSync(envPath, "API_KEY=demo-value\n");
    fs.symlinkSync(envPath, symlinkToEnvPath);
    fs.writeFileSync(
      disguisedKeyPath,
      ["-----BEGIN " + "OPENSSH PRIVATE KEY-----", "dummy-body", "-----END " + "OPENSSH PRIVATE KEY-----"].join("\n"),
    );

    try {
      const uploaded: Array<{ file_type: string; file_name: string; bytes: Buffer }> = [];
      const fakeFileApi = (adapter as unknown as {
        client: {
          im: {
            v1: {
              file: {
                create: (req: { data: { file_type: string; file_name: string; file: Readable } }) => Promise<unknown>;
              };
            };
          };
        };
      }).client.im.v1.file;

      fakeFileApi.create = async ({ data }) => {
        const chunks: Buffer[] = [];
        for await (const chunk of data.file) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
        }
        uploaded.push({
          file_type: data.file_type,
          file_name: data.file_name,
          bytes: Buffer.concat(chunks),
        });
        return { file_key: `file_v3_uploaded_${uploaded.length}` };
      };

      // Approved snapshot digest belongs to the exact bytes, not a mutable
      // path. Simulate replacement after approval/preflight but before upload.
      const approved=createHash("sha256").update(xlsxBytes).digest("hex");
      fs.writeFileSync(xlsxPath,Buffer.from("replacement actual bytes"));
      await expect(adapter.sendFile(address,{path:xlsxPath},{approvedAttachmentSha256:approved})).rejects.toThrow(/实际上传附件内容/);
      expect(uploaded).toHaveLength(0);
      fs.writeFileSync(xlsxPath,xlsxBytes);
      // 1. Send .xlsx to group chat
      const chatRes = await adapter.sendFile(address, { path: xlsxPath },{approvedAttachmentSha256:approved});
      expect(chatRes).toEqual({
        messageId: "om_file_1",
        fileKey: "file_v3_uploaded_1",
        fileName: "sales.xlsx",
      });
      expect(uploaded[0]?.file_type).toBe("xls");
      expect(uploaded[0]?.file_name).toBe("sales.xlsx");
      expect(uploaded[0]?.bytes.equals(xlsxBytes)).toBe(true);
      expect(sent[0]).toEqual({
        receive_id: "oc_test",
        msg_type: "file",
        content: JSON.stringify({ file_key: "file_v3_uploaded_1" }),
      });

      // 2. Reply with .csv in thread -> 230072 must not widen its audience
      const fakeMsgApi = (adapter as unknown as {
        client: { im: { v1: { message: { reply: (req: { data: Record<string, unknown> }) => Promise<unknown> } } } };
      }).client.im.v1.message;
      const origReply = fakeMsgApi.reply;
      let replyCall = 0;
      fakeMsgApi.reply = async (req) => {
        replyCall += 1;
        sent.push(req.data);
        if (replyCall === 1) {
          throw { response: { status: 400, data: { code: 230072, msg: "not support reply in thread" } } };
        }
        return { data: { message_id: "om_file_reply_fallback" } };
      };
      await expect(adapter.sendFile(
        { ...address, replyToMessageId: "om_parent", inThread: true },
        { path: csvPath, fileName: "daily-metrics.csv" },
      )).rejects.toThrow();
      fakeMsgApi.reply=origReply;
      expect(uploaded[1]?.file_type).toBe("stream");
      expect(uploaded[1]?.file_name).toBe("daily-metrics.csv");
      expect(sent.slice(1).map((item) => item.reply_in_thread)).toEqual([true]);

      // 3. Direct message file to user
      const dmRes = await adapter.sendDirectToUser("ou_target", { file: { path: xlsxPath } });
      expect(dmRes).toEqual({
        messageId: "om_file_3",
        fileKey: "file_v3_uploaded_3",
        fileName: "sales.xlsx",
      });
      expect(sent[2]).toEqual({
        receive_id: "ou_target",
        msg_type: "file",
        content: JSON.stringify({ file_key: "file_v3_uploaded_3" }),
      });

      // 4. Local validation & secret blocks are marked pre-dispatch and never upload
      const beforeBlockedCount = uploaded.length;
      for (const bad of [
        { path: "relative/sales.xlsx" },
        { path: emptyPath },
        { path: xlsxPath, fileName: "../evil.xlsx" },
        { path: envPath },
        { path: symlinkToEnvPath },
        { path: disguisedKeyPath },
        { path: xlsxPath, fileName: "id_rsa" },
      ]) {
        let caught: unknown;
        try {
          await adapter.sendFile(address, bad);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        expect(isFeishuReplyNotDispatchedError(caught)).toBe(true);
      }
      expect(uploaded.length).toBe(beforeBlockedCount);

      // 5. Missing im:resource permission error is surfaced honestly and marked as pre-dispatch
      fakeFileApi.create = async () => {
        throw { response: { status: 400, data: { code: 99991672, msg: "Access denied: im:resource required" } } };
      };
      let permErr: unknown;
      try {
        await adapter.sendFile(address, { path: xlsxPath });
      } catch (err) {
        permErr = err;
      }
      expect(permErr).toBeInstanceOf(Error);
      expect((permErr as Error).message).toMatch(/im:resource/);
      expect(isFeishuReplyNotDispatchedError(permErr)).toBe(true);

      // 6. Failure during message.create after upload succeeds is NOT pre-dispatch (delivery uncertain)
      fakeFileApi.create = async () => ({ file_key: "file_v3_after_upload" });
      const msgApi = (adapter as unknown as {
        client: { im: { v1: { message: { create: () => Promise<unknown> } } } };
      }).client.im.v1.message;
      msgApi.create = async () => {
        throw new Error("socket hang up");
      };
      let sendErr: unknown;
      try {
        await adapter.sendFile(address, { path: xlsxPath });
      } catch (err) {
        sendErr = err;
      }
      expect(sendErr).toBeInstanceOf(Error);
      expect(isFeishuReplyNotDispatchedError(sendErr)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("sends Feishu urgent notifications (app / sms / phone), handles partial invalid IDs, and surfaces Feishu errors honestly", async () => {
    const { adapter } = fixture();
    const calls: Array<{
      kind: "app" | "sms" | "phone";
      path: { message_id: string };
      params: { user_id_type: string };
      data: { user_id_list: string[] };
    }> = [];
    const msgApi = (adapter as unknown as {
      client: {
        im: {
          v1: {
            message: {
              urgentApp: (req: { path: { message_id: string }; params: { user_id_type: string }; data: { user_id_list: string[] } }) => Promise<unknown>;
              urgentSms: (req: { path: { message_id: string }; params: { user_id_type: string }; data: { user_id_list: string[] } }) => Promise<unknown>;
              urgentPhone: (req: { path: { message_id: string }; params: { user_id_type: string }; data: { user_id_list: string[] } }) => Promise<unknown>;
            };
          };
        };
      };
    }).client.im.v1.message;

    msgApi.urgentApp = async (req) => {
      calls.push({ kind: "app", ...req });
      return { code: 0, msg: "success", data: { invalid_user_id_list: ["ou_missing"] } };
    };
    msgApi.urgentSms = async (req) => {
      calls.push({ kind: "sms", ...req });
      return { code: 0, msg: "success", data: { invalid_user_id_list: [] } };
    };
    msgApi.urgentPhone = async (req) => {
      calls.push({ kind: "phone", ...req });
      return { code: 0, msg: "success", data: { invalid_user_id_list: [] } };
    };

    // 1. Default app urgent deduplicates IDs and separates notified vs invalid users
    const appRes = await adapter.urgentMessage("om_bot_1", ["ou_alice", "ou_alice", "ou_missing"]);
    expect(appRes).toEqual({
      urgentType: "app",
      notifiedUserIds: ["ou_alice"],
      invalidUserIds: ["ou_missing"],
    });
    expect(calls[0]).toEqual({
      kind: "app",
      path: { message_id: "om_bot_1" },
      params: { user_id_type: "open_id" },
      data: { user_id_list: ["ou_alice", "ou_missing"] },
    });

    // 2. Explicit sms and phone urgent route to urgentSms / urgentPhone
    const smsRes = await adapter.urgentMessage("om_bot_2", ["ou_bob"], "sms");
    expect(smsRes).toEqual({ urgentType: "sms", notifiedUserIds: ["ou_bob"], invalidUserIds: [] });
    const phoneRes = await adapter.urgentMessage("om_bot_3", ["ou_bob"], "phone");
    expect(phoneRes).toEqual({ urgentType: "phone", notifiedUserIds: ["ou_bob"], invalidUserIds: [] });
    expect(calls.map((c) => c.kind)).toEqual(["app", "sms", "phone"]);

    // 3. Rejects if all requested users are returned in invalid_user_id_list (never report false success)
    msgApi.urgentApp = async () => ({ code: 0, msg: "success", data: { invalid_user_id_list: ["ou_ghost"] } });
    await expect(adapter.urgentMessage("om_bot_1", ["ou_ghost"])).rejects.toThrow(/所有目标用户均无效/);

    // 4. Local input validation
    await expect(adapter.urgentMessage("   ", ["ou_alice"])).rejects.toThrow(/messageId 不能为空/);
    await expect(adapter.urgentMessage("om_bot_1", [])).rejects.toThrow(/至少需要指定 1 位/);
    await expect(
      adapter.urgentMessage(
        "om_bot_1",
        Array.from({ length: 201 }, (_, i) => `ou_${i}`),
      ),
    ).rejects.toThrow(/不能超过 200 人/);

    // 5. Maps Feishu API errors accurately (both thrown Axios-style errors and non-zero code responses)
    msgApi.urgentApp = async () => {
      throw { response: { status: 400, data: { code: 230012, msg: "Bot is NOT the sender" } } };
    };
    await expect(adapter.urgentMessage("om_other", ["ou_alice"])).rejects.toThrow(/只能|仅允许加急当前机器人自己发出/);

    msgApi.urgentApp = async () => ({ code: 230023, msg: "too many unread urgent messages" });
    await expect(adapter.urgentMessage("om_bot_1", ["ou_alice"])).rejects.toThrow(/200 条/);

    msgApi.urgentApp = async () => {
      throw { response: { status: 400, data: { code: 99991672, msg: "Access denied" } } };
    };
    await expect(adapter.urgentMessage("om_bot_1", ["ou_alice"])).rejects.toThrow(/im:message\.urgent/);

    msgApi.urgentSms = async () => {
      throw { response: { status: 400, data: { code: 230027, msg: "No permission" } } };
    };
    await expect(adapter.urgentMessage("om_bot_1", ["ou_alice"], "sms")).rejects.toThrow(/im:message\.urgent:sms/);

    msgApi.urgentPhone = async () => {
      throw { response: { status: 400, data: { code: 230024, msg: "quota exhausted" } } };
    };
    await expect(adapter.urgentMessage("om_bot_1", ["ou_alice"], "phone")).rejects.toThrow(/额度不足/);
  });
});
