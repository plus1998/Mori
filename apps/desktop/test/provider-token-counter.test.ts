import { expect, test } from "bun:test";
import { createServer, request as httpRequest } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { InputTokenCountUpstreamError } from "@eco/shared";
import type { GatewayProvider } from "@eco/gateway";
import type { ProviderConfigSecret } from "../src/main/provider-store";
import { countGatewayInputTokens, countProviderInputTokens } from "../src/main/provider-token-counter";

function provider(overrides: Partial<ProviderConfigSecret> = {}): ProviderConfigSecret {
  return {
    id: "provider_1",
    name: "Provider",
    baseUrl: "https://gateway.test",
    requestPath: "",
    version: "v1",
    apiCompat: "anthropic",
    tokenCountMode: "local_heuristic",
    defaultModel: "model-1",
    enabled: true,
    hasApiKey: true,
    apiKey: "secret",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const anthropicBody = {
  model: "alias-model",
  system: "You are helpful",
  messages: [{ role: "user", content: "Hello" }],
};

for (const apiCompat of ["anthropic", "openai_responses"] as const) {
  test(`${apiCompat} counter retains the HTTP failure and retry headers`, async () => {
    let caught: unknown;
    try {
      await countProviderInputTokens({
        mode: "provider_native", provider: provider({ apiCompat }), modelId: "model-1", anthropicBody,
        fetcher: async () => Response.json({ error: { message: "temporarily unavailable" } }, {
          status: 429, headers: { "retry-after": "7", "request-id": "req-counter" },
        }),
      });
    } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(InputTokenCountUpstreamError);
    expect(caught).toMatchObject({ statusCode: 429, responseHeaders: { "retry-after": "7", "request-id": "req-counter" } });
  });
}

test("SDK count_tokens preserves the real gateway HTTP failure and releases its binding", async () => {
  const { configureEcoGatewayLifecycle, resetGlobalEcoGatewayForTests } = await import("../src/main/eco-gateway-lifecycle");
  const { globalClaudeBridgeBindingRegistry: registry } = await import("../src/main/claude-bridge-binding");
  const { prepareClaudeBridgeMessagesRequest } = await import("../src/main/anthropic-proxy");
  const upstream = Bun.serve({ port: 0, fetch: () => Response.json({ error: { message: "temporarily unavailable" } },
    { status: 429, headers: { "retry-after": "0" } }) });
  const modelProvider = provider({ baseUrl: `http://127.0.0.1:${upstream.port}`, tokenCountMode: "anthropic_messages" });
  const binding = registry.create({ routes: [{ role: "main", provider: modelProvider, modelId: "model-1", aliasModelId: "sdk-alias", apiCompat: "anthropic" }] });
  configureEcoGatewayLifecycle({ ecoDataDir: "/tmp/eco-counter-error", gatewayPort: 0,
    listProviders: () => [{ ...modelProvider, modelIds: ["model-1"] }] });
  try {
    const result = await prepareClaudeBridgeMessagesRequest({
      path: "/v1/messages/count_tokens", body: structuredClone(anthropicBody), requestedModel: "sdk-alias",
      headers: new Headers({ "x-api-key": binding.credential }),
    });
    expect(result.kind).toBe("response");
    if (result.kind !== "response") throw new Error("Expected the count failure response");
    expect(result.response.status).toBe(429);
    expect(result.response.headers.get("retry-after")).toBe("0");
    expect(await result.response.json()).toMatchObject({ error: { status: 429, origin: "upstream" } });
    expect(binding.inFlight).toBe(0);
  } finally {
    await registry.close(binding.bindingId);
    await resetGlobalEcoGatewayForTests();
    upstream.stop(true);
  }
});

for (const sdkAgent of [undefined, "claude-code-sdk/1"] as const) {
  test(`SDK count_tokens retains beta/version headers and the client UA or Mori default (${sdkAgent ?? "Mori fallback"})`, async () => {
    const { configureEcoGatewayLifecycle, resetGlobalEcoGatewayForTests } = await import("../src/main/eco-gateway-lifecycle");
    const { globalClaudeBridgeBindingRegistry: registry } = await import("../src/main/claude-bridge-binding");
    const { prepareClaudeBridgeMessagesRequest } = await import("../src/main/anthropic-proxy");
    const requests: Array<{ path: string; headers: Headers; body: Record<string, unknown> }> = [];
    const upstream = Bun.serve({ port: 0, fetch: async request => {
      requests.push({ path: new URL(request.url).pathname + new URL(request.url).search, headers: request.headers, body: await request.json() as Record<string, unknown> });
      if (request.headers.get("anthropic-beta") !== "interleaved-thinking-2025-05-14") {
        return Response.json({ error: { type: "invalid_request_error", message: "Missing beta for thinking" } }, { status: 403 });
      }
      return Response.json({ input_tokens: 42 });
    } });
    const modelProvider = provider({ baseUrl: `http://127.0.0.1:${upstream.port}`, tokenCountMode: "anthropic_messages" });
    const binding = registry.create({ routes: [{ role: "main", provider: modelProvider, modelId: "model-1", aliasModelId: "sdk-alias", apiCompat: "anthropic" }] });
    configureEcoGatewayLifecycle({ ecoDataDir: "/tmp/eco-counter-sdk-headers", gatewayPort: 0,
      getDefaultUpstreamUserAgent: () => "Mori/fixture",
      listProviders: () => [{ ...modelProvider, modelIds: ["model-1"] }] });
    try {
      const result = await prepareClaudeBridgeMessagesRequest({
        path: "/v1/messages/count_tokens", requestedModel: "sdk-alias", body: structuredClone(anthropicBody),
        requestUrl: "http://127.0.0.1/v1/messages/count_tokens?beta=true&local-only=private",
        headers: new Headers({
          "x-api-key": binding.credential, authorization: "Bearer local-only", cookie: "local=private",
          ...(sdkAgent ? { "user-agent": sdkAgent } : {}), "x-eco-agent-core": "claude",
          "anthropic-version": "2023-06-01", "anthropic-beta": "interleaved-thinking-2025-05-14",
          "x-app": "cli", "x-stainless-lang": "js", "x-claude-code-session-id": "test-session",
        }),
      });
      expect(result.kind).toBe("response");
      if (result.kind !== "response") throw new Error("Expected count response");
      expect(result.response.status).toBe(200);
      expect(await result.response.json()).toEqual({ input_tokens: 42 });
      expect(requests).toHaveLength(1);
      expect(requests[0]!.path).toBe("/v1/messages/count_tokens?beta=true");
      expect(requests[0]!.headers.get("user-agent")).toBe(sdkAgent ?? "Mori/fixture");
      expect(requests[0]!.headers.get("anthropic-version")).toBe("2023-06-01");
      expect(requests[0]!.headers.get("x-app")).toBe("cli");
      expect(requests[0]!.headers.get("x-stainless-lang")).toBe("js");
      expect(requests[0]!.headers.get("x-claude-code-session-id")).toBe("test-session");
      expect(requests[0]!.headers.get("x-api-key")).toBe("secret");
      expect(requests[0]!.headers.has("authorization")).toBe(false);
      expect(requests[0]!.headers.has("cookie")).toBe(false);
      expect(requests[0]!.body.model).toBe("model-1");
      expect(binding.inFlight).toBe(0);
    } finally {
      await registry.close(binding.bindingId);
      await resetGlobalEcoGatewayForTests();
      upstream.stop(true);
    }
  });
}

for (const mode of ["provider_native", "local_heuristic"] as const) {
  test(`${mode} preflight uses the Responses server counter, including legacy settings`, async () => {
    let calls = 0;
    const result = await countProviderInputTokens({
      mode,
      provider: provider({ apiCompat: "openai_responses" }),
      modelId: "model-1",
      anthropicBody,
      fetcher: async (url, init) => {
        calls++;
        expect(String(url)).toBe("https://gateway.test/v1/responses/input_tokens");
        expect(JSON.parse(String(init?.body)).input).toBeArray();
        return Response.json({ input_tokens: 184_998 });
      },
    });
    expect(result.tokens).toBe(184_998);
    expect(result.precision).toBe("provider_exact");
    expect(calls).toBe(1);
  });
}

test("anthropic_messages counts via Eco Bridge → Gateway → provider", async () => {
  const { configureEcoGatewayLifecycle, resetGlobalEcoGatewayForTests } = await import(
    "../src/main/eco-gateway-lifecycle"
  );
  const upstreamRequests: Array<{ path: string; body: Record<string, unknown> }> = [];
  const upstream = Bun.serve({
    port: 0,
    fetch: async (request) => {
      upstreamRequests.push({
        path: new URL(request.url).pathname,
        body: (await request.json()) as Record<string, unknown>,
      });
      return Response.json({ input_tokens: 321 });
    },
  });
  const baseUrl = `http://127.0.0.1:${upstream.port}`;
  configureEcoGatewayLifecycle({
    ecoDataDir: "/tmp/eco-token-anthropic",
    gatewayPort: 0,
    listProviders: () => [
      {
        id: "provider_1",
        name: "Provider",
        enabled: true,
        baseUrl,
        requestPath: "/anthropic",
        version: "v1",
        apiKey: "secret",
        apiCompat: "anthropic",
        defaultModel: "real-model",
        modelIds: ["real-model"],
      },
    ],
  });
  try {
    const result = await countProviderInputTokens({
      mode: "anthropic_messages",
      provider: provider({
        baseUrl,
        requestPath: "/anthropic",
        version: "v1",
        tokenCountMode: "anthropic_messages",
      }),
      modelId: "real-model",
      anthropicBody,
    });
    expect(result.tokens).toBe(321);
    expect(result.precision).toBe("provider_exact");
    expect(result.source).toBe("eco-gateway:/v1/messages/count_tokens");
    expect(upstreamRequests).toEqual([
      {
        path: "/anthropic/v1/messages/count_tokens",
        body: expect.objectContaining({ model: "real-model" }) as unknown as Record<string, unknown>,
      },
    ]);
  } finally {
    await resetGlobalEcoGatewayForTests();
    upstream.stop(true);
  }
});

test("explicit provider counting failure is not replaced by a heuristic", async () => {
  let calls = 0;
  await expect(
    countProviderInputTokens({
      mode: "anthropic_messages",
      provider: provider(),
      modelId: "model-1",
      anthropicBody,
      fetcher: async () => {
        calls += 1;
        return new Response("unsupported endpoint", { status: 404 });
      },
    }),
  ).rejects.toThrow("HTTP 404");
  expect(calls).toBe(1);
});

test("openai_responses converts the Anthropic request before counting", async () => {
  let capturedUrl = "";
  let capturedBody: Record<string, unknown> | undefined;
  const result = await countProviderInputTokens({
    mode: "openai_responses",
    provider: provider({ apiCompat: "openai_responses", requestPath: "/zen" }),
    version: "v1",
    modelId: "gpt-test",
    anthropicBody,
    fetcher: async (input, init) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ object: "response.input_tokens", input_tokens: 456 });
    },
  });

  expect(capturedUrl).toBe("https://gateway.test/zen/v1/responses/input_tokens");
  expect(capturedBody?.model).toBe("gpt-test");
  expect(capturedBody?.input).toBeDefined();
  expect(capturedBody).not.toHaveProperty("messages");
  expect(result.precision).toBe("provider_exact");
  expect(result.tokens).toBe(456);
});

test("llama_tokenize applies the chat template before tokenization", async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const result = await countProviderInputTokens({
    mode: "llama_tokenize",
    provider: provider({ apiCompat: "openai_chat_completions" }),
    modelId: "llama-model",
    anthropicBody,
    fetcher: async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ url, body });
      if (url.endsWith("/apply-template")) {
        return Response.json({ prompt: "<s>[INST] Hello [/INST]" });
      }
      return Response.json({ tokens: [1, 2, 3, 4, 5] });
    },
  });

  expect(calls.map((call) => call.url)).toEqual([
    "https://gateway.test/apply-template",
    "https://gateway.test/tokenize",
  ]);
  expect(calls[0]?.body.messages).toBeArray();
  expect(calls[1]?.body).toMatchObject({
    content: "<s>[INST] Hello [/INST]",
    add_special: false,
    parse_special: true,
  });
  expect(result).toEqual({
    tokens: 5,
    precision: "tokenizer_exact",
    source: "https://gateway.test/apply-template -> https://gateway.test/tokenize",
  });
});

test("llama_tokenize rejects tool requests rather than silently undercounting", async () => {
  let fetched = false;
  await expect(
    countProviderInputTokens({
      mode: "llama_tokenize",
      provider: provider({ apiCompat: "openai_chat_completions" }),
      modelId: "llama-model",
      anthropicBody: {
        ...anthropicBody,
        tools: [
          {
            name: "Read",
            description: "Read a file",
            input_schema: { type: "object", properties: {} },
          },
        ],
      },
      fetcher: async () => {
        fetched = true;
        throw new Error("must not fetch");
      },
    }),
  ).rejects.toThrow("无法从 /apply-template 文档化接口精确计入 tools");
  expect(fetched).toBe(false);
});

test("invalid token count mode is rejected instead of normalized to local heuristic", async () => {
  const { normalizeProviderTokenCountMode } = await import("../src/shared/provider-token-count");
  expect(() => normalizeProviderTokenCountMode("invented_mode")).toThrow("无效的 Provider token 计数模式");
});

test("provider token counter rejects an invalid runtime mode instead of treating it as llama_tokenize", async () => {
  let fetched = false;
  await expect(
    countProviderInputTokens({
      mode: "invented_mode" as never,
      provider: provider(),
      modelId: "model-1",
      anthropicBody,
      fetcher: async () => {
        fetched = true;
        throw new Error("must not fetch");
      },
    }),
  ).rejects.toThrow("无效的 Provider token 计数模式");
  expect(fetched).toBe(false);
});

test("Anthropic proxy uses the provider's explicit token count adapter", async () => {
  const { startAnthropicModelProxy } = await import("../src/main/anthropic-proxy");
  const { configureEcoGatewayLifecycle, resetGlobalEcoGatewayForTests } = await import(
    "../src/main/eco-gateway-lifecycle"
  );
  const upstreamRequests: Array<{ path: string; body: Record<string, unknown> }> = [];
  const upstream = Bun.serve({
    port: 0,
    fetch: async (request) => {
      upstreamRequests.push({
        path: new URL(request.url).pathname,
        body: (await request.json()) as Record<string, unknown>,
      });
      return Response.json({ input_tokens: 777 });
    },
  });
  const baseUrl = `http://127.0.0.1:${upstream.port}`;
  configureEcoGatewayLifecycle({
    ecoDataDir: "/tmp/eco-token-test",
    gatewayPort: 0,
    listProviders: () => [
      {
        id: "provider_1",
        name: "Provider",
        enabled: true,
        baseUrl,
        apiKey: "sk-test",
        apiCompat: "anthropic",
        defaultModel: "real-model",
        modelIds: ["real-model"],
      },
    ],
  });

  const proxy = await startAnthropicModelProxy([
    {
      role: "main",
      provider: provider({
        baseUrl,
        tokenCountMode: "anthropic_messages",
      }),
      modelId: "real-model",
    },
  ]);

  try {
    const response = await fetch(`${proxy.baseUrl}/v1/messages/count_tokens`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": proxy.apiKey,
      },
      body: JSON.stringify({
        model: proxy.routes[0]?.aliasModelId,
        messages: [{ role: "user", content: "hello" }],
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ input_tokens: 777 });
    expect(upstreamRequests).toEqual([
      {
        path: "/v1/messages/count_tokens",
        body: { model: "real-model", messages: [{ role: "user", content: "hello" }] },
      },
    ]);
  } finally {
    await proxy.close();
    await resetGlobalEcoGatewayForTests();
    upstream.stop(true);
  }
});

for (const [kind, mode, endpoint] of [
  ["responses", "openai_responses", "/zen/v2/responses/input_tokens"],
  ["anthropic-messages", "anthropic_messages", "/zen/v2/messages/count_tokens"],
] as const) {
  test(`dispatch counter keeps the final ${kind} payload and credentials`, async () => {
    const provider: GatewayProvider = {
      id: "p",
      name: "P",
      baseUrl: "https://count.test",
      requestPath: "/zen",
      version: "v2",
      apiKey: "rotated-account-secret",
      upstreamKind: kind,
      upstreamModelId: "actual",
      models: ["actual"],
      tokenCountMode: mode,
    };
    const body =
      kind === "responses"
        ? {
            model: "actual",
            input: [{ type: "function_call_output", call_id: "tool-1", output: "tool result" }],
            instructions: "system",
            tools: [{ type: "custom", name: "edit", format: { type: "text" } }],
            previous_response_id: "previous",
            text: { format: { type: "json_object" } },
            max_output_tokens: 32_768,
            stream: true,
          }
        : {
            model: "actual",
            system: [{ type: "text", text: "system" }],
            messages: [
              {
                role: "user",
                content: [
                  { type: "image", source: { type: "url", url: "https://image.test/a.png" } },
                  { type: "text", text: "hi" },
                ],
              },
            ],
            tools: [{ name: "edit", input_schema: { type: "object" } }],
            thinking: { type: "adaptive" },
            max_tokens: 32_768,
            stream: true,
          };
    let calls = 0;
    const count = await countGatewayInputTokens({
      route: { provider, upstreamKind: kind, upstreamModelId: "actual", requestedModel: "alias" },
      body,
      headers: new Headers({
        authorization: "Bearer resolved-account",
        "anthropic-beta": "interleaved-thinking",
        "content-type": "application/json",
      }),
      fetcher: async (url, init) => {
        calls++;
        expect(new URL(String(url)).pathname).toBe(endpoint);
        const headers = new Headers(init?.headers);
        expect(headers.get("authorization")).toBe("Bearer resolved-account");
        expect(headers.get("anthropic-beta")).toBe("interleaved-thinking");
        const sent = JSON.parse(String(init?.body));
        expect(sent.model).toBe("actual");
        expect(sent.tools).toEqual(body.tools);
        expect(sent.stream).toBeUndefined();
        expect(sent.max_tokens).toBeUndefined();
        expect(sent.max_output_tokens).toBeUndefined();
        if (kind === "responses") {
          expect(sent.input).toEqual(body.input);
          expect(sent.previous_response_id).toBe("previous");
          expect(sent.text).toEqual(body.text);
        } else {
          expect(sent.messages).toEqual(body.messages);
          expect(sent.thinking).toEqual(body.thinking);
        }
        return Response.json({ input_tokens: 30_000 });
      },
    });
    expect(count.tokens).toBe(30_000);
    expect(count.precision).toBe("provider_exact");
    expect(calls).toBe(1);
  });
}

for (const mode of [undefined, "provider_native", "local_heuristic"] as const) {
  for (const kind of ["responses", "anthropic-messages", "gateway-delegated"] as const) {
    test(`dispatch ${kind}/${mode} requests native tokens with tools and new tool results`, async () => {
      const provider: GatewayProvider = {
        id: "p",
        name: "P",
        baseUrl: "https://count.test",
        apiKey: "test",
        upstreamKind: kind,
        upstreamModelId: "m",
        models: ["m"],
        ...(mode !== undefined && { tokenCountMode: mode }),
      };
      const bodies: Record<string, unknown>[] = [];
      const input = {
        route: { provider, upstreamKind: kind, upstreamModelId: "m", requestedModel: "alias" },
        headers: new Headers({ "content-type": "application/json" }),
        fetcher: async (url: RequestInfo | URL, init?: RequestInit) => {
          expect(String(url)).toBe(
            kind === "anthropic-messages"
              ? "https://count.test/v1/messages/count_tokens"
              : "https://count.test/v1/responses/input_tokens",
          );
          bodies.push(JSON.parse(String(init?.body)));
          return Response.json({ input_tokens: bodies.length === 1 ? 184_998 : 195_000 });
        },
      };
      const first =
        kind === "anthropic-messages"
          ? {
              model: "m",
              system: "system",
              messages: [{ role: "user", content: "hi" }],
              tools: [{ name: "f", input_schema: { type: "object" } }],
            }
          : {
              model: "m",
              instructions: "system",
              input: [{ role: "user", content: "hi" }],
              tools: [{ type: "function", name: "f", parameters: { type: "object" } }],
              previous_response_id: "previous",
            };
      expect((await countGatewayInputTokens({ ...input, body: first })).tokens).toBe(184_998);
      const next =
        kind === "anthropic-messages"
          ? {
              ...first,
              messages: [
                {
                  role: "user",
                  content: [{ type: "tool_result", tool_use_id: "call", content: "new tool result" }],
                },
              ],
            }
          : {
              ...first,
              input: [{ type: "function_call_output", call_id: "call", output: "new tool result" }],
            };
      const count = await countGatewayInputTokens({ ...input, body: next });
      expect(count.tokens).toBe(195_000);
      expect(count.precision).toBe("provider_exact");
      expect(bodies).toEqual([first, next]);
    });
  }
}

test("Chat Completions without an explicit server tokenizer rejects before any request", async () => {
  const p = provider({ apiCompat: "openai_chat_completions" });
  const gatewayProvider: GatewayProvider = {
    id: "p",
    name: "P",
    baseUrl: p.baseUrl,
    apiKey: "test",
    upstreamKind: "openai-chat",
    upstreamModelId: "m",
    models: ["m"],
  };
  const fetcher = async () => {
    throw new Error("must not fetch or generate");
  };
  await expect(
    countGatewayInputTokens({
      route: {
        provider: gatewayProvider,
        upstreamKind: "openai-chat",
        upstreamModelId: "m",
        requestedModel: "m",
      },
      body: { model: "m", messages: [] },
      headers: new Headers(),
      fetcher,
    }),
  ).rejects.toThrow("Chat Completions 动态输出需要配置可用的服务端 tokenizer");
  await expect(
    countProviderInputTokens({
      mode: "provider_native",
      provider: p,
      modelId: "m",
      anthropicBody,
      fetcher,
    }),
  ).rejects.toThrow("不会使用本地估算");
});

test("dispatch exact counter errors and protocol mismatches never fall back", async () => {
  const provider: GatewayProvider = {
    id: "p",
    name: "P",
    baseUrl: "https://count.test",
    apiKey: "test",
    upstreamKind: "responses",
    upstreamModelId: "m",
    models: ["m"],
    tokenCountMode: "openai_responses",
  };
  const input = {
    route: { provider, upstreamKind: "responses" as const, upstreamModelId: "m", requestedModel: "m" },
    body: { model: "m", input: "hi" },
    headers: new Headers(),
  };
  for (const response of [
    new Response("unsupported", { status: 404 }),
    Response.json({ input_tokens: 1.5 }),
    Response.json({}),
  ]) {
    await expect(countGatewayInputTokens({ ...input, fetcher: async () => response })).rejects.toThrow();
  }
  provider.tokenCountMode = "anthropic_messages";
  await expect(
    countGatewayInputTokens({
      ...input,
      fetcher: async () => {
        throw new Error("must not fetch");
      },
    }),
  ).rejects.toThrow("不能用协议转换后的计数冒充");
});

test("dispatch llama tokenizer counts native text and rejects uncountable media/tools", async () => {
  const provider: GatewayProvider = {
    id: "p",
    name: "P",
    baseUrl: "https://count.test",
    requestPath: "/zen",
    version: "v2",
    apiKey: "test",
    upstreamKind: "openai-chat",
    upstreamModelId: "m",
    models: ["m"],
    tokenCountMode: "llama_tokenize",
  };
  const messages = [{ role: "user", content: "hi" }];
  const urls: string[] = [];
  const input = {
    route: { provider, upstreamKind: "openai-chat" as const, upstreamModelId: "m", requestedModel: "m" },
    headers: new Headers(),
    fetcher: async (url: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(url));
      const body = JSON.parse(String(init?.body));
      if (String(url).endsWith("apply-template")) {
        expect(body.messages).toEqual(messages);
        return Response.json({ prompt: "<user>hi<assistant>" });
      }
      expect(body.content).toBe("<user>hi<assistant>");
      expect(body.add_special).toBe(false);
      return Response.json({ tokens: [1, 2, 3] });
    },
  };
  const count = await countGatewayInputTokens({ ...input, body: { model: "m", messages } });
  expect(count.tokens).toBe(3);
  expect(count.precision).toBe("tokenizer_exact");
  expect(urls).toEqual(["https://count.test/zen/apply-template", "https://count.test/zen/tokenize"]);
  for (const body of [
    { messages, tools: [{ type: "function", function: { name: "f" } }] },
    {
      messages: [
        { role: "user", content: [{ type: "image_url", image_url: { url: "https://image.test" } }] },
      ],
    },
  ]) {
    await expect(countGatewayInputTokens({ ...input, body })).rejects.toThrow("无法");
  }
  expect(urls).toHaveLength(2);
});

for (const unavailable of [false, true]) {
  test(`SDK Responses counting ${unavailable ? "rejects a failed proxy without trying direct" : "uses its exact provider's proxy"}`, async () => {
    const { globalClaudeBridgeBindingRegistry: registry } = await import("../src/main/claude-bridge-binding");
    const { prepareClaudeBridgeMessagesRequest } = await import("../src/main/anthropic-proxy");
    const wire: Array<{ path: string; model: string; authorization: string | null }> = [];
    const upstream = Bun.serve({
      hostname: "127.0.0.1", port: 0, async fetch(request) {
        const body = await request.json() as { model: string };
        wire.push({ path: new URL(request.url).pathname, model: body.model, authorization: request.headers.get("authorization") });
        return Response.json({ object: "response.input_tokens", input_tokens: 27 });
      },
    });
    const clients = new Set<Socket>();
    const tunnels: string[] = [];
    const target = "127.0.0.1:" + upstream.port;
    const proxy = createServer((request, response) => {
      const url = URL.parse(request.url ?? "");
      tunnels.push(url?.host ?? "");
      if (unavailable || url?.host !== target) {
        response.writeHead(407).end();
        return;
      }
      const forwarded = httpRequest({
        hostname: "127.0.0.1", port: upstream.port, path: url.pathname + url.search,
        method: request.method, headers: { ...request.headers, host: target },
      }, answer => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      });
      forwarded.on("error", () => response.writeHead(502).end());
      request.pipe(forwarded);
    });
    const keep = (socket: Socket) => {
      clients.add(socket);
      socket.once("close", () => clients.delete(socket));
    };
    proxy.on("connection", keep);
    proxy.on("connect", (request, client, head) => {
      tunnels.push(request.url ?? "");
      if (unavailable || request.url !== target) {
        client.end("HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      const targetSocket = connect(upstream.port!, "127.0.0.1");
      keep(targetSocket);
      targetSocket.once("error", () => client.destroy());
      client.once("error", () => targetSocket.destroy());
      targetSocket.once("connect", () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) targetSocket.write(head);
        client.pipe(targetSocket).pipe(client);
      });
    });
    await new Promise<void>((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(0, "127.0.0.1", resolve);
    });
    const b = provider({ id: "fixture-B", apiKey: "test-only-B", baseUrl: upstream.url.origin,
      upstreamProxyUrl: "http://127.0.0.1:" + (proxy.address() as AddressInfo).port,
      apiCompat: "openai_responses", tokenCountMode: "provider_native" });
    const binding = registry.create({ routes: [
      { role: "main", provider: provider({ id: "fixture-A" }), modelId: "shared-name", aliasModelId: "main-alias" },
      { role: "reviewer", provider: b, modelId: "shared-name", aliasModelId: "child-alias", apiCompat: b.apiCompat },
    ] });
    try {
      const result = await prepareClaudeBridgeMessagesRequest({
        path: "/v1/messages/count_tokens", body: { ...anthropicBody, model: "child-alias" },
        requestedModel: "child-alias", headers: new Headers({ "x-api-key": binding.credential }),
      });
      expect(result.kind).toBe("response");
      if (result.kind !== "response") throw new Error("Expected a token count response");
      expect(tunnels).toEqual([target]);
      if (unavailable) {
        expect(result.response.ok).toBe(false);
        expect(wire).toEqual([]);
      } else {
        expect(await result.response.json()).toEqual({ input_tokens: 27 });
        expect(wire).toEqual([{ path: "/v1/responses/input_tokens", model: "shared-name", authorization: "Bearer test-only-B" }]);
      }
      expect(binding.inFlight).toBe(0);
    } finally {
      await registry.close(binding.bindingId);
      for (const socket of clients) socket.destroy();
      proxy.close();
      upstream.stop(true);
    }
  });
}

test("managed exact counting sends protocol headers but not local child identities", async () => {
  const gatewayProvider: GatewayProvider = {
    id: "provider_1", name: "Fixture", upstreamKind: "anthropic-messages",
    baseUrl: "http://127.0.0.1", apiKey: "fixture-provider", upstreamModelId: "model-1",
    models: ["model-1"], managedClaudeRequest: true,
  };
  let counted = false;
  await countProviderInputTokens({
    mode: "anthropic_messages", provider: provider(), modelId: "model-1", gatewayProvider, anthropicBody,
    clientHeaders: new Headers({
      "anthropic-beta": "fixture-beta", "x-claude-code-session-id": "local-session",
      "x-claude-code-agent-id": "local-agent", "anthropic-workspace-id": "local-workspace",
    }),
    fetcher: async (_url, options) => {
      const headers = new Headers(options?.headers);
      expect(headers.get("anthropic-beta")).toBe("fixture-beta");
      expect(headers.has("x-claude-code-session-id")).toBe(false);
      expect(headers.has("x-claude-code-agent-id")).toBe(false);
      expect(headers.has("anthropic-workspace-id")).toBe(false);
      counted = true;
      return Response.json({ input_tokens: 4 });
    },
  });
  expect(counted).toBe(true);
});
