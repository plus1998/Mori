import { randomUUID } from "node:crypto";
import { Agent as HttpAgent, type IncomingMessage } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import { createUpstreamFetchController } from "@eco/gateway";
import { SocksProxyAgent } from "socks-proxy-agent";
import WebSocket from "ws";
import { asrProtocol, type DoubaoAsrTransport, isAsrApiMode, resolveDoubaoAsrTransport } from "../shared/asr";
import { encodePcm16Wav } from "../shared/asr-wav";
import type { ResolvedMediaCandidate } from "./media-candidates";
import { asrDataUrlByteLength, MAX_ASR_DATA_URL_BYTES } from "../shared/asr-limits";
import {
  type AsrApiMode,
  type AsrClientConfig,
  asrCandidateConfig,
  normalizeAsrEndpoint,
  normalizeAsrProxyUrl,
} from "./asr-settings-store";

export interface AsrTranscribeRequest {
  audioWavBase64: string;
  mimeType?: string;
  filename?: string;
}

export interface AsrTranscribeResult {
  text: string;
}

export type DoubaoRealtimeAudioFormat = "pcm" | "wav" | "mp3" | "ogg";
export type DoubaoFileAudioFormat = "wav" | "mp3" | "ogg" | "m4a" | "aac" | "amr" | "spx";

export interface DoubaoTranscriptItem {
  id: string;
  linked: boolean;
  previous: string | null;
  partial: string;
  transcript: string;
  completed: boolean;
}

export interface TranscribeAsrOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Override async polling delay (ms) for Doubao standard/idle file ASR (primarily for tests). */
  pollIntervalMs?: number;
}

export const DEFAULT_ASR_TIMEOUT_MS = 4 * 60 * 1000;

const DOUBAO_REALTIME_PATH = "/api/v3/speech-to-text/realtime";
const DOUBAO_FILE_FLASH_PATH = "/api/v3/auc/bigmodel/recognize/flash";
const DOUBAO_FILE_SUBMIT_PATH = "/api/v3/auc/bigmodel/submit";
const DOUBAO_FILE_QUERY_PATH = "/api/v3/auc/bigmodel/query";
const DOUBAO_FILE_IDLE_SUBMIT_PATH = "/api/v3/auc/bigmodel/idle/submit";
const DOUBAO_FILE_IDLE_QUERY_PATH = "/api/v3/auc/bigmodel/idle/query";
const DOUBAO_REALTIME_SUPPORTED_RATES = new Set([8000, 16000, 22050, 24000, 32000, 44100, 48000]);
const DOUBAO_STATUS_SUCCESS = "20000000";
const DOUBAO_STATUS_PROCESSING = "20000001";
const DOUBAO_STATUS_QUEUED = "20000002";
const DOUBAO_STATUS_SILENT = "20000003";
const DOUBAO_STATUS_EMPTY_AUDIO = "45000002";
const DOUBAO_FILE_POLL_DELAYS_MS = [500, 800, 1200, 1500] as const;

export function asrRequestPath(apiMode: AsrApiMode, model?: string): string {
  if (apiMode === "audio_transcriptions") return "/audio/transcriptions";
  if (apiMode === "doubao") {
    const transport = resolveDoubaoAsrTransport(model ?? "seed-asr-realtime-2.0");
    if (transport === "realtime") return DOUBAO_REALTIME_PATH;
    if (transport === "file_flash") return DOUBAO_FILE_FLASH_PATH;
    if (transport === "file_idle") return DOUBAO_FILE_IDLE_SUBMIT_PATH;
    return DOUBAO_FILE_SUBMIT_PATH;
  }
  return "/chat/completions";
}

export function resolveDoubaoRealtimeWsUrl(endpoint: string, resolvedRoot = false): string {
  const base = resolvedRoot ? endpoint : normalizeAsrEndpoint(endpoint, "doubao");
  const wsBase = base.startsWith("https://")
    ? `wss://${base.slice("https://".length)}`
    : base.startsWith("http://")
      ? `ws://${base.slice("http://".length)}`
      : base;
  return `${wsBase}${DOUBAO_REALTIME_PATH}`;
}

export function buildAsrRequestBody(
  config: AsrClientConfig,
  audioWavBase64: string,
  mimeType = "audio/wav",
): Record<string, unknown> {
  return {
    model: config.model,
    messages: [
      // Qwen ASR OpenAI-compatible API requires system content as [{ text }], not a plain string.
      ...(config.systemPrompt ? [{ role: "system", content: [{ text: config.systemPrompt }] }] : []),
      {
        role: "user",
        content: [
          {
            type: "input_audio",
            input_audio: { data: `data:${mimeType};base64,${audioWavBase64}` },
          },
        ],
      },
    ],
    stream: false,
    asr_options: { enable_itn: false },
  };
}

export function buildAsrTranscriptionsFormData(
  config: AsrClientConfig,
  audioWavBase64: string,
  mimeType = "audio/wav",
  filename = "audio.wav",
): FormData {
  const bytes = Uint8Array.from(Buffer.from(audioWavBase64, "base64"));
  const form = new FormData();
  // File keeps filename/content-type on Electron/Node multipart more reliably than bare Blob.
  const file = new File([bytes], filename, { type: mimeType });
  form.append("file", file);
  form.append("model", config.model);
  if (config.systemPrompt) {
    form.append("prompt", config.systemPrompt);
  }
  return form;
}

function nextDoubaoEventId(): string {
  return `evt_${randomUUID().replaceAll("-", "")}`;
}

export function buildDoubaoRealtimeSessionCreate(
  config: AsrClientConfig,
  format: { type: DoubaoRealtimeAudioFormat; rate: number },
): Record<string, unknown> {
  return {
    type: "session.create",
    event_id: nextDoubaoEventId(),
    session: {
      type: "transcription",
      audio: {
        input: {
          format,
          transcription: {
            model: config.model,
            delay: "high",
          },
          turn_detection: {
            type: "server_vad",
            silence_duration_ms: 800,
          },
        },
      },
    },
    extension: {
      request: {
        enable_itn: true,
        enable_punc: true,
        ...(config.systemPrompt
          ? {
              context: [
                {
                  role: "user",
                  content: [{ type: "input_text", text: config.systemPrompt }],
                },
              ],
            }
          : {}),
      },
    },
  };
}

export function buildDoubaoFileRequestBody(
  config: AsrClientConfig,
  audioBase64: string,
  format: DoubaoFileAudioFormat,
): Record<string, unknown> {
  return {
    user: { uid: "eco-desktop" },
    audio: {
      format,
      data: audioBase64,
      ...(format === "wav" ? { codec: "raw" } : {}),
    },
    request: {
      model_name: "bigmodel",
      enable_itn: true,
      enable_punc: true,
      ...(config.systemPrompt
        ? {
            corpus: {
              context: JSON.stringify({
                context_type: "dialog_ctx",
                context_data: [{ text: config.systemPrompt }],
              }),
            },
          }
        : {}),
    },
  };
}

/**
 * Order realtime transcript items by `previous_item_id` chain while preserving arrival order
 * for unlinked items and guarding against cycles or missing predecessors.
 */
export function orderDoubaoTranscriptItems(items: readonly DoubaoTranscriptItem[]): DoubaoTranscriptItem[] {
  const next = new Map<string | null, DoubaoTranscriptItem[]>();
  for (const item of items) {
    if (!item.linked) continue;
    const key = item.previous ?? null;
    const list = next.get(key);
    if (list) list.push(item);
    else next.set(key, [item]);
  }
  const result: DoubaoTranscriptItem[] = [];
  const seen = new Set<string>();
  function walk(id: string | null): void {
    for (const child of next.get(id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      result.push(child);
      walk(child.id);
    }
  }
  walk(null);
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
    walk(item.id);
  }
  return result;
}

function parsePcm16MonoWav(bytes: Buffer): { sampleRate: number; pcm: Buffer } | undefined {
  if (
    bytes.length < 44 ||
    bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.toString("ascii", 8, 12) !== "WAVE"
  ) {
    return undefined;
  }
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let pcm: Buffer | undefined;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunkId = bytes.toString("ascii", offset, offset + 4);
    const chunkSize = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = Math.min(bytes.length, start + chunkSize);
    if (chunkId === "fmt " && end - start >= 16) {
      audioFormat = bytes.readUInt16LE(start);
      channels = bytes.readUInt16LE(start + 2);
      sampleRate = bytes.readUInt32LE(start + 4);
      bitsPerSample = bytes.readUInt16LE(start + 14);
    } else if (chunkId === "data" && end > start) {
      pcm = bytes.subarray(start, end);
    }
    offset = start + chunkSize + (chunkSize % 2);
  }
  if (
    audioFormat === 1 &&
    channels === 1 &&
    bitsPerSample === 16 &&
    DOUBAO_REALTIME_SUPPORTED_RATES.has(sampleRate) &&
    pcm &&
    pcm.length > 0 &&
    pcm.length % 2 === 0
  ) {
    return { sampleRate, pcm };
  }
  return undefined;
}

function fileExtension(filename?: string): string {
  if (!filename) return "";
  const index = filename.lastIndexOf(".");
  return index >= 0 ? filename.slice(index).toLowerCase() : "";
}

export function prepareDoubaoRealtimeAudio(
  bytes: Buffer,
  mimeType?: string,
  filename?: string,
): { formatType: DoubaoRealtimeAudioFormat; sampleRate: number; payload: Buffer; chunkBytes: number } {
  const ext = fileExtension(filename);
  const mime = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    (!mime && !ext) ||
    mime === "audio/wav" ||
    mime === "audio/wave" ||
    mime === "audio/x-wav" ||
    ext === ".wav"
  ) {
    const parsedPcm = parsePcm16MonoWav(bytes);
    if (parsedPcm) {
      return {
        formatType: "pcm",
        sampleRate: parsedPcm.sampleRate,
        payload: parsedPcm.pcm,
        chunkBytes: Math.max(1, Math.floor(parsedPcm.sampleRate / 10)) * 2,
      };
    }
    return { formatType: "wav", sampleRate: 16_000, payload: bytes, chunkBytes: 16_384 };
  }
  if (mime === "audio/mpeg" || mime === "audio/mp3" || ext === ".mp3") {
    return { formatType: "mp3", sampleRate: 16_000, payload: bytes, chunkBytes: 16_384 };
  }
  if (mime === "audio/ogg" || ext === ".ogg") {
    return { formatType: "ogg", sampleRate: 16_000, payload: bytes, chunkBytes: 16_384 };
  }
  if (mime === "audio/pcm" || ext === ".pcm") {
    return { formatType: "pcm", sampleRate: 16_000, payload: bytes, chunkBytes: 3_200 };
  }
  throw new Error(
    "豆包实时语音识别仅支持 PCM、WAV、MP3、OGG 音频格式；如需识别其他格式，请切换为豆包录音文件识别模型或先转换为 WAV/MP3。",
  );
}

export function resolveDoubaoFileAudioFormat(mimeType?: string, filename?: string): DoubaoFileAudioFormat {
  const ext = fileExtension(filename);
  const mime = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (ext === ".wav" || mime === "audio/wav" || mime === "audio/wave" || mime === "audio/x-wav") {
    return "wav";
  }
  if (ext === ".mp3" || mime === "audio/mpeg" || mime === "audio/mp3") return "mp3";
  if (ext === ".spx") return "spx";
  if (ext === ".ogg" || mime === "audio/ogg") return "ogg";
  if (ext === ".m4a" || ext === ".mp4" || mime === "audio/mp4" || mime === "audio/x-m4a") return "m4a";
  if (ext === ".aac" || mime === "audio/aac") return "aac";
  if (ext === ".amr" || mime === "audio/amr") return "amr";
  if (!mime && !ext) return "wav";
  throw new Error("豆包录音文件识别支持 WAV、MP3、OGG、M4A、AAC、AMR、SPX 格式。");
}

function parseAsrApiError(payload: Record<string, unknown> | undefined, status: number): Error {
  const apiMessage =
    payload && typeof payload.error === "object" && payload.error
      ? (payload.error as Record<string, unknown>).message
      : undefined;
  return new Error(
    typeof apiMessage === "string" ? `ASR API 错误：${apiMessage}` : `ASR 请求失败（HTTP ${status}）。`,
  );
}

function parseChatCompletionsText(payload: Record<string, unknown> | undefined): string {
  const choices = payload?.choices;
  const content =
    Array.isArray(choices) &&
    choices[0] &&
    typeof choices[0] === "object" &&
    (choices[0] as Record<string, unknown>).message &&
    typeof (choices[0] as Record<string, unknown>).message === "object"
      ? ((choices[0] as Record<string, unknown>).message as Record<string, unknown>).content
      : undefined;
  return Array.isArray(content)
    ? content
        .filter((part): part is Record<string, unknown> => Boolean(part) && typeof part === "object")
        .map((part) => (typeof part.text === "string" ? part.text : ""))
        .join("")
    : typeof content === "string"
      ? content
      : typeof payload?.output_text === "string"
        ? payload.output_text
        : "";
}

function parseTranscriptionsText(payload: Record<string, unknown> | undefined): string {
  return typeof payload?.text === "string" ? payload.text : "";
}

function parseDoubaoFileText(payload: Record<string, unknown> | undefined): string {
  const result = isRecord(payload?.result) ? payload.result : undefined;
  if (typeof result?.text === "string" && result.text.trim()) {
    return result.text;
  }
  if (Array.isArray(result?.utterances)) {
    return result.utterances
      .filter((entry): entry is Record<string, unknown> => isRecord(entry))
      .map((entry) => (typeof entry.text === "string" ? entry.text : ""))
      .join("");
  }
  return "";
}

function formatDoubaoRealtimeError(
  error: Record<string, unknown> | undefined,
  logid?: string,
  prefix = "豆包实时语音识别失败",
): string {
  const code = typeof error?.code === "string" && error.code ? error.code : undefined;
  const message =
    typeof error?.message === "string" && error.message.trim()
      ? error.message.trim().slice(0, 1200)
      : "未知错误";
  const codeSuffix = code ? `（${code}）` : "";
  const logidSuffix = logid ? ` [logid: ${logid}]` : "";
  return `${prefix}${codeSuffix}：${message}${logidSuffix}`;
}

function readIncomingMessageBody(response: IncomingMessage, limit = 16 * 1024): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    };
    response.on("data", (chunk: Buffer | string) => {
      if (total >= limit) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const remaining = limit - total;
      chunks.push(buf.length > remaining ? buf.subarray(0, remaining) : buf);
      total += buf.length;
    });
    response.once("end", finish);
    response.once("close", finish);
    response.once("error", finish);
    if (response.readableEnded) finish();
  });
}

function decodeChunkedBodyIfNeeded(raw: string): string {
  const match = /^[0-9a-fA-F]+(?:;[^\r\n]*)?\r\n/.exec(raw);
  if (!match) return raw;
  let offset = 0;
  let decoded = "";
  while (offset < raw.length) {
    const lineEnd = raw.indexOf("\r\n", offset);
    if (lineEnd < 0) return raw;
    const sizeHex = raw.slice(offset, lineEnd).split(";")[0]?.trim() ?? "";
    if (!/^[0-9a-fA-F]+$/.test(sizeHex)) return raw;
    const size = Number.parseInt(sizeHex, 16);
    offset = lineEnd + 2;
    if (size === 0) return decoded;
    // Chunk size is in bytes; convert remaining substring via Buffer when needed.
    const restBytes = Buffer.from(raw.slice(offset), "utf8");
    if (restBytes.length < size) return raw;
    decoded += restBytes.subarray(0, size).toString("utf8");
    const consumedChars = restBytes.subarray(0, size).toString("utf8").length;
    offset += consumedChars;
    if (raw.slice(offset, offset + 2) === "\r\n") offset += 2;
  }
  return decoded;
}

function extractHttpBodyErrorMessage(raw: string): string | undefined {
  const trimmed = decodeChunkedBodyIfNeeded(raw).trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (isRecord(parsed)) {
      if (isRecord(parsed.error) && typeof parsed.error.message === "string" && parsed.error.message.trim()) {
        return parsed.error.message.trim();
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) return parsed.message.trim();
      if (typeof parsed.msg === "string" && parsed.msg.trim()) return parsed.msg.trim();
    }
  } catch {
    if (!trimmed.startsWith("<")) return trimmed.slice(0, 500);
  }
  return undefined;
}

function sendWsJson(ws: WebSocket, payload: Record<string, unknown>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) {
      reject(new Error("豆包实时语音识别连接已断开。"));
      return;
    }
    ws.send(JSON.stringify(payload), (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function asrSocketAgent(wsUrl: string, proxyUrl?: string) {
  if (!proxyUrl) return undefined;
  // Bun's WebSocket implementation ignores node:http Agent. Fail closed outside the Electron Node runtime.
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (
    process.versions.bun ||
    !major ||
    major < 22 ||
    (major === 22 && (minor ?? 0) < 21) ||
    major === 23 ||
    (major === 24 && (minor ?? 0) < 5)
  ) {
    throw new Error("当前运行环境不支持实时识别代理，已阻止直连。");
  }
  if (/^socks5?:/i.test(proxyUrl)) {
    return new SocksProxyAgent(proxyUrl.replace(/^socks5?:/i, "socks5h:"));
  }
  // Both HTTP and HTTPS agents are scoped to one recording; never mutate the global environment.
  const proxyEnv = { HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl };
  return wsUrl.startsWith("wss:") ? new HttpsAgent({ proxyEnv }) : new HttpAgent({ proxyEnv });
}

async function transcribeDoubaoRealtime(
  config: AsrClientConfig,
  request: AsrTranscribeRequest,
  signal: AbortSignal,
  probe: boolean,
): Promise<AsrTranscribeResult> {
  signal.throwIfAborted();
  const bytes = Buffer.from(request.audioWavBase64, "base64");
  const audio = prepareDoubaoRealtimeAudio(bytes, request.mimeType, request.filename);
  const wsUrl = resolveDoubaoRealtimeWsUrl(config.endpoint, !!config.apiCompat);
  const agent = asrSocketAgent(wsUrl, normalizeAsrProxyUrl(config.proxyUrl));

  return await new Promise<AsrTranscribeResult>((resolve, reject) => {
    let settled = false;
    let sessionCreated = false;
    let closeRequested = false;
    let handlingUnexpectedResponse = false;
    let logid: string | undefined;
    let lastErrorEvent: string | undefined;
    const itemMap = new Map<string, DoubaoTranscriptItem>();
    const itemList: DoubaoTranscriptItem[] = [];

    const ws = new WebSocket(wsUrl, {
      ...(agent ? { agent } : {}),
      followRedirects: false,
      headers: {
        "X-Api-Key": config.apiKey,
      },
    });

    function ensureItem(id: string): DoubaoTranscriptItem {
      let item = itemMap.get(id);
      if (!item) {
        item = { id, linked: false, previous: null, partial: "", transcript: "", completed: false };
        itemMap.set(id, item);
        itemList.push(item);
      }
      return item;
    }

    function cleanup(): void {
      signal.removeEventListener("abort", onAbort);
      ws.removeAllListeners();
      // ws emits an asynchronous error when aborting a pending handshake.
      ws.on("error", () => {});
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        try {
          if (signal.aborted || ws.readyState === WebSocket.CONNECTING) ws.terminate();
          else ws.close();
        } catch {
          ws.terminate();
        }
      }
      agent?.destroy();
    }

    function fail(error: unknown): void {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    }

    function succeed(text: string): void {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ text });
    }

    function onAbort(): void {
      fail(signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"));
    }

    signal.addEventListener("abort", onAbort, { once: true });

    async function streamAudioChunks(): Promise<void> {
      try {
        for (let offset = 0; offset < audio.payload.length; offset += audio.chunkBytes) {
          if (settled || signal.aborted) return;
          const chunk = audio.payload.subarray(offset, offset + audio.chunkBytes);
          await sendWsJson(ws, {
            type: "input_audio_buffer.append",
            event_id: nextDoubaoEventId(),
            audio: chunk.toString("base64"),
          });
        }
        if (settled || signal.aborted) return;
        closeRequested = true;
        await sendWsJson(ws, {
          type: "session.close",
          event_id: nextDoubaoEventId(),
        });
      } catch (error) {
        fail(error);
      }
    }

    ws.on("upgrade", (response) => {
      const header = response.headers["x-tt-logid"];
      if (typeof header === "string" && header.trim()) logid = header.trim();
      else if (Array.isArray(header) && header[0]?.trim()) logid = header[0].trim();
    });

    ws.on("unexpected-response", (_req, response) => {
      handlingUnexpectedResponse = true;
      const header = response.headers["x-tt-logid"];
      if (typeof header === "string" && header.trim()) logid = header.trim();
      else if (Array.isArray(header) && header[0]?.trim()) logid = header[0].trim();
      const status = response.statusCode ?? 0;
      void readIncomingMessageBody(response).then((body) => {
        const detail = extractHttpBodyErrorMessage(body);
        const logidSuffix = logid ? ` [logid: ${logid}]` : "";
        fail(
          new Error(
            detail
              ? `豆包实时语音识别握手失败（HTTP ${status}）：${detail}${logidSuffix}`
              : `豆包实时语音识别握手失败（HTTP ${status}）${logidSuffix}`,
          ),
        );
      });
    });

    ws.on("open", () => {
      if (settled || signal.aborted) return;
      const createPayload = buildDoubaoRealtimeSessionCreate(config, {
        type: audio.formatType,
        rate: audio.sampleRate,
      });
      void sendWsJson(ws, createPayload).catch(fail);
    });

    ws.on("message", (data, isBinary) => {
      if (settled) return;
      if (isBinary) {
        fail(new Error("豆包实时语音识别返回了非预期的二进制消息。"));
        return;
      }
      const raw =
        typeof data === "string" ? data : Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
      let event: unknown;
      try {
        event = JSON.parse(raw);
      } catch {
        fail(new Error("豆包实时语音识别返回了无效 JSON。"));
        return;
      }
      if (!isRecord(event) || typeof event.type !== "string") {
        fail(new Error("豆包实时语音识别返回了无效事件格式。"));
        return;
      }

      switch (event.type) {
        case "session.created": {
          if (!sessionCreated) {
            sessionCreated = true;
            void streamAudioChunks();
          }
          break;
        }
        case "input_audio_buffer.speech_started": {
          if (typeof event.item_id === "string" && event.item_id) {
            ensureItem(event.item_id);
          }
          break;
        }
        case "input_audio_buffer.committed": {
          if (typeof event.item_id === "string" && event.item_id) {
            const item = ensureItem(event.item_id);
            item.linked = true;
            item.previous = typeof event.previous_item_id === "string" ? event.previous_item_id : null;
          }
          break;
        }
        case "conversation.item.added":
        case "conversation.item.done": {
          const itemObj = isRecord(event.item) ? event.item : undefined;
          const itemId = typeof itemObj?.id === "string" ? itemObj.id : undefined;
          if (itemId) {
            const item = ensureItem(itemId);
            if (!item.linked) {
              item.linked = true;
              item.previous = typeof event.previous_item_id === "string" ? event.previous_item_id : null;
            }
          }
          break;
        }
        case "conversation.item.input_audio_transcription.partial": {
          if (typeof event.item_id === "string" && event.item_id) {
            const item = ensureItem(event.item_id);
            if (typeof event.partial_transcript === "string") {
              item.partial = event.partial_transcript;
            }
          }
          break;
        }
        case "conversation.item.input_audio_transcription.completed": {
          if (typeof event.item_id === "string" && event.item_id) {
            const item = ensureItem(event.item_id);
            item.completed = true;
            item.transcript = typeof event.transcript === "string" ? event.transcript : "";
          }
          break;
        }
        case "error": {
          const detail = formatDoubaoRealtimeError(isRecord(event.error) ? event.error : undefined, logid);
          lastErrorEvent = detail;
          if (!sessionCreated) {
            fail(new Error(detail));
          }
          break;
        }
        case "session.failed": {
          fail(new Error(formatDoubaoRealtimeError(isRecord(event.error) ? event.error : undefined, logid)));
          break;
        }
        case "session.closed": {
          if (!sessionCreated || !closeRequested) {
            fail(new Error("豆包实时语音识别在接收音频前便已关闭。"));
            return;
          }
          if (probe && !lastErrorEvent) {
            succeed("");
            return;
          }
          const ordered = orderDoubaoTranscriptItems(itemList);
          const text = ordered
            .map((item) => (item.completed ? item.transcript : item.partial))
            .join("")
            .trim();
          if (!text) {
            if (lastErrorEvent) {
              fail(new Error(lastErrorEvent));
            } else {
              fail(new Error("ASR 返回为空或格式无效。"));
            }
            return;
          }
          succeed(text);
          break;
        }
      }
    });

    ws.on("error", (error) => {
      if (settled || handlingUnexpectedResponse) return;
      const logidSuffix = logid ? ` [logid: ${logid}]` : "";
      fail(new Error(`豆包实时语音识别连接失败：${error.message}${logidSuffix}`));
    });

    ws.on("close", (code, reasonBuffer) => {
      if (settled || handlingUnexpectedResponse) return;
      const reason = reasonBuffer.toString("utf8").trim();
      const logidSuffix = logid ? ` [logid: ${logid}]` : "";
      if (lastErrorEvent) {
        fail(new Error(lastErrorEvent));
        return;
      }
      fail(
        new Error(
          closeRequested
            ? `豆包实时语音识别未返回 session.closed 即断开连接（code ${code}${reason ? `: ${reason}` : ""}）${logidSuffix}`
            : `豆包实时语音识别连接意外关闭（code ${code}${reason ? `: ${reason}` : ""}）${logidSuffix}`,
        ),
      );
    });
  });
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) {
    signal.throwIfAborted();
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function validDoubaoFileResult(payload: Record<string, unknown> | undefined): boolean {
  if (payload?.error || !isRecord(payload?.result)) return false;
  const { text, utterances } = payload.result;
  return (
    typeof text === "string" ||
    (Array.isArray(utterances) &&
      utterances.every((entry) => isRecord(entry) && typeof entry.text === "string"))
  );
}

function formatDoubaoFileError(
  statusCode: string | undefined,
  apiMessage: string | undefined,
  httpStatus: number,
  rawBody: string,
  logid?: string,
): Error {
  if (statusCode === DOUBAO_STATUS_SILENT || statusCode === DOUBAO_STATUS_EMPTY_AUDIO) {
    return new Error("未检测到有效人声（静音音频）。");
  }
  const bodyDetail = extractHttpBodyErrorMessage(rawBody);
  const detail = apiMessage?.trim() || bodyDetail || `HTTP ${httpStatus}`;
  const codeLabel = statusCode || `HTTP ${httpStatus}`;
  const logidSuffix = logid ? ` [logid: ${logid}]` : "";
  return new Error(`豆包语音识别失败（${codeLabel}）：${detail}${logidSuffix}`);
}

async function transcribeDoubaoFile(
  config: AsrClientConfig,
  request: AsrTranscribeRequest,
  transport: Exclude<DoubaoAsrTransport, "realtime">,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  probe: boolean,
  pollIntervalMs?: number,
): Promise<AsrTranscribeResult> {
  const baseUrl = config.apiCompat ? config.endpoint : normalizeAsrEndpoint(config.endpoint, "doubao");
  const format = resolveDoubaoFileAudioFormat(request.mimeType, request.filename);
  const requestId = randomUUID();
  const submitUrl =
    transport === "file_flash"
      ? `${baseUrl}${DOUBAO_FILE_FLASH_PATH}`
      : transport === "file_idle"
        ? `${baseUrl}${DOUBAO_FILE_IDLE_SUBMIT_PATH}`
        : `${baseUrl}${DOUBAO_FILE_SUBMIT_PATH}`;

  const submitResponse = await fetchImpl(submitUrl, {
    method: "POST",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": config.apiKey,
      "X-Api-Resource-Id": config.model,
      "X-Api-Request-Id": requestId,
      "X-Api-Sequence": "-1",
    },
    body: JSON.stringify(buildDoubaoFileRequestBody(config, request.audioWavBase64, format)),
    signal,
  });

  const submitRaw = await submitResponse.text().catch(() => "");
  const submitCode = submitResponse.headers.get("x-api-status-code")?.trim() || undefined;
  const submitMessage = submitResponse.headers.get("x-api-message")?.trim() || undefined;
  const submitLogid = submitResponse.headers.get("x-tt-logid")?.trim() || undefined;

  signal.throwIfAborted();
  if (probe && submitResponse.ok && submitCode === DOUBAO_STATUS_SILENT) return { text: "" };
  if (!submitResponse.ok || (submitCode && submitCode !== DOUBAO_STATUS_SUCCESS)) {
    throw formatDoubaoFileError(submitCode, submitMessage, submitResponse.status, submitRaw, submitLogid);
  }

  if (probe && submitCode !== DOUBAO_STATUS_SUCCESS) {
    throw new Error("豆包语音识别响应缺少有效的任务状态。");
  }
  if (transport === "file_flash") {
    let payload: Record<string, unknown> | undefined;
    try {
      payload = submitRaw ? (JSON.parse(submitRaw) as Record<string, unknown>) : undefined;
    } catch {
      payload = undefined;
    }
    const text = parseDoubaoFileText(payload).trim();
    if (probe ? !validDoubaoFileResult(payload) : !text) {
      throw new Error("ASR 返回为空或格式无效。");
    }
    return { text };
  }

  const queryUrl =
    transport === "file_idle"
      ? `${baseUrl}${DOUBAO_FILE_IDLE_QUERY_PATH}`
      : `${baseUrl}${DOUBAO_FILE_QUERY_PATH}`;
  let attempt = 0;

  while (true) {
    const delayMs =
      pollIntervalMs !== undefined
        ? pollIntervalMs
        : DOUBAO_FILE_POLL_DELAYS_MS[Math.min(attempt, DOUBAO_FILE_POLL_DELAYS_MS.length - 1)]!;
    await abortableSleep(delayMs, signal);
    attempt += 1;

    const queryResponse = await fetchImpl(queryUrl, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": config.apiKey,
        "X-Api-Resource-Id": config.model,
        "X-Api-Request-Id": requestId,
      },
      body: "{}",
      signal,
    });
    const queryRaw = await queryResponse.text().catch(() => "");
    const queryCode = queryResponse.headers.get("x-api-status-code")?.trim() || undefined;
    const queryMessage = queryResponse.headers.get("x-api-message")?.trim() || undefined;
    const queryLogid = queryResponse.headers.get("x-tt-logid")?.trim() || undefined;

    signal.throwIfAborted();
    if (probe && queryResponse.ok && queryCode === DOUBAO_STATUS_SILENT) return { text: "" };
    if (!queryResponse.ok) {
      throw formatDoubaoFileError(queryCode, queryMessage, queryResponse.status, queryRaw, queryLogid);
    }
    if (queryCode === DOUBAO_STATUS_PROCESSING || queryCode === DOUBAO_STATUS_QUEUED) {
      continue;
    }
    if ((probe || queryCode) && queryCode !== DOUBAO_STATUS_SUCCESS) {
      throw formatDoubaoFileError(queryCode, queryMessage, queryResponse.status, queryRaw, queryLogid);
    }

    let payload: Record<string, unknown> | undefined;
    try {
      payload = queryRaw ? (JSON.parse(queryRaw) as Record<string, unknown>) : undefined;
    } catch {
      payload = undefined;
    }
    const text = parseDoubaoFileText(payload).trim();
    if (probe ? !validDoubaoFileResult(payload) : !text) {
      throw new Error("ASR 返回为空或格式无效。");
    }
    return { text };
  }
}

/** Synthesize a short, local silent WAV. Empty text is only valid for this explicit protocol probe. */
export async function testAsrCandidate(route: ResolvedMediaCandidate, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const audioWavBase64 = Buffer.from(encodePcm16Wav(new Float32Array(16_000))).toString("base64");
  await performAsr(asrCandidateConfig(route), { audioWavBase64 }, { signal }, true);
}

export async function transcribeAsr(
  config: AsrClientConfig,
  request: AsrTranscribeRequest,
  options: TranscribeAsrOptions = {},
): Promise<AsrTranscribeResult> {
  // Pin endpoint, authentication and model for the entire stream/polling lifecycle.
  return performAsr({ ...config }, request, options, false);
}

function validSilentResult(payload: Record<string, unknown> | undefined, mode: AsrApiMode): boolean {
  if (payload?.error) return false;
  if (mode === "audio_transcriptions") return typeof payload?.text === "string";
  const first: unknown = Array.isArray(payload?.choices) ? payload.choices[0] : undefined;
  const content = isRecord(first) && isRecord(first.message) ? first.message.content : undefined;
  return (
    typeof content === "string" ||
    (Array.isArray(content) && content.some((part) => isRecord(part) && typeof part.text === "string"))
  );
}

async function transcribeOpenAi(
  config: AsrClientConfig,
  request: AsrTranscribeRequest,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  probe: boolean,
): Promise<AsrTranscribeResult> {
  const { apiMode } = config;
  const base = config.apiCompat ? config.endpoint : normalizeAsrEndpoint(config.endpoint, apiMode);
  const url = `${base}${asrRequestPath(apiMode, config.model)}`;
  const headers: Record<string, string> = { authorization: `Bearer ${config.apiKey}` };
  let body: BodyInit;
  if (apiMode === "audio_transcriptions") {
    const form = buildAsrTranscriptionsFormData(
      config,
      request.audioWavBase64,
      request.mimeType,
      request.filename,
    );
    if (config.proxyUrl) {
      // Electron and the gateway's undici version may use different FormData constructors.
      // Encode once with its original implementation, including the exact multipart boundary.
      const encoded = new Response(form);
      headers["content-type"] = encoded.headers.get("content-type")!;
      body = await encoded.arrayBuffer();
    } else {
      body = form;
    }
  } else {
    headers["content-type"] = "application/json";
    body = JSON.stringify(buildAsrRequestBody(config, request.audioWavBase64, request.mimeType));
  }
  signal.throwIfAborted();
  const response = await fetchImpl(url, { method: "POST", redirect: "error", headers, body, signal });
  const data: unknown = await response.json().catch(() => undefined);
  signal.throwIfAborted();
  const payload = isRecord(data) ? data : undefined;
  if (!response.ok || payload?.error) throw parseAsrApiError(payload, response.status);
  const text = (
    apiMode === "audio_transcriptions" ? parseTranscriptionsText(payload) : parseChatCompletionsText(payload)
  ).trim();
  if (probe ? !validSilentResult(payload, apiMode) : !text) {
    throw new Error("ASR 返回为空或格式无效。");
  }
  return { text };
}

async function performAsr(
  config: AsrClientConfig,
  request: AsrTranscribeRequest,
  options: TranscribeAsrOptions,
  probe: boolean,
): Promise<AsrTranscribeResult> {
  if (
    !request.audioWavBase64 ||
    asrDataUrlByteLength(request.audioWavBase64) > MAX_ASR_DATA_URL_BYTES ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(request.audioWavBase64)
  ) {
    throw new Error("录音数据无效。");
  }
  const protocol = config.apiCompat ? asrProtocol(config.apiCompat) : undefined;
  if (
    !isAsrApiMode(config.apiMode) ||
    (protocol && protocol.apiMode !== config.apiMode) ||
    (config.candidateModelId && !protocol)
  ) {
    throw new Error("语音识别端点协议无效，请重新选择模型。");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_ASR_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
  let proxy: ReturnType<typeof createUpstreamFetchController> | undefined;
  try {
    signal.throwIfAborted();
    const proxyUrl = normalizeAsrProxyUrl(config.proxyUrl);
    const transport =
      config.apiMode === "doubao"
        ? protocol && "transport" in protocol
          ? protocol.transport
          : resolveDoubaoAsrTransport(config.model)
        : undefined;
    if (transport === "realtime") {
      return await transcribeDoubaoRealtime(config, request, signal, probe);
    }
    if (proxyUrl) proxy = createUpstreamFetchController(proxyUrl);
    const fetcher = proxy?.fetch ?? options.fetch ?? fetch;
    if (transport) {
      return await transcribeDoubaoFile(
        config,
        request,
        transport,
        signal,
        fetcher,
        probe,
        options.pollIntervalMs,
      );
    }
    return await transcribeOpenAi(config, request, signal, fetcher, probe);
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason;
    if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      throw new Error("ASR 请求超时。");
    }
    // A failed proxy or provider can echo the entire Authorization header back to the renderer/MCP.
    let message = error instanceof Error ? error.message : "语音识别请求失败。";
    if (config.apiKey) message = message.replaceAll(config.apiKey, "[redacted]");
    if (config.proxyUrl) {
      message = message.replaceAll(config.proxyUrl, "[redacted]");
      try {
        const { username, password } = new URL(config.proxyUrl);
        for (const secret of [username, password]) {
          if (!secret) continue;
          message = message
            .replaceAll(secret, "[redacted]")
            .replaceAll(decodeURIComponent(secret), "[redacted]");
        }
      } catch {
        throw new Error("语音识别代理地址无效，请检查服务商代理设置。");
      }
      if (error instanceof TypeError) message = "语音识别代理连接失败，请检查代理和上游地址。";
    }
    throw new Error(message.slice(0, 1500));
  } finally {
    clearTimeout(timer);
    proxy?.close();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
