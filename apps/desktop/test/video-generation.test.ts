import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  approveAllPendingBashApprovalsForThread,
  registerPendingBashApproval,
  resolvePendingBashApproval,
} from "../src/main/bash-approval-bridge";
import { mediaBindings } from "../src/main/candidate-bindings";
import { testGeminiVideoConnection } from "../src/main/gemini-video-client";
import { ImageDisplayStore } from "../src/main/image-display-store";
import { McpHubGateway } from "../src/main/mcp-hub-gateway";
import type { ResolvedMediaCandidate } from "../src/main/media-candidates";
import { seedanceRequestBody, testSeedanceConnection } from "../src/main/seedance-client";
import { type VideoApproval, VideoGeneration } from "../src/main/video-generation";
import { normalizeVideo } from "../src/main/video-input";
import { resolveActionKind } from "../src/shared/feed-action-kind";
import { GEMINI_OMNI, SEEDANCE_FLASH, VIDEO_SERVER } from "../src/shared/video-generation";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
const signal = new AbortController().signal;
const mp4 = Buffer.from("000000186674797069736f6d0000020069736f6d6d703431", "hex");
const cdn = "https://cdn.invalid/video.mp4?signature=private";
const tasks = "https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks";
const id = "cgt-123";

async function setup() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-video-"));
  const db = new DatabaseSync(":memory:");
  const hub = new McpHubGateway();
  cleanup.push(async () => {
    await hub.close();
    db.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const display = new ImageDisplayStore(db, path.join(root, "display"));
  display.initialize();
  const route: ResolvedMediaCandidate = {
    providerId: "ark",
    providerName: "Ark",
    apiCompat: "ark_seedance",
    candidateModelId: "video",
    modelId: SEEDANCE_FLASH,
    apiKey: "private-test-key",
    capabilities: ["video_generation"],
    endpoint: "https://ark.cn-beijing.volces.com/api/v3",
    endpointId: "protocol:ark_seedance",
    endpointName: "Ark",
  };
  const approvals: VideoApproval[] = [];
  const calls: { url: string; init: RequestInit }[] = [];
  const responses: Response[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const response = responses.shift();
    if (!response) throw new Error("Unexpected request");
    return response;
  }) as typeof fetch;
  const deps = {
    catalog: { resolve: () => ({ ...route }) },
    display,
    fetchImpl,
    pollMs: 1,
    agentRoot: (id: string) => (id === "t" ? root : undefined),
    authorize: async (value: VideoApproval) => {
      approvals.push(value);
    },
    onArtifactChanged: () => {},
  };
  const service = new VideoGeneration(db, deps);
  hub.registerServer({ name: VIDEO_SERVER, server: service });
  const settings = { candidateModelId: "video", enabled: true, approvalMode: "always_ask" } as const;
  const context = { threadId: "t", generationRoot: root, workspacePath: root };
  const start = () => service.execute(context, { input: { prompt: "Clouds" } }, signal);
  const success = () =>
    responses.push(
      Response.json({ id, status: "succeeded", content: { video_url: cdn } }),
      new Response(mp4),
    );
  return {
    db,
    root,
    hub,
    route,
    service,
    settings,
    approvals,
    calls,
    responses,
    success,
    display,
    deps,
    context,
    start,
  };
}

test("new video bindings default to disabled and always ask; rejection precedes reading files and all requests", async () => {
  const { service, settings, approvals, context, calls, deps, db } = await setup();
  expect(service.settings()).toEqual({ candidateModelId: "", enabled: false, approvalMode: "always_ask" });
  expect(service.available("t")).toBeFalse();
  service.save(settings);
  expect(service.available("t")).toBeTrue();
  expect(service.available("another")).toBeFalse();
  expect(mediaBindings(db, "video")).toEqual(["视频生成"]);
  expect(JSON.stringify(service.settings())).not.toContain("private-test-key");
  const authorize = deps.authorize;
  deps.authorize = async (approval) => {
    await authorize(approval);
    throw new Error("reject");
  };
  const action = { input: { prompt: "Clouds", input_images: ["missing.png"] } };
  await expect(service.execute(context, action, signal, true)).rejects.toThrow("核对");
  await expect(service.execute(context, action, signal)).rejects.toThrow("reject");
  expect(approvals).toHaveLength(1);
  expect(approvals[0]?.command).toContain("5 秒");
  expect(approvals[0]?.description).toContain(SEEDANCE_FLASH);
  expect(approvals[0]?.reason).toContain("missing.png");
  expect(calls).toHaveLength(0);
});

test("a full-access switch cannot grant paid video approval or remember a grant", async () => {
  const request = {
    threadId: "vid",
    agentId: "main",
    toolUseId: "v1",
    command: "Video",
    reason: "cost",
    cwd: "/",
    riskLevel: "high",
    riskScore: 75,
    kind: "video_generation",
    defaultToNo: true,
    suppressAlwaysAllowRule: true,
  } as const;
  const pending = registerPendingBashApproval("vid", request);
  expect(approveAllPendingBashApprovalsForThread("vid")).toEqual([]);
  expect(() => resolvePendingBashApproval("v1", { decision: "approved_for_session" })).toThrow();
  resolvePendingBashApproval("v1", { decision: "denied" });
  expect(await pending).toEqual({ decision: "denied" });
});

test("approval cannot move to another endpoint and simultaneous requests cannot double submit", async () => {
  const { service, settings, start, calls, route, deps } = await setup();
  service.save(settings);
  deps.authorize = async () => {
    await expect(start()).rejects.toThrow("已有");
    route.endpoint = "https://different.invalid";
  };
  await expect(start()).rejects.toThrow("已更改");
  expect(calls).toHaveLength(0);
});

test("Hub scopes a single paid POST to the enabled session, follows the task and persists playable media without signing secrets", async () => {
  const { service, settings, hub, approvals, calls, responses, success, display, route } = await setup();
  service.save(settings);
  const injection = await hub.prepareThreadFromSdkConfig({
    threadId: "t",
    allowedServers: [VIDEO_SERVER],
    config: { mcpServers: {}, allowedTools: [] },
  });
  expect(injection?.sdkEntry.requestTimeoutMs).toBe(service.requestTimeoutMs);
  const listing = await hub.searchThreadTools("t", VIDEO_SERVER, signal);
  expect(listing.total).toBe(2);
  expect(listing.tools.find((t) => t.name.endsWith(":create_video"))?.inputSchema?.required).toEqual([
    "prompt",
  ]);
  await hub.prepareThread({ threadId: "other", allowedServers: [] });
  await expect(
    hub.callThreadTool("other", VIDEO_SERVER + ":create_video", { prompt: "Clouds" }, signal),
  ).rejects.toThrow("denied");
  const tool = "mcp__mori_video_generation__create_video";
  expect(resolveActionKind({ toolName: tool }).kind).toBe("videoCreate");
  service.noteUpcoming("t", tool, "tool-1");
  responses.push(
    Response.json({ id }),
    Response.json({ id, status: "queued" }),
    Response.json({ id, status: "running" }),
  );
  success();
  const result = await hub.callThreadTool(
    "t",
    VIDEO_SERVER + ":create_video",
    { prompt: "Clouds", ratio: "9:16", generate_audio: false },
    signal,
  );
  expect(result.isError).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("signature=private");
  expect(JSON.stringify(result)).not.toContain(route.apiKey);
  expect(approvals).toHaveLength(1);
  expect(calls.map((c) => c.url)).toEqual([tasks, tasks + "/" + id, tasks + "/" + id, tasks + "/" + id, cdn]);
  expect(calls.map((c) => c.init.method)).toEqual(["POST", "GET", "GET", "GET", "GET"]);
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
    model: SEEDANCE_FLASH,
    content: [{ type: "text", text: "Clouds" }],
    ratio: "9:16",
    duration: 5,
    resolution: "720p",
    generate_audio: false,
    output_format: "mp4",
  });
  expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe("Bearer private-test-key");
  expect(new Headers(calls.at(-1)?.init.headers).has("authorization")).toBeFalse();
  const artifact = display.getArtifactByToolUseId("tool-1");
  if (!artifact?.sourceRef) throw new Error("Missing saved video");
  expect(artifact.mimeType).toBe("video/mp4");
  expect(await fs.readFile(artifact.sourceRef)).toEqual(mp4);
  expect((await display.readArtifactFile(artifact.id)).dataBase64).toBe(mp4.toString("base64"));
  expect(service.pending("t")).toEqual([]);
});

test("resume after interruption survives reopening the store, matches the original route and never submits twice", async () => {
  const { service, settings, db, deps, context, approvals, calls, responses, success, route, start } =
    await setup();
  service.save({ ...settings, approvalMode: "always_allow" });
  responses.push(Response.json({ id }), new Response("unavailable", { status: 503 }));
  await expect(start()).rejects.toThrow(id);
  const reopened = new VideoGeneration(db, deps);
  expect(reopened.pending("t")).toEqual([id]);
  await expect(
    reopened.execute({ ...context, threadId: "other" }, { taskId: id }, signal, true),
  ).rejects.toThrow("没有此");
  route.modelId = "changed";
  await expect(reopened.execute(context, { taskId: id }, signal)).rejects.toThrow("没有此");
  route.modelId = SEEDANCE_FLASH;
  success();
  await reopened.execute(context, { taskId: id }, signal);
  expect(reopened.pending("t")).toEqual([]);
  expect(approvals).toHaveLength(0);
  expect(calls.filter((c) => c.init.method === "POST")).toHaveLength(1);
});

test("strict validation and image role mapping; no model, endpoint or approval overrides", async () => {
  const { root } = await setup();
  const prompt = "Time lapse";
  for (const extra of [
    { duration: 31 },
    { duration: 3 },
    { duration: 4.5 },
    { image_mode: "frames" },
    { ratio: "9:16", image_mode: "frames", input_images: ["a"] },
    { model: "x" },
    { approvalMode: "always_allow" },
    { endpoint: "evil" },
    { count: 2 },
  ]) {
    expect(() => normalizeVideo({ prompt, ...extra }, root, "ark_seedance")).toThrow();
  }
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  await fs.writeFile(path.join(root, "one.png"), image);
  for (const mode of ["frames", "reference"]) {
    const input = normalizeVideo(
      { prompt, image_mode: mode, input_images: ["one.png", "one.png"] },
      root,
      "ark_seedance",
    );
    const body = JSON.parse(await seedanceRequestBody(input, SEEDANCE_FLASH, signal));
    expect(body.content.slice(1).map((item: { role: string }) => item.role)).toEqual(
      mode === "frames" ? ["first_frame", "last_frame"] : ["reference_image", "reference_image"],
    );
    expect(body.content[1].image_url.url).toBe("data:image/png;base64," + image.toString("base64"));
  }
});

test("terminal failure reports Ark details, redacts credentials, and the connection test is read-only", async () => {
  const { service, settings, route, deps, responses, calls, start } = await setup();
  service.save(settings);
  responses.push(
    Response.json({ items: [] }),
    Response.json({ id }),
    Response.json({ id, status: "failed", error: { code: "Denied", message: route.apiKey } }),
  );
  await testSeedanceConnection(route, signal, deps.fetchImpl);
  expect(calls[0]?.url).toBe(tasks + "?page_size=1");
  expect(calls[0]?.init.method).toBe("GET");
  await expect(start()).rejects.toThrow("Denied · [redacted]");
  expect(service.pending("t")).toEqual([]);
  expect(calls).toHaveLength(3);
});

test("cancelling or disabling the integration while approval is pending prevents a paid POST", async () => {
  const { service, settings, context, calls, deps } = await setup();
  service.save(settings);
  const controller = new AbortController();
  deps.authorize = async () => {
    controller.abort(new Error("cancelled"));
  };
  await expect(service.execute(context, { input: { prompt: "Clouds" } }, controller.signal)).rejects.toThrow(
    "cancelled",
  );
  deps.authorize = async () => {
    service.save({ ...settings, enabled: false });
  };
  await expect(service.execute(context, { input: { prompt: "Clouds" } }, signal)).rejects.toThrow("已关闭");
  expect(calls).toHaveLength(0);
});

test("an ambiguous POST response never causes a second submission", async () => {
  const { service, settings, calls, responses, start } = await setup();
  service.save(settings);
  responses.push(new Response("timeout", { status: 504 }));
  await expect(start()).rejects.toThrow("避免重复扣费");
  expect(calls.map((call) => call.init.method)).toEqual(["POST"]);
  expect(service.pending("t")).toEqual([]);
});

const interactionId = "v1_Gemini-123";
const interactions = "https://generativelanguage.googleapis.com/v1beta/interactions";
async function setupGemini() {
  const fixture = await setup();
  const { route, service, settings } = fixture;
  route.apiCompat = "gemini_interactions_video";
  route.endpointId = "protocol:gemini_interactions_video";
  route.endpoint = "https://generativelanguage.googleapis.com/v1beta";
  route.providerName = "Gemini";
  route.modelId = "models/" + GEMINI_OMNI;
  service.save(settings);
  return fixture;
}

function completedGeminiVideo() {
  return Response.json({
    id: interactionId,
    status: "completed",
    steps: [
      { type: "user_input", content: [{ type: "video", data: "ignore" }] },
      { type: "thought", content: [{ type: "thought", text: "..." }] },
      {
        type: "model_output",
        content: [{ type: "video", mime_type: "video/mp4", data: mp4.toString("base64") }],
      },
    ],
  });
}

test("Gemini probe reads model metadata and the Hub exposes only Omni options", async () => {
  const { service, calls, route, deps, responses } = await setupGemini();
  expect(service.settings().apiCompat).toBe("gemini_interactions_video");
  const tool = (await service.listTools()).tools.find((tool) => tool.name === "create_video");
  expect(tool?.description).toContain("Gemini Omni");
  expect(tool?.inputSchema).toMatchObject({
    required: ["prompt"],
    properties: {
      ratio: { enum: ["16:9", "9:16"] },
      duration: { minimum: 3, maximum: 15 },
      resolution: { enum: ["360p", "720p", "1080p", "4k"] },
      input_images: { maxItems: 6 },
    },
  });
  responses.push(Response.json({ name: route.modelId }));
  await testGeminiVideoConnection(route, signal, deps.fetchImpl);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toBe(route.endpoint + "/models/" + GEMINI_OMNI);
  expect(calls[0]?.init.method).toBe("GET");
  expect(new Headers(calls[0]?.init.headers).get("x-goog-api-key")).toBe(route.apiKey);
});

test("Omni posts a single background interaction and saves only the model's MP4", async () => {
  const { service, context, responses, calls, approvals, route } = await setupGemini();
  responses.push(
    Response.json({ id: interactionId, status: "in_progress" }),
    Response.json({ id: interactionId, status: "in_progress" }),
    completedGeminiVideo(),
  );
  const artifact = await service.execute(
    context,
    {
      input: { prompt: "Clouds", duration: 15, ratio: "9:16", resolution: "1080p" },
    },
    signal,
  );
  expect(calls.map(({ url, init }) => [init.method, url])).toEqual([
    ["POST", interactions],
    ["GET", interactions + "/" + interactionId],
    ["GET", interactions + "/" + interactionId],
  ]);
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
    model: GEMINI_OMNI,
    input: "Clouds",
    background: true,
    store: true,
    response_format: { type: "video", duration: "15s", aspect_ratio: "9:16", resolution: "1080p" },
  });
  for (const { init } of calls) {
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe(route.apiKey);
    expect(init.redirect).toBe("error");
  }
  expect(approvals).toHaveLength(1);
  expect(approvals[0]?.command).toContain("15 秒");
  expect(artifact.title).toBe("Gemini Omni · Clouds");
  if (!artifact.sourceRef) throw new Error("Missing saved video");
  expect(await fs.readFile(artifact.sourceRef)).toEqual(mp4);
  expect(service.pending("t")).toEqual([]);
});

test("Omni validates image modes and duration before approval and sends frames in order", async () => {
  const { root, service, context, responses, calls, approvals, route } = await setupGemini();
  const generate = (input: object) =>
    service.execute(context, { input: { prompt: "Clouds", ...input } }, signal);
  for (const invalid of [
    { ratio: "adaptive" },
    { resolution: "480p" },
    { duration: 16 },
    { duration: 2 },
    { generate_audio: false },
    { input_images: Array(7).fill("a.png") },
    { image_mode: "frames", input_images: ["a.png", "b.png"], duration: 11 },
    { endpoint: "https://unexpected.invalid" },
  ])
    await expect(generate(invalid)).rejects.toThrow();
  expect(approvals).toHaveLength(0);
  expect(calls).toHaveLength(0);
  route.modelId = GEMINI_OMNI;
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  const second = Buffer.concat([png, Buffer.from("two")]);
  await fs.writeFile(path.join(root, "a.png"), png);
  await fs.writeFile(path.join(root, "b.png"), second);
  responses.push(Response.json({ id: interactionId, status: "in_progress" }), completedGeminiVideo());
  await generate({ image_mode: "frames", input_images: ["a.png", "b.png"], duration: 10 });
  const body = JSON.parse(String(calls[0]?.init.body));
  expect(body.model).toBe(GEMINI_OMNI);
  expect(body.input.slice(0, 2)).toEqual(
    [png, second].map((file) => ({
      type: "image",
      mime_type: "image/png",
      data: file.toString("base64"),
    })),
  );
  expect(body.input[2].text).toContain("last frame");
  expect(approvals[0]?.reason).toContain(body.input[2].text);
});

test("Omni keeps interrupted tasks, refuses mismatched IDs and reports asynchronous errors without resubmitting", async () => {
  const { start, service, context, responses, route, calls } = await setupGemini();
  responses.push(
    Response.json({ id: interactionId, status: "in_progress" }),
    Response.json({ id: "wrong", status: "failed" }),
    Response.json({
      id: interactionId,
      status: "failed",
      errors: [{ code: "RESOURCE_EXHAUSTED", message: route.apiKey }],
    }),
  );
  await expect(start()).rejects.toThrow("不匹配");
  expect(service.pending("t")).toEqual([interactionId]);
  await expect(service.execute(context, { taskId: interactionId }, signal)).rejects.toThrow(
    "RESOURCE_EXHAUSTED · [redacted]",
  );
  expect(service.pending("t")).toEqual([]);
  expect(calls.map(({ init }) => init.method)).toEqual(["POST", "GET", "GET"]);
});

test("manual generation requires a single-use review even with agent auto-approval", async () => {
  const { context, service, settings, route, calls, responses, approvals } = await setupGemini();
  service.save({ ...settings, approvalMode: "always_allow" });
  const review = () => service.review(context, { prompt: "  Waves  ", resolution: "360p" }, "video", []);
  const confirm = (reviewId: string) => service.execute(context, { reviewId }, signal, true);
  const cancelled = review();
  expect(cancelled.input).toEqual({
    prompt: "Waves",
    ratio: "16:9",
    duration: 5,
    resolution: "360p",
    generate_audio: true,
    input_images: [],
    image_mode: "reference",
  });
  expect(JSON.stringify(cancelled)).not.toContain(route.apiKey);
  service.discardReview(context.threadId, cancelled.id);
  await expect(confirm(cancelled.id)).rejects.toThrow("核对");
  const changed = review();
  route.endpoint += "/other";
  await expect(confirm(changed.id)).rejects.toThrow("已更改");
  route.endpoint = changed.endpoint;
  const approved = review();
  await expect(service.execute(context, { reviewId: approved.id }, signal)).rejects.toThrow("核对");
  approved.input.prompt = "tamper";
  expect(calls).toHaveLength(0);
  responses.push(Response.json({ id: interactionId, status: "in_progress" }), completedGeminiVideo());
  await confirm(approved.id);
  expect(JSON.parse(String(calls[0]?.init.body)).input).toBe("Waves");
  await expect(confirm(approved.id)).rejects.toThrow("核对");
  expect(calls.map(({ init }) => init.method)).toEqual(["POST", "GET"]);
  expect(approvals).toHaveLength(0);
});

test("agent previews are scoped to a pending approval and bind the image submitted", async () => {
  const { root, service, context, calls, settings, deps } = await setup();
  service.save(settings);
  const file = path.join(root, "first.png");
  const image =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  await fs.writeFile(file, Buffer.from(image, "base64"));
  let id = "";
  deps.authorize = async ({ videoReview }) => {
    id = videoReview.id;
    expect(videoReview.input.input_images).toEqual([file]);
    expect(JSON.stringify(videoReview)).not.toContain(image);
    expect(JSON.stringify(videoReview)).not.toContain("private-test-key");
    await expect(service.readApprovalImage(id, 1)).rejects.toThrow("不存在");
    expect(await service.readApprovalImage(id, 0)).toEqual({ mimeType: "image/png", dataBase64: image });
    await fs.appendFile(file, "replacement");
    await expect(service.readApprovalImage(id, 0)).rejects.toThrow("参考图已更改");
  };
  const input = { prompt: "Transition", input_images: [file] };
  await expect(service.execute(context, { input }, signal)).rejects.toThrow("参考图内容已更改");
  await expect(service.readApprovalImage(id, 0)).rejects.toThrow("审批已结束");
  expect(calls).toHaveLength(0);
});

test("direct Seedance review binds the preview to the submitted image and detects replacement", async () => {
  const { root, service, context, calls, settings, approvals, responses, success } = await setup();
  service.save(settings);
  const image =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const hash = createHash("sha256").update(image).digest("hex");
  const file = path.join(root, "first.png");
  await fs.writeFile(file, Buffer.from(image, "base64"));
  const input = { prompt: "Transition", image_mode: "frames", input_images: [file] };
  expect(() => service.review(context, input, "video", [])).toThrow();
  const review = () => service.review(context, input, "video", [hash]);
  const confirm = (reviewId: string) => service.execute(context, { reviewId }, signal, true);
  const first = review();
  await fs.appendFile(file, "replacement");
  await expect(confirm(first.id)).rejects.toThrow("参考图内容已更改");
  expect(calls).toHaveLength(0);
  await fs.writeFile(file, Buffer.from(image, "base64"));
  responses.push(Response.json({ id }));
  success();
  await confirm(review().id);
  expect(JSON.parse(String(calls[0]?.init.body)).content[1].role).toBe("first_frame");
  expect(approvals).toHaveLength(0);
});

test("Omni never retries a rejected submission or accepts an invalid MP4", async () => {
  const { route, start, service, calls, responses } = await setupGemini();
  responses.push(
    Response.json({ error: { code: 400, message: "Invalid " + route.apiKey } }, { status: 400 }),
  );
  await expect(start()).rejects.toThrow("Invalid [redacted]");
  expect(calls).toHaveLength(1);
  responses.push(
    Response.json({ id: interactionId, status: "in_progress" }),
    Response.json({
      id: interactionId,
      status: "completed",
      steps: [
        {
          type: "model_output",
          content: [
            { type: "video", mime_type: "video/mp4", data: Buffer.from("invalid").toString("base64") },
          ],
        },
      ],
    }),
  );
  await expect(start()).rejects.toThrow("不是 MP4");
  expect(service.pending("t")).toEqual([]);
  expect(calls.map(({ init }) => init.method)).toEqual(["POST", "POST", "GET"]);
});

test("Gemini Web binds a subscription directly, limits the Hub schema and never resolves an API key", async () => {
  const { db, deps, calls, approvals, settings, context } = await setup();
  let loggedIn = true;
  let submissions = 0;
  const service = new VideoGeneration(db, {
    ...deps,
    catalog: {
      resolve: () => {
        throw new Error("unexpected API lookup");
      },
    },
    web: {
      account: (id) => (loggedIn && id === "one" ? "Studio" : undefined),
      async run(id, action, _signal, record) {
        expect(id).toBe("one");
        if ("taskId" in action) throw new Error("unexpected resume");
        action.recheck();
        expect(action.input.prompt).toBe("Generate one 10-second video with audio, 9:16, 720p.\nClouds");
        record("gw_12345678");
        submissions++;
        return mp4;
      },
    },
  });
  const binding = { ...settings, candidateModelId: "gemini-web:one" };
  expect(service.save(binding)).toMatchObject({
    providerName: "Studio",
    apiCompat: "gemini_web",
    model: "Gemini Web",
  });
  const tool = (await service.listTools()).tools[0];
  expect(tool?.description).toContain("subscription quota");
  expect(tool?.inputSchema).toMatchObject({
    properties: {
      duration: { minimum: 3, maximum: 10 },
      ratio: { enum: ["16:9", "9:16"] },
      resolution: { const: "720p" },
      image_mode: { const: "reference" },
      input_images: { maxItems: 5 },
    },
  });
  for (const bad of [
    { duration: 11 },
    { duration: 2 },
    { ratio: "adaptive" },
    { resolution: "1080p" },
    { generate_audio: false },
    { image_mode: "frames" },
    { input_images: Array(6).fill("a.jpg") },
  ]) {
    expect(() => normalizeVideo({ prompt: "Clouds", ...bad }, ".", "gemini_web")).toThrow();
  }
  const input = { prompt: "Clouds", duration: 10, ratio: "9:16" };
  const artifact = await service.execute(context, { input }, signal);
  expect(artifact.mimeType).toBe("video/mp4");
  expect(approvals[0]?.command).toContain("订阅额度");
  expect(approvals[0]?.description).toContain("Studio");
  expect(approvals[0]?.reason).toContain("会话记录");
  expect(service.pending("t")).toEqual([]);
  loggedIn = false;
  expect(service.available("t")).toBe(false);
  expect(service.settings().unavailableReason).toContain("登录");
  await expect(service.execute(context, { input }, signal)).rejects.toThrow("登录");
  expect(submissions).toBe(1);
  expect(calls).toHaveLength(0);
});

test("Gemini Web review binds account and approved image bytes, resume is scoped and never submits twice", async () => {
  const { db, deps, calls, context, settings, root } = await setup();
  const image =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const hash = createHash("sha256").update(image).digest("hex");
  const file = path.join(root, "input.png");
  const log: string[] = [];
  const service = new VideoGeneration(db, {
    ...deps,
    web: {
      account: (id) => id,
      async run(id, action, _signal, record) {
        if ("taskId" in action) {
          log.push("resume-" + action.taskId);
          return mp4;
        }
        log.push(id);
        expect(action.images[0]?.dataBase64).toBe(image);
        record("gw_12345678");
        throw new Error("disconnected");
      },
    },
  });
  const first = { ...settings, candidateModelId: "gemini-web:one" };
  const second = { ...settings, candidateModelId: "gemini-web:two" };
  service.save(first);
  const review = () =>
    service.review(context, { prompt: "Clouds", input_images: [file] }, first.candidateModelId, [hash]);
  const confirm = (reviewId: string) => service.execute(context, { reviewId }, signal, true);
  const initial = review();
  expect(initial.endpoint).toBe("https://gemini.google.com/app");
  expect(initial.input.prompt).toContain("5-second");
  service.save(second);
  await expect(confirm(initial.id)).rejects.toThrow("核对");
  service.save(first);
  await fs.writeFile(file, Buffer.from(image, "base64"));
  const changed = review();
  await fs.appendFile(file, "altered");
  await expect(confirm(changed.id)).rejects.toThrow("参考图内容已更改");
  await fs.writeFile(file, Buffer.from(image, "base64"));
  const approved = review();
  await expect(confirm(approved.id)).rejects.toThrow("resume_video");
  await expect(confirm(approved.id)).rejects.toThrow("核对");
  expect(service.pending("t")).toEqual(["gw_12345678"]);
  const resume = () => service.execute(context, { taskId: "gw_12345678" }, signal, true);
  service.save(second);
  await expect(resume()).rejects.toThrow("没有此待取回");
  service.save(first);
  expect((await resume()).mimeType).toBe("video/mp4");
  expect(service.pending("t")).toEqual([]);
  expect(log).toEqual(["one", "resume-gw_12345678"]);
  expect(calls).toHaveLength(0);
});
