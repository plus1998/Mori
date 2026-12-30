import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { fetchImageDisplayUrl } from "./image-display-fetch";
import type { ResolvedMediaCandidate } from "./media-candidates";
import { inspectDisplayMedia } from "./media-display-reader";
import { withUpstreamProxyFetch } from "./provider-models";
import { type NormalizedVideo, taskIdSchema, VideoTaskEnded, videoImages } from "./video-input";

export async function seedanceRequestBody(
  input: NormalizedVideo,
  model: string,
  signal: AbortSignal,
  hashes?: string[],
) {
  const { prompt, input_images, image_mode, ...options } = input;
  const content: Record<string, unknown>[] = [{ type: "text", text: prompt }];
  const images = await videoImages(input_images, signal, hashes);
  for (const [index, image] of images.entries()) {
    const role = image_mode === "reference" ? "reference_image" : index ? "last_frame" : "first_frame";
    content.push({
      type: "image_url",
      role,
      image_url: { url: "data:" + image.mimeType + ";base64," + image.dataBase64 },
    });
  }
  return JSON.stringify({ model, content, ...options, output_format: "mp4" });
}

const responseSchema = z.object({
  id: z.string().optional(),
  status: z.string().optional(),
  error: z.object({ code: z.string().optional(), message: z.string().optional() }).nullish(),
  content: z.object({ video_url: z.string().optional() }).nullish(),
  items: z.array(z.unknown()).optional(),
});

async function requestTask(
  route: ResolvedMediaCandidate,
  request: typeof fetch,
  signal: AbortSignal,
  suffix: string,
  body?: string,
) {
  signal.throwIfAborted();
  const response = await request(route.endpoint + "/contents/generations/tasks" + suffix, {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: { Authorization: "Bearer " + route.apiKey, ...(body && { "Content-Type": "application/json" }) },
    ...(body && { body }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
  });
  const parsed = responseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new Error("方舟返回了无效的任务响应（HTTP " + response.status + "）。");
  const result = parsed.data;
  if (
    suffix.startsWith("/") &&
    result.id === suffix.slice(1) &&
    ["failed", "cancelled", "expired"].includes(result.status ?? "")
  ) {
    const detail = [result.status, result.error?.code, result.error?.message].filter(Boolean).join(" · ");
    throw new VideoTaskEnded(
      "方舟视频任务已结束，" + detail.replaceAll(route.apiKey, "[redacted]").slice(0, 600),
    );
  }
  if (!response.ok || result.error) {
    const detail = [result.error?.code, result.error?.message].filter(Boolean).join(" · ");
    throw new Error(
      "方舟 HTTP " + response.status + " " + detail.replaceAll(route.apiKey, "[redacted]").slice(0, 600),
    );
  }
  return result;
}

export function testSeedanceConnection(
  route: ResolvedMediaCandidate,
  signal: AbortSignal,
  fetchImpl = fetch,
) {
  return withUpstreamProxyFetch(route.proxyUrl, fetchImpl, async (request) => {
    const result = await requestTask(route, request, signal, "?page_size=1");
    if (!result.items) throw new Error("方舟任务列表格式无效。");
  });
}

// POST is intentionally isolated. After a task is accepted all further operations are read-only.
export async function submitVideo(
  route: ResolvedMediaCandidate,
  body: string,
  signal: AbortSignal,
  fetchImpl = fetch,
) {
  try {
    return await withUpstreamProxyFetch(route.proxyUrl, fetchImpl, async (request) => {
      const result = await requestTask(route, request, signal, "", body);
      return taskIdSchema.parse(result.id);
    });
  } catch (error) {
    throw new Error("未取得视频任务 ID。请先核对方舟任务记录，避免重复扣费。" + String(error));
  }
}

export function downloadVideo(
  route: ResolvedMediaCandidate,
  id: string,
  signal: AbortSignal,
  fetchImpl = fetch,
  pollMs = 5000,
) {
  return withUpstreamProxyFetch(route.proxyUrl, fetchImpl, async (request) => {
    const suffix = "/" + taskIdSchema.parse(id);
    while (true) {
      const result = await requestTask(route, request, signal, suffix);
      if (result.id !== id) throw new Error("方舟返回的任务 ID 与请求不匹配。");
      if (result.status === "queued" || result.status === "running") {
        await delay(pollMs, undefined, { signal });
        continue;
      }
      if (result.status !== "succeeded")
        throw new Error("方舟视频任务状态异常：" + (result.status ?? "缺失"));
      const url = result.content?.video_url;
      if (!url) throw new Error("方舟视频任务缺少下载地址。");
      // The signed URL is short-lived. Never persist it or attach the Ark Authorization header.
      const { data } = await fetchImageDisplayUrl(url, signal, request);
      if (inspectDisplayMedia(data).mimeType !== "video/mp4") throw new Error("方舟返回的文件不是 MP4。");
      return data;
    }
  });
}
