import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { MEDIA_DISPLAY_MAX_BYTES } from "../shared/image-display";
import { readMediaResponse } from "./image-display-fetch";
import { ImageViewReadError } from "./image-view-reader";
import type { ResolvedMediaCandidate } from "./media-candidates";
import { inspectDisplayMedia } from "./media-display-reader";
import { withUpstreamProxyFetch } from "./provider-models";
import { type NormalizedVideo, taskIdSchema, VideoTaskEnded, videoImages } from "./video-input";

function modelName(id: string) {
  const name = id.trim().replace(/^models\//, "");
  if (!/^[\w-][\w.-]*$/.test(name)) throw new Error("Gemini 视频模型 ID 无效。");
  return name;
}

export async function geminiVideoRequestBody(
  input: NormalizedVideo,
  model: string,
  signal: AbortSignal,
  hashes?: string[],
) {
  const name = modelName(model);
  const images = await videoImages(input.input_images, signal, hashes);
  return JSON.stringify({
    model: name,
    background: true,
    store: true,
    input: images.length
      ? [
          ...images.map(({ dataBase64, mimeType }) => ({
            type: "image",
            data: dataBase64,
            mime_type: mimeType,
          })),
          { type: "text", text: input.prompt },
        ]
      : input.prompt,
    response_format: {
      type: "video",
      duration: input.duration + "s",
      aspect_ratio: input.ratio,
      resolution: input.resolution,
    },
  });
}

const diagnostic = z.object({
  code: z.union([z.number(), z.string()]).optional(),
  status: z.string().optional(),
  message: z.string().optional(),
});
const resultSchema = z.object({
  name: z.string().optional(),
  id: z.string().optional(),
  status: z.string().optional(),
  error: diagnostic.nullish(),
  errors: z.array(diagnostic).nullish(),
  steps: z
    .array(
      z.object({
        type: z.string(),
        content: z
          .array(
            z.object({
              type: z.string().optional(),
              data: z.string().optional(),
              mime_type: z.string().optional(),
            }),
          )
          .nullish(),
      }),
    )
    .nullish(),
});

function details(route: ResolvedMediaCandidate, result: z.output<typeof resultSchema>) {
  const messages = [result.error, ...(result.errors ?? [])]
    .flatMap((error) => [error?.status, error?.code, error?.message])
    .filter(Boolean)
    .join(" · ");
  return messages.replaceAll(route.apiKey, "[redacted]").slice(0, 600);
}

async function requestJson(
  route: ResolvedMediaCandidate,
  request: typeof fetch,
  signal: AbortSignal,
  path: string,
  body?: string,
) {
  signal.throwIfAborted();
  const response = await request(route.endpoint + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: {
      "x-goog-api-key": route.apiKey,
      ...(path.startsWith("/interactions") && { "Api-Revision": "2026-05-20" }),
      ...(body && { "Content-Type": "application/json" }),
    },
    ...(body && { body }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
  });
  // Poll responses may contain both inline input images and a base64 MP4.
  const limit =
    response.ok && path.startsWith("/interactions/")
      ? Math.ceil((MEDIA_DISPLAY_MAX_BYTES * 4) / 3) + 64 * 1024 * 1024
      : response.ok
        ? 64 * 1024 * 1024
        : 64 * 1024;
  const bytes = await readMediaResponse(response, limit);
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error("Gemini 返回了无效的 JSON（HTTP " + response.status + "）。");
  }
  const result = resultSchema.safeParse(json);
  if (!result.success) throw new Error("Gemini 响应格式无效（HTTP " + response.status + "）。");
  if (!response.ok || (result.data.error && !result.data.id))
    throw new Error("Gemini HTTP " + response.status + " " + details(route, result.data));
  return result.data;
}

export function testGeminiVideoConnection(
  route: ResolvedMediaCandidate,
  signal: AbortSignal,
  fetchImpl = fetch,
) {
  return withUpstreamProxyFetch(route.proxyUrl, fetchImpl, async (request) => {
    const path = "models/" + modelName(route.modelId);
    const result = await requestJson(route, request, signal, "/" + path);
    if (result.name !== path) throw new Error("Gemini 返回的模型与所选视频模型不匹配。");
  });
}

export async function submitGeminiVideo(
  route: ResolvedMediaCandidate,
  body: string,
  signal: AbortSignal,
  fetchImpl = fetch,
) {
  try {
    return await withUpstreamProxyFetch(route.proxyUrl, fetchImpl, async (request) => {
      const result = await requestJson(route, request, signal, "/interactions", body);
      if (result.status === "failed" || result.status === "cancelled")
        throw new VideoTaskEnded("Gemini 视频任务已结束，" + result.status + " " + details(route, result));
      return taskIdSchema.parse(result.id);
    });
  } catch (error) {
    if (error instanceof VideoTaskEnded) throw error;
    throw new Error(
      "未取得 Gemini 视频任务 ID。请先核对服务商记录，避免重复扣费。" +
        String(error).replaceAll(route.apiKey, "[redacted]"),
    );
  }
}

export function downloadGeminiVideo(
  route: ResolvedMediaCandidate,
  id: string,
  signal: AbortSignal,
  fetchImpl = fetch,
  pollMs = 5000,
) {
  return withUpstreamProxyFetch(route.proxyUrl, fetchImpl, async (request) => {
    const path = "/interactions/" + taskIdSchema.parse(id);
    while (true) {
      const result = await requestJson(route, request, signal, path);
      if (result.id !== id) throw new Error("Gemini 返回的任务 ID 与请求不匹配。");
      if (result.status === "in_progress") {
        await delay(pollMs, undefined, { signal });
        continue;
      }
      if (result.status === "failed" || result.status === "cancelled")
        throw new VideoTaskEnded("Gemini 视频任务已结束，" + result.status + " " + details(route, result));
      if (result.status !== "completed")
        throw new Error("Gemini 视频任务状态异常：" + (result.status ?? "缺失"));
      // GET /interactions/{id} returns the video inline, in model_output only.
      const video = result.steps
        ?.filter((step) => step.type === "model_output")
        .flatMap((step) => step.content ?? [])
        .find((item) => item.type === "video");
      if (!video?.data) throw new VideoTaskEnded("Gemini 未返回视频数据。" + details(route, result));
      if (video.mime_type && video.mime_type !== "video/mp4")
        throw new VideoTaskEnded("Gemini 未返回 MP4 视频。");
      if (video.data.length > Math.ceil(MEDIA_DISPLAY_MAX_BYTES / 3) * 4)
        throw new VideoTaskEnded("Gemini 视频超过 100 MiB，无法在本地预览。");
      const data = Buffer.from(video.data, "base64");
      try {
        if (inspectDisplayMedia(data).mimeType === "video/mp4") return data;
      } catch (error) {
        if (!(error instanceof ImageViewReadError)) throw error;
      }
      throw new VideoTaskEnded("Gemini 返回的文件不是 MP4。");
    }
  });
}
