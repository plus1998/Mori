import { describe, expect, test } from "bun:test";
import { IMChannelRegistry } from "../src/main/im-channel-registry";
import type {
  ChannelAddress,
  ChannelRuntimeStatus,
  IMChannelAdapter,
  IMChannelCapabilities,
  IMChannelHandlers,
} from "../src/shared/im-channel";

function createMockAdapter(
  id: string,
  platform: "feishu" | "wechat",
  capabilities: IMChannelCapabilities,
  overrides?: Partial<IMChannelAdapter>,
): IMChannelAdapter & { resumedCount: number; startedCount: number; stoppedCount: number } {
  let handlers: IMChannelHandlers | undefined;
  const adapter = {
    id,
    platform,
    capabilities,
    resumedCount: 0,
    startedCount: 0,
    stoppedCount: 0,
    async start(h: IMChannelHandlers) {
      handlers = h;
      adapter.startedCount += 1;
      handlers.onStatusChanged({ channelId: id, platform, state: "connected" });
    },
    async stop() {
      adapter.stoppedCount += 1;
      handlers?.onStatusChanged({ channelId: id, platform, state: "disconnected" });
    },
    async onSystemResume() {
      adapter.resumedCount += 1;
    },
    getStatus(): ChannelRuntimeStatus {
      return { channelId: id, platform, state: "connected" };
    },
    async sendText(_address: ChannelAddress, _text: string) {
      return { messageId: "m_1" };
    },
    ...overrides,
  };
  return adapter;
}

const WECHAT_CAPABILITIES: IMChannelCapabilities = {
  reactions: false,
  typingIndicator: true,
  threads: false,
  interactiveCards: false,
  cardUpdateInPlace: false,
  groupChat: false,
  mentions: false,
  directMessageByUser: false,
  userDirectory: false,
  sharedChatMembers: false,
  richAttachments: false,
};

const FEISHU_CAPABILITIES: IMChannelCapabilities = {
  reactions: true,
  typingIndicator: false,
  threads: true,
  interactiveCards: true,
  cardUpdateInPlace: true,
  groupChat: true,
  mentions: true,
  directMessageByUser: true,
  userDirectory: true,
  sharedChatMembers: true,
  richAttachments: true,
};

describe("IMChannelRegistry", () => {
  test("explicitly rejects unsupported capabilities instead of silently faking them", async () => {
    const statuses: ChannelRuntimeStatus[] = [];
    const registry = new IMChannelRegistry({
      onMessage: async () => {},
      onCardAction: async () => ({}),
      onStatusChanged: (status) => statuses.push(status),
    });

    const wechat = createMockAdapter("wechat:default", "wechat", WECHAT_CAPABILITIES);
    registry.register(wechat);
    await registry.startChannel("wechat:default");

    expect(await registry.addReactionIfSupported("wechat:default", "m1", "eyes")).toBe(false);

    await expect(
      registry.sendCard(
        { channelId: "wechat:default", platform: "wechat", chatType: "direct", chatId: "u1", threadKey: "dm" },
        { title: "审批卡", tone: "blue", markdownBody: "内容" },
      ),
    ).rejects.toThrow("不支持交互卡片能力");

    await expect(
      registry.patchCard("wechat:default", "c1", { title: "更新", tone: "green", markdownBody: "ok" }),
    ).rejects.toThrow("不支持原地更新卡片能力");

    await expect(registry.syncMembers("wechat:default")).rejects.toThrow("不支持成员同步能力");
    expect(() => registry.unregister("wechat:default")).toThrow("请先停止 IM 通道");

    await registry.stopChannel("wechat:default");
    expect(wechat.stoppedCount).toBe(1);
    expect(statuses.map((s) => s.state)).toEqual(["connected", "disconnected"]);
  });

  test("forwards system resume notifications only to started adapters and passes thread flags per capability", async () => {
    const sentThreadFlags: boolean[] = [];
    const registry = new IMChannelRegistry({
      onMessage: async () => {},
      onCardAction: async () => ({}),
      onStatusChanged: () => {},
    });

    const feishu = createMockAdapter("feishu:default", "feishu", FEISHU_CAPABILITIES, {
      async sendText(_address, _text, opts) {
        sentThreadFlags.push(Boolean(opts?.replyInThread));
        return { messageId: "om_1" };
      },
      async addReaction() {},
    });
    const idleWechat = createMockAdapter("wechat:default", "wechat", WECHAT_CAPABILITIES);

    registry.register(feishu);
    registry.register(idleWechat);
    await registry.startChannel("feishu:default");

    expect(await registry.addReactionIfSupported("feishu:default", "om_0", "eyes")).toBe(true);
    await registry.sendText(
      { channelId: "feishu:default", platform: "feishu", chatType: "group", chatId: "oc_1", threadKey: "om_0" },
      "已收到",
      { replyInThread: true },
    );
    expect(sentThreadFlags).toEqual([true]);

    await registry.notifySystemResume();
    expect(feishu.resumedCount).toBe(1);
    expect(idleWechat.resumedCount).toBe(0);
  });
});
