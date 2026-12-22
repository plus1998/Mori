import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CardActionResponse,
  ChannelAddress,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelHandlers,
  NormalizedCardAction,
  NormalizedInboundMessage,
  OutboundCardSpec,
  OutboundMessageResult,
} from "../src/shared/im-channel";
import {
  DEFAULT_FEISHU_CHANNEL_CONFIG,
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  OWNER_PRINCIPAL_ID,
} from "../src/shared/im-operator";
import { FEISHU_CAPABILITIES, type FetchedFeishuDocument } from "../src/main/feishu-im-adapter";
import {
  convertFeishuDocxBlocksToMarkdown,
  extractFeishuDocUrlsFromText,
  parseFeishuDocumentUrl,
  prepareFeishuConvertedBlocksForInsert,
  type FeishuDocxBlock,
} from "../src/main/feishu-docx-markdown";
import type { ExternalDocumentWriteRequest } from "../src/shared/external-document";
import { DEFAULT_FEISHU_CHANNEL_ID, OperatorHost } from "../src/main/operator-host";
import type { OperatorSecretCodec } from "../src/main/operator-store";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mori-op-m5-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const stubCodec: OperatorSecretCodec = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(plain, "utf8").toString("base64"),
  decrypt: (enc) => Buffer.from(enc, "base64").toString("utf8"),
};

class MockFeishuAdapter implements IMChannelAdapter {
  readonly platform = "feishu" as const;
  readonly capabilities = FEISHU_CAPABILITIES;
  readonly sentTexts: Array<{ address: ChannelAddress; text: string }> = [];
  readonly sentDirects: Array<{ platformUserId: string; payload: { text?: string; card?: OutboundCardSpec } }> = [];
  private handlers?: IMChannelHandlers;

  constructor(readonly id: string) {}

  getStatus(): ChannelRuntimeStatus {
    return {
      channelId: this.id,
      platform: "feishu",
      state: "connected",
    };
  }
  async start(handlers: IMChannelHandlers): Promise<void> {
    this.handlers = handlers;
  }
  async stop(): Promise<void> {}
  async testConnection() {
    return { ok: true, botName: "MoriBot", botOpenId: "ou_bot" };
  }
  async sendText(address: ChannelAddress, text: string): Promise<OutboundMessageResult> {
    this.sentTexts.push({ address, text });
    return { platformMessageId: `om_reply_${this.sentTexts.length}` };
  }
  async sendCard(_address: ChannelAddress, _card: OutboundCardSpec): Promise<OutboundMessageResult> {
    return { platformMessageId: "om_card" };
  }
  async sendDirectToUser(
    platformUserId: string,
    payload: { text?: string; card?: OutboundCardSpec },
  ): Promise<{ messageId: string }> {
    this.sentDirects.push({ platformUserId, payload });
    return { messageId: `om_dm_${this.sentDirects.length}` };
  }
  async emitInbound(msg: NormalizedInboundMessage): Promise<void> {
    await this.handlers?.onMessage(msg);
  }
  async emitCardAction(action: NormalizedCardAction): Promise<CardActionResponse> {
    return (await this.handlers?.onCardAction?.(action)) ?? {};
  }
}

function sampleRichBlocks(): FeishuDocxBlock[] {
  return [
    {
      block_id: "blk_page",
      block_type: 1,
      children: [
        "blk_h2",
        "blk_p1",
        "blk_b1",
        "blk_o1",
        "blk_todo",
        "blk_code",
        "blk_callout",
        "blk_div",
        "blk_tbl",
        "blk_img",
        "blk_bitable",
      ],
      page: { elements: [{ text_run: { content: "支付网关发布规范" } }] },
    },
    {
      block_id: "blk_h2",
      parent_id: "blk_page",
      block_type: 4,
      heading2: { elements: [{ text_run: { content: "发布前检查" } }] },
    },
    {
      block_id: "blk_p1",
      parent_id: "blk_page",
      block_type: 2,
      text: {
        elements: [
          { text_run: { content: "必须先执行 " } },
          { text_run: { content: "smoke-test", text_element_style: { inline_code: true } } },
          { text_run: { content: " 并确认 " } },
          {
            text_run: {
              content: "灰度开关",
              text_element_style: { bold: true, link: { url: "https%3A%2F%2Fexample.com%2Fgray" } },
            },
          },
          { text_run: { content: " 正常。" } },
        ],
      },
    },
    {
      block_id: "blk_b1",
      parent_id: "blk_page",
      block_type: 12,
      children: ["blk_b1_sub"],
      bullet: { elements: [{ text_run: { content: "核对数据库连接池配置" } }] },
    },
    {
      block_id: "blk_b1_sub",
      parent_id: "blk_b1",
      block_type: 12,
      bullet: { elements: [{ text_run: { content: "超时时间不超过 3000ms" } }] },
    },
    {
      block_id: "blk_o1",
      parent_id: "blk_page",
      block_type: 13,
      ordered: {
        style: { sequence: "1" },
        elements: [{ text_run: { content: "先发金丝雀实例" } }],
      },
    },
    {
      block_id: "blk_todo",
      parent_id: "blk_page",
      block_type: 17,
      todo: {
        style: { done: true },
        elements: [{ text_run: { content: "通知值班群" } }],
      },
    },
    {
      block_id: "blk_code",
      parent_id: "blk_page",
      block_type: 14,
      code: {
        style: { language: 63 },
        elements: [{ text_run: { content: "export const TIMEOUT_MS = 3000;\n" } }],
      },
    },
    {
      block_id: "blk_callout",
      parent_id: "blk_page",
      block_type: 19,
      children: ["blk_callout_txt"],
      callout: { emoji_id: "bulb" },
    },
    {
      block_id: "blk_callout_txt",
      parent_id: "blk_callout",
      block_type: 2,
      text: { elements: [{ text_run: { content: "严禁周五晚间 18:00 后发布核心支付链路。" } }] },
    },
    {
      block_id: "blk_div",
      parent_id: "blk_page",
      block_type: 22,
      divider: {},
    },
    {
      block_id: "blk_tbl",
      parent_id: "blk_page",
      block_type: 31,
      table: {
        cells: ["c_0_0", "c_0_1", "c_1_0", "c_1_1"],
        property: { row_size: 2, column_size: 2, header_row: true },
      },
    },
    { block_id: "c_0_0", parent_id: "blk_tbl", block_type: 32, children: ["ct_0_0"], table_cell: {} },
    { block_id: "c_0_1", parent_id: "blk_tbl", block_type: 32, children: ["ct_0_1"], table_cell: {} },
    { block_id: "c_1_0", parent_id: "blk_tbl", block_type: 32, children: ["ct_1_0"], table_cell: {} },
    { block_id: "c_1_1", parent_id: "blk_tbl", block_type: 32, children: ["ct_1_1"], table_cell: {} },
    { block_id: "ct_0_0", parent_id: "c_0_0", block_type: 2, text: { elements: [{ text_run: { content: "环境" } }] } },
    { block_id: "ct_0_1", parent_id: "c_0_1", block_type: 2, text: { elements: [{ text_run: { content: "负责人" } }] } },
    { block_id: "ct_1_0", parent_id: "c_1_0", block_type: 2, text: { elements: [{ text_run: { content: "生产" } }] } },
    { block_id: "ct_1_1", parent_id: "c_1_1", block_type: 2, text: { elements: [{ text_run: { content: "张三" } }] } },
    {
      block_id: "blk_img",
      parent_id: "blk_page",
      block_type: 27,
      image: { token: "img_tok_123" },
    },
    {
      block_id: "blk_bitable",
      parent_id: "blk_page",
      block_type: 18,
      bitable: { token: "bascn_xyz" },
    },
  ];
}

describe("M5 External Document Ingestion & Local Knowledge Library", () => {
  test("parses docx/wiki URLs and explicitly rejects unsupported Feishu document types", () => {
    const docx = parseFeishuDocumentUrl("https://acme.feishu.cn/docx/doxcnAbCdEf123456?from=from_copylink");
    expect(docx).toEqual({
      kind: "docx",
      token: "doxcnAbCdEf123456",
      normalizedUrl: "https://acme.feishu.cn/docx/doxcnAbCdEf123456",
    });

    const wiki = parseFeishuDocumentUrl("https://acme.larksuite.com/wiki/wikcnXyZ987654321");
    expect(wiki).toEqual({
      kind: "wiki",
      token: "wikcnXyZ987654321",
      normalizedUrl: "https://acme.larksuite.com/wiki/wikcnXyZ987654321",
    });

    expect(() => parseFeishuDocumentUrl("https://acme.feishu.cn/sheets/shtcn12345678")).toThrow(/电子表格/);
    expect(() => parseFeishuDocumentUrl("https://acme.feishu.cn/base/bascn12345678")).toThrow(/多维表格/);
    expect(() => parseFeishuDocumentUrl("https://acme.feishu.cn/docs/doccn12345678")).toThrow(/旧版文档/);
    expect(() => parseFeishuDocumentUrl("https://notion.so/page-12345678")).toThrow(/飞书\/Lark/);

    const extracted = extractFeishuDocUrlsFromText(
      "帮我收录这篇文档：https://acme.feishu.cn/docx/doxcnAbCdEf123456。谢谢！",
    );
    expect(extracted).toEqual(["https://acme.feishu.cn/docx/doxcnAbCdEf123456"]);
  });

  test("converts Feishu Docx blocks into lossless Markdown with YAML frontmatter and honest unsupported markers", () => {
    const res = convertFeishuDocxBlocksToMarkdown({
      blocks: sampleRichBlocks(),
      frontmatter: {
        id: "kdoc_test1",
        title: "支付网关发布规范",
        sourcePlatform: "feishu",
        sourceType: "docx",
        sourceUrl: "https://acme.feishu.cn/docx/doxcnPaySpec001",
        remoteToken: "doxcnPaySpec001",
        remoteRevision: 12,
        purpose: "支付服务发布 SOP",
        visibilityScope: "project_shared",
        projectPath: "/repo/pay",
        syncedAt: "2026-12-09T09:00:00.000Z",
      },
    });

    expect(res.unsupportedBlockCount).toBe(1);
    expect(res.fullMarkdown).toContain('title: "支付网关发布规范"');
    expect(res.fullMarkdown).toContain("remote_revision: 12");
    expect(res.fullMarkdown).toContain("unsupported_block_count: 1");
    expect(res.markdownBody).toContain("# 支付网关发布规范");
    expect(res.markdownBody).toContain("## 发布前检查");
    expect(res.markdownBody).toContain("`smoke-test`");
    expect(res.markdownBody).toContain("[**灰度开关**](https://example.com/gray)");
    expect(res.markdownBody).toContain("- 核对数据库连接池配置\n  - 超时时间不超过 3000ms");
    expect(res.markdownBody).toContain("1. 先发金丝雀实例");
    expect(res.markdownBody).toContain("- [x] 通知值班群");
    expect(res.markdownBody).toContain("```typescript\nexport const TIMEOUT_MS = 3000;\n```");
    expect(res.markdownBody).toContain("> **[提示]**");
    expect(res.markdownBody).toContain("| 环境 | 负责人 |\n| --- | --- |\n| 生产 | 张三 |");
    expect(res.markdownBody).toContain("![图片](feishu-image://img_tok_123)");
    expect(res.markdownBody).toContain("[未支持块类型: 多维表格(Bitable) (block_type=18)]");
  });

  test("enforces local-only FTS5 recall with SQL visibilityScope isolation, zero remote calls during triage, and explicit refresh", async () => {
    const dataDir = createTempDir();
    let remoteFetchCount = 0;
    let payDocRevision = 10;

    const remoteDocs: Record<string, () => FetchedFeishuDocument> = {
      "https://acme.feishu.cn/docx/doxcnOwnerSecret1": () => ({
        sourceType: "docx",
        sourceUrl: "https://acme.feishu.cn/docx/doxcnOwnerSecret1",
        remoteToken: "doxcnOwnerSecret1",
        documentId: "doxcnOwnerSecret1",
        title: "年度薪酬与考核草案",
        revisionId: 3,
        blocks: [
          {
            block_id: "p1",
            block_type: 1,
            children: ["t1"],
            page: { elements: [{ text_run: { content: "年度薪酬与考核草案" } }] },
          },
          {
            block_id: "t1",
            parent_id: "p1",
            block_type: 2,
            text: { elements: [{ text_run: { content: "发布规范涉及核心保密奖金池方案。" } }] },
          },
        ],
      }),
      "https://acme.feishu.cn/docx/doxcnPaySpec0002": () => ({
        sourceType: "docx",
        sourceUrl: "https://acme.feishu.cn/docx/doxcnPaySpec0002",
        remoteToken: "doxcnPaySpec0002",
        documentId: "doxcnPaySpec0002",
        title: "支付网关发布规范",
        revisionId: payDocRevision,
        blocks:
          payDocRevision === 10
            ? sampleRichBlocks()
            : [
                {
                  block_id: "p2",
                  block_type: 1,
                  children: ["t2"],
                  page: { elements: [{ text_run: { content: "支付网关发布规范 V2" } }] },
                },
                {
                  block_id: "t2",
                  parent_id: "p2",
                  block_type: 2,
                  text: { elements: [{ text_run: { content: "新增回滚自动巡检步骤，超时阈值调整为 1500ms。" } }] },
                },
              ],
      }),
      "https://acme.feishu.cn/wiki/wikcnPublicFaq03": () => ({
        sourceType: "wiki_docx",
        sourceUrl: "https://acme.feishu.cn/wiki/wikcnPublicFaq03",
        remoteToken: "wikcnPublicFaq03",
        documentId: "doxcnResolvedFaq03",
        title: "对外接口对接说明",
        revisionId: 5,
        blocks: [
          {
            block_id: "p3",
            block_type: 1,
            children: ["t3"],
            page: { elements: [{ text_run: { content: "对外接口对接说明" } }] },
          },
          {
            block_id: "t3",
            parent_id: "p3",
            block_type: 2,
            text: { elements: [{ text_run: { content: "支付网关发布规范对外开放回调重试策略为指数退避。" } }] },
          },
        ],
      }),
    };

    const host = new OperatorHost({
      dataDir,
      dbPath: ":memory:",
      secretCodec: stubCodec,
      desktopProjects: () => [{ path: "/repo/pay", name: "Pay Service" }],
      fetchFeishuDocument: async (url) => {
        remoteFetchCount += 1;
        const factory = remoteDocs[url];
        if (!factory) throw new Error(`未找到测试文档：${url}`);
        return factory();
      },
    });

    try {
      // Ingest 3 docs with different visibility scopes
      const ownerDoc = await host.ingestKnowledgeUrl({
        url: "https://acme.feishu.cn/docx/doxcnOwnerSecret1",
        purpose: "内部保密",
        visibilityScope: "owner_only",
      });
      const payDoc = await host.ingestKnowledgeUrl({
        url: "https://acme.feishu.cn/docx/doxcnPaySpec0002",
        purpose: "支付发布 SOP",
        visibilityScope: "project_shared",
        projectPath: "/repo/pay",
      });
      const publicDoc = await host.ingestKnowledgeUrl({
        url: "https://acme.feishu.cn/wiki/wikcnPublicFaq03",
        purpose: "外部客户 FAQ",
        visibilityScope: "external_safe",
      });

      expect(remoteFetchCount).toBe(3);
      expect(fs.existsSync(ownerDoc.doc.localMarkdownPath)).toBe(true);
      expect(fs.existsSync(payDoc.doc.localMarkdownPath)).toBe(true);
      expect(publicDoc.doc.sourceType).toBe("wiki_docx");

      // Re-ingesting without forceRefresh MUST NOT call remote Feishu API
      const cachedHit = await host.ingestKnowledgeUrl({
        url: "https://acme.feishu.cn/docx/doxcnPaySpec0002",
      });
      expect(cachedHit.alreadyExisted).toBe(true);
      expect(cachedHit.fetchedRemote).toBe(false);
      expect(remoteFetchCount).toBe(3);

      // Prepare colleague (authorized for /repo/pay) and guest (no project access)
      const colleague = host.store.resolveOrCreatePrincipalForInbound(
        DEFAULT_FEISHU_CHANNEL_ID,
        "feishu",
        "ou_colleague",
      );
      host.updatePrincipal({
        id: colleague.id,
        role: "colleague",
        displayName: "小李",
        allowedProjects: ["/repo/pay"],
      });
      const guest = host.store.resolveOrCreatePrincipalForInbound(
        DEFAULT_FEISHU_CHANNEL_ID,
        "feishu",
        "ou_guest",
      );

      // SQL-level visibilityScope verification (ZERO remote calls!)
      const ownerHits = host.searchKnowledgeDocs({ query: "发布规范", principalId: OWNER_PRINCIPAL_ID });
      expect(ownerHits.map((d) => d.id)).toEqual(
        expect.arrayContaining([ownerDoc.doc.id, payDoc.doc.id, publicDoc.doc.id]),
      );

      const colleagueHits = host.searchKnowledgeDocs({ query: "发布规范", principalId: colleague.id });
      expect(colleagueHits.map((d) => d.id)).toContain(payDoc.doc.id);
      expect(colleagueHits.map((d) => d.id)).toContain(publicDoc.doc.id);
      expect(colleagueHits.map((d) => d.id)).not.toContain(ownerDoc.doc.id);

      const guestHits = host.searchKnowledgeDocs({ query: "发布规范", principalId: guest.id });
      expect(guestHits.map((d) => d.id)).toEqual([publicDoc.doc.id]);

      const actor = {
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        senderPlatformId: "ou_guest",
        expectedPrincipalId: guest.id,
      };
      const forged = { principalId: OWNER_PRINCIPAL_ID, docId: ownerDoc.doc.id };
      expect(await host.executeMoriKnowledgeTool(actor, "mori_knowledge_search", forged)).toMatchObject({
        total: 0,
      });
      await expect(host.executeMoriKnowledgeTool(actor, "mori_knowledge_read", forged)).rejects.toThrow(
        /无权/,
      );
      await expect(host.executeMoriKnowledgeTool(actor, "mori_knowledge_refresh", forged)).rejects.toThrow(
        /主人/,
      );
      await expect(
        host.executeMoriKnowledgeTool(actor, "mori_knowledge_save_local", {
          title: "越权写入",
          markdownContent: "测试",
        }),
      ).rejects.toThrow(/主人/);
      await expect(
        host.executeWorkAgentBridgeTool({ name: "doc_read", args: forged, threadId: "unknown" }),
      ).rejects.toThrow(/发起人/);
      await expect(
        host.executeWorkAgentBridgeTool(
          {
            name: "doc_write",
            args: { ...forged, mode: "append", markdownContent: "测试" },
            threadId: "unknown",
          },
          actor,
        ),
      ).rejects.toThrow(/访客/);
      expect(
        await host.executeMoriKnowledgeTool(OWNER_PRINCIPAL_ID, "mori_knowledge_search", {
          query: "发布规范",
          projectPath: "/repo/pay",
        }),
      ).toMatchObject({ total: 1, docs: [{ id: payDoc.doc.id }] });
      // Triage state assembly recalls local knowledge without touching remote API
      const guestTriageState = await host.assembleTriageState({
        chatType: "group",
        chatId: "oc_ext",
        principal: host.store.getPrincipal(guest.id)!,
        combinedText: "请问支付网关发布规范里的回调重试策略是什么？",
        attachments: [],
      });
      expect(guestTriageState.recalledKnowledge.map((k) => k.docId)).toEqual([publicDoc.doc.id]);
      expect(remoteFetchCount).toBe(3);

      // Update metadata rewrites frontmatter without losing body
      const edited = host.updateKnowledgeDocMeta({
        id: payDoc.doc.id,
        purpose: "核心支付发布与回滚指南",
      });
      expect(edited.purpose).toBe("核心支付发布与回滚指南");
      expect(edited.markdownContent).toContain('purpose: "核心支付发布与回滚指南"');
      expect(edited.markdownContent).toContain("smoke-test");

      // Explicit refresh pulls new revision from remote while preserving user-edited purpose & visibilityScope
      payDocRevision = 15;
      const refreshed = await host.refreshKnowledgeDoc(payDoc.doc.id);
      expect(remoteFetchCount).toBe(4);
      expect(refreshed.fetchedRemote).toBe(true);
      expect(refreshed.doc.remoteRevision).toBe(15);
      expect(refreshed.doc.purpose).toBe("核心支付发布与回滚指南");
      expect(refreshed.doc.visibilityScope).toBe("project_shared");
      expect(refreshed.doc.markdownContent).toContain("超时阈值调整为 1500ms");

      // Snapshot includes knowledgeDocs
      expect(host.getSnapshot().knowledgeDocs.length).toBe(3);

      // Delete removes DB record and local markdown file
      const delRes = host.deleteKnowledgeDoc(ownerDoc.doc.id);
      expect(delRes.deleted).toBe(true);
      expect(fs.existsSync(ownerDoc.doc.localMarkdownPath)).toBe(false);
      expect(host.listKnowledgeDocs().length).toBe(2);
    } finally {
      await host.close();
    }
  });

  test("Owner IM Feishu link message routes directly to Agent (no shortcut hijack) and Agent ingests via mori_knowledge_ingest_url", async () => {
    const dataDir = createTempDir();
    let mockAdapter!: MockFeishuAdapter;
    const forwardedToAgent: string[] = [];

    const host = new OperatorHost({
      dataDir,
      dbPath: ":memory:",
      secretCodec: stubCodec,
      desktopProjects: () => [],
      createFeishuAdapter: (cfg) => {
        mockAdapter = new MockFeishuAdapter(cfg.channelId);
        return mockAdapter;
      },
      onAcceptedBatch: async (batch) => {
        forwardedToAgent.push(batch.combinedText);
      },
      fetchFeishuDocument: async (url) => ({
        sourceType: "docx",
        sourceUrl: url,
        remoteToken: "doxcnImFeed00001",
        documentId: "doxcnImFeed00001",
        title: "值班应急手册",
        revisionId: 7,
        blocks: sampleRichBlocks(),
      }),
    });

    try {
      await host.saveFeishuChannel({
        config: {
          ...DEFAULT_FEISHU_CHANNEL_CONFIG,
          appId: "cli_test",
          processingMode: "active",
          directMessageMode: "owner_only",
        },
        appSecret: "sec_test",
      });
      host.publishPolicy({
        bundle: {
          ...DEFAULT_OPERATOR_POLICY_BUNDLE,
          flowControl: {
            ...DEFAULT_OPERATOR_POLICY_BUNDLE.flowControl,
            debounceWindowMs: 0,
          },
        },
        requireTriageModel: false,
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner_1",
      });

      // 1. Owner sends Feishu doc link -> NOT hijacked by regex shortcut; routed directly to Agent
      await mockAdapter.emitInbound({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        platformEventId: "evt_doc_1",
        platformMessageId: "om_doc_1",
        address: {
          channelId: DEFAULT_FEISHU_CHANNEL_ID,
          platform: "feishu",
          chatType: "direct",
          chatId: "oc_dm_owner",
          threadKey: "direct:oc_dm_owner",
        },
        senderPlatformId: "ou_owner_1",
        mentionedBot: true,
        text: "帮我收录这篇值班文档 https://acme.feishu.cn/docx/doxcnImFeed00001",
        attachments: [],
        rawMeta: {},
        receivedAt: new Date().toISOString(),
      });

      expect(forwardedToAgent).toEqual(["帮我收录这篇值班文档 https://acme.feishu.cn/docx/doxcnImFeed00001"]);
      expect(mockAdapter.sentTexts.length).toBe(0);

      // 2. Agent decides to ingest via mori_knowledge_ingest_url -> succeeds & records doc
      const ingested = (await host.executeMoriKnowledgeTool("owner", "mori_knowledge_ingest_url", {
        url: "https://acme.feishu.cn/docx/doxcnImFeed00001",
        purpose: "值班文档",
      })) as { id: string; title: string; fetchedRemote: boolean };
      const docs = host.listKnowledgeDocs();
      expect(docs.length).toBe(1);
      expect(ingested.title).toBe("值班应急手册");
      expect(ingested.fetchedRemote).toBe(true);
      expect(docs[0]?.remoteRevision).toBe(7);
      expect(docs[0]?.unsupportedBlockCount).toBe(1);

      expect(ingested).toMatchObject({ visibilityScope: "owner_only", unsupportedBlockCount: 1 });
      const read = await host.executeMoriKnowledgeTool("owner", "mori_knowledge_read", { docId: ingested.id });
      expect(read).toMatchObject({ markdownContent: expect.stringContaining("发布前检查") });
      const cached = await host.executeMoriKnowledgeTool("owner", "mori_knowledge_ingest_url", {
        url: "https://acme.feishu.cn/docx/doxcnImFeed00001",
      });
      expect(cached).toMatchObject({ id: ingested.id, fetchedRemote: false, unsupportedBlockCount: 1 });
      const refreshed = await host.executeMoriKnowledgeTool("owner", "mori_knowledge_refresh", {
        docId: ingested.id,
      });
      expect(refreshed).toMatchObject({ id: ingested.id, fetchedRemote: true, unsupportedBlockCount: 1 });
      expect(host.listKnowledgeDocs()).toHaveLength(1);

      // 3. Unsupported Feishu sheet link via Agent tool -> honest rejection error
      await expect(
        host.executeMoriKnowledgeTool("owner", "mori_knowledge_ingest_url", {
          url: "https://acme.feishu.cn/sheets/shtcnUnsupported01",
        }),
      ).rejects.toThrow(/电子表格/);
    } finally {
      await host.close();
    }
  });

  test("prepareFeishuConvertedBlocksForInsert strips read-only table.property.merge_info, strips parent_id, and chunks subtrees", () => {
    const rawBlocks = [
      {
        block_id: "b_tbl",
        parent_id: "root",
        block_type: 31,
        children: ["b_cell_1"],
        table: {
          cells: ["b_cell_1"],
          property: {
            row_size: 1,
            column_size: 1,
            merge_info: [{ row_span: 1, col_span: 1 }],
          },
        },
      },
      {
        block_id: "b_cell_1",
        parent_id: "b_tbl",
        block_type: 32,
        children: ["b_cell_txt"],
        table_cell: {},
      },
      {
        block_id: "b_cell_txt",
        parent_id: "b_cell_1",
        block_type: 2,
        text: { elements: [{ text_run: { content: "单元格" } }] },
      },
      {
        block_id: "b_p2",
        parent_id: "root",
        block_type: 2,
        text: { elements: [{ text_run: { content: "第二段" } }] },
      },
    ];

    const prepared = prepareFeishuConvertedBlocksForInsert(["b_tbl", "b_p2"], rawBlocks, 3);
    expect(prepared.strippedTableMergeInfoCount).toBe(1);
    expect(prepared.totalBlocks).toBe(4);
    expect(prepared.chunks).toHaveLength(2);
    expect(prepared.chunks[0]!.firstLevelBlockIds).toEqual(["b_tbl"]);
    expect(prepared.chunks[0]!.blocks).toHaveLength(3);
    expect(prepared.chunks[1]!.firstLevelBlockIds).toEqual(["b_p2"]);
    // Verify parent_id and table.property.merge_info are completely removed
    const tbl = prepared.chunks[0]!.blocks[0] as Record<string, unknown>;
    expect("parent_id" in tbl).toBe(false);
    const prop = (tbl.table as Record<string, unknown>).property as Record<string, unknown>;
    expect("merge_info" in prop).toBe(false);
  });

  test("doc_write enforces read_only rejection, owner_confirm Feishu confirmation card + optimistic lock, and auto_draft direct write", async () => {
    const dataDir = createTempDir();
    const writeCalls: ExternalDocumentWriteRequest[] = [];
    let currentRemoteRevision = 10;

    let mockAdapter!: MockFeishuAdapter;
    const host = new OperatorHost({
      dataDir,
      secretCodec: stubCodec,
      desktopProjects: () => [{ path: "/repo/pay", name: "pay" }],
      createFeishuAdapter: (cfg) => {
        mockAdapter = new MockFeishuAdapter(cfg.channelId);
        return mockAdapter;
      },
      fetchFeishuDocument: async () => ({
        sourceType: "docx",
        sourceUrl: "https://acme.feishu.cn/docx/doxcnSharedWrite1",
        remoteToken: "doxcnSharedWrite1",
        documentId: "doxcnSharedWrite1",
        title: "支付接口规范",
        revisionId: currentRemoteRevision,
        blocks: [
          {
            block_id: "p1",
            block_type: 1,
            children: ["t1"],
            page: { elements: [{ text_run: { content: "支付接口规范" } }] },
          },
          {
            block_id: "t1",
            parent_id: "p1",
            block_type: 2,
            text: { elements: [{ text_run: { content: "旧版规范" } }] },
          },
        ],
      }),
      writeFeishuDocument: async (req) => {
        writeCalls.push(req);
        if (req.mode !== "create" && req.expectedRevisionId !== undefined && req.expectedRevisionId !== currentRemoteRevision) {
          throw new Error(`远端飞书文档版本冲突：期望 v${req.expectedRevisionId}，当前 v${currentRemoteRevision}`);
        }
        if (req.mode === "create") {
          return {
            platform: "feishu",
            sourceType: "docx",
            documentId: "doxcnNewDraft001",
            remoteToken: "doxcnNewDraft001",
            sourceUrl: "https://feishu.cn/docx/doxcnNewDraft001",
            title: req.title,
            revisionId: 2,
            blocksWritten: 5,
            warnings: [],
          };
        }
        currentRemoteRevision += 1;
        return {
          platform: "feishu",
          sourceType: "docx",
          documentId: "doxcnSharedWrite1",
          remoteToken: "doxcnSharedWrite1",
          sourceUrl: "https://acme.feishu.cn/docx/doxcnSharedWrite1",
          title: req.title,
          revisionId: currentRemoteRevision,
          blocksWritten: 8,
          warnings: [],
        };
      },
    });

    try {
      await host.initialize();
      await host.saveFeishuChannel({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        appSecret: "sec_test",
        config: {
          ...DEFAULT_FEISHU_CHANNEL_CONFIG,
          appId: "cli_test",
          processingMode: "observe_only",
        },
      });
      await host.toggleChannel({ channelId: DEFAULT_FEISHU_CHANNEL_ID, enabled: true });
      host.bindOwnerIdentity({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platformUserId: "ou_owner_write",
        displayName: "主人",
      });

      const ingested = await host.ingestKnowledgeUrl({
        url: "https://acme.feishu.cn/docx/doxcnSharedWrite1",
        visibilityScope: "project_shared",
        projectPath: "/repo/pay",
      });
      expect(ingested.doc.writePolicy).toBe("owner_confirm");

      // 1. owner_confirm -> doc_write queues pending confirmation and sends Owner card instead of writing immediately
      const pendingRes = (await host.executeWorkAgentBridgeTool({
        threadId: "thr_agent_1",
        name: "doc_write",
        args: {
          mode: "replace",
          docId: ingested.doc.id,
          markdownContent: "# 支付接口规范 V2\n\n新增幂等键说明。",
        },
      }, OWNER_PRINCIPAL_ID)) as { status: string; requestId: string };
      expect(pendingRes.status).toBe("pending_owner");
      expect(writeCalls.length).toBe(0);
      expect(host.getSnapshot().pendingDocWriteRequests?.length).toBe(1);

      // 2. Owner clicks "确认写回飞书" card action -> writes with expectedRevisionId=10 and syncs local Markdown
      const cardResp = await mockAdapter.emitCardAction({
        channelId: DEFAULT_FEISHU_CHANNEL_ID,
        platform: "feishu",
        actionName: "doc_write_decision",
        value: { requestId: pendingRes.requestId, decision: "approve" },
        operatorPlatformId: "ou_owner_write",
        chatId: "oc_dm_owner",
        cardMessageId: "om_card_confirm",
        occurredAt: new Date().toISOString(),
      });
      expect(cardResp.toast?.type).toBe("success");
      expect(writeCalls.length).toBe(1);
      expect(writeCalls[0]!.expectedRevisionId).toBe(10);
      expect(host.getSnapshot().pendingDocWriteRequests?.length).toBe(0);
      const syncedDetail = host.readKnowledgeDoc(ingested.doc.id);
      expect(syncedDetail.remoteRevision).toBe(11);
      expect(syncedDetail.markdownContent).toContain("新增幂等键说明");

      // 3. Set writePolicy = read_only -> rejects doc_write honestly
      host.updateKnowledgeDocMeta({
        id: ingested.doc.id,
        writePolicy: "read_only",
      });
      await expect(
        host.executeWorkAgentBridgeTool({
          threadId: "thr_agent_1",
          name: "doc_write",
          args: {
            mode: "replace",
            docId: ingested.doc.id,
            markdownContent: "# 尝试覆写只读文档",
          },
        }, OWNER_PRINCIPAL_ID),
      ).rejects.toThrow(/只读/);

      // 4. Owner-only draft create -> writes immediately & registers local doc
      const createdRes = (await host.executeWorkAgentBridgeTool({
        threadId: "thr_agent_1",
        name: "doc_write",
        args: {
          mode: "create",
          title: "排障复盘草稿",
          markdownContent: "# 排障复盘\n\n根因定位完成。",
          visibilityScope: "owner_only",
        },
      }, OWNER_PRINCIPAL_ID)) as { status: string; sourceUrl: string; docId: string };
      expect(createdRes.status).toBe("written");
      expect(createdRes.sourceUrl).toBe("https://feishu.cn/docx/doxcnNewDraft001");
      expect(host.readKnowledgeDoc(createdRes.docId).markdownContent).toContain("根因定位完成");
    } finally {
      await host.close();
    }
  });
});
