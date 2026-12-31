import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CardActionResponse,
  ChannelAddress,
  ChannelChatSummary,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelHandlers,
  NormalizedInboundMessage,
  OutboundCardSpec,
  OutboundFileSource,
  OutboundImageSource,
  OutboundSendOptions,
  ReactionEmoji,
  UrgentMessageResult,
  UrgentMessageType,
} from "../src/shared/im-channel";
import {
  DEFAULT_FEISHU_CHANNEL_CONFIG,
  DEFAULT_OPERATOR_POLICY_BUNDLE,
} from "../src/shared/im-operator";
import {
  FEISHU_CAPABILITIES,
  applyFeishuCardMentions,
  applyFeishuTextMentions,
} from "../src/main/feishu-im-adapter";
import { DEFAULT_FEISHU_CHANNEL_ID, OperatorHost } from "../src/main/operator-host";
import type { OperatorSecretCodec } from "../src/main/operator-store";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mori-im-tools-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const stubCodec: OperatorSecretCodec = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(plain, "utf8").toString("base64"),
  decrypt: (enc) => Buffer.from(enc, "base64").toString("utf8"),
};

class MockActiveFeishuAdapter implements IMChannelAdapter {
  readonly platform = "feishu" as const;
  readonly capabilities = FEISHU_CAPABILITIES;
  readonly reactions: Array<{ messageId: string; emoji: ReactionEmoji }> = [];
  readonly sentTexts: Array<{ address: ChannelAddress; text: string; opts?: OutboundSendOptions }> = [];
  readonly sentCards: Array<{ address: ChannelAddress; card: OutboundCardSpec; opts?: OutboundSendOptions }> = [];
  readonly sentImages: Array<{ address: ChannelAddress; image: OutboundImageSource; opts?: OutboundSendOptions }> = [];
  readonly sentFiles: Array<{ address: ChannelAddress; file: OutboundFileSource; opts?: OutboundSendOptions }> = [];
  readonly sentDirects: Array<{ platformUserId: string; payload: { text?: string; card?: OutboundCardSpec; image?: OutboundImageSource; file?: OutboundFileSource } }> = [];
  readonly patchedCards: Array<{ cardMessageId: string; card: OutboundCardSpec }> = [];
  readonly recalledMessageIds: string[] = [];
  readonly urgentCalls: Array<{ messageId: string; userIds: string[]; urgentType: UrgentMessageType }> = [];
  readonly downloadedFiles: Array<{ messageId: string; fileKey: string; resourceType?: string; fileName?: string; saveToDir: string }> = [];
  private handlers?: IMChannelHandlers;
  private seq = 0;

  constructor(readonly id: string) {}

  getStatus(): ChannelRuntimeStatus {
    return { channelId: this.id, platform: "feishu", state: "connected" };
  }
  async start(handlers: IMChannelHandlers): Promise<void> {
    this.handlers = handlers;
  }
  async stop(): Promise<void> {}
  async addReaction(messageId: string, emoji: ReactionEmoji): Promise<void> {
    this.reactions.push({ messageId, emoji });
  }
  async sendText(
    address: ChannelAddress,
    text: string,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string }> {
    this.seq += 1;
    const formatted = applyFeishuTextMentions(text, opts?.mentions);
    this.sentTexts.push({ address, text: formatted, ...(opts ? { opts } : {}) });
    return { messageId: `om_bot_txt_${this.seq}` };
  }
  async sendCard(
    address: ChannelAddress,
    card: OutboundCardSpec,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string }> {
    this.seq += 1;
    const effective =
      opts?.mentions && opts.mentions.length > 0
        ? { ...card, markdownBody: applyFeishuCardMentions(card.markdownBody, opts.mentions) }
        : card;
    this.sentCards.push({ address, card: effective, ...(opts ? { opts } : {}) });
    return { messageId: `om_bot_card_${this.seq}` };
  }
  async sendImage(
    address: ChannelAddress,
    image: OutboundImageSource,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string; imageKey: string }> {
    this.seq += 1;
    this.sentImages.push({ address, image, ...(opts ? { opts } : {}) });
    return { messageId: `om_bot_img_${this.seq}`, imageKey: `img_v3_${this.seq}` };
  }
  async sendFile(
    address: ChannelAddress,
    file: OutboundFileSource,
    opts?: OutboundSendOptions,
  ): Promise<{ messageId: string; fileKey: string; fileName: string }> {
    this.seq += 1;
    this.sentFiles.push({ address, file, ...(opts ? { opts } : {}) });
    return {
      messageId: `om_bot_file_${this.seq}`,
      fileKey: `file_v3_${this.seq}`,
      fileName: file.fileName ?? path.basename(file.path),
    };
  }
  async sendDirectToUser(
    platformUserId: string,
    payload: { text?: string; card?: OutboundCardSpec; image?: OutboundImageSource; file?: OutboundFileSource },
  ): Promise<{ messageId: string; imageKey?: string; fileKey?: string; fileName?: string }> {
    this.seq += 1;
    this.sentDirects.push({ platformUserId, payload });
    return {
      messageId: `om_bot_dm_${this.seq}`,
      ...(payload.image ? { imageKey: `img_v3_dm_${this.seq}` } : {}),
      ...(payload.file
        ? {
            fileKey: `file_v3_dm_${this.seq}`,
            fileName: payload.file.fileName ?? path.basename(payload.file.path),
          }
        : {}),
    };
  }
  async patchCard(cardMessageId: string, card: OutboundCardSpec): Promise<void> {
    this.patchedCards.push({ cardMessageId, card });
  }
  async recallMessage(messageId: string): Promise<void> {
    this.recalledMessageIds.push(messageId);
  }
  async urgentMessage(
    messageId: string,
    userIds: readonly string[],
    urgentType: UrgentMessageType = "app",
  ): Promise<UrgentMessageResult> {
    const list = [...userIds];
    this.urgentCalls.push({ messageId, userIds: list, urgentType });
    const invalidUserIds = list.filter((id) => id === "ou_outside");
    const notifiedUserIds = list.filter((id) => id !== "ou_outside");
    return { urgentType, notifiedUserIds, invalidUserIds };
  }
  async downloadInboundFile(
    messageId: string,
    fileKey: string,
    options: { resourceType?: "file" | "image"; fileName?: string; saveToDir: string },
  ) {
    this.downloadedFiles.push({
      messageId,
      fileKey,
      ...(options.resourceType ? { resourceType: options.resourceType } : {}),
      ...(options.fileName ? { fileName: options.fileName } : {}),
      saveToDir: options.saveToDir,
    });
    fs.mkdirSync(options.saveToDir, { recursive: true });
    const fileName = options.fileName || `${fileKey}.pdf`;
    const localPath = path.join(options.saveToDir, fileName);
    fs.writeFileSync(localPath, "pdf-bytes");
    return { localPath, fileName, mimeType: "application/pdf", byteLength: 9 };
  }
  async listChats(): Promise<ChannelChatSummary[]> {
    return [
      { chatId: "oc_dev_group", name: "研发群", isExternal: false, memberCount: 8 },
      { chatId: "oc_other_group", name: "闲聊群", isExternal: false, memberCount: 5 },
    ];
  }
  async emitInbound(msg: NormalizedInboundMessage): Promise<void> {
    await this.handlers?.onMessage(msg);
  }
  async emitCardAction(): Promise<CardActionResponse | void> {
    return undefined;
  }
}

describe("Mori active IM bot tools (reply, @mentions, cards, recall, no program echo)", () => {
  test("formats Feishu text mentions (user_id=) and Card 2.0 markdown mentions (id=) per official syntax", () => {
    const text = applyFeishuTextMentions("请看一下这个 PR", [
      { platformUserId: "ou_alice", displayName: "Alice" },
      { all: true },
    ]);
    expect(text).toBe('<at user_id="ou_alice">Alice</at> <at user_id="all">所有人</at> 请看一下这个 PR');

    // Does not duplicate already embedded mention
    expect(
      applyFeishuTextMentions('请 <at user_id="ou_alice">Alice</at> 确认', [
        { platformUserId: "ou_alice", displayName: "Alice" },
      ]),
    ).toBe('请 <at user_id="ou_alice">Alice</at> 确认');

    const cardMd = applyFeishuCardMentions("请确认发布清单", [
      { platformUserId: "ou_bob" },
      { all: true },
    ]);
    expect(cardMd).toBe("<at id=ou_bob></at> <at id=all></at>\n\n请确认发布清单");
  });

  test("program only sends Get reaction and never auto-echoes Mori desktop reply; Mori actively replies, @mentions, sends/updates card, and recalls", async () => {
    const dataDir = createTempDir();
    let mockAdapter!: MockActiveFeishuAdapter;
    let ownerOperatorCalls = 0;

    const host = new OperatorHost({
      dataDir,
      dbPath: ":memory:",
      secretCodec: stubCodec,
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => {
        mockAdapter = new MockActiveFeishuAdapter(cfg.channelId);
        return mockAdapter;
      },
      resolveTriageModelRoute: () => ({
        kind: "system_one",
        modelId: "jev-latest",
        provider: {
          id: "prov_jev",
          name: "Jev",
          baseUrl: "https://api.typesafe.ai",
          requestPath: "",
          version: "v1",
          apiCompat: "system_one",
          apiKey: "sk-test",
          enabled: true,
          defaultModel: "jev-latest",
          authMethod: "api_key",
          createdAt: "2026-12-09T00:00:00.000Z",
          updatedAt: "2026-12-09T00:00:00.000Z",
        },
      }),
      triageFetcher: (async () =>
        new Response(
          JSON.stringify({
            model: "jev-latest",
            answers: {
              work_scope: {
                type: "choice",
                choice: "operator_direct",
                confidence: 0.96,
                probabilities: {
                  operator_direct: 0.96,
                  project_agent_readonly: 0.01,
                  project_agent_mutate: 0.01,
                  mori_personal_tool: 0.01,
                  doc_ingest: 0.0,
                  ignore: 0.01,
                },
              },
              target_project: {
                type: "choice",
                choice: "none",
                confidence: 0.99,
                probabilities: { ambiguous: 0.01, none: 0.99 },
              },
              target_thread: {
                type: "choice",
                choice: "none",
                confidence: 0.99,
                probabilities: { new_thread: 0.01, none: 0.99 },
              },
              local_knowledge_sufficient: { type: "noul", noul: 0.9 },
              needs_clarification: { type: "noul", noul: 0.02 },
              injection_risk: { type: "noul", noul: 0.01 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as unknown as typeof fetch,
      runOwnerOperator: async () => {
        ownerOperatorCalls += 1;
        // Simulate Mori choosing NOT to call mori_im_send_message on this turn (only logging a desktop summary)
        return "我已经在桌面端记录好了，本轮不需要在群里刷屏。";
      },
    });

    try {
      await host.saveFeishuChannel({
        config: {
          ...DEFAULT_FEISHU_CHANNEL_CONFIG,
          appId: "cli_active",
          processingMode: "active",
          groupScopeMode: "allowlist",
          allowedChatIds: ["oc_dev_group"],
          directMessageMode: "owner_only",
        },
        appSecret: "sec_active",
      });
      host.publishPolicy({
        bundle: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          triageModel: {
            candidateModelId: "sysone:jev",
            providerId: "sysone",
            modelId: "jev",
          },
          flowControl: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
            debounceWindowMs: 10,
          },
        },
        requireTriageModel: true,
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner",
      });

      // Sync a colleague so Mori can @mention by principalId or open_id
      const alice = host.store.resolveOrCreatePrincipalForInbound(
        DEFAULT_FEISHU_CHANNEL_ID,
        "feishu",
        "ou_alice",
        { rawName: "Alice", chatId: "oc_dev_group" },
      );
      host.updatePrincipal({ id: alice.id, role: "colleague", displayName: "Alice" });

      // 1. Inbound message from Owner in allowlisted group
      await mockAdapter.emitInbound({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "evt_owner_1",
        platformMessageId: "om_owner_1",
        address: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "group",
          chatId: "oc_dev_group",
          threadKey: "om_owner_1",
          replyToMessageId: "om_owner_1",
        },
        senderPlatformId: "ou_owner",
        mentionedBot: true,
        text: "先记下来，不用回复群里。",
        attachments: [],
        occurredAt: new Date().toISOString(),
        rawMeta: {},
      });

      // Wait for debounce window + triage + runOwnerOperator
      await new Promise((r) => setTimeout(r, 80));

      expect(ownerOperatorCalls).toBe(1);
      // Program sent immediate "Get" reaction
      expect(mockAdapter.reactions).toEqual([{ messageId: "om_owner_1", emoji: "get" }]);
      // Program did NOT auto-echo Mori's desktop text back to Feishu!
      expect(mockAdapter.sentTexts.length).toBe(0);

      // 2. Now Mori actively uses mori_im_* tools
      const members = (await host.executeMoriImTool("mori_im_list_members", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        query: "Alice",
      })) as Array<{ principalId: string; displayName: string }>;
      expect(members.length).toBe(1);
      expect(members[0]!.displayName).toBe("Alice");

      const sendRes = (await host.executeMoriImTool("mori_im_send_message", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        chatId: "oc_dev_group",
        chatType: "group",
        replyToMessageId: "om_owner_1",
        replyInThread: true,
        text: "请跟进一下接口联调。",
        mentions: [{ principalId: alice.id }],
      })) as { sent: boolean; messageId: string };
      expect(sendRes.sent).toBe(true);
      expect(sendRes.messageId).toBe("om_bot_txt_1");
      expect(mockAdapter.sentTexts[0]!.text).toContain('<at user_id="ou_alice">Alice</at>');
      expect(mockAdapter.sentTexts[0]!.address.replyToMessageId).toBe("om_owner_1");
      // Normal group message (not in a topic): NEVER create a new Feishu topic even if replyInThread=true was passed
      expect(mockAdapter.sentTexts[0]!.opts?.replyInThread).toBe(false);

      // Inbound message inside an existing Feishu topic -> replies stay in that topic automatically
      host.store.recordInboundEvent(
        {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          platformEventId: "evt_topic_1",
          platformMessageId: "om_topic_msg_1",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_dev_group",
            threadKey: "omt_topic_99",
            replyToMessageId: "om_topic_msg_1",
            inThread: true,
            platformThreadId: "omt_topic_99",
          },
          senderPlatformId: "ou_owner_1",
          mentionedBot: true,
          text: "在话题里追问一下进度",
          attachments: [],
          occurredAt: new Date().toISOString(),
          rawMeta: { threadId: "omt_topic_99", inThread: true },
        },
        "accepted",
      );
      await host.executeMoriImTool("mori_im_send_message", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        chatId: "oc_dev_group",
        chatType: "group",
        replyToMessageId: "om_topic_msg_1",
        text: "话题内已收到，正在处理。",
      });
      expect(mockAdapter.sentTexts[1]!.opts?.replyInThread).toBe(true);

      const cardRes = (await host.executeMoriImTool("mori_im_send_card", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        chatId: "oc_dev_group",
        chatType: "group",
        title: "今日发布进度",
        tone: "blue",
        markdownBody: "服务 A 已就绪，待验证。",
        mentions: [{ platformUserId: "ou_alice" }],
        buttons: [{ label: "确认上线", style: "primary", actionName: "confirm_release", value: { id: "rel_1" } }],
      })) as { sent: boolean; cardMessageId: string };
      expect(cardRes.sent).toBe(true);
      expect(cardRes.cardMessageId).toBe("om_bot_card_3");
      expect(mockAdapter.sentCards[0]!.card.markdownBody).toContain("<at id=ou_alice></at>");

      const updateRes = (await host.executeMoriImTool("mori_im_update_card", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        cardMessageId: cardRes.cardMessageId,
        title: "今日发布进度（已完成）",
        tone: "green",
        markdownBody: "服务 A 已全量发布完成。",
      })) as { updated: boolean };
      expect(updateRes.updated).toBe(true);
      expect(mockAdapter.patchedCards.length).toBe(1);
      expect(mockAdapter.patchedCards[0]!.card.tone).toBe("green");

      const chartPath=path.join(dataDir,"release-chart.png"), filePath=path.join(dataDir,"q4-summary.xlsx"), reportPath=path.join(dataDir,"report.csv");
      fs.writeFileSync(chartPath,"fake png bytes");fs.writeFileSync(filePath,"fake xlsx bytes");fs.writeFileSync(reportPath,"fake CSV bytes");
      // Send image to group reply (inherits topic flag from inbound message) and direct DM
      const imgRes = (await host.executeMoriImTool("mori_im_send_image", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        chatId: "oc_dev_group",
        chatType: "group",
        replyToMessageId: "om_topic_msg_1",
        imagePath: chartPath,
      })) as { sent: boolean; messageId: string; imageKey?: string };
      expect(imgRes.sent).toBe(true);
      expect(imgRes.messageId).toBe("om_bot_img_4");
      expect(imgRes.imageKey).toBe("img_v3_4");
      expect(mockAdapter.sentImages[0]).toMatchObject({
        address: { chatId: "oc_dev_group", replyToMessageId: "om_topic_msg_1" },
        image: { path: chartPath },
        opts: { replyInThread: true },
      });

      const dmImgRes = (await host.executeMoriImTool("mori_im_send_image", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_alice",
        imageUrl: "https://example.com/report.png",
      })) as { sent: boolean; messageId: string; imageKey?: string };
      expect(dmImgRes.sent).toBe(true);
      expect(dmImgRes.imageKey).toBe("img_v3_dm_5");
      expect(mockAdapter.sentDirects[0]).toMatchObject({
        platformUserId: "ou_alice",
        payload: { image: { url: "https://example.com/report.png" } },
      });

      await expect(
        host.executeMoriImTool("mori_im_send_image", {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          chatId: "oc_dev_group",
          imagePath: "/tmp/a.png",
          imageUrl: "https://example.com/a.png",
        }),
      ).rejects.toThrow(/只能提供其中之一/);

      // Send file (.xlsx) to group reply (inherits topic flag) and direct DM
      const fileRes = (await host.executeMoriImTool("mori_im_send_file", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        chatId: "oc_dev_group",
        chatType: "group",
        replyToMessageId: "om_topic_msg_1",
        filePath: filePath,
        fileName: "Q4汇总表.xlsx",
      })) as { sent: boolean; messageId: string; fileKey?: string; fileName?: string };
      expect(fileRes.sent).toBe(true);
      expect(fileRes.messageId).toBe("om_bot_file_6");
      expect(fileRes.fileKey).toBe("file_v3_6");
      expect(fileRes.fileName).toBe("Q4汇总表.xlsx");
      expect(mockAdapter.sentFiles[0]).toMatchObject({
        address: { chatId: "oc_dev_group", replyToMessageId: "om_topic_msg_1" },
        file: { path: filePath, fileName: "Q4汇总表.xlsx" },
        opts: { replyInThread: true },
      });

      const dmFileRes = (await host.executeMoriImTool("mori_im_send_file", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_alice",
        filePath: reportPath,
      })) as { sent: boolean; messageId: string; fileKey?: string; fileName?: string };
      expect(dmFileRes.sent).toBe(true);
      expect(dmFileRes.fileKey).toBe("file_v3_dm_7");
      expect(dmFileRes.fileName).toBe("report.csv");
      expect(mockAdapter.sentDirects[1]).toMatchObject({
        platformUserId: "ou_alice",
        payload: { file: { path: reportPath } },
      });

      await expect(
        host.executeMoriImTool("mori_im_send_file", {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          chatId: "oc_dev_group",
        }),
      ).rejects.toThrow(/filePath/);

      // Recall the first text message
      const recallRes = (await host.executeMoriImTool("mori_im_recall_message", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        messageId: sendRes.messageId,
      })) as { recalled: boolean };
      expect(recallRes.recalled).toBe(true);
      expect(mockAdapter.recalledMessageIds).toEqual(["om_bot_txt_1"]);

      // Urgent-notify on an existing bot message (supports principalId resolution + direct open_id + sms/phone)
      const channels = (await host.executeMoriImTool("mori_im_list_channels", {})) as Array<{
        channelId: string;
        capabilities: { urgentMessage?: boolean };
      }>;
      expect(channels.find((c) => c.channelId === DEFAULT_FEISHU_CHANNEL_ID)?.capabilities.urgentMessage).toBe(true);

      const urgentRes = (await host.executeMoriImTool("mori_im_urgent_message", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        messageId: cardRes.cardMessageId,
        recipients: [{ principalId: alice.id }, { platformUserId: "ou_outside" }],
      })) as {
        urgentSent: boolean;
        urgentType: UrgentMessageType;
        notifiedUserIds: string[];
        invalidUserIds: string[];
      };
      expect(urgentRes).toMatchObject({
        urgentSent: true,
        urgentType: "app",
        notifiedUserIds: ["ou_alice"],
        invalidUserIds: ["ou_outside"],
      });
      expect(mockAdapter.urgentCalls[0]).toEqual({
        messageId: cardRes.cardMessageId,
        userIds: ["ou_alice", "ou_outside"],
        urgentType: "app",
      });

      const urgentSmsRes = (await host.executeMoriImTool("mori_im_urgent_message", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        messageId: cardRes.cardMessageId,
        urgentType: "sms",
        recipients: [{ platformUserId: "ou_alice" }],
      })) as { urgentSent: boolean; urgentType: UrgentMessageType };
      expect(urgentSmsRes).toMatchObject({ urgentSent: true, urgentType: "sms" });

      // Agent can also trigger urgent freely during ambientReview (non-@ group follow-up)
      const ownerPrincipal = host.store.findPrincipalByIdentity(DEFAULT_FEISHU_CHANNEL_ID, "ou_owner")!;
      const ambientAuth = host.topicAuthority(
        {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          platformEventId: "evt_ambient_urgent",
          platformMessageId: "om_owner_ambient",
          address: {
            channelId: DEFAULT_FEISHU_CHANNEL_ID,
            platform: "feishu",
            chatType: "group",
            chatId: "oc_dev_group",
            threadKey: "om_owner_ambient",
          },
          senderPlatformId: "ou_owner",
          mentionedBot: false,
          text: "你再试试",
          attachments: [],
          occurredAt: new Date().toISOString(),
          rawMeta: {},
        },
        ownerPrincipal,
      );
      const ambientUrgentRes = (await host.executeMoriImTool(
        "mori_im_urgent_message",
        {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          messageId: cardRes.cardMessageId,
          recipients: [{ platformUserId: "ou_alice" }],
        },
        {
          platform: "feishu",
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          chatType: "group",
          chatId: "oc_dev_group",
          platformMessageId: "om_owner_ambient",
          senderPlatformId: "ou_owner",
          senderIsOwner: true,
          mentionedBot: false,
          ambientReview: true,
        },
        ambientAuth,
      )) as { urgentSent: boolean; urgentType: UrgentMessageType };
      expect(ambientUrgentRes).toMatchObject({ urgentSent: true, urgentType: "app" });

      await expect(
        host.executeMoriImTool("mori_im_urgent_message", {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          messageId: cardRes.cardMessageId,
          recipients: [{ all: true }],
        }),
      ).rejects.toThrow(/不支持直接指定全员/);

      await expect(
        host.executeMoriImTool("mori_im_urgent_message", {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          messageId: cardRes.cardMessageId,
          recipients: [],
        }),
      ).rejects.toThrow(/recipients 不能为空/);

      await expect(
        host.executeMoriImTool("mori_im_urgent_message", {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          messageId: cardRes.cardMessageId,
          urgentType: "email",
          recipients: [{ platformUserId: "ou_alice" }],
        }),
      ).rejects.toThrow(/urgentType/);

      // On-demand download tool works for inbound files and recent messages expose attachment metadata
      host.store.recordInboundEvent({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "ev_file_hist",
        platformMessageId: "om_file_hist",
        address: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "group",
          chatId: "oc_dev_group",
          threadKey: "om_file_hist",
        },
        senderPlatformId: "ou_owner_001",
        mentionedBot: true,
        text: "",
        attachments: [{ kind: "file", platformFileKey: "file_hist_key", fileName: "设计稿.pdf" }],
        occurredAt: new Date().toISOString(),
        rawMeta: { messageType: "file" },
      }, "accepted");

      const downloadRes = (await host.executeMoriImTool("mori_im_download_file", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        messageId: "om_file_hist",
        fileKey: "file_hist_key",
        fileName: "设计稿.pdf",
      })) as { downloaded: boolean; fileName: string; localPath: string; byteLength: number; mimeType?: string };
      expect(downloadRes.downloaded).toBe(true);
      expect(downloadRes.fileName).toBe("设计稿.pdf");
      expect(downloadRes.byteLength).toBe(9);
      expect(downloadRes.mimeType).toBe("application/pdf");
      expect(fs.readFileSync(downloadRes.localPath, "utf8")).toBe("pdf-bytes");
      expect(mockAdapter.downloadedFiles[0]).toMatchObject({
        messageId: "om_file_hist",
        fileKey: "file_hist_key",
        resourceType: "file",
        fileName: "设计稿.pdf",
      });

      // Recent messages tool reports both inbound (with attachment metadata) and outbound (with recalledAt marked)
      const recent = (await host.executeMoriImTool("mori_im_list_recent_messages", {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        chatId: "oc_dev_group",
      })) as {
        inbound: Array<{ platformMessageId: string; attachments?: Array<{ kind: string; platformMessageId?: string; platformFileKey?: string; fileName?: string }> }>;
        outbound: Array<{ platformMessageId: string; msgType?: string; contentPreview?: string; recalledAt?: string }>;
      };
      expect(recent.inbound.some((m) => m.platformMessageId === "om_owner_1")).toBe(true);
      const histFileMsg = recent.inbound.find((m) => m.platformMessageId === "om_file_hist");
      expect(histFileMsg?.attachments).toEqual([
        {
          kind: "file",
          platformMessageId: "om_file_hist",
          platformFileKey: "file_hist_key",
          fileName: "设计稿.pdf",
        },
      ]);
      const recalledItem = recent.outbound.find((m) => m.platformMessageId === "om_bot_txt_1");
      expect(recalledItem?.recalledAt).toBeTruthy();
      const sentImageItem = recent.outbound.find((m) => m.platformMessageId === "om_bot_img_4");
      expect(sentImageItem?.msgType).toBe("image");
      expect(sentImageItem?.contentPreview).toBe("[图片] release-chart.png");
      const sentFileItem = recent.outbound.find((m) => m.platformMessageId === "om_bot_file_6");
      expect(sentFileItem?.msgType).toBe("file");
      expect(sentFileItem?.contentPreview).toBe("[文件] Q4汇总表.xlsx");
    } finally {
      await host.close();
    }
  });

  test("refuses outbound Mori IM tools when Feishu channel is in observe_only mode", async () => {
    const dataDir = createTempDir();
    const host = new OperatorHost({
      dataDir,
      dbPath: ":memory:",
      secretCodec: stubCodec,
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => new MockActiveFeishuAdapter(cfg.channelId),
    });

    try {
      await host.saveFeishuChannel({
        config: {
          ...DEFAULT_FEISHU_CHANNEL_CONFIG,
          appId: "cli_obs",
          processingMode: "observe_only",
        },
        appSecret: "sec_obs",
      });

      await expect(
        host.executeMoriImTool("mori_im_send_message", {
          chatId: "oc_dev_group",
          text: "hello",
        }),
      ).rejects.toThrow(/仅观察模式/);

      await expect(
        host.executeMoriImTool("mori_im_urgent_message", {
          messageId: "om_bot_1",
          recipients: [{ platformUserId: "ou_alice" }],
        }),
      ).rejects.toThrow(/仅观察模式/);
    } finally {
      await host.close();
    }
  });
});
