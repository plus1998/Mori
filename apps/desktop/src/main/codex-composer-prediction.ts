import {
  CODEX_JSON_RPC_METHOD_NOT_FOUND,
  type CodexAppServerClient,
  type CodexJsonRpcId,
} from "@eco/runtime/codex-app-server-client";
import type { ComposerPredictionUpdateEvent } from "../shared/ipc";

type SampleClient = Pick<CodexAppServerClient, "request">;

export const COMPOSER_PREDICTION_TIMEOUT_MS = 30_000;
export const COMPOSER_PREDICTION_CANCEL_TIMEOUT_MS = 5_000;
export const COMPOSER_PREDICTION_TURN_TRIGGER = "composer_predictions";
export const COMPOSER_PREDICTION_MAX_LENGTH = 500;

export const COMPOSER_PREDICTION_PROMPT = [
  "Predict the single most likely next message the user would type in the composer after the assistant's latest reply.",
  "Use the same language as the conversation.",
  "Keep it concise, specific to this thread, and ready to send as a draft (one short sentence or instruction).",
  "Do not call any tools. Do not add explanations, quotes, or markdown code fences.",
  'Respond with ONLY a valid JSON object matching: {"suggestion": string | null}.',
  'Return {"suggestion": null} when there is no clear, helpful next user message.',
].join(" ");

interface ThreadSampleResult {
  sourceTurnId?: unknown;
  responseId?: unknown;
  text?: unknown;
}

export type ParsedComposerPrediction =
  | { ok: true; suggestion: string | null }
  | { ok: false; reason: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Strict parser for `{"suggestion": string | null}` returned by `thread/sample`.
 * Rejects non-JSON, markdown-wrapped text, or unexpected shapes without guessing.
 */
export function parseComposerPredictionText(raw: unknown): ParsedComposerPrediction {
  if (raw == null) {
    return { ok: true, suggestion: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, reason: "Prediction response text is not a string." };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, suggestion: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    return {
      ok: false,
      reason: `Prediction response is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!isPlainObject(parsed) || !("suggestion" in parsed)) {
    return { ok: false, reason: "Prediction JSON is missing the 'suggestion' field." };
  }
  const suggestion = parsed.suggestion;
  if (suggestion === null) {
    return { ok: true, suggestion: null };
  }
  if (typeof suggestion !== "string") {
    return { ok: false, reason: "Prediction 'suggestion' field must be a string or null." };
  }
  const normalized = suggestion.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return { ok: true, suggestion: null };
  }
  if (Array.from(normalized).length > COMPOSER_PREDICTION_MAX_LENGTH) {
    return { ok: false, reason: "Prediction suggestion exceeds maximum length." };
  }
  return { ok: true, suggestion: normalized };
}

function isMethodNotFoundError(error: unknown): boolean {
  if (isPlainObject(error) && error.code === CODEX_JSON_RPC_METHOD_NOT_FOUND) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return message.includes(`(${CODEX_JSON_RPC_METHOD_NOT_FOUND})`) || message.includes("is not implemented");
}

interface ActivePrediction {
  seq: number;
  client: SampleClient;
  sourceTurnId: string;
  requestId?: CodexJsonRpcId;
  cancelled: boolean;
}

export interface CodexComposerPredictionControllerOptions {
  onUpdated: (event: ComposerPredictionUpdateEvent) => void;
  onLog?: (message: string) => void;
  timeoutMs?: number;
}

/**
 * Manages background `thread/sample` composer prediction requests for Codex Login threads.
 * Guarantees at most one active request per thread and discards stale responses strictly.
 *
 * Uses `thread/sample` + `thread/sample/cancel` instead of `thread/prediction/request`
 * because Codex CLI 0.179.0 returns -32601 ("not implemented yet") for the latter.
 */
export class CodexComposerPredictionController {
  private readonly active = new Map<string, ActivePrediction>();
  private readonly seqByThread = new Map<string, number>();
  private readonly latestByThread = new Map<string, ComposerPredictionUpdateEvent>();
  private readonly unsupportedClients = new WeakSet<SampleClient>();
  private readonly timeoutMs: number;

  constructor(private readonly options: CodexComposerPredictionControllerOptions) {
    this.timeoutMs = options.timeoutMs ?? COMPOSER_PREDICTION_TIMEOUT_MS;
  }

  schedule(input: {
    client: SampleClient;
    ecoThreadId: string;
    codexThreadId: string;
    sourceTurnId: string;
  }): void {
    const { client, ecoThreadId, codexThreadId, sourceTurnId } = input;
    if (!ecoThreadId || !codexThreadId || !sourceTurnId) return;
    if (this.unsupportedClients.has(client)) return;

    this.cancelInFlight(ecoThreadId);

    const seq = (this.seqByThread.get(ecoThreadId) ?? 0) + 1;
    this.seqByThread.set(ecoThreadId, seq);
    const entry: ActivePrediction = {
      seq,
      client,
      sourceTurnId,
      cancelled: false,
    };
    this.active.set(ecoThreadId, entry);

    void this.run(entry, ecoThreadId, codexThreadId, sourceTurnId);
  }

  /** Returns the latest active suggestion cached for a thread, or null if none is presented. */
  getLatest(ecoThreadId: string): ComposerPredictionUpdateEvent | null {
    return this.latestByThread.get(ecoThreadId) ?? null;
  }

  /** Silent cancel invoked when the renderer already dismissed its local suggestion. */
  cancel(ecoThreadId: string): void {
    this.latestByThread.delete(ecoThreadId);
    this.cancelInFlight(ecoThreadId);
  }

  /** Cancels any in-flight request and notifies the renderer to clear any presented suggestion. */
  invalidate(ecoThreadId: string): void {
    this.cancelInFlight(ecoThreadId);
    if (this.latestByThread.delete(ecoThreadId)) {
      this.options.onUpdated({ threadId: ecoThreadId, sourceTurnId: "", suggestion: null });
    }
  }

  /** Full cleanup for deleted threads, releasing per-thread sequence tracking as well. */
  clearThread(ecoThreadId: string): void {
    this.invalidate(ecoThreadId);
    this.seqByThread.delete(ecoThreadId);
  }

  cancelAll(): void {
    const threadIds = new Set<string>([...this.active.keys(), ...this.latestByThread.keys()]);
    for (const threadId of threadIds) {
      this.invalidate(threadId);
    }
  }

  private cancelInFlight(ecoThreadId: string): void {
    const entry = this.active.get(ecoThreadId);
    if (!entry) return;
    this.active.delete(ecoThreadId);
    entry.cancelled = true;
    this.seqByThread.set(ecoThreadId, (this.seqByThread.get(ecoThreadId) ?? entry.seq) + 1);
    if (entry.requestId !== undefined) {
      this.sendCancel(entry.client, entry.requestId);
    }
  }

  private emitUpdated(event: ComposerPredictionUpdateEvent): void {
    if (event.suggestion) {
      this.latestByThread.set(event.threadId, event);
    } else {
      this.latestByThread.delete(event.threadId);
    }
    this.options.onUpdated(event);
  }

  private sendCancel(client: SampleClient, requestId: CodexJsonRpcId): void {
    void client
      .request(
        "thread/sample/cancel",
        { requestId },
        { timeoutMs: COMPOSER_PREDICTION_CANCEL_TIMEOUT_MS, trackActivity: false },
      )
      .catch((error) => {
        this.options.onLog?.(
          `[codex-prediction] cancel failed for requestId=${String(requestId)}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
  }

  private isCurrent(ecoThreadId: string, entry: ActivePrediction): boolean {
    return !entry.cancelled && this.seqByThread.get(ecoThreadId) === entry.seq;
  }

  private async run(
    entry: ActivePrediction,
    ecoThreadId: string,
    codexThreadId: string,
    sourceTurnId: string,
  ): Promise<void> {
    try {
      const result = await entry.client.request<ThreadSampleResult>(
        "thread/sample",
        {
          threadId: codexThreadId,
          expectedTurnId: sourceTurnId,
          prompt: COMPOSER_PREDICTION_PROMPT,
          stream: false,
          effort: "low",
          turnTrigger: COMPOSER_PREDICTION_TURN_TRIGGER,
          interruptOnCancel: true,
        },
        {
          timeoutMs: this.timeoutMs,
          trackActivity: false,
          onRequestId: (id) => {
            entry.requestId = id;
            if (entry.cancelled) {
              this.sendCancel(entry.client, id);
            }
          },
        },
      );
      if (!this.isCurrent(ecoThreadId, entry)) return;
      if (typeof result?.sourceTurnId === "string" && result.sourceTurnId !== sourceTurnId) {
        this.options.onLog?.(
          `[codex-prediction] ignored mismatched sourceTurnId expected=${sourceTurnId} got=${result.sourceTurnId}`,
        );
        if (this.latestByThread.has(ecoThreadId)) {
          this.emitUpdated({ threadId: ecoThreadId, sourceTurnId, suggestion: null });
        }
        return;
      }
      const parsed = parseComposerPredictionText(result?.text);
      if (!parsed.ok) {
        this.options.onLog?.(`[codex-prediction] ${parsed.reason}`);
        this.emitUpdated({ threadId: ecoThreadId, sourceTurnId, suggestion: null });
        return;
      }
      this.emitUpdated({ threadId: ecoThreadId, sourceTurnId, suggestion: parsed.suggestion });
    } catch (error) {
      if (!this.isCurrent(ecoThreadId, entry)) return;
      if (isMethodNotFoundError(error)) {
        this.unsupportedClients.add(entry.client);
        this.options.onLog?.(
          `[codex-prediction] disabled for current Codex client because thread/sample is unavailable: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      } else {
        this.options.onLog?.(
          `[codex-prediction] failed thread=${ecoThreadId} turn=${sourceTurnId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      this.emitUpdated({ threadId: ecoThreadId, sourceTurnId, suggestion: null });
    } finally {
      if (this.active.get(ecoThreadId) === entry) {
        this.active.delete(ecoThreadId);
      }
    }
  }
}
