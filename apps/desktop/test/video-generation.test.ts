import { afterEach, expect, test } from "bun:test";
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
import { ImageDisplayStore } from "../src/main/image-display-store";
import { McpHubGateway } from "../src/main/mcp-hub-gateway";
import type { ResolvedMediaCandidate } from "../src/main/media-candidates";
import { normalizeVideo, seedanceRequestBody, testSeedanceConnection } from "../src/main/seedance-client";
import { type VideoApproval, VideoGeneration } from "../src/main/video-generation";
import { resolveActionKind } from "../src/shared/feed-action-kind";
import { SEEDANCE_FLASH, VIDEO_SERVER } from "../src/shared/video-generation";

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
  for (const direct of [true, false])
    await expect(
      service.execute(
        context,
        { input: { prompt: "Clouds", input_images: ["missing.png"] } },
        signal,
        direct,
      ),
    ).rejects.toThrow("reject");
  expect(approvals).toHaveLength(2);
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
    expect(() => normalizeVideo({ prompt, ...extra }, root)).toThrow();
  }
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  await fs.writeFile(path.join(root, "one.png"), image);
  for (const mode of ["frames", "reference"]) {
    const input = normalizeVideo({ prompt, image_mode: mode, input_images: ["one.png", "one.png"] }, root);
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
  await expect(
    service.execute(context, { input: { prompt: "Clouds" } }, controller.signal),
  ).rejects.toThrow("cancelled");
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
