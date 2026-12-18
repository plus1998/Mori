import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocketServer } from "ws";
import { AsrMcpGateway } from "../src/main/asr-mcp-gateway";
import { AsrSettingsStore } from "../src/main/asr-settings-store";
import { ProviderStore } from "../src/main/provider-store";
import { MediaCandidateCatalog } from "../src/main/media-candidates";
import { testProviderCodec } from "./helpers/provider-secret-codec";
import { DOUBAO_ASR_FILE_TURBO_MODEL, DOUBAO_ASR_REALTIME_MODEL } from "../src/shared/asr";

for (const apiMode of ["chat_completions", "audio_transcriptions"] as const) {
  test(`ASR MCP ${apiMode}: file, auth, profile changes, errors and limits`, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-asr-"));
    const db = new Database(":memory:");
    const store = new AsrSettingsStore(db as never, {
      isAvailable: () => true,
      encrypt: (v) => v,
      decrypt: (v) => v,
    });
    store.initialize();
    store.save({
      endpoint: "https://asr.example/v1",
      apiKey: "secret",
      model: "asr-model",
      apiMode,
      systemPrompt: "",
    });
    let enabled = true;
    let fail = false;
    let calls = 0;
    const gateway = new AsrMcpGateway({
      store,
      resolveWorkspacePath: () => root,
      isSessionEnabled: () => enabled,
      fetchImpl: (async (url, init) => {
        calls++;
        expect(String(url)).toEndWith(
          apiMode === "chat_completions" ? "/chat/completions" : "/audio/transcriptions",
        );
        if (apiMode === "chat_completions") {
          const body = JSON.parse(String(init?.body));
          expect(body.messages[0].content[0].input_audio.data).toBe("data:audio/mpeg;base64,YXVkaW8=");
          expect(body.model).toBe(store.getClientConfig()!.model);
        } else {
          const form = init?.body as FormData;
          const audio = form.get("file") as File;
          expect(audio.name).toBe("sample.mp3");
          expect(audio.type).toBe("audio/mpeg");
          expect(await audio.text()).toBe("audio");
          expect(form.get("model")).toBe(store.getClientConfig()!.model);
        }
        return fail
          ? Response.json({ error: { message: "provider rejected audio" } }, { status: 400 })
          : Response.json(
              apiMode === "chat_completions"
                ? { choices: [{ message: { content: "会议内容" } }] }
                : { text: "会议内容" },
            );
      }) as typeof fetch,
    });
    let client: Client | undefined;
    try {
      await fs.writeFile(path.join(root, "sample.mp3"), "audio");
      const [a, b] = await Promise.all([
        gateway.resolveInjection({ threadId: "a", sessionEnabled: true }),
        gateway.resolveInjection({ threadId: "b", sessionEnabled: true }),
      ]);
      expect(a.enabled).toBe(true);
      expect(b.sdkEntry?.headers).not.toEqual(a.sdkEntry?.headers);
      const headers = a.sdkEntry!.headers as Record<string, string>;
      client = new Client({ name: "asr-test", version: "1" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(String(a.sdkEntry!.url)), { requestInit: { headers } }),
      );
      expect((await client.listTools()).tools[0]?.name).toBe("transcribe_audio");
      const call = (audioPath = "sample.mp3") =>
        client!.callTool({ name: "transcribe_audio", arguments: { path: audioPath } });
      expect((await call()).structuredContent).toMatchObject({
        text: "会议内容",
        model: "asr-model",
        path: path.join(root, "sample.mp3"),
      });
      store.save({ ...store.get(), model: "changed-model" });
      expect((await call()).structuredContent).toMatchObject({ model: "changed-model" });
      fail = true;
      expect((await call()).isError).toBe(true);
      fail = false;
      const before = calls;
      expect((await call("missing.wav")).isError).toBe(true);
      expect((await call("unsupported.txt")).isError).toBe(true);
      const large = await fs.open(path.join(root, "large.wav"), "w");
      await large.truncate(8 * 1024 * 1024);
      await large.close();
      expect((await call("large.wav")).isError).toBe(true);
      enabled = false;
      expect((await call()).isError).toBe(true);
      enabled = true;
      gateway.disposeThread("a");
      expect((await call()).isError).toBe(true);
      expect(calls).toBe(before);
      expect((await gateway.resolveInjection({ threadId: "b", sessionEnabled: false })).enabled).toBe(false);
    } finally {
      await client?.close();
      await gateway.close();
      db.close();
      await fs.rm(root, { recursive: true, force: true });
    }
  });
}

test("ASR MCP doubao: transcribes local audio files via realtime WebSocket and recorded-file HTTP", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-asr-doubao-"));
  const db = new Database(":memory:");
  const store = new AsrSettingsStore(db as never, {
    isAvailable: () => true,
    encrypt: (v) => v,
    decrypt: (v) => v,
  });
  store.initialize();

  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>((resolve) => wss.once("listening", resolve));
  const wsPort = (wss.address() as AddressInfo).port;
  wss.on("connection", (ws, req) => {
    expect(req.headers["x-api-key"]).toBe("doubao-secret");
    ws.on("message", (raw) => {
      const event = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      if (event.type === "session.create") {
        ws.send(JSON.stringify({ type: "session.created", session: { id: "s1" } }));
      } else if (event.type === "session.close") {
        ws.send(
          JSON.stringify({
            type: "conversation.item.input_audio_transcription.completed",
            item_id: "item_1",
            transcript: "豆包实时识别结果",
          }),
        );
        ws.send(JSON.stringify({ type: "session.closed" }));
      }
    });
  });

  store.save({
    endpoint: `ws://127.0.0.1:${wsPort}/api/v3/speech-to-text/realtime`,
    apiKey: "doubao-secret",
    model: DOUBAO_ASR_REALTIME_MODEL,
    apiMode: "doubao",
    systemPrompt: "",
  });

  const gateway = new AsrMcpGateway({
    store,
    resolveWorkspacePath: () => root,
    isSessionEnabled: () => true,
    fetchImpl: (async (url, init) => {
      expect(String(url)).toBe("https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash");
      const headers = new Headers(init?.headers as HeadersInit | undefined);
      expect(headers.get("x-api-key")).toBe("doubao-secret");
      expect(headers.get("x-api-resource-id")).toBe(DOUBAO_ASR_FILE_TURBO_MODEL);
      const body = JSON.parse(String(init?.body)) as { audio: { format: string } };
      expect(body.audio.format).toBe("m4a");
      return new Response(JSON.stringify({ result: { text: "豆包录音文件识别结果" } }), {
        status: 200,
        headers: { "x-api-status-code": "20000000", "x-api-message": "OK" },
      });
    }) as typeof fetch,
  });

  let client: Client | undefined;
  try {
    await fs.writeFile(path.join(root, "sample.mp3"), "fake-mp3-audio");
    await fs.writeFile(path.join(root, "sample.m4a"), "fake-m4a-audio");
    const injected = await gateway.resolveInjection({ threadId: "doubao-thread", sessionEnabled: true });
    expect(injected.enabled).toBe(true);
    const headers = injected.sdkEntry!.headers as Record<string, string>;
    client = new Client({ name: "asr-doubao-test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(String(injected.sdkEntry!.url)), {
        requestInit: { headers },
      }),
    );

    const realtimeRes = await client.callTool({
      name: "transcribe_audio",
      arguments: { path: "sample.mp3" },
    });
    expect(realtimeRes.structuredContent).toMatchObject({
      text: "豆包实时识别结果",
      model: DOUBAO_ASR_REALTIME_MODEL,
    });

    store.save({
      endpoint: "https://openspeech.bytedance.com",
      apiKey: "doubao-secret",
      model: DOUBAO_ASR_FILE_TURBO_MODEL,
      apiMode: "doubao",
      systemPrompt: "",
    });
    const fileRes = await client.callTool({ name: "transcribe_audio", arguments: { path: "sample.m4a" } });
    expect(fileRes.structuredContent).toMatchObject({
      text: "豆包录音文件识别结果",
      model: DOUBAO_ASR_FILE_TURBO_MODEL,
    });
  } finally {
    await client?.close();
    await gateway.close();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("ASR MCP uses the same candidate, prompt and rotated key as recording, without falling back", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-asr-catalog-tool-"));
  const db = new Database(":memory:");
  const providers = new ProviderStore(db as never, testProviderCodec);
  providers.initialize();
  const catalog = new MediaCandidateCatalog(providers, db as never);
  const store = new AsrSettingsStore(db as never, testProviderCodec, catalog);
  store.initialize();
  const provider = providers.saveProvider({
    name: "Loopback ASR",
    apiKey: "key-before",
    baseUrl: "https://provider.test/gateway",
    apiCompat: "openai_audio_transcriptions",
    enabled: true,
    defaultModel: "speech",
  });
  const candidate = providers.saveCandidateModel({
    providerId: provider.id,
    modelId: "speech",
    endpointId: "default",
  });
  const pref = store.save({ candidateModelId: candidate.id, systemPrompt: "Vocabulary to keep" });
  const calls: { url: string; header: string | null; prompt: string | null; model: string | null }[] = [];
  let onResolveWorkspace: (() => void) | undefined;
  const gateway = new AsrMcpGateway({
    store,
    resolveWorkspacePath: () => {
      onResolveWorkspace?.();
      return root;
    },
    isSessionEnabled: () => true,
    fetchImpl: (async (url, init) => {
      const form = init?.body as FormData;
      calls.push({
        url: String(url),
        header: new Headers(init?.headers).get("authorization"),
        prompt: form.get("prompt") as string | null,
        model: form.get("model") as string | null,
      });
      return Response.json({ text: "speech recognized" });
    }) as typeof fetch,
  });
  let client: Client | undefined;
  try {
    await fs.writeFile(path.join(root, "sample.mp3"), "mock-audio");
    const injection = await gateway.resolveInjection({ threadId: "asr-candidate", sessionEnabled: true });
    expect(injection.enabled).toBe(true);
    client = new Client({ name: "asr-candidate-test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(String(injection.sdkEntry?.url)), {
        requestInit: { headers: injection.sdkEntry?.headers as Record<string, string> },
      }),
    );
    const call = () => client!.callTool({ name: "transcribe_audio", arguments: { path: "sample.mp3" } });
    expect((await call()).structuredContent).toMatchObject({ text: "speech recognized", model: "speech" });
    providers.saveProvider({ ...provider, apiKey: "rotated-key" });
    const recording = store.getClientConfig(pref.profileId, pref);
    expect(recording).toMatchObject({
      apiKey: "rotated-key",
      model: "speech",
      systemPrompt: "Vocabulary to keep",
    });
    expect((await call()).structuredContent).toMatchObject({
      text: "speech recognized",
      model: recording?.model,
    });
    expect(calls).toEqual(
      ["key-before", "rotated-key"].map((key) => ({
        url: "https://provider.test/gateway/v1/audio/transcriptions",
        header: "Bearer " + key,
        prompt: "Vocabulary to keep",
        model: "speech",
      })),
    );
    const replacement = providers.saveCandidateModel({
      providerId: provider.id,
      modelId: "replacement",
      capabilities: ["asr"],
    });
    const incomingId = "00000000-0000-4000-8000-000000001002";
    store.saveProfile(
      { id: incomingId, name: "New binding", candidateModelId: replacement.id, systemPrompt: "" },
      { fromSync: true, activeSelection: true },
    );
    onResolveWorkspace = () => {
      onResolveWorkspace = undefined;
      store.activateProfile(incomingId);
    };
    const interrupted = await call();
    expect(interrupted.isError).toBe(true);
    expect(JSON.stringify(interrupted.content)).toContain("音频未发送");
    expect(calls).toHaveLength(2);
    // A new, explicit tool call uses the now-authorized selection.
    expect((await call()).structuredContent).toMatchObject({ model: "replacement" });
    store.save({ disconnect: true, systemPrompt: "" });
    expect((await call()).isError).toBe(true);
    expect(calls).toHaveLength(3);
  } finally {
    await client?.close();
    await gateway.close();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
