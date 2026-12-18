import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  DOUBAO_TTS_3_TEXT_LIMIT,
  defaultReadAloudVoice,
  type GeneratedAudioFile,
  isDoubaoTts3,
  isTtsApiCompat,
  isTtsVoiceCompatible,
  resolveDoubaoTtsEndpoint,
  TTS_REQUEST_TIMEOUT_MS,
  TtsError,
  type TtsToolInput,
  ttsProviderForApi,
} from "../shared/tts";
import type { ResolvedMediaCandidate } from "./media-candidates";
import { withUpstreamProxyFetch } from "./provider-models";
import { ttsCandidateConfig } from "./tts-candidates";
import type { TtsClientConfig } from "./tts-store";

export const MAX_TTS_AUDIO_BYTES = 64 * 1024 * 1024;
const MAX_JSON_BYTES = Math.ceil((MAX_TTS_AUDIO_BYTES * 4) / 3) + 1024 * 1024;
/** Volcengine speech APIs report success with this code instead of 0 inside the stream. */
const DOUBAO_SUCCESS_CODE = 20_000_000;
const DOUBAO_RESOURCE_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const DOUBAO_SPEECH_PATH = "api/v3/tts/unidirectional/sse";

export function normalizeTtsToolInput(input: TtsToolInput): TtsToolInput {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new TtsError("invalid_input", "语音参数必须是对象。");
  const allowed = new Set(["text", "voice", "style", "output_name"]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new TtsError("invalid_input", `不支持的语音参数：${key}`);
  }
  function required(value: unknown, label: string, max: number): string {
    if (typeof value !== "string" || !value.trim() || value.length > max) {
      throw new TtsError("invalid_input", `${label}不能为空且不能超过 ${max} 个字符。`);
    }
    return value.trim();
  }
  const text = required(input.text, "朗读文本", 32000);
  const voice = required(input.voice, "音色", 256);
  const style = required(input.style, "表达风格", 4000);
  if (
    input.output_name !== undefined &&
    (typeof input.output_name !== "string" || !/^[\p{L}\p{N}_-]{1,80}$/u.test(input.output_name))
  ) {
    throw new TtsError("invalid_input", "output_name 只允许 1..80 个字母、数字、下划线或连字符。");
  }
  return {
    text,
    voice,
    style,
    ...(input.output_name !== undefined ? { output_name: input.output_name } : {}),
  };
}

export async function generateSpeechToWorkspace(input: {
  config: TtsClientConfig;
  toolInput: TtsToolInput;
  generationRoot: string;
  threadDirectory: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<GeneratedAudioFile[]> {
  const args = normalizeTtsToolInput(input.toolInput);
  if (!/^thread-[a-f0-9]+$/.test(input.threadDirectory))
    throw new TtsError("invalid_output_path", "语音会话目录无效。");
  const root = await fs.realpath(input.generationRoot);
  const { bytes, mimeType } = await synthesizeSpeech(input);
  function ensureActive(): void {
    if (input.signal?.aborted) throw new TtsError("cancelled", "语音生成已取消。");
  }
  ensureActive();
  const tempSuffix = `.${randomUUID()}.tmp`;
  let tempPath: string | undefined;
  try {
    let realDir = root;
    for (const segment of [".eco", "generated-audio", input.threadDirectory]) {
      const directory = path.join(realDir, segment);
      await fs.mkdir(directory, { recursive: true });
      realDir = await fs.realpath(directory);
      if (!realDir.startsWith(`${root}${path.sep}`))
        throw new TtsError("invalid_output_path", "语音输出目录逃逸了工作目录。");
    }
    const absolutePath = path.join(
      realDir,
      `${args.output_name ?? "speech"}-${randomUUID()}.${mimeType === "audio/wav" ? "wav" : "mp3"}`,
    );
    tempPath = `${absolutePath}${tempSuffix}`;
    await fs.writeFile(tempPath, bytes, { flag: "wx" });
    ensureActive();
    await fs.rename(tempPath, absolutePath);
    return [{ absolutePath, relativePath: path.relative(root, absolutePath), mimeType, bytes: bytes.length }];
  } catch (error) {
    if (tempPath) await fs.rm(tempPath, { force: true });
    if (error instanceof TtsError) throw error;
    throw new TtsError(
      "write_failed",
      `保存语音失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export interface SynthesizedSpeech {
  bytes: Buffer;
  mimeType: string;
}

interface SpeechRequest {
  config: TtsClientConfig;
  toolInput: TtsToolInput;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

/** Invoked only by the provider panel's explicitly confirmed, potentially billable test. */
export async function testTtsCandidate(route: ResolvedMediaCandidate, signal: AbortSignal): Promise<void> {
  const config = ttsCandidateConfig(route);
  const voice = defaultReadAloudVoice(config.provider, config.model, config.apiCompat) || "alloy";
  // Validate the actual audio through the normal decoder; never create artifacts or reader cache entries.
  await synthesizeSpeech({ config, signal, toolInput: { text: "你好。", voice, style: "自然、清晰。" } });
}

export function validateTtsDelivery(config: TtsClientConfig, args: TtsToolInput): void {
  if (
    (config.candidateModelId || config.apiCompat) &&
    (!isTtsApiCompat(config.apiCompat) || ttsProviderForApi(config.apiCompat) !== config.provider)
  ) {
    throw new TtsError("invalid_input", "语音模型与端点协议不匹配，请重新选择。");
  }
  if (!isTtsVoiceCompatible(args.voice, config.apiCompat)) {
    throw new TtsError("invalid_input", "音色与当前语音模型不匹配，请重新选择。");
  }
  if (config.provider === "doubao" && !DOUBAO_RESOURCE_ID_PATTERN.test(config.model)) {
    throw new TtsError("invalid_input", "豆包模型（资源 ID）只能包含字母、数字、点、下划线或连字符。");
  }
  if (
    isDoubaoTts3(config.provider, config.model, config.apiCompat) &&
    args.text.length > DOUBAO_TTS_3_TEXT_LIMIT
  ) {
    throw new TtsError("invalid_input", `豆包 TTS 3.0 单次合成最多支持 ${DOUBAO_TTS_3_TEXT_LIMIT} 个字符。`);
  }
}

export async function synthesizeSpeech(input: SpeechRequest): Promise<SynthesizedSpeech> {
  const args = normalizeTtsToolInput(input.toolInput);
  const { config } = input;
  validateTtsDelivery(config, args);
  try {
    // Keep the proxy dispatcher alive until the final stream frame has been read.
    return await withUpstreamProxyFetch(config.proxyUrl, input.fetchImpl ?? fetch, (request) =>
      requestSpeech(input, args, request),
    );
  } catch (error) {
    if (!(error instanceof TtsError)) {
      throw new TtsError(
        "network_error",
        config.proxyUrl ? "语音合成代理不可用，请检查服务商代理配置。" : "语音生成网络请求失败。",
      );
    }
    // A gateway can echo an auth header or proxy credentials in an error or request ID.
    const redact = (value: string) => {
      const secrets = [config.apiKey, config.proxyUrl];
      if (config.proxyUrl) {
        try {
          const proxy = new URL(config.proxyUrl);
          secrets.push(
            proxy.username,
            proxy.password,
            decodeURIComponent(proxy.username),
            decodeURIComponent(proxy.password),
          );
        } catch {
          return "语音合成代理配置无效。";
        }
      }
      for (const secret of secrets) {
        if (secret) value = value.replaceAll(secret, "[redacted]");
      }
      return value;
    };
    throw new TtsError(
      error.code,
      redact(error.message),
      error.providerStatus,
      error.requestId ? redact(error.requestId) : undefined,
    );
  }
}

async function requestSpeech(
  input: SpeechRequest,
  args: TtsToolInput,
  request: typeof fetch,
): Promise<SynthesizedSpeech> {
  const { config } = input;
  const signal = AbortSignal.any([
    AbortSignal.timeout(TTS_REQUEST_TIMEOUT_MS),
    ...(input.signal ? [input.signal] : []),
  ]);
  function ensureActive(): void {
    if (signal.aborted) {
      const timedOut = !input.signal?.aborted || signal.reason?.name === "TimeoutError";
      throw new TtsError(
        timedOut ? "timeout" : "cancelled",
        timedOut ? "语音生成请求超时。" : "语音生成已取消。",
      );
    }
  }
  ensureActive();
  let bytes: Buffer;
  let mimeType: string;
  const gemini = config.provider === "gemini";
  const doubao = config.provider === "doubao";
  try {
    if (isDoubaoTts3(config.provider, config.model, config.apiCompat)) {
      const result = await synthesizeDoubao3(config, args, request, signal);
      ensureActive();
      return result;
    }
    const response = await request(
      `${config.baseUrl.replace(/\/+$/, "")}/${gemini ? "interactions" : doubao ? DOUBAO_SPEECH_PATH : "audio/speech"}`,
      {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        headers: {
          "Content-Type": "application/json",
          ...(gemini
            ? { "x-goog-api-key": config.apiKey }
            : doubao
              ? {
                  "X-Api-Key": config.apiKey,
                  "X-Api-Resource-Id": config.model,
                  "X-Api-Request-Id": randomUUID(),
                }
              : { Authorization: `Bearer ${config.apiKey}` }),
        },
        body: JSON.stringify(
          gemini
            ? {
                model: config.model,
                input: [
                  {
                    type: "user_input",
                    content: [
                      {
                        type: "text",
                        text: args.text,
                        annotations: [{ type: "speech_metadata", style: args.style }],
                      },
                    ],
                  },
                ],
                response_format: { type: "audio", mime_type: "audio/wav" },
                generation_config: { speech_config: [{ voice: args.voice }] },
                stream: false,
                store: false,
              }
            : doubao
              ? {
                  user: { uid: "eco-desktop" },
                  req_params: {
                    text: args.text,
                    speaker: args.voice,
                    audio_params: { format: "mp3", sample_rate: 24000 },
                    // Doubao takes delivery directions as a natural-language instruction (语音指令).
                    additions: JSON.stringify({
                      context_texts: [args.style],
                      disable_markdown_filter: true,
                      disable_emoji_filter: true,
                    }),
                  },
                }
              : {
                  model: config.model,
                  input: args.text,
                  voice: args.voice,
                  instructions: args.style,
                  response_format: "mp3",
                },
        ),
        signal,
      },
    );
    if (!response.ok) await throwTtsHttpError(response);
    if (doubao) {
      const raw = await readBoundedBody(response, MAX_JSON_BYTES);
      bytes = collectDoubaoAudio(raw, response.headers.get("x-tt-logid") ?? undefined);
      mimeType = "audio/mpeg";
    } else if (gemini) {
      const raw = await readBoundedBody(response, MAX_JSON_BYTES);
      let json: Record<string, unknown>;
      try {
        json = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new TtsError("invalid_response", "Gemini 返回了无效 JSON。");
      }
      if (!isRecord(json) || (json.status !== undefined && json.status !== "completed")) {
        throw new TtsError("invalid_response", "Gemini 未完成语音生成。");
      }
      const blocks: Record<string, unknown>[] = [];
      if (Array.isArray(json.steps)) {
        for (const step of json.steps) {
          if (!isRecord(step) || !Array.isArray(step.content)) continue;
          for (const block of step.content) {
            if (isRecord(block) && block.type === "audio") blocks.push(block);
          }
        }
      }
      if (blocks.length !== 1 || typeof blocks[0]?.data !== "string") {
        throw new TtsError("invalid_response", `Gemini 返回了 ${blocks.length} 个音频块，预期为 1 个。`);
      }
      const block = blocks[0];
      if (block.mime_type !== "audio/wav")
        throw new TtsError("invalid_audio", `Gemini 返回了非 WAV 音频：${String(block.mime_type)}`);
      bytes = decodeAudioBase64(block.data as string);
      mimeType = "audio/wav";
    } else {
      const contentType = response.headers.get("content-type")?.split(";")[0]?.trim();
      if (
        contentType !== "audio/mpeg" &&
        contentType !== "audio/mp3" &&
        contentType !== "application/octet-stream"
      ) {
        throw new TtsError(
          "invalid_audio",
          `兼容接口返回了非 MP3 响应：${contentType ?? "缺少 Content-Type"}`,
        );
      }
      bytes = await readBoundedBody(response, MAX_TTS_AUDIO_BYTES);
      mimeType = "audio/mpeg";
    }
    validateAudio(bytes, mimeType);
  } catch (error) {
    ensureActive();
    if (error instanceof TtsError) throw error;
    throw new TtsError("network_error", `语音生成请求失败：${ttsNetworkErrorMessage(error)}`);
  }
  ensureActive();
  return { bytes, mimeType };
}

async function synthesizeDoubao3(
  config: TtsClientConfig,
  args: TtsToolInput,
  request: typeof fetch,
  signal: AbortSignal,
): Promise<SynthesizedSpeech> {
  // A catalog endpoint is already authorized and final. Never swap official hosts by model name.
  const baseUrl = (
    config.apiCompat ? config.baseUrl : resolveDoubaoTtsEndpoint(config.baseUrl, config.model)
  ).replace(/\/+$/, "");
  const response = await request(
    `${baseUrl}/api/v3/text-to-speech/${encodeURIComponent(args.voice)}/streaming`,
    {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": config.apiKey,
        "X-Request-Id": randomUUID(),
      },
      body: JSON.stringify({
        text: args.text,
        model_id: config.model,
        output_format: { format: "mp3", sample_rate: 24000 },
        voice_settings: { instructions: [args.style] },
      }),
      signal,
    },
  );
  if (!response.ok) await throwTtsHttpError(response, true);
  const bytes = await collectDoubao3Audio(response);
  validateAudio(bytes, "audio/mpeg");
  return { bytes, mimeType: "audio/mpeg" };
}

async function throwTtsHttpError(response: Response, doubao3 = false): Promise<never> {
  const raw = (await readBoundedBody(response, 16 * 1024)).toString("utf8");
  let message = raw;
  const requestId = response.headers.get("x-request-id") ?? response.headers.get("x-tt-logid") ?? undefined;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    /* Preserve the provider's error body. */
  }
  if (isRecord(json)) {
    const details = isRecord(json.error) ? json.error : undefined;
    if (doubao3 && json.event === "error" && details) throw doubao3Error(details, response.status, requestId);
    if (typeof details?.message === "string") message = details.message;
    else if (typeof json.message === "string") {
      message = typeof json.code === "number" ? `${json.code}: ${json.message}` : json.message;
    }
  }
  throw new TtsError(
    ttsHttpErrorCode(response.status),
    message.slice(0, 2000) || `HTTP ${response.status}`,
    response.status,
    requestId,
  );
}

function ttsHttpErrorCode(status: number | undefined): string {
  if (status === 401 || status === 403) return "auth_failed";
  if (status === 429) return "rate_limited";
  return "provider_error";
}

function ttsNetworkErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  // Node's fetch often reports only "fetch failed"; retain the actionable
  // transport code without forwarding request headers or credentials.
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
  return typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? `${message}（${code}）` : message;
}

async function readBoundedBody(response: Response, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of readBoundedChunks(response, limit)) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function* readBoundedChunks(response: Response, limit: number): AsyncGenerator<Uint8Array> {
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new TtsError("response_too_large", "语音响应超过大小限制。");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new TtsError("invalid_response", "供应商返回了空响应。");
  let size = 0;
  let ended = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        ended = true;
        return;
      }
      size += value.byteLength;
      if (size > limit) {
        throw new TtsError("response_too_large", "语音响应超过大小限制。");
      }
      yield value;
    }
  } finally {
    if (!ended) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function* readDoubao3Lines(response: Response): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of readBoundedChunks(response, MAX_JSON_BYTES)) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
    pending = lines.pop() ?? "";
    yield* lines;
  }
  pending += decoder.decode();
  if (pending) yield pending;
}

async function collectDoubao3Audio(response: Response): Promise<Buffer> {
  const requestId = response.headers.get("x-request-id") ?? response.headers.get("x-tt-logid") ?? undefined;
  const chunks: Buffer[] = [];
  for await (const line of readDoubao3Lines(response)) {
    if (!line.trim()) continue;
    let frame: unknown;
    try {
      frame = JSON.parse(line);
    } catch {
      throw new TtsError("invalid_response", "豆包 TTS 3.0 返回了无效 JSONL。", undefined, requestId);
    }
    if (!isRecord(frame) || typeof frame.event !== "string") {
      throw new TtsError("invalid_response", "豆包 TTS 3.0 返回了无效事件。", undefined, requestId);
    }
    if (frame.event === "error") {
      if (isRecord(frame.error)) throw doubao3Error(frame.error, undefined, requestId);
      throw new TtsError("invalid_response", "豆包 TTS 3.0 返回了无效错误事件。", undefined, requestId);
    }
    if (frame.event === "audio") {
      if (typeof frame.audio !== "string") {
        throw new TtsError("invalid_audio", "豆包 TTS 3.0 返回了无效音频事件。", undefined, requestId);
      }
      chunks.push(decodeAudioBase64(frame.audio));
    }
    if (frame.event === "final") {
      if (frame.is_final !== true || frame.reason !== "TTS_STREAM_FINAL_REASON_CLOSED") break;
      if (!chunks.length)
        throw new TtsError("invalid_audio", "豆包 TTS 3.0 未返回音频数据。", undefined, requestId);
      return Buffer.concat(chunks);
    }
  }
  throw new TtsError("invalid_response", "豆包 TTS 3.0 合成响应未正常结束。", undefined, requestId);
}

function doubao3Error(error: Record<string, unknown>, status?: number, headerRequestId?: string): TtsError {
  let code = ttsHttpErrorCode(status);
  switch (error.type) {
    case "authentication_error":
    case "authorization_error":
      code = "auth_failed";
      break;
    case "rate_limit_error":
      code = "rate_limited";
      break;
    case "validation_error":
    case "invalid_request":
    case "not_found":
      code = "invalid_input";
      break;
  }
  const providerCode = typeof error.code === "string" ? `（${error.code}）` : "";
  const message = typeof error.message === "string" ? error.message.slice(0, 1800) : "未知错误";
  const requestId = typeof error.request_id === "string" ? error.request_id : headerRequestId;
  return new TtsError(code, `豆包 TTS 3.0 合成失败${providerCode}：${message}`, status, requestId);
}

/**
 * The legacy Doubao endpoint returns SSE frames: `event: 352` + `data: {"code":0,"data":"<base64>"}`,
 * then a terminal `code: 20000000` frame. Audio arrives split across frames, so every
 * payload is decoded on its own and the raw bytes are concatenated in arrival order.
 */
function collectDoubaoAudio(raw: Buffer, logid?: string): Buffer {
  const text = raw.toString("utf8");
  let payloads = parseSseDataPayloads(text);
  if (!payloads.length) {
    // Some gateways answer a single JSON object instead of an event stream.
    try {
      JSON.parse(text);
      payloads = [text];
    } catch {
      throw new TtsError("invalid_response", "豆包语音合成响应格式无效。");
    }
  }
  const chunks: Buffer[] = [];
  let finished = false;
  for (const payload of payloads) {
    let frame: unknown;
    try {
      frame = JSON.parse(payload);
    } catch {
      throw new TtsError("invalid_response", "豆包返回了无效 JSON。");
    }
    if (!isRecord(frame)) continue;
    const code = typeof frame.code === "number" ? frame.code : 0;
    const message = typeof frame.message === "string" ? frame.message : "";
    if (code !== 0 && code !== DOUBAO_SUCCESS_CODE) {
      const requestId = typeof frame.reqid === "string" ? frame.reqid : undefined;
      throw new TtsError(
        doubaoErrorCode(code, message),
        `豆包语音合成失败（${code}）：${message.slice(0, 1800) || "未知错误"}`,
        undefined,
        logid ?? requestId,
      );
    }
    if (typeof frame.data === "string" && frame.data) chunks.push(decodeAudioBase64(frame.data));
    if (code === DOUBAO_SUCCESS_CODE) finished = true;
  }
  if (!finished) throw new TtsError("invalid_response", "豆包语音合成响应未正常结束。");
  if (!chunks.length) throw new TtsError("invalid_audio", "豆包未返回音频数据。");
  return Buffer.concat(chunks);
}
function parseSseDataPayloads(text: string): string[] {
  const payloads: string[] = [];
  let current: string[] = [];
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (!line.trim()) {
      if (current.length) {
        payloads.push(current.join("\n"));
        current = [];
      }
      continue;
    }
    if (line.startsWith(":")) continue;
    const match = /^data[ \t]*:[ \t]*(.*)$/.exec(line);
    if (match?.[1] !== undefined) current.push(match[1]);
  }
  if (current.length) payloads.push(current.join("\n"));
  return payloads;
}
function doubaoErrorCode(code: number, message: string): string {
  // Volcengine reports every stream failure with HTTP 200, so credential problems must be read
  // from the frame itself: 45000010 is "Invalid X-Api-Key".
  if (
    code === 45000009 ||
    code === 45000010 ||
    code === 45000011 ||
    /api[- ]?key|access[- ]?token|invalid token|token expired|unauthoriz|forbidden|authentication|permission/i.test(
      message,
    )
  )
    return "auth_failed";
  if (/quota exceeded|concurrency/i.test(message)) return "rate_limited";
  // Volcengine also reports wrong speaker / unreadable text as an internal 55000000.
  if (/mismatched with speaker|speaker not found|invalid speaker|no readable text/i.test(message))
    return "invalid_input";
  if (code >= 45_000_000 && code < 46_000_000) return "invalid_input";
  return "provider_error";
}
function decodeAudioBase64(value: string): Buffer {
  if (!value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    throw new TtsError("invalid_audio", "语音 Base64 编码无效。");
  return Buffer.from(value, "base64");
}
function validateAudio(bytes: Buffer, mime: string): void {
  if (bytes.length === 0 || bytes.length > MAX_TTS_AUDIO_BYTES)
    throw new TtsError("invalid_audio", "音频为空或超过 64 MB。");
  if (mime === "audio/wav") {
    if (
      bytes.length < 44 ||
      bytes.toString("ascii", 0, 4) !== "RIFF" ||
      bytes.toString("ascii", 8, 12) !== "WAVE" ||
      bytes.readUInt32LE(4) + 8 !== bytes.length
    )
      throw new TtsError("invalid_audio", "供应商返回了无效 WAV 文件。");
    let blockAlign = 0;
    let dataBytes = 0;
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const type = bytes.toString("ascii", offset, offset + 4);
      const length = bytes.readUInt32LE(offset + 4);
      const start = offset + 8;
      if (start + length > bytes.length) throw new TtsError("invalid_audio", "WAV 数据块不完整。");
      if (type === "fmt ") {
        if (length < 16) throw new TtsError("invalid_audio", "WAV 格式数据块无效。");
        blockAlign = bytes.readUInt16LE(start + 12);
      }
      if (type === "data") dataBytes += length;
      offset = start + length + (length % 2);
    }
    if (offset !== bytes.length || blockAlign === 0 || dataBytes === 0 || dataBytes % blockAlign !== 0) {
      throw new TtsError("invalid_audio", "WAV 缺少有效的格式或音频数据。");
    }
  } else if (
    bytes.length < 4 ||
    !(bytes.toString("ascii", 0, 3) === "ID3" || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0))
  ) {
    throw new TtsError("invalid_audio", "供应商返回的数据不是 MP3。");
  }
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
