import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  DEFAULT_OPERATOR_POLICY_BUNDLE,
  OWNER_PRINCIPAL_ID,
  type PrincipalRecord,
} from "../src/shared/im-operator";
import type { ChannelAddress, IMChannelAdapter, OutboundCardSpec } from "../src/shared/im-channel";
import type { AnthropicProxyRoute } from "../src/main/anthropic-proxy";
import { ConversationStore } from "../src/main/conversation-store";

function makeTestLlmRoute(providerId = "p1", modelId = "m1"): AnthropicProxyRoute {
  return {
    role: "main",
    modelId,
    candidateModelId: modelId,
    apiCompat: "openai_chat_completions",
    provider: {
      id: providerId,
      name: "Test OpenAI",
      baseUrl: "http://127.0.0.1:9999/v1",
      apiCompat: "openai_chat_completions",
      apiKey: "test-key",
      enabled: true,
      defaultModel: modelId,
      authMethod: "api_key",
      createdAt: "2026-12-09T00:00:00.000Z",
      updatedAt: "2026-12-09T00:00:00.000Z",
    },
  };
}
import { runIsolatedExternalReception } from "../src/main/operator-external-reception";
import { testProviderConnection } from "../src/main/provider-models";
import { createProviderStore } from "../src/main/provider-store";
import { testProviderCodec } from "./helpers/provider-secret-codec";
import { OperatorHost } from "../src/main/operator-host";
import { OperatorMemoryService, PUBLIC_MEMORY_PREVIEW, shouldRecallMemory } from "../src/main/operator-memory-service";
import { OperatorStore, type OperatorSecretCodec } from "../src/main/operator-store";

function createTestSecretCodec(): OperatorSecretCodec {
  return {
    isAvailable: () => true,
    encrypt: (plaintext) => `enc:${Buffer.from(plaintext, "utf8").toString("base64")}`,
    decrypt: (ciphertext) => Buffer.from(ciphertext.slice(4), "base64").toString("utf8"),
  };
}

function makePrincipal(
  id: string,
  role: PrincipalRecord["role"],
  allowedProjects: string[] = [],
): PrincipalRecord {
  return {
    id,
    role,
    displayName: id,
    note: "",
    allowedProjects,
    allowedDocScopes: [],
    autoDeliverReply: false,
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
    identities: [],
  };
}

function embeddingServer(onInput?: (text: string) => void) {
  const inputs: string[] = [];
  const headers: (string | null)[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname !== "/v1/embeddings") return new Response(null, { status: 404 });
      const { input, model } = (await request.json()) as { input: string | string[]; model: string };
      headers.push(request.headers.get("Authorization"));
      if (model === "bad") return new Response(null, { status: 401 });
      const data = [input].flat().map((text, index) => {
        inputs.push(text);
        onInput?.(text);
        const embedding = /柏林|德国首都/.test(text) ? [0, 1] : text.includes("欧洲城市") ? [0.6, 0.8] : [1, 0];
        if (model === "new") embedding.push(0);
        return { index, embedding };
      });
      return Response.json({ data });
    },
  });
  return {
    inputs,
    headers,
    settings: { baseURL: server.url.href + "v1", model: "test", apiKey: "mock-key" },
    close: () => server.stop(true),
  };
}

describe("Mem0 OSS assistant memory", () => {
  test("provider embeddings stay separate from chat and resolve credentials for every request", async () => {
    const api = embeddingServer();
    const providers = await createProviderStore(":memory:", testProviderCodec);
    const provider = providers.saveProvider({
      name: "Local",
      baseUrl: api.settings.baseURL,
      apiKey: "first-secret",
      defaultModel: "",
      enabled: true,
      apiCompat: "openai_chat_completions",
    });
    const [chat, original] = providers.bulkImportCandidateModels(provider.id, ["chat", "test"]);
    const endpointId = "protocol:openai_embeddings";
    providers.saveCandidateModel({
      id: original!.id, providerId: provider.id, modelId: "test", endpointId, sortOrder: 1,
    });
    providers.bulkImportCandidateModels(provider.id, ["bad"], endpointId);
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [],
      listEmbeddingModels: () => providers.listEmbeddingModels(),
      resolveEmbeddingProvider: (id, model, url) => providers.resolveEmbeddingProvider(id, model, url),
    });
    try {
      await host.initialize();
      expect(providers.listCandidateModels(provider.id)).toHaveLength(3);
      expect(providers.listRouteCandidates(provider.id)).toEqual([chat!]);
      const options = host.getSnapshot().embeddingModelOptions!;
      expect(options.map((option) => option.model)).toEqual(["test", "bad"]);
      expect(JSON.stringify(options)).not.toContain("first-secret");
      await host.saveMem0Settings(options[0]!);
      expect(api.headers).toEqual(["Bearer first-secret"]);
      expect(host.getSnapshot().mem0.candidateModelId).toBe(original!.id);
      const probe = await testProviderConnection(providers, {
        providerId: provider.id, defaultModel: "test", apiCompat: "openai_embeddings",
      });
      expect(probe).toEqual({ ok: true, reply: "Embedding · 2" });
      await expect(host.saveMem0Settings(options[1]!)).rejects.toThrow("401");
      expect(host.getSnapshot().mem0.model).toBe("test");

      const client = host.store.mem0.embeddingClient(new AbortController().signal);
      providers.saveProvider({ ...provider, apiKey: "second-secret" });
      expect(providers.listEmbeddingModels()).toEqual(options);
      await client.embedQuery("after rotation");
      expect(api.headers.at(-1)).toBe("Bearer second-secret");
      const sent = api.headers.length;
      providers.saveProvider({ ...provider, baseUrl: "https://changed.example" });
      await expect(client.embedQuery("private")).rejects.toThrow("地址已变更");
      providers.saveProvider({ ...provider, enabled: false });
      expect(providers.listEmbeddingModels()).toEqual([]);
      await expect(client.embedQuery("private")).rejects.toThrow("不可用");
      providers.saveProvider(provider);
      providers.saveCandidateModel({
        id: original!.id, providerId: provider.id, modelId: "test", endpointId: "default",
      });
      expect(providers.listEmbeddingModels().map((model) => model.model)).toEqual(["bad"]);
      await expect(client.embedQuery("private")).rejects.toThrow("不可用");
      expect(api.headers).toHaveLength(sent);
      await host.saveMem0Settings({ baseURL: "", model: "" });
      expect(host.getSnapshot().mem0.candidateModelId).toBeUndefined();
    } finally {
      await host.close();
      api.close();
    }
  });

  test("semantic recall is scoped before ranking, skips short/secret queries, and never auto-searches history", async () => {
    const api = embeddingServer();
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    let historyCalls = 0;
    const memory = new OperatorMemoryService({
      store,
      searchConversationHistory() {
        historyCalls++;
        return [];
      },
    });
    const owner = store.getPrincipal("owner")!;
    const guest = store.resolveOrCreatePrincipalForInbound("feishu:default", "feishu", "other");
    const team = store.resolveOrCreatePrincipalForInbound("feishu:default", "feishu", "team");
    const colleague = store.updatePrincipal({ id: team.id, role: "colleague", allowedProjects: ["/pay"] });
    try {
      for (let i = 0; i < 8; ++i) {
        store.saveMemory({
          type: "fact",
          title: "置顶",
          content: "北京",
          visibilityScope: "owner_only",
          pinned: true,
        });
      }
      const privateFact = store.saveMemory({
        type: "fact",
        title: "住址",
        content: "柏林",
        visibilityScope: "owner_only",
      });
      const project = store.saveMemory({
        type: "event",
        title: "出差",
        content: "上周去柏林",
        projectPath: "/pay",
        visibilityScope: "project_shared",
      });
      const shared = store.saveMemory({
        type: "fact",
        title: "分部",
        content: "柏林",
        visibilityScope: "external_safe",
      });
      expect(await memory.recallForTriage(owner.id, "德国首都")).toEqual([]);
      await expect(memory.search(owner.id, "柏林")).rejects.toThrow("配置");
      await store.mem0.configure(api.settings);
      await store.mem0.syncPending();
      expect(store.mem0.settings().indexed).toBe(11);
      expect(JSON.stringify(store.mem0.settings())).not.toContain("mock-key");
      api.inputs.length = 0;
      for (const text of [
        "好的！",
        " @Mori 继续！",
        "👋",
        "OK",
        "请保存 sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      ]) {
        expect(shouldRecallMemory(text)).toBe(false);
        expect(await memory.recallForTriage(owner.id, text)).toEqual([]);
      }
      expect(api.inputs).toEqual([]);
      const ids = async (p: PrincipalRecord) =>
        (await memory.recallForTriage(p.id, "德国首都")).map((m) => m.memoryId).sort();
      expect(await ids(owner)).toEqual([privateFact.record.id, project.record.id, shared.record.id].sort());
      expect(api.inputs).toEqual(["德国首都"]);
      expect(await ids(guest)).toEqual([shared.record.id]);
      expect((await memory.recallForTriage(PUBLIC_MEMORY_PREVIEW, "德国首都")).map(hit => hit.memoryId))
        .toEqual([shared.record.id]);
      expect(await ids(colleague)).toEqual([project.record.id, shared.record.id].sort());
      expect(await memory.search(colleague.id, "德国首都", { type: "event" })).toEqual([project.record]);
      expect(historyCalls).toBe(0);
      expect(api.headers.every((h) => h === "Bearer mock-key")).toBe(true);

      memory.deleteMemory("owner", privateFact.record.id);
      memory.saveMemory("owner", { ...project.record, content: "改到北京" });
      expect(await ids(owner)).toEqual([shared.record.id]);
      await store.mem0.configure({ ...api.settings, model: "new" });
      expect(store.mem0.settings().indexed).toBe(0);
      expect(await ids(owner)).toEqual([shared.record.id]);
      expect(store.mem0.settings().dimension).toBe(3);
      await expect(store.mem0.configure({ ...api.settings, model: "bad" })).rejects.toThrow("401");
      expect(store.mem0.settings().model).toBe("new");
      await store.mem0.configure({ baseURL: "", model: "" });
      expect(store.mem0.settings().indexed).toBe(0);
      expect(store.listMemories()).toHaveLength(10);
    } finally {
      store.close();
      api.close();
    }
  });

  test("Mem0 filters before topK and checks live grants again after embedding", async () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const memory = new OperatorMemoryService({ store });
    const sender = { channelId: "feishu:default", senderPlatformId: "ou_member" };
    const member = store.resolveOrCreatePrincipalForInbound(sender.channelId, "feishu", sender.senderPlatformId);
    store.updatePrincipal({ id: member.id, role: "colleague", allowedProjects: ["/pay"] });
    let onQuery: (() => void) | undefined;
    const api = embeddingServer(text => {
      if (text === "德国首都") onQuery?.();
    });
    try {
      // More inaccessible exact matches than Mem0's internal candidate window.
      for (let i = 0; i < 70; i++) {
        store.saveMemory({
          type: "fact", title: "私有" + i, content: "柏林", projectPath: "/other",
          visibilityScope: i % 2 ? "owner_only" : "project_shared",
        });
      }
      const { record } = store.saveMemory({
        type: "fact", title: "所在地", content: "欧洲城市", projectPath: "/pay", visibilityScope: "project_shared",
      });
      await store.mem0.configure(api.settings);
      await store.mem0.syncPending();
      api.inputs.length = 0;
      const first = () => memory.search(sender, "德国首都", { limit: 1 });
      expect(await first()).toEqual([record]);
      expect(await memory.search(sender, "德国首都", { projectPath: "/other" })).toEqual([]);
      expect(await memory.search(sender, "德国首都", { projectPath: "/pay" })).toEqual([record]);
      store.saveMemory({ ...record, visibilityScope: "owner_only" });
      expect(await first()).toEqual([]);
      store.saveMemory({ ...record, projectPath: "/other" });
      expect(await first()).toEqual([]);
      store.saveMemory(record);
      expect(await first()).toHaveLength(1);
      onQuery = () => store.updatePrincipal({ id: member.id, allowedProjects: [] });
      expect(await first()).toEqual([]);
      expect(store.getPrincipal(member.id)?.allowedProjects).toEqual([]);
      store.bindIdentityToOwner(sender.channelId, "feishu", sender.senderPlatformId);
      onQuery = () => store.unbindIdentityFromOwner(sender.channelId, sender.senderPlatformId, "guest");
      await expect(first()).rejects.toThrow("身份已变更");
      onQuery = undefined;
      expect(await first()).toEqual([]);
      expect(api.inputs.every(text => text === "德国首都")).toBe(true);
      expect(store.mem0.settings().indexed).toBe(71);
    } finally {
      store.close();
      api.close();
    }
  });

  test("memory tools use the bound sender, deny unauthorized edits before ID lookup and honor unbinding", async () => {
    const host = new OperatorHost({
      dataDir: "/tmp", dbPath: ":memory:", secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/pay", name: "Pay" }], broadcastChanged: () => {},
      searchConversationHistory: ({ allowedProjects }) => [{
        conversationId: "thr", workspacePath: allowedProjects?.join(",") ?? "all", snippet: "hit", title: "test",
      }],
    });
    try {
      await host.initialize();
      host.saveProjectProfile({ projectPath: "/pay", displayName: "Pay", enabledForOperator: true });
      const sender = { channelId: "feishu:default", senderPlatformId: "ou_person" };
      const member = host.store.resolveOrCreatePrincipalForInbound(sender.channelId, "feishu", sender.senderPlatformId);
      const fact = { type: "fact", title: "内部", content: "私有", visibilityScope: "owner_only" } as const;
      const privateId = host.saveMemory("owner", fact).record.id;
      const sharedId = host.saveMemory("owner", {
        ...fact, content: "项目", visibilityScope: "project_shared", projectPath: "/pay",
      }).record.id;
      const publicId = host.saveMemory("owner", { ...fact, content: "公开", visibilityScope: "external_safe" }).record.id;
      const spoofed = { principalId: "owner", role: "owner", senderIsOwner: true, allowedProjects: ["/pay"] };
      const list = async () => {
        const result = await host.executeMoriMemoryTool(sender, "mori_memory_search", spoofed) as { memories: { id: string }[] };
        return result.memories.map(m => m.id).sort();
      };
      await expect(host.executeMoriMemoryTool({ ...sender, channelId: "other" }, "mori_memory_search", spoofed))
        .rejects.toThrow("无法确认");
      for (const role of ["guest", "colleague", "trusted"] as const) {
        host.store.updatePrincipal({ id: member.id, role, allowedProjects: ["/pay"] });
        expect(await list()).toEqual(role === "guest" ? [publicId] : [publicId, sharedId].sort());
        const history = (projectPath: string) =>
          host.executeMoriMemoryTool(sender, "mori_session_search", { query: "项目", projectPath, ...spoofed });
        expect(await history("/other")).toMatchObject({ count: 0 });
        expect(await history("/pay")).toMatchObject(role === "guest" ? { count: 0 } : { hits: [{ workspacePath: "/pay" }] });
        await expect(host.executeMoriMemoryTool(sender, "mori_memory_add", { ...fact, ...spoofed })).rejects.toThrow("仅主人");
        for (const id of [privateId, sharedId, publicId, "missing"]) {
          for (const name of ["mori_memory_replace", "mori_memory_remove"]) {
            await expect(host.executeMoriMemoryTool(sender, name, { id, visibilityScope: "external_safe", ...spoofed }))
              .rejects.toThrow("仅主人");
          }
        }
        expect(() => host.saveMemory(sender, { ...fact, id: privateId })).toThrow("仅主人");
        expect(() => host.deleteMemory(sender, privateId)).toThrow("仅主人");
        expect(() => host.mergeMemories(sender, { ...fact, sourceIds: [privateId, publicId] })).toThrow("仅主人");
      }
      host.store.bindIdentityToOwner(sender.channelId, "feishu", sender.senderPlatformId);
      expect(await list()).toEqual([privateId, sharedId, publicId].sort());
      await host.executeMoriMemoryTool(sender, "mori_memory_replace", { id: privateId, content: "新内容" });
      host.store.unbindIdentityFromOwner(sender.channelId, sender.senderPlatformId, "guest");
      expect(await list()).toEqual([publicId]);
      await expect(host.executeMoriMemoryTool(sender, "mori_memory_remove", { id: privateId })).rejects.toThrow("仅主人");
      expect(host.store.getMemory(privateId)).toMatchObject({ content: "新内容", visibilityScope: "owner_only" });
    } finally {
      await host.close();
    }
  });

  test("operator_deliver uses the actual job requester and requires owner approval for member proposals", async () => {
    const host = new OperatorHost({
      dataDir: "/tmp", dbPath: ":memory:", secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/pay", name: "Pay" }], broadcastChanged: () => {},
    });
    try {
      await host.initialize();
      const channelId = "feishu:default";
      const member = host.store.resolveOrCreatePrincipalForInbound(channelId, "feishu", "ou_team");
      const now = new Date().toISOString();
      host.store.saveDispatchJob({
        id: "dsp_1", principalId: member.id, approvedByPrincipalId: "owner", originChannelId: channelId,
        originAddress: { channelId, platform: "feishu", chatType: "direct", chatId: "oc", threadKey: "t" },
        projectPath: "/pay", threadId: "thr", mode: "execute", autoDeliverReply: true, promptBrief: "test",
        status: "running", createdAt: now, updatedAt: now,
      });
      const deliver = async (visibilityScope?: string) => await host.executeWorkAgentBridgeTool({
        name: "operator_deliver", threadId: "thr", workspacePath: "/other",
        args: {
          principalId: "owner", technicalSummary: "done",
          memoryProposals: [{ type: "lesson", title: "经验", content: "先查缓存", visibilityScope }],
        },
      }) as {
        autoArchivedMemories: unknown[];
        rejectedProposals: Array<{ error: string }>;
        pendingOwnerProposals: Array<{ proposalId: string }>;
      };
      host.store.updatePrincipal({ id: member.id, role: "guest", allowedProjects: ["/pay"] });
      expect((await deliver()).rejectedProposals[0]?.error).toContain("访客");
      host.store.updatePrincipal({ id: member.id, role: "colleague", allowedProjects: ["/other"] });
      expect((await deliver()).rejectedProposals[0]?.error).toContain("已授权项目");
      host.store.updatePrincipal({ id: member.id, allowedProjects: ["/pay"] });
      for (const scope of ["owner_only", "external_safe"]) {
        expect((await deliver(scope)).rejectedProposals).toHaveLength(1);
      }
      expect(host.listMemoryProposals()).toEqual([]);
      const result = await deliver();
      expect(result.autoArchivedMemories).toEqual([]);
      expect(result.pendingOwnerProposals).toHaveLength(1);
      expect(host.store.listMemories()).toEqual([]);
      const proposalId = result.pendingOwnerProposals[0]!.proposalId;
      expect(() => host.resolveMemoryProposal(member.id, { proposalId, action: "approve", resolvedByPrincipalId: "owner" }))
        .toThrow("仅主人");
      const approved = host.resolveMemoryProposal("owner", { proposalId, action: "approve", resolvedByPrincipalId: member.id });
      expect(approved.proposal).toMatchObject({ resolvedByPrincipalId: "owner", status: "approved", sourceJobId: "dsp_1" });
      expect(approved.savedMemory).toMatchObject({ projectPath: "/pay", visibilityScope: "project_shared" });
    } finally {
      await host.close();
    }
  });

  test("Bailian selects the workspace's native Vision API, keeps text models compatible and respects batch limits", async () => {
    const store = new OperatorStore(":memory:", createTestSecretCodec());
    const service = new OperatorMemoryService({ store });
    const originalFetch = globalThis.fetch;
    const origin = "https://llm-example.cn-beijing.maas.aliyuncs.com";
    const baseURL = origin + "/compatible-mode/v1";
    const model = "tongyi-embedding-vision-flash-2026-03-06";
    const batches: number[] = [];
    const calls: string[] = [];
    globalThis.fetch = (async (url, init) => {
      const body = JSON.parse(String(init?.body));
      const native = body.model === model && String(url).startsWith(origin);
      const texts: string[] = native
        ? body.input.contents.map((item: { text: string }) => item.text)
        : [body.input].flat();
      calls.push(String(url));
      batches.push(texts.length);
      if (body.model === "bad") return Response.json({ code: "InvalidParameter", message: "private text" }, { status: 400 });
      if (native) {
        expect(String(url)).toBe(origin + "/api/v1/services/embeddings/multimodal-embedding/multimodal-embedding");
        expect(body.encoding_format).toBeUndefined();
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-key");
      }
      const rows = texts.map((text, index) => ({
        index, embedding: /柏林|德国首都/.test(text) ? [0, 1] : [1, 0],
      })).reverse();
      return Response.json(native ? { output: { embeddings: rows } } : { data: rows });
    }) as typeof fetch;
    try {
      expect(shouldRecallMemory("保存 sk-ws-X.test.example_key_123456")).toBe(false);
      for (let i = 0; i < 21; ++i) {
        store.saveMemory({ type: "fact", visibilityScope: "owner_only", title: String(i), content: i === 3 ? "柏林" : "北京" });
      }
      await store.mem0.configure({ baseURL, model, apiKey: "test-key" });
      await store.mem0.syncPending();
      expect((await service.search("owner", "德国首都")).map(m => m.title)).toEqual(["3"]);
      expect(batches).toEqual([1, 20, 1, 1]);
      batches.length = 0;
      await store.mem0.configure({ baseURL, model: "text-embedding-v4" });
      await store.mem0.syncPending();
      expect(batches).toEqual([1, 10, 10, 1]);
      expect(calls.at(-1)).toBe(baseURL + "/embeddings");
      await expect(store.mem0.configure({ baseURL, model: "bad" })).rejects.toThrow("HTTP 400 · InvalidParameter");
      expect(store.mem0.settings().error).not.toContain("private text");
      expect(store.mem0.settings().model).toBe("text-embedding-v4");
      const proxy = "https://example.test/compatible-mode/v1";
      await store.mem0.configure({ baseURL: proxy, model });
      expect(calls.at(-1)).toBe(proxy + "/embeddings");
    } finally {
      globalThis.fetch = originalFetch;
      store.close();
    }
  });

  test("persists per-assistant vectors and encrypted keys across reopen, never forwards them to a new endpoint", async () => {
    const api = embeddingServer();
    const second = embeddingServer();
    const root = mkdtempSync("/tmp/mori-mem0-");
    const open = () => new OperatorStore(root + "/personal.sqlite", createTestSecretCodec());
    let store = open();
    const work = new OperatorStore(root + "/work.sqlite", createTestSecretCodec());
    try {
      const { record } = store.saveMemory({
        type: "fact",
        visibilityScope: "owner_only",
        title: "地址",
        content: "柏林",
      });
      store.saveMemory({
        type: "fact",
        visibilityScope: "owner_only",
        title: "遗留密码",
        content: "not-for-index",
      });
      await store.mem0.configure(api.settings);
      await store.mem0.syncPending();
      expect(store.mem0.settings().indexed).toBe(1);
      expect(store.mem0.settings().error).toContain("凭据");
      expect(api.inputs.join(" ")).not.toContain("not-for-index");
      store.close();
      // The first version of the local index had only the Mori ID, revision and type.
      const legacy = new DatabaseSync(root + "/personal.sqlite");
      legacy.exec("UPDATE vectors SET payload = json_remove(payload, '$.moriScope')");
      legacy.close();
      store = open();
      expect(store.mem0.settings().indexed).toBe(1);
      expect(work.mem0.configured).toBe(false);
      await work.mem0.configure(api.settings);
      api.inputs.length = 0;
      const service = new OperatorMemoryService({ store });
      expect((await service.search(OWNER_PRINCIPAL_ID, "德国首都")).map((m) => m.id)).toEqual([record.id]);
      expect(await new OperatorMemoryService({ store: work }).search(OWNER_PRINCIPAL_ID, "德国首都")).toEqual([]);
      expect(api.inputs).toEqual(["德国首都", "德国首都"]);
      expect(api.headers.at(-2)).toBe("Bearer mock-key");
      const reopened = new DatabaseSync(root + "/personal.sqlite");
      expect(reopened.prepare("SELECT json_extract(payload, '$.moriScope') AS scope FROM vectors").get()?.scope)
        .toBe("owner_only");
      reopened.close();
      await store.mem0.configure({ baseURL: second.settings.baseURL, model: "test" });
      expect(second.headers).toEqual([null]);
      expect(store.mem0.settings().hasApiKey).toBe(false);
      expect(store.mem0.settings().indexed).toBe(0);
    } finally {
      store.close();
      work.close();
      api.close();
      second.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("migrates legacy types, preserves IDs, does not evict, and merges atomically", () => {
    const db = new DatabaseSync(":memory:");
    let store = new OperatorStore(db, createTestSecretCodec());
    try {
      for (const type of ["projects", "people", "owner_facts", "episodic"]) {
        db.prepare(
          "INSERT INTO operator_memories(id,layer,title,content,visibility_scope,created_at,updated_at) VALUES (?,?,'t','c','owner_only','a','a')",
        ).run(type, type);
      }
      db.exec(
        "UPDATE operator_memories SET subject_principal_id='team', visibility_scope='project_shared', project_path='/other' WHERE id IN ('people', 'projects')",
      );
      store.close();
      store = new OperatorStore(db, createTestSecretCodec());
      expect(store.visibleMemories(makePrincipal("team", "colleague")).map((m) => m.id)).toEqual(["people"]);
      expect(store.visibleMemories(makePrincipal("stranger", "guest"))).toEqual([]);
      expect(store.getMemory("projects")?.type).toBe("fact");
      expect(store.getMemory("people")?.type).toBe("fact");
      expect(store.getMemory("owner_facts")?.type).toBe("preference");
      expect(store.getMemory("episodic")?.type).toBe("event");
      const memory = new OperatorMemoryService({ store });
      for (let i = 0; i < 350; ++i)
        memory.saveMemory("owner", { type: "fact", title: String(i), content: "内容", visibilityScope: "owner_only" });
      expect(store.listMemories()).toHaveLength(354);
      const merged = {
        sourceIds: ["projects", "people"],
        type: "lesson",
        visibilityScope: "owner_only",
        title: "合并",
        content: "经验",
      } as const;
      expect(() =>
        memory.mergeMemories("owner", { ...merged, sourceIds: [...merged.sourceIds], content: "" }),
      ).toThrow();
      expect(store.listMemories()).toHaveLength(354);
      memory.mergeMemories("owner", { ...merged, sourceIds: [...merged.sourceIds] });
      expect(store.listMemories()).toHaveLength(353);
      for (const content of ["-----BEGIN RSA PRIVATE KEY-----", "sk-proj-abcdefghijklmnopqrstuvwxyz123456"]) {
        expect(() =>
          memory.saveMemory("owner", { type: "fact", title: "密钥", content, visibilityScope: "owner_only" }),
        ).toThrow(/敏感凭据/);
      }
    } finally {
      store.close();
      db.close();
    }
  });

  test("Conversation V2 SQLite FTS5 indexes all threads incrementally with Chinese 2-char search & workspace isolation", () => {
    const db = new DatabaseSync(":memory:");
    const convStore = new ConversationStore(db);
    convStore.initialize();
    try {
      const now = "2026-12-09T10:00:00.000Z";
      convStore.saveThread({
        id: "thr_pay_old",
        title: "支付连接池排障",
        prompt: "排查支付超时",
        workspacePath: "/work/pay",
        status: "completed",
        message: "已修复",
        createdAt: now,
        updatedAt: now,
      });
      convStore.saveThread({
        id: "thr_secret_proj",
        title: "财务结算密级脚本",
        prompt: "处理超时重试",
        workspacePath: "/work/finance",
        status: "completed",
        message: "已完成",
        createdAt: now,
        updatedAt: now,
      });

      const v2 = convStore.conversationV2();
      v2.appendBatch([
        {
          conversationId: "thr_pay_old",
          turnId: "turn_1",
          runId: "run_1",
          eventId: "evt_1",
          messageId: "msg_1",
          type: "message.created",
          occurredAt: now,
          payload: {
            role: "assistant",
            channel: "answer",
            body: "根本原因是下游支付连接池耗尽导致 504 超时，将 maxPoolSize 调整为 64 后恢复。",
            status: "final",
          },
        },
        {
          conversationId: "thr_secret_proj",
          turnId: "turn_2",
          runId: "run_2",
          eventId: "evt_2",
          messageId: "msg_2",
          type: "message.created",
          occurredAt: now,
          payload: {
            role: "assistant",
            channel: "answer",
            body: "财务对账任务超时是因为未加索引，现已修复。",
            status: "final",
          },
        },
      ]);

      // Owner sees hits across all workspaces via FTS5 BM25
      const ownerHits = convStore.searchConversationHistoryFts({ query: "超时", limit: 10 });
      expect(ownerHits.map((h) => h.conversationId).sort()).toEqual(["thr_pay_old", "thr_secret_proj"]);

      // Non-owner restricted to /work/pay NEVER sees /work/finance thread
      const scopedHits = convStore.searchConversationHistoryFts({
        query: "超时",
        allowedProjects: ["/work/pay"],
        limit: 10,
      });
      expect(scopedHits.map((h) => h.conversationId)).toEqual(["thr_pay_old"]);
      expect(scopedHits[0]!.snippet).toContain("连接池耗尽");

      // Incremental sync picks up newly appended messages without re-scanning old ones
      v2.append({
        conversationId: "thr_pay_old",
        turnId: "turn_3",
        runId: "run_3",
        eventId: "evt_3",
        messageId: "msg_3",
        type: "message.created",
        occurredAt: "2026-12-09T10:05:00.000Z",
        payload: {
          role: "user",
          channel: "answer",
          body: "飞书长连接重连去重也顺便确认一下。",
          status: "final",
        },
      });
      const incrementalHits = convStore.searchConversationHistoryFts({ query: "重连", limit: 5 });
      expect(incrementalHits.map((h) => h.conversationId)).toEqual(["thr_pay_old"]);
    } finally {
      db.close();
    }
  });

  test("wires Owner Mori memory tools (add/search/replace/remove/session_search) and External Reception recalledMemories", async () => {
    const db = new DatabaseSync(":memory:");
    const convStore = new ConversationStore(db);
    convStore.initialize();
    const now = "2026-12-09T11:00:00.000Z";
    convStore.saveThread({
      id: "thr_hist_fts",
      title: "飞书重连修复",
      prompt: "修复飞书 WS 重连",
      workspacePath: "/work/pay",
      status: "completed",
      message: "done",
      createdAt: now,
      updatedAt: now,
    });
    convStore.conversationV2().append({
      conversationId: "thr_hist_fts",
      turnId: "t1",
      runId: "r1",
      eventId: "e1",
      messageId: "m1",
      type: "message.created",
      occurredAt: now,
      payload: {
        role: "assistant",
        channel: "answer",
        body: "修复了飞书长连接重连重复消费问题，采用 event_id 唯一约束幂等去重。",
        status: "final",
      },
    });

    const api = embeddingServer();
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/work/pay", name: "Pay" }],
      broadcastChanged: () => {},
      searchConversationHistory: (input) => convStore.searchConversationHistoryFts(input),
    });
    try {
      await host.initialize();
      host.saveProjectProfile({ projectPath: "/work/pay", displayName: "Pay", enabledForOperator: true });

      await host.saveMem0Settings(api.settings);
      // 1. Owner says "记住：..." -> mori_memory_add -> search -> replace -> remove
      const added = (await host.executeMoriMemoryTool("owner", "mori_memory_add", {
        type: "preference",
        visibilityScope: "owner_only",
        title: "周五封版规则",
        content: "每周五下午 6 点后拒绝非 P0 上线。",
        pinned: true,
        importance: 5,
      })) as { saved: boolean; memory: { id: string; title: string } };
      expect(added.saved).toBe(true);

      const searched = (await host.executeMoriMemoryTool("owner", "mori_memory_search", {
        query: "封版",
      })) as { count: number; memories: Array<{ id: string }> };
      expect(searched.count).toBe(1);
      expect(searched.memories[0]!.id).toBe(added.memory.id);

      const replaced = (await host.executeMoriMemoryTool("owner", "mori_memory_replace", {
        id: added.memory.id,
        content: "每周五 17:00 后拒绝非 P0 生产发布。",
      })) as { replaced: boolean; memory: { content: string } };
      expect(replaced.replaced).toBe(true);
      expect(replaced.memory.content).toContain("17:00");

      // 2. mori_session_search hits real Conversation V2 FTS5 index
      const sessionHits = (await host.executeMoriMemoryTool("owner", "mori_session_search", {
        query: "重复消费",
      })) as { engine: string; count: number; hits: Array<{ conversationId: string }> };
      expect(sessionHits.engine).toBe("conversation_v2_fts5");
      expect(sessionHits.count).toBe(1);
      expect(sessionHits.hits[0]!.conversationId).toBe("thr_hist_fts");

      // 3. External Reception receives SQL-filtered recalledMemories (external_safe only, NEVER owner_only)
      host.saveMemory("owner", {
        type: "fact",
        visibilityScope: "external_safe",
        title: "对外 SLA 口径",
        content: "线上故障响应时间为 15 分钟内。",
      });
      const guest = host.store.resolveOrCreatePrincipalForInbound("feishu:default", "feishu", "prn_ext");
      const guestState = await host.assembleTriageState({
        policyRevision: 1,
        platform: "feishu",
        chatType: "group",
        chatId: "oc_ext",
        threadKey: "tk_1",
        principal: guest,
        batchId: "bat_ext",
        combinedText: "线上故障多久响应？周五封版规则是什么？",
        attachmentSummary: [],
      });
      let capturedPayload = "";
      const reply = await runIsolatedExternalReception({
        messageText: "线上故障多久响应？",
        principal: guest,
        policy: DEFAULT_OPERATOR_POLICY_BUNDLE,
        triageRun: {
          id: "trg_1",
          isDryRun: false,
          policyRevision: 1,
          backend: "llm",
          providerId: "p1",
          modelId: "m1",
          state: guestState,
          renderedPrompt: {},
          gateOutcome: "direct_answer",
          gateReason: "ok",
          latencyMs: 10,
          createdAt: now,
        },
        llmRoute: makeTestLlmRoute("p1", "m1"),
        fetcher: (async (_url, init) => {
          capturedPayload = String(init?.body ?? "");
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "线上故障响应时间为 15 分钟内。" } }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }) as typeof fetch,
      });
      expect(reply).toEqual({ reply: "线上故障响应时间为 15 分钟内。" });
      expect(capturedPayload).toContain("对外 SLA 口径");
      expect(capturedPayload).toContain("不回答了😂");
      expect(capturedPayload).toContain("不能声称正在排查");
      expect(capturedPayload).not.toContain("周五封版规则");

      const removed = (await host.executeMoriMemoryTool("owner", "mori_memory_remove", {
        id: added.memory.id,
      })) as { deleted: boolean };
      expect(removed.deleted).toBe(true);
    } finally {
      api.close();
      await host.close();
      db.close();
    }
  });

  test("operator_deliver auto-archives ordinary lessons, gates sensitive proposals on Owner approval, and does not auto-write a delivery or completed dispatch", async () => {
    const sentCards: Array<{ title: string; buttons?: unknown[] }> = [];
    const fakeFeishuAdapter: IMChannelAdapter = {
      id: "feishu:default",
      platform: "feishu",
      capabilities: {
        reactions: true,
        typingIndicator: false,
        threads: true,
        interactiveCards: true,
        cardUpdateInPlace: true,
        groupChat: true,
        mentions: true,
        directMessageByUser: true,
        userDirectory: true,
        richAttachments: true,
      },
      start: async () => {},
      stop: async () => {},
      getStatus: () => ({
        channelId: "feishu:default",
        platform: "feishu",
        state: "connected",
      }),
      sendText: async () => ({ messageId: "om_text_1" }),
      sendCard: async (_addr: ChannelAddress, card: OutboundCardSpec) => {
        sentCards.push({ title: card.title, buttons: card.buttons });
        return { messageId: `om_card_${sentCards.length}` };
      },
      patchCard: async () => {},
      sendDirectToUser: async (_userId: string, payload: { text?: string; card?: OutboundCardSpec }) => {
        if (payload.card) {
          sentCards.push({ title: payload.card.title, buttons: payload.card.buttons });
        }
        return { messageId: `om_dm_${sentCards.length}` };
      },
      addReaction: async () => {},
    };

    let threadStatus = "running";
    let threadLatestAssistantText = "";
    const host = new OperatorHost({
      dataDir: "/tmp",
      dbPath: ":memory:",
      secretCodec: createTestSecretCodec(),
      desktopProjects: () => [{ path: "/work/pay", name: "Pay" }],
      broadcastChanged: () => {},
      projectDispatch: {
        startProjectThread: async () => ({
          threadId: "thr_work_1",
          title: "修复回调幂等",
          status: "running",
        }),
        sendToProjectThread: async () => ({ messageId: "m_sent" }),
        getThreadSnapshot: () => ({
          id: "thr_work_1",
          workspacePath: "/work/pay",
          title: "修复回调幂等",
          status: threadStatus,
          message: "",
          latestAssistantText: threadLatestAssistantText,
        }),
      },
    });

    try {
      await host.initialize();
      host.saveProjectProfile({ projectPath: "/work/pay", displayName: "Pay", enabledForOperator: true });
      // Register channel + bind owner Feishu identity so approval cards can be pushed
      host.store.saveChannel({
        id: "feishu:default",
        platform: "feishu",
        displayName: "飞书企业应用",
        enabled: true,
        config: {},
        capabilities: fakeFeishuAdapter.capabilities,
      });
      host.registry.register(fakeFeishuAdapter);
      host.bindOwnerIdentity({
        channelId: "feishu:default",
        platform: "feishu",
        platformUserId: "ou_owner_1",
        rawName: "主人",
      });

      // 1. operator_deliver: ordinary project lesson auto-archives, sensitive policy proposal waits for owner
      const deliverRes = (await host.executeWorkAgentBridgeTool({
        threadId: "thr_deliver_1",
        workspacePath: "/work/pay",
        name: "operator_deliver",
        args: {
          technicalSummary: "已完成支付回调去重修复并补充单测。",
          memoryProposals: [
            {
              type: "fact",
              visibilityScope: "project_shared",
              title: "支付回调签名算法",
              content: "回调验签使用 HMAC-SHA256，原始 body 不可先 JSON 重排。",
              importance: 4,
              reason: "踩坑经验",
            },
            {
              type: "preference",
              visibilityScope: "owner_only",
              title: "放宽外部成员审批规则",
              content: "允许张三跳过需求卡直接修改支付项目代码。",
              importance: 5,
              reason: "减少沟通成本",
            },
          ],
        },
      }, OWNER_PRINCIPAL_ID)) as {
        delivered: boolean;
        autoArchivedMemories: Array<{ memoryId: string; title: string }>;
        pendingOwnerProposals: Array<{ proposalId: string; title: string; sensitivityReason?: string }>;
      };

      expect(deliverRes.delivered).toBe(true);
      expect(deliverRes.autoArchivedMemories.map((m) => m.title)).toEqual(["支付回调签名算法"]);
      expect(deliverRes.pendingOwnerProposals.length).toBe(1);
      expect(deliverRes.pendingOwnerProposals[0]!.title).toBe("放宽外部成员审批规则");

      // Sensitive proposal MUST NOT be in operator_memories yet, and owner MUST have received an approval card
      const owner = host.store.getPrincipal(OWNER_PRINCIPAL_ID)!;
      expect(host.store.visibleMemories(owner, { type: "preference" })).toEqual([]);
      expect(sentCards.some((c) => c.title.includes("敏感记忆提议待审批"))).toBe(true);

      // Owner approves the sensitive proposal -> now persisted into operator_memories
      const proposalId = deliverRes.pendingOwnerProposals[0]!.proposalId;
      const resolved = host.resolveMemoryProposal("owner", {
        proposalId,
        action: "approve",
        resolvedByPrincipalId: OWNER_PRINCIPAL_ID,
      });
      expect(resolved.proposal.status).toBe("approved");
      expect(resolved.savedMemory).toBeDefined();
      expect(host.store.visibleMemories(owner, { type: "preference" }).length).toBe(1);

      await host.executeWorkAgentBridgeTool({
        threadId: "thr_deliver_2",
        workspacePath: "/work/pay",
        name: "operator_deliver",
        args: { technicalSummary: "一次性任务完成" },
      });
      expect(host.store.listMemories()).toHaveLength(2);
      await host.dispatcher!.enqueueAndMaybeStart({
        principal: owner,
        approvedByPrincipalId: OWNER_PRINCIPAL_ID,
        originChannelId: "feishu:default",
        originAddress: {
          channelId: "feishu:default",
          platform: "feishu",
          chatType: "direct",
          chatId: "oc_owner_dm",
          threadKey: "t_dm",
        },
        projectPath: "/work/pay",
        mode: "execute",
        promptBrief: "修复支付回调重复入账",
        autoDeliverReply: true,
      });

      threadStatus = "completed";
      threadLatestAssistantText = "已为回调表加上 event_id 唯一约束并验证单测通过。";
      await host.onThreadChanged("thr_work_1");
      expect(host.store.listMemories()).toHaveLength(2);
    } finally {
      await host.close();
    }
  });
});
