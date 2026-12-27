import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  type GeneratedImageFile,
  IMAGE_GENERATION_GIF_MAX_DURATION_MS,
  IMAGE_GENERATION_GIF_MAX_FRAMES,
  IMAGE_GENERATION_GIF_MIN_DURATION_MS,
  IMAGE_GENERATION_GIF_MIN_FRAMES,
  IMAGE_GENERATION_REQUEST_TIMEOUT_MS,
  type ImageGenerationAccount,
  type ImageGenerationCapability,
  ImageGenerationError,
  type ImageGenerationOutputFormat,
  type ImageGenerationProvider,
  type ImageGenerationToolInput,
  imageProviderForProtocol,
  isImageGenerationOutputFormat,
  supportsAnimatedGifOutput,
} from "../shared/image-generation";
import { isValidCustomImageSize, supportsCustomImageDimensions } from "../shared/image-generation-presets";
import { CodexImageBatchError } from "./codex-image-service";
import type { ImageGenerationClientConfig } from "./image-generation-store";
import type { ResolvedMediaCandidate } from "./media-candidates";
import { withUpstreamProxyFetch } from "./provider-models";

/** Login-route generation settings: the chat model drives the request, the image model drives the image tool. */
export interface CodexImageGenerationOptions {
  signal: AbortSignal | undefined;
  route: "codex" | "chatgpt_web";
  chatModel: string;
  /** Empty on the Web route, where the server chooses the image model. */
  imageModel: string;
  onAccountSelected?: (account: ImageGenerationAccount) => void;
}

const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
const MAX_INPUT_IMAGE_BYTES = 50 * 1024 * 1024;
const OPENAI_MAX_INPUT_IMAGES = 16;
const GEMINI_MAX_INPUT_IMAGES = 3;
const OPENAI_SIZES = new Set(["auto", "1024x1024", "1536x1024", "1024x1536"]);
const GEMINI_SIZES = new Set(["1K", "2K", "4K"]);
const GEMINI_ASPECT_RATIOS = new Set([
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
]);

export interface ImagePayload {
  account?: ImageGenerationAccount;
  bytes: Buffer;
  mimeType: string;
}

export interface LoadedInputImage {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
}

type NormalizedToolInput = Required<Pick<ImageGenerationToolInput, "prompt" | "count">> &
  Omit<ImageGenerationToolInput, "prompt" | "count">;

export async function generateImagesToWorkspace(input: {
  config: ImageGenerationClientConfig;
  toolInput: ImageGenerationToolInput;
  generationRoot: string;
  threadDirectory: string;
  workspacePath: string;
  signal?: AbortSignal;
  onAccountSelected?: (account: ImageGenerationAccount) => void;
  persistImage?: (payload: ImagePayload, imageIndex: number, fileName: string) => Promise<GeneratedImageFile>;
  generateCodex?: (
    input: ImageGenerationToolInput,
    images: LoadedInputImage[],
    options: CodexImageGenerationOptions,
  ) => Promise<ImagePayload[]>;
}): Promise<GeneratedImageFile[]> {
  input.signal?.throwIfAborted();
  const args = normalizeToolInput(
    input.toolInput,
    input.config.provider,
    input.config.supportsImageToImage,
    supportsCustomImageDimensions(input.config.model),
    input.config.model,
  );
  const inputImages =
    args.input_images && args.input_images.length > 0
      ? await loadInputImages(args.input_images, input.workspacePath, input.config.provider)
      : [];
  let payloads: ImagePayload[];
  try {
    payloads =
      input.config.provider === "codex" || input.config.provider === "chatgpt_web"
        ? input.generateCodex
          ? await input.generateCodex(args, inputImages, {
              signal: input.signal,
              route: input.config.provider,
              chatModel: input.config.chatModel,
              imageModel: input.config.model,
              ...(input.onAccountSelected ? { onAccountSelected: input.onAccountSelected } : {}),
            })
          : (() => {
              throw new ImageGenerationError("codex_unavailable", "Codex 登录生图服务尚未初始化。");
            })()
        : await generateApiImages(input.config, args, inputImages, input.signal);
  } catch (error) {
    if (error instanceof CodexImageBatchError) {
      const partial = await writeImages(error.payloads, {
        ...(input.persistImage ? { persistImage: input.persistImage } : {}),
        generationRoot: input.generationRoot,
        threadDirectory: input.threadDirectory,
        ...(args.output_name ? { outputName: args.output_name } : {}),
      });
      throw new ImageGenerationError(
        error.code,
        error.message,
        error.providerStatus,
        error.requestId,
        partial,
      );
    }
    throw error;
  }
  if (payloads.length === 0) {
    throw new ImageGenerationError("empty_response", "供应商未返回任何图片。");
  }
  return writeImages(payloads, {
    ...(input.persistImage ? { persistImage: input.persistImage } : {}),
    generationRoot: input.generationRoot,
    threadDirectory: input.threadDirectory,
    ...(args.output_name ? { outputName: args.output_name } : {}),
  });
}

export function normalizeImageGenerationToolInput(
  input: ImageGenerationToolInput,
  providerOrConfig: ImageGenerationClientConfig | ImageGenerationClientConfig["provider"],
): ImageGenerationToolInput {
  if (typeof providerOrConfig === "string") {
    return normalizeToolInput(input, providerOrConfig, true, false, "");
  }
  return normalizeToolInput(
    input,
    providerOrConfig.provider,
    providerOrConfig.supportsImageToImage,
    supportsCustomImageDimensions(providerOrConfig.model),
    providerOrConfig.model,
  );
}

function normalizeToolInput(
  input: ImageGenerationToolInput,
  provider: ImageGenerationProvider,
  supportsImageToImage: boolean,
  customDimensions = false,
  model = "",
): NormalizedToolInput {
  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  if (!prompt) throw new ImageGenerationError("invalid_prompt", "prompt 不能为空。");
  if (prompt.length > 32_000) {
    throw new ImageGenerationError("invalid_prompt", "prompt 不能超过 32000 个字符。");
  }
  const count = input.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    throw new ImageGenerationError("unsupported_parameter", "count 必须是 1 到 4 的整数。");
  }
  const size = input.size?.trim();
  const aspectRatio = input.aspect_ratio?.trim();
  const inputImages = normalizeInputImagePaths(input.input_images);
  const rawOutputFormat = typeof input.output_format === "string" ? input.output_format.trim().toLowerCase() : undefined;
  let outputFormat: ImageGenerationOutputFormat | undefined;
  if (rawOutputFormat !== undefined && rawOutputFormat !== "") {
    if (!isImageGenerationOutputFormat(rawOutputFormat)) {
      throw new ImageGenerationError(
        "unsupported_parameter",
        `不支持的输出格式：${input.output_format}。仅支持 png、jpeg、webp 或 gif。`,
      );
    }
    outputFormat = rawOutputFormat;
  }
  const frameCount = input.frame_count;
  const frameDurationMs = input.frame_duration_ms;
  if (frameCount !== undefined && outputFormat !== "gif") {
    throw new ImageGenerationError("unsupported_parameter", "frame_count 仅在 output_format='gif' 时可用。");
  }
  if (frameDurationMs !== undefined && outputFormat !== "gif") {
    throw new ImageGenerationError(
      "unsupported_parameter",
      "frame_duration_ms 仅在 output_format='gif' 时可用。",
    );
  }
  if (
    frameCount !== undefined &&
    (!Number.isInteger(frameCount) ||
      frameCount < IMAGE_GENERATION_GIF_MIN_FRAMES ||
      frameCount > IMAGE_GENERATION_GIF_MAX_FRAMES)
  ) {
    throw new ImageGenerationError(
      "unsupported_parameter",
      `frame_count 必须是 ${IMAGE_GENERATION_GIF_MIN_FRAMES} 到 ${IMAGE_GENERATION_GIF_MAX_FRAMES} 的整数。`,
    );
  }
  if (
    frameDurationMs !== undefined &&
    (!Number.isInteger(frameDurationMs) ||
      frameDurationMs < IMAGE_GENERATION_GIF_MIN_DURATION_MS ||
      frameDurationMs > IMAGE_GENERATION_GIF_MAX_DURATION_MS)
  ) {
    throw new ImageGenerationError(
      "unsupported_parameter",
      `frame_duration_ms 必须是 ${IMAGE_GENERATION_GIF_MIN_DURATION_MS} 到 ${IMAGE_GENERATION_GIF_MAX_DURATION_MS} 之间的整数（毫秒）。`,
    );
  }
  if (inputImages.length > 0 && !supportsImageToImage) {
    throw new ImageGenerationError(
      "unsupported_parameter",
      "当前创意绘画 Profile 未开启图片编辑，不能传入 input_images。",
    );
  }
  if (outputFormat === "gif") {
    if (inputImages.length > 0) {
      throw new ImageGenerationError(
        "unsupported_parameter",
        "GIF 动图仅支持文生图，不能与参考图编辑（input_images）同时使用。",
      );
    }
    if (!supportsAnimatedGifOutput(provider, model)) {
      throw new ImageGenerationError(
        "unsupported_parameter",
        provider === "openai" || provider === "codex"
          ? "当前模型不支持 GIF 动图输出，请切换到 GPT-Image-2.6 系列模型。"
          : "当前渠道不支持 GIF 动图输出。",
      );
    }
  }
  if (provider === "gemini") {
    if (count !== 1) {
      throw new ImageGenerationError("unsupported_parameter", "Gemini 渠道首版只支持 count=1。");
    }
    if (size && !GEMINI_SIZES.has(size.toUpperCase())) {
      throw new ImageGenerationError("unsupported_parameter", "Gemini size 仅支持 1K、2K 或 4K。");
    }
    if (aspectRatio && !GEMINI_ASPECT_RATIOS.has(aspectRatio)) {
      throw new ImageGenerationError(
        "unsupported_parameter",
        `Gemini aspect_ratio 不受支持：${aspectRatio}。`,
      );
    }
    if (input.quality !== undefined) {
      throw new ImageGenerationError("unsupported_parameter", "Gemini 渠道不支持 quality 参数。");
    }
    if (outputFormat !== undefined) {
      throw new ImageGenerationError("unsupported_parameter", "Gemini 渠道不支持指定 output_format 参数。");
    }
  } else {
    if (
      size &&
      (provider === "openai" || provider === "codex") &&
      !OPENAI_SIZES.has(size) &&
      !(customDimensions && isValidCustomImageSize(size))
    ) {
      throw new ImageGenerationError(
        "unsupported_parameter",
        customDimensions
          ? "图片尺寸须为 16 的倍数，最长边不超过 3840，长宽比不超过 3:1，总像素在 655360 到 8294400 之间。"
          : "当前模型 size 仅支持 auto、1024x1024、1536x1024 或 1024x1536。",
      );
    }
    if (aspectRatio) {
      throw new ImageGenerationError("unsupported_parameter", "OpenAI-style 渠道不支持 aspect_ratio 参数。");
    }
  }
  const outputName = input.output_name?.trim();
  if (outputName && (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(outputName) || outputName.includes(".."))) {
    throw new ImageGenerationError(
      "invalid_output_name",
      "output_name 只能包含字母、数字、点、下划线和连字符，且不能包含路径片段。",
    );
  }
  return {
    prompt,
    count,
    ...(size ? { size: provider === "gemini" ? size.toUpperCase() : size } : {}),
    ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
    ...(input.quality ? { quality: input.quality } : {}),
    ...(outputFormat ? { output_format: outputFormat } : {}),
    ...(frameCount !== undefined ? { frame_count: frameCount } : {}),
    ...(frameDurationMs !== undefined ? { frame_duration_ms: frameDurationMs } : {}),
    ...(outputName ? { output_name: outputName } : {}),
    ...(inputImages.length > 0 ? { input_images: inputImages } : {}),
  };
}

function normalizeInputImagePaths(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new ImageGenerationError("unsupported_parameter", "input_images 必须是字符串路径数组。");
  }
  const paths: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !entry.trim()) {
      throw new ImageGenerationError("unsupported_parameter", "input_images 只能包含非空字符串路径。");
    }
    paths.push(entry.trim());
  }
  return paths;
}

async function loadInputImages(
  imagePaths: string[],
  workspacePath: string,
  provider: ImageGenerationProvider,
): Promise<LoadedInputImage[]> {
  const maxCount = provider === "gemini" ? GEMINI_MAX_INPUT_IMAGES : OPENAI_MAX_INPUT_IMAGES;
  if (imagePaths.length > maxCount) {
    throw new ImageGenerationError(
      "unsupported_parameter",
      provider === "gemini"
        ? `Gemini 图片编辑最多支持 ${GEMINI_MAX_INPUT_IMAGES} 张参考图。`
        : `OpenAI-style 图片编辑最多支持 ${OPENAI_MAX_INPUT_IMAGES} 张参考图。`,
    );
  }
  const workspaceRoot = path.resolve(workspacePath);
  const loaded: LoadedInputImage[] = [];
  for (const rawPath of imagePaths) {
    const absolutePath = path.isAbsolute(rawPath)
      ? path.resolve(rawPath)
      : path.resolve(workspaceRoot, rawPath);
    let fileStat;
    try {
      fileStat = await fs.stat(absolutePath);
    } catch {
      throw new ImageGenerationError("invalid_input_path", `参考图不存在：${rawPath}`);
    }
    if (!fileStat.isFile()) {
      throw new ImageGenerationError("invalid_input_path", `参考图不是普通文件：${rawPath}`);
    }
    if (fileStat.size > MAX_INPUT_IMAGE_BYTES) {
      throw new ImageGenerationError("image_too_large", `参考图超过 50 MB 限制：${rawPath}`);
    }
    const bytes = await fs.readFile(absolutePath);
    if (bytes.length > MAX_INPUT_IMAGE_BYTES) {
      throw new ImageGenerationError("image_too_large", `参考图超过 50 MB 限制：${rawPath}`);
    }
    const mimeType = detectImageMime(bytes);
    if (mimeType !== "image/png" && mimeType !== "image/jpeg" && mimeType !== "image/webp") {
      throw new ImageGenerationError("invalid_image", `参考图必须是 PNG、JPEG 或 WebP：${rawPath}`);
    }
    loaded.push({
      bytes,
      mimeType,
      fileName: path.basename(absolutePath),
    });
  }
  return loaded;
}

type ImageRequest = (url: string, init: RequestInit) => Promise<Response>;

/** One proxy, cancellation signal and deadline cover both generation and image downloads. */
async function generateApiImages(
  config: ImageGenerationClientConfig,
  args: NormalizedToolInput,
  inputImages: LoadedInputImage[],
  signal?: AbortSignal,
): Promise<ImagePayload[]> {
  const timeout = AbortSignal.timeout(IMAGE_GENERATION_REQUEST_TIMEOUT_MS);
  const cancellation = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    cancellation.throwIfAborted();
    return await withUpstreamProxyFetch(config.proxyUrl, fetch, async (fetcher) => {
      const request: ImageRequest = (url, init) => {
        cancellation.throwIfAborted();
        return fetcher(url, { ...init, redirect: "error", signal: cancellation });
      };
      const result =
        config.provider === "gemini"
          ? await generateGemini(config, args, inputImages, request)
          : await generateOpenAi(config, args, inputImages, request);
      cancellation.throwIfAborted();
      return result;
    });
  } catch (error) {
    if (cancellation.aborted) throw new ImageGenerationError("timeout", "创意绘画请求超时或已取消。");
    if (error instanceof ImageGenerationError) {
      // Providers sometimes echo authorization headers or keys in error messages and request IDs.
      const redact = (text: string) => (config.apiKey ? text.replaceAll(config.apiKey, "[redacted]") : text);
      throw new ImageGenerationError(
        error.code,
        redact(error.message).slice(0, 2000),
        error.providerStatus,
        error.requestId ? redact(error.requestId).slice(0, 200) : undefined,
      );
    }
    throw new ImageGenerationError(
      "network_error",
      config.proxyUrl
        ? "创意绘画代理请求失败，请检查服务商和代理配置。"
        : "创意绘画网络请求失败，请检查服务商地址与网络。",
    );
  }
}

/** Invoked only by the explicitly confirmed, potentially billable candidate test. No files or history. */
export async function testImageCandidate(
  route: ResolvedMediaCandidate,
  signal: AbortSignal,
  capability: ImageGenerationCapability = route.capabilities.includes("image_generation")
    ? "image_generation"
    : "image_edit",
): Promise<void> {
  if (!route.capabilities.includes(capability) || !route.apiKey?.trim())
    throw new ImageGenerationError("invalid_config", "请检查所选模型的绘画能力和服务商凭据。");
  const config: ImageGenerationClientConfig = {
    profileId: route.candidateModelId,
    profileName: route.providerName,
    provider: imageProviderForProtocol(route.apiCompat),
    endpoint: route.endpoint.replace(/\/+$/, ""),
    model: route.modelId,
    chatModel: "",
    supportsImageToImage: route.capabilities.includes("image_edit"),
    apiKey: route.apiKey,
    ...(route.proxyUrl ? { proxyUrl: route.proxyUrl } : {}),
  };
  const images =
    capability === "image_edit"
      ? [
          {
            bytes: Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
              "base64",
            ),
            mimeType: "image/png",
            fileName: "test.png",
          },
        ]
      : [];
  await generateApiImages(config, { prompt: "Draw a small blue circle on white.", count: 1 }, images, signal);
}

async function generateOpenAi(
  config: ImageGenerationClientConfig,
  args: NormalizedToolInput,
  inputImages: LoadedInputImage[],
  request: ImageRequest,
): Promise<ImagePayload[]> {
  const base = config.endpoint.replace(/\/images\/(?:generations|edits)\/?$/i, "");
  if (inputImages.length > 0) {
    const endpoint = `${base}/images/edits`;
    const form = new FormData();
    form.append("model", config.model);
    form.append("prompt", args.prompt);
    form.append("n", String(args.count));
    if (args.size) form.append("size", args.size);
    if (args.quality) form.append("quality", args.quality);
    if (args.output_format) form.append("output_format", args.output_format);
    for (const image of inputImages) {
      form.append(
        "image[]",
        new Blob([new Uint8Array(image.bytes)], { type: image.mimeType }),
        image.fileName,
      );
    }
    const response = await request(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: form,
    });
    return readOpenAiImagePayloads(response, args.count, request, args.output_format);
  }

  const endpoint = `${base}/images/generations`;
  const body = {
    model: config.model,
    prompt: args.prompt,
    n: args.count,
    ...(args.size ? { size: args.size } : {}),
    ...(args.quality ? { quality: args.quality } : {}),
    ...(args.output_format ? { output_format: args.output_format } : {}),
    ...(args.frame_count !== undefined ? { frame_count: args.frame_count } : {}),
    ...(args.frame_duration_ms !== undefined ? { frame_duration_ms: args.frame_duration_ms } : {}),
  };
  const response = await request(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return readOpenAiImagePayloads(response, args.count, request, args.output_format);
}

async function readOpenAiImagePayloads(
  response: Response,
  expectedCount: number,
  request: ImageRequest,
  expectedFormat?: ImageGenerationOutputFormat,
): Promise<ImagePayload[]> {
  const json = await readProviderJson(response);
  if (!response.ok) throw providerHttpError(response, json);
  const data = Array.isArray(json.data) ? json.data : undefined;
  if (!data) throw new ImageGenerationError("invalid_response", "OpenAI-style 响应缺少 data 数组。");
  const images: ImagePayload[] = [];
  for (const entry of data) {
    if (!isRecord(entry)) continue;
    if (typeof entry.b64_json === "string" && entry.b64_json) {
      images.push(validateImagePayload(Buffer.from(entry.b64_json, "base64"), undefined, expectedFormat));
      continue;
    }
    if (typeof entry.url === "string" && entry.url) {
      images.push(await fetchProviderImage(entry.url, request, expectedFormat));
    }
  }
  if (images.length !== expectedCount) {
    throw new ImageGenerationError(
      "partial_response",
      `供应商请求 ${expectedCount} 张图片，但只返回 ${images.length} 张。`,
    );
  }
  return images;
}

async function generateGemini(
  config: ImageGenerationClientConfig,
  args: NormalizedToolInput,
  inputImages: LoadedInputImage[],
  request: ImageRequest,
): Promise<ImagePayload[]> {
  const base = config.endpoint.replace(/\/models(?:\/[^/]+:generateContent)?\/?$/i, "");
  const endpoint = `${base}/models/${encodeURIComponent(config.model)}:generateContent`;
  const imageConfig = {
    ...(args.size ? { imageSize: args.size } : {}),
    ...(args.aspect_ratio ? { aspectRatio: args.aspect_ratio } : {}),
  };
  const parts: Array<Record<string, unknown>> = [
    ...inputImages.map((image) => ({
      inlineData: {
        mimeType: image.mimeType,
        data: image.bytes.toString("base64"),
      },
    })),
    { text: args.prompt },
  ];
  const response = await request(endpoint, {
    method: "POST",
    headers: {
      "x-goog-api-key": config.apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        ...(Object.keys(imageConfig).length > 0 ? { imageConfig } : {}),
      },
    }),
  });
  const json = await readProviderJson(response);
  if (!response.ok) throw providerHttpError(response, json);
  const images: ImagePayload[] = [];
  const candidates = Array.isArray(json.candidates) ? json.candidates : [];
  for (const candidate of candidates) {
    if (!isRecord(candidate) || !isRecord(candidate.content) || !Array.isArray(candidate.content.parts))
      continue;
    for (const part of candidate.content.parts) {
      if (!isRecord(part)) continue;
      const inline = isRecord(part.inlineData)
        ? part.inlineData
        : isRecord(part.inline_data)
          ? part.inline_data
          : undefined;
      if (!inline || typeof inline.data !== "string") continue;
      images.push(
        validateImagePayload(
          Buffer.from(inline.data, "base64"),
          typeof inline.mimeType === "string"
            ? inline.mimeType
            : typeof inline.mime_type === "string"
              ? inline.mime_type
              : undefined,
        ),
      );
    }
  }
  if (images.length !== 1) {
    throw new ImageGenerationError(
      "invalid_response",
      `Gemini 返回了 ${images.length} 张图片，预期为 1 张。`,
    );
  }
  return images;
}

async function readProviderJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  try {
    const value = JSON.parse(text) as unknown;
    if (isRecord(value)) return value;
  } catch {
    // Raw gateway errors can include credentials and request data.
  }
  if (!response.ok) {
    return { error: { message: `HTTP ${response.status}` } };
  }
  throw new ImageGenerationError("invalid_response", "供应商返回了非 JSON 响应。");
}

function providerHttpError(response: Response, json: Record<string, unknown>): ImageGenerationError {
  const error = isRecord(json.error) ? json.error : undefined;
  const message =
    (typeof error?.message === "string" && error.message.trim()) ||
    (typeof json.message === "string" && json.message.trim()) ||
    `HTTP ${response.status}`;
  const code =
    response.status === 401 || response.status === 403
      ? "auth_failed"
      : response.status === 429
        ? "rate_limited"
        : "provider_error";
  const requestId = response.headers.get("x-request-id") ?? response.headers.get("request-id") ?? undefined;
  return new ImageGenerationError(code, message, response.status, requestId);
}

async function fetchProviderImage(
  url: string,
  request: ImageRequest,
  expectedFormat?: ImageGenerationOutputFormat,
): Promise<ImagePayload> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ImageGenerationError("invalid_response", "供应商返回了无效图片 URL。");
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) {
    throw new ImageGenerationError("unsafe_image_url", "供应商图片 URL 必须是 HTTP 或 HTTPS 地址。");
  }
  const response = await request(parsed.toString(), { method: "GET" });
  if (!response.ok) {
    throw new ImageGenerationError("image_download_failed", `下载供应商图片失败：HTTP ${response.status}`);
  }
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_IMAGE_BYTES) {
    throw new ImageGenerationError("image_too_large", "供应商图片超过 64 MB 限制。");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return validateImagePayload(bytes, response.headers.get("content-type") ?? undefined, expectedFormat);
}

function validateImagePayload(
  bytes: Buffer,
  declaredMime?: string,
  expectedFormat?: ImageGenerationOutputFormat,
): ImagePayload {
  if (bytes.length === 0) throw new ImageGenerationError("invalid_response", "供应商返回了空图片。");
  if (bytes.length > MAX_IMAGE_BYTES)
    throw new ImageGenerationError("image_too_large", "供应商图片超过 64 MB 限制。");
  const detected = detectImageMime(bytes);
  if (!detected)
    throw new ImageGenerationError("invalid_image", "供应商返回的数据不是受支持的 PNG、JPEG、WebP 或 GIF 图片。");
  if (expectedFormat === "gif" && detected !== "image/gif") {
    throw new ImageGenerationError("invalid_image", "请求生成 GIF 动图，但供应商未返回有效的 GIF 文件。");
  }
  if (
    declaredMime &&
    declaredMime.split(";")[0]?.trim() &&
    !declaredMime.toLowerCase().includes(detected.split("/")[1]!)
  ) {
    throw new ImageGenerationError("invalid_image", "供应商图片 MIME 与文件内容不一致。");
  }
  return { bytes, mimeType: detected };
}

async function writeImages(
  payloads: ImagePayload[],
  input: {
    generationRoot: string;
    threadDirectory: string;
    outputName?: string;
    persistImage?: (
      payload: ImagePayload,
      imageIndex: number,
      fileName: string,
    ) => Promise<GeneratedImageFile>;
  },
): Promise<GeneratedImageFile[]> {
  const outputDir = path.resolve(input.generationRoot, ".eco", "generated-images", input.threadDirectory);
  const allowedRoot = path.resolve(input.generationRoot, ".eco", "generated-images");
  if (outputDir !== allowedRoot && !outputDir.startsWith(`${allowedRoot}${path.sep}`)) {
    throw new ImageGenerationError("invalid_output_path", "图片输出路径逃逸了工作目录。");
  }
  if (!input.persistImage) await fs.mkdir(outputDir, { recursive: true });
  const written: GeneratedImageFile[] = [];
  try {
    for (const [index, payload] of payloads.entries()) {
      const ext =
        payload.mimeType === "image/png"
          ? "png"
          : payload.mimeType === "image/jpeg"
            ? "jpg"
            : payload.mimeType === "image/gif"
              ? "gif"
              : "webp";
      const prefix = input.outputName ?? `image-${Date.now()}`;
      const name = `${prefix}-${index + 1}-${randomUUID().slice(0, 8)}.${ext}`;
      if (input.persistImage) {
        written.push(await input.persistImage(payload, index, name));
        continue;
      }
      const absolutePath = path.join(outputDir, name);
      const tempPath = `${absolutePath}.${process.pid}.tmp`;
      await fs.writeFile(tempPath, payload.bytes, { flag: "wx" });
      await fs.rename(tempPath, absolutePath);
      written.push({
        ...(payload.account ? { account: payload.account } : {}),
        absolutePath,
        relativePath: path.relative(input.generationRoot, absolutePath),
        mimeType: payload.mimeType,
        bytes: payload.bytes.length,
      });
    }
    return written;
  } catch (error) {
    throw new ImageGenerationError(
      error instanceof ImageGenerationError ? error.code : "write_failed",
      `保存图片失败：${error instanceof Error ? error.message : String(error)}`,
      error instanceof ImageGenerationError ? error.providerStatus : undefined,
      error instanceof ImageGenerationError ? error.requestId : undefined,
      [...written, ...(error instanceof ImageGenerationError ? error.partialImages : [])],
    );
  }
}

function detectImageMime(bytes: Buffer): string | undefined {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6) {
    const gifHeader = bytes.subarray(0, 6).toString("ascii");
    if (gifHeader === "GIF87a" || gifHeader === "GIF89a") return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
