import { createHash } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import {
  GEMINI_VIDEO_RATIOS,
  GEMINI_VIDEO_RESOLUTIONS,
  VIDEO_IMAGE_MODES,
  VIDEO_LIMITS,
  VIDEO_MAX_ENCODED_IMAGE_BYTES,
  VIDEO_RATIOS,
  VIDEO_RESOLUTIONS,
  type VideoApiCompat,
} from "../shared/video-generation";
import { readImageViewFile } from "./image-view-reader";

export class VideoTaskEnded extends Error {}
export const taskIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);

const { ark_seedance: ark, gemini_interactions_video: omni } = VIDEO_LIMITS;
const imagePaths = z.array(z.string().trim().min(1));
const localPaths = "Local PNG, JPEG or WebP paths, absolute or relative to the working directory";
const seedanceSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(4000),
  duration: z.number().int().min(ark.minSeconds).max(ark.maxSeconds).default(5).describe("Length in seconds"),
  resolution: z.enum(VIDEO_RESOLUTIONS).default("720p"),
  ratio: z.enum(VIDEO_RATIOS).default("adaptive"),
  generate_audio: z.boolean().default(true),
  input_images: imagePaths.max(ark.references).default([]).describe(localPaths),
  image_mode: z
    .enum(VIDEO_IMAGE_MODES)
    .default("reference")
    .describe("reference for 0–10 images, frames for first and optional last frame with adaptive ratio only"),
});
const geminiSchema = seedanceSchema.extend({
  duration: z
    .number()
    .int()
    .min(omni.minSeconds)
    .max(omni.maxSeconds)
    .default(5)
    .describe("Seconds, maximum 10 with first and last frames"),
  resolution: z.enum(GEMINI_VIDEO_RESOLUTIONS).default("720p"),
  ratio: z.enum(GEMINI_VIDEO_RATIOS).default("16:9"),
  generate_audio: z
    .literal(true)
    .default(true)
    .describe("Omni generates native audio. Describe the sound in the prompt."),
  input_images: imagePaths.max(omni.references).default([]).describe(localPaths),
  image_mode: z
    .enum(VIDEO_IMAGE_MODES)
    .default("reference")
    .describe("reference for 0–6 images, frames for first and optional last frame in order"),
});
const web = VIDEO_LIMITS.gemini_web;
const geminiWebSchema = geminiSchema.extend({
  duration: z
    .number()
    .int()
    .min(web.minSeconds)
    .max(web.maxSeconds)
    .default(5)
    .describe("Requested seconds in the video prompt"),
  resolution: z
    .literal("720p")
    .default("720p")
    .describe("Requested in the prompt. Actual output is controlled by Gemini Web."),
  image_mode: z.literal("reference").default("reference"),
  input_images: imagePaths.max(web.references).default([]).describe(localPaths),
});
export const videoSchemas = {
  gemini_web: geminiWebSchema,
  ark_seedance: seedanceSchema,
  gemini_interactions_video: geminiSchema,
};
export type NormalizedVideo = z.output<typeof seedanceSchema | typeof geminiSchema>;

export function normalizeVideo(raw: unknown, root: string, protocol: VideoApiCompat): NormalizedVideo {
  const input = videoSchemas[protocol].parse(raw);
  if (protocol === "gemini_web") {
    input.prompt = `Generate one ${input.duration}-second video with audio, ${input.ratio}, ${input.resolution}.\n${input.prompt}`;
  }
  if (input.image_mode === "frames") {
    const count = input.input_images.length;
    if (count < 1 || count > 2) throw new Error("首尾帧模式需要 1–2 张图片。");
    if (protocol === "ark_seedance" && input.ratio !== "adaptive")
      throw new Error("Seedance 首尾帧模式的宽高比必须为 adaptive。");
    if (protocol === "gemini_interactions_video" && count === 2 && input.duration > omni.maxFrameSeconds)
      throw new Error("Gemini 首尾帧过渡最长为 10 秒。");
    // Omni assigns frame roles through the prompt. Show the exact submitted prompt at approval.
    if (protocol === "gemini_interactions_video") {
      const instruction =
        count === 2
          ? "Use the first image as the first frame and the second image as the last frame."
          : "Use the image as the first frame.";
      input.prompt = `${input.prompt}\n${instruction}`;
    }
  }
  input.input_images = input.input_images.map((file) => path.resolve(root, file));
  return input;
}

export async function videoImages(files: string[], signal: AbortSignal, hashes?: string[]) {
  const images = [];
  let encodedBytes = 0;
  for (const file of files) {
    signal.throwIfAborted();
    const image = await readImageViewFile(file);
    if (!["image/png", "image/jpeg", "image/webp"].includes(image.mimeType))
      throw new Error("视频参考图仅支持 PNG、JPEG 或 WebP。");
    // Other clients can resolve an agent approval while desktop previews are loading.
    // Direct reviews always supply one validated digest per image.
    const expected = hashes?.[images.length];
    if (expected !== undefined && createHash("sha256").update(image.dataBase64).digest("hex") !== expected)
      throw new Error("参考图内容已更改，请重新添加并核对：" + image.fileName);
    encodedBytes += image.dataBase64.length;
    if (encodedBytes > VIDEO_MAX_ENCODED_IMAGE_BYTES)
      throw new Error("参考图编码后超过 63 MiB，请压缩图片。");
    images.push(image);
  }
  return images;
}
