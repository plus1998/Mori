import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  parseFeishuOperatorPrompt,
  resolveImInboundMessageDisplay,
} from "../src/shared/im-inbound-message-display";
import { FeishuInboundMessageCard } from "../src/renderer/FeishuInboundMessageCard";

describe("Feishu inbound message display & UI card", () => {
  test("keeps the Feishu name and marks the owner separately", () => {
    const render = (senderIsOwner: boolean) => renderToStaticMarkup(
      <FeishuInboundMessageCard
        display={{ meta: { platform: "feishu", chatType: "group", senderDisplayName: "林深", senderIsOwner }, body: "你好" }}
        renderBody={body => body}
      />,
    );
    expect(render(true)).toContain("林深");
    expect(render(true)).toContain('aria-label="主人"');
    expect(render(false)).not.toContain('aria-label="主人"');
  });

  test("parses legacy persisted Feishu prompt without exposing raw JSON or internal instructions", () => {
    const legacyPrompt = [
      "[来自 IM 机器人的主人消息]",
      '通道上下文：{"channelId":"feishu:default","platform":"feishu","chatType":"group","chatId":"oc_123456","platformMessageId":"om_999","senderPlatformId":"ou_owner","senderDisplayName":"林深","mentionedBot":true,"gateOutcome":"to_operator","workScope":"project_agent_readonly","targetProjectPath":"/Users/plus/Desktop/workspace/ai/eco-coding"}',
      "重要说明：程序仅在收到消息时自动点了一个收到表情（Get），绝不会把你这里的桌面端文本自动转发回飞书/IM。",
      "如果你需要向该会话回复消息，请主动调用 mori_im_send_message。",
      "",
      "[本轮动态召回记忆]",
      "- (mem_1 / owner_facts) 周五封版规则：周五 18:00 后禁止发布",
      "- (mem_2 / projects) 支付服务发布窗口：周二周四上午",
      "",
      "[本轮召回本地知识文档]",
      "- (doc_1) 支付接口说明 — 接口文档",
      "",
      "主人消息内容：",
      "帮我查一下最近一次部署有没有报错？",
    ].join("\n");

    const parsed = parseFeishuOperatorPrompt(legacyPrompt);
    expect(parsed).not.toBeNull();
    expect(parsed!.body).toBe("帮我查一下最近一次部署有没有报错？");
    expect(parsed!.meta).toMatchObject({
      platform: "feishu",
      chatType: "group",
      senderDisplayName: "林深",
      mentionedBot: true,
      gateOutcome: "to_operator",
      workScope: "project_agent_readonly",
      targetProjectName: "eco-coding",
      recalledMemoryCount: 2,
      recalledKnowledgeCount: 1,
    });

    // Render card markup and verify raw JSON & system instructions are completely absent
    const html = renderToStaticMarkup(
      <FeishuInboundMessageCard
        display={parsed!}
        renderBody={(body) => <p>{body}</p>}
      />,
    );
    expect(html).toContain("飞书");
    expect(html).toContain("群聊");
    expect(html).toContain("林深");
    expect(html).toContain("提及机器人");
    expect(html).toContain("eco-coding");
    expect(html).toContain("参考 2 条记忆");
    expect(html).toContain("参考 1 篇文档");
    expect(html).toContain("帮我查一下最近一次部署有没有报错？");
    expect(html).not.toContain("channelId");
    expect(html).not.toContain("platformMessageId");
    expect(html).not.toContain("mori_im_send_message");
    expect(html).not.toContain("通道上下文");
  });

  test("resolves newly persisted clean body + structured imMeta and ignores plain desktop prompts", () => {
    const clean = resolveImInboundMessageDisplay("看一下今天飞书有哪些未处理需求", {
      platform: "feishu",
      chatType: "direct",
      senderDisplayName: "主人",
      mentionedBot: false,
      gateOutcome: "direct_answer",
      workScope: "operator_direct",
    });
    expect(clean).not.toBeNull();
    expect(clean!.body).toBe("看一下今天飞书有哪些未处理需求");
    expect(clean!.meta.chatType).toBe("direct");

    const html = renderToStaticMarkup(
      <FeishuInboundMessageCard
        display={clean!}
        statusLabel="排队中"
        renderBody={(body) => <p>{body}</p>}
      />,
    );
    expect(html).toContain("私聊");
    expect(html).toContain("直接问答 · 直答");
    expect(html).toContain("排队中");
    expect(html).toContain("看一下今天飞书有哪些未处理需求");

    expect(resolveImInboundMessageDisplay("普通桌面端消息")).toBeNull();
  });

  test("parses earlier channel-header legacy prompt format and displays real chatName when provided", () => {
    const earlierPrompt = [
      "[来自 IM 通道 feishu:default / 群 oc_5e6b97c09dd06ccfaeb6c662859703db 的主人消息]",
      "第一关分诊结果：to_operator (project_agent_readonly, 目标项目：jingtui-data)",
      "看下产出系统今天新增了多少个会员",
    ].join("\n");

    const parsed = parseFeishuOperatorPrompt(earlierPrompt);
    expect(parsed).not.toBeNull();
    expect(parsed!.body).toBe("看下产出系统今天新增了多少个会员");
    expect(parsed!.meta).toMatchObject({
      platform: "feishu",
      channelId: "feishu:default",
      chatType: "group",
      chatId: "oc_5e6b97c09dd06ccfaeb6c662859703db",
      gateOutcome: "to_operator",
      workScope: "project_agent_readonly",
      targetProjectName: "jingtui-data",
    });

    const html = renderToStaticMarkup(
      <FeishuInboundMessageCard
        display={parsed!}
        renderBody={(body) => <p>{body}</p>}
      />,
    );
    expect(html).toContain("来自飞书");
    expect(html).toContain("jingtui-data");
    expect(html).toContain("只读排查 · 接线员处理");
    expect(html).toContain("看下产出系统今天新增了多少个会员");
    expect(html).not.toContain("oc_5e6b97c09dd06ccfaeb6c662859703db");
    expect(html).not.toContain("第一关分诊结果");

    const namedGroup = resolveImInboundMessageDisplay("排查一下导出超时", {
      platform: "feishu",
      chatType: "group",
      chatName: "产出研发群",
      senderDisplayName: "主人",
      mentionedBot: true,
    });
    const namedHtml = renderToStaticMarkup(
      <FeishuInboundMessageCard
        display={namedGroup!}
        renderBody={(body) => <p>{body}</p>}
      />,
    );
    expect(namedHtml).toContain("产出研发群");
    expect(namedHtml).not.toContain("来自飞书 · 群聊");
  });
});
