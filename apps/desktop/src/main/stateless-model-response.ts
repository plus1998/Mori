import { IncrementalSseParser } from "@eco/gateway";
import type { UpstreamApiCompat } from "../shared/api-compat";

export type StatelessModelFailure =
  | "model_not_ready" | "no_text" | "reasoning_only"
  | "invalid_message" | "context_limit" | "output_truncated" | "incomplete_response"
  | "cancelled" | "timeout" | "authentication" | "rate_limited" | "request_failed";

export class StatelessModelResponseError extends Error {
  constructor(readonly reason: StatelessModelFailure) {
    super(reason);
    this.name = "StatelessModelResponseError";
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Accept only known error codes or an explicit, size-related message from an error object. */
export function classifyStatelessError(responseBody: unknown, httpStatus?: number, contextBudget = false): StatelessModelFailure {
  const body = record(responseBody);
  const error = record(body.error ?? body);
  const code = (string(error.code) || string(error.type)).toLowerCase();
  const message = (string(error.message) || string(body.error)).slice(0, 400);
  if (
    contextBudget || ["context_length_exceeded", "context_window_exceeded", "prompt_too_long"].includes(code)
    || /\b(?:maximum context length|context window (?:exhausted|exceeded)|(?:exceeded|exceeds) (?:the )?(?:model(?:'s)? )?(?:maximum )?context(?: window| length)|prompt is too long)\b/iu.test(message)
  ) return "context_limit";
  if (code === "bound_model_changed") return "model_not_ready";
  if (["authentication_error", "invalid_api_key", "unauthorized"].includes(code) || httpStatus === 401)
    return "authentication";
  if (["rate_limit_exceeded", "rate_limit_error", "insufficient_quota"].includes(code) || httpStatus === 429)
    return "rate_limited";
  if (["timeout", "request_timeout", "gateway_timeout", "etimedout"].includes(code) || httpStatus === 408 || httpStatus === 504)
    return "timeout";
  return "request_failed";
}

export function parseStatelessErrorBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

type ModelReply = { text: string; reasoning: boolean };

function readContents(value: unknown): ModelReply {
  if (typeof value === "string") return { text: value, reasoning: false };
  let reasoning = false;
  const blocks: string[] = [];
  for (const item of Array.isArray(value) ? value : []) {
    const block = record(item);
    switch (block.type) {
      case "thinking":
      case "redacted_thinking":
      case "reasoning":
      case "reasoning_text":
        reasoning = true;
        break;
      case "refusal":
        throw new StatelessModelResponseError("invalid_message");
      case "text":
      case "output_text":
        if (typeof block.text === "string") blocks.push(block.text);
        break;
    }
  }
  return { text: blocks.join("\n"), reasoning };
}

function hasChatReasoning(message: Record<string, unknown>): boolean {
  return [message.reasoning_content, message.reasoning, message.thinking].some(value =>
    Boolean(string(value).trim()) || (Array.isArray(value) && value.length > 0),
  );
}

function hasReasoningUsage(value: unknown): boolean {
  const usage = record(value);
  return [record(usage.completion_tokens_details).reasoning_tokens, record(usage.output_tokens_details).reasoning_tokens]
    .some(tokens => typeof tokens === "number" && tokens > 0);
}

function responseIncompleteReason(value: unknown): StatelessModelFailure {
  const detail = record(value);
  if (detail.reason === "max_output_tokens" || detail.reason === "max_tokens") return "output_truncated";
  if (detail.reason === "content_filter") return "invalid_message";
  return "incomplete_response";
}

function nativeReply(value: unknown, protocol: UpstreamApiCompat): ModelReply {
  const body = record(value);
  if (!Object.keys(body).length) throw new StatelessModelResponseError("invalid_message");
  if (body.error) throw new StatelessModelResponseError(classifyStatelessError(body));
  if (protocol === "openai_responses") {
    if (body.status === "failed") throw new StatelessModelResponseError(classifyStatelessError(body));
    if (body.status === "incomplete") throw new StatelessModelResponseError(responseIncompleteReason(body.incomplete_details));
    if (typeof body.output_text !== "string" && !Array.isArray(body.output) && body.status !== "completed")
      throw new StatelessModelResponseError("invalid_message");
    const output = Array.isArray(body.output) ? body.output : [];
    const replies = output.map(item => readContents(record(item).content));
    return {
      text: string(body.output_text) || replies.map(reply => reply.text).filter(Boolean).join("\n"),
      reasoning: hasReasoningUsage(body.usage) || output.some(item => record(item).type === "reasoning") || replies.some(reply => reply.reasoning),
    };
  }
  if (protocol === "openai_chat_completions") {
    if (!Array.isArray(body.choices)) throw new StatelessModelResponseError("invalid_message");
    const choice = record(body.choices[0]);
    if (choice.finish_reason === "length") throw new StatelessModelResponseError("output_truncated");
    if (choice.finish_reason === "content_filter") throw new StatelessModelResponseError("invalid_message");
    const message = record(choice.message);
    if (message.refusal) throw new StatelessModelResponseError("invalid_message");
    const content = readContents(message.content);
    return { text: content.text, reasoning: content.reasoning || hasChatReasoning(message) || hasReasoningUsage(body.usage) };
  }
  if (body.stop_reason === "max_tokens") throw new StatelessModelResponseError("output_truncated");
  if (body.stop_reason === "refusal") throw new StatelessModelResponseError("invalid_message");
  if (typeof body.content !== "string" && !Array.isArray(body.content))
    throw new StatelessModelResponseError("invalid_message");
  return readContents(body.content);
}

export async function readStatelessModelReply(
  response: Response,
  protocol: UpstreamApiCompat,
  onTextDelta?: (delta: string, text: string) => void,
): Promise<ModelReply> {
  if (response.status === 204 || response.status === 205) return { text: "", reasoning: false };
  if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
    let value: unknown;
    try {
      value = await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) throw new StatelessModelResponseError("invalid_message");
      throw error;
    }
    const reply = nativeReply(value, protocol);
    const text = reply.text.trim();
    if (text) onTextDelta?.(text, text);
    return { ...reply, text };
  }
  const reader = response.body.getReader();
  let text = "";
  let reasoning = false;
  let completed = false;
  let terminal = false;
  const emit = (delta: string) => {
    if (!delta) return;
    text += delta;
    onTextDelta?.(delta, text);
  };
  const consume = (data: string) => {
    if (data === "[DONE]") {
      if (protocol === "openai_responses" && !completed) throw new StatelessModelResponseError("incomplete_response");
      completed = true;
      terminal = true;
      return;
    }
    const event = record(parseStatelessErrorBody(data));
    if (!Object.keys(event).length) throw new StatelessModelResponseError("invalid_message");
    if (event.type === "error" || event.type === "response.failed") {
      throw new StatelessModelResponseError(classifyStatelessError(event.error ? event : event.response ?? event));
    }
    if (event.type === "response.incomplete") {
      throw new StatelessModelResponseError(responseIncompleteReason(record(event.response).incomplete_details ?? event.incomplete_details));
    }
    if (protocol === "openai_responses") {
      if (event.type === "response.output_text.delta") emit(string(event.delta));
      if (event.type === "response.refusal.delta") throw new StatelessModelResponseError("invalid_message");
      if (event.type === "response.output_item.added" && record(event.item).type === "reasoning") reasoning = true;
      if (typeof event.type === "string" && event.type.startsWith("response.reasoning")) reasoning = true;
      if (event.type === "response.completed") {
        const final = nativeReply(event.response, protocol);
        reasoning ||= final.reasoning;
        if (!text.trim()) emit(final.text);
        completed = true;
        terminal = true;
      }
    } else if (protocol === "anthropic") {
      const delta = record(event.delta);
      if (event.type === "content_block_start") {
        const block = readContents([event.content_block]);
        reasoning ||= block.reasoning;
        emit(block.text);
      }
      if (event.type === "content_block_delta") {
        if (delta.type === "text_delta") emit(string(delta.text));
        if (delta.type === "thinking_delta" || delta.type === "signature_delta") reasoning = true;
      }
      if (event.type === "message_delta" && delta.stop_reason === "max_tokens") throw new StatelessModelResponseError("output_truncated");
      if (event.type === "message_delta" && delta.stop_reason === "refusal") throw new StatelessModelResponseError("invalid_message");
      if (event.type === "message_stop") {
        completed = true;
        terminal = true;
      }
    } else {
      const choice = record(Array.isArray(event.choices) ? event.choices[0] : undefined);
      if (choice.finish_reason === "length") throw new StatelessModelResponseError("output_truncated");
      if (choice.finish_reason === "content_filter") throw new StatelessModelResponseError("invalid_message");
      const delta = record(choice.delta);
      if (delta.refusal) throw new StatelessModelResponseError("invalid_message");
      const content = readContents(delta.content);
      reasoning ||= content.reasoning || hasChatReasoning(delta) || hasReasoningUsage(event.usage);
      emit(content.text);
      if (choice.finish_reason === "stop" || choice.finish_reason === "tool_calls") completed = true;
    }
  };
  const parser = new IncrementalSseParser();
  const consumeFrames = (frames: ReturnType<IncrementalSseParser["push"]>) => {
    for (const frame of frames) {
      if (terminal) break;
      if (frame.data.trim()) consume(frame.data);
    }
  };
  try {
    while (!terminal) {
      const { done, value } = await reader.read();
      if (done) break;
      consumeFrames(parser.push(value));
    }
    consumeFrames(parser.finish());
    if (!completed) throw new StatelessModelResponseError("incomplete_response");
    return { text: text.trim(), reasoning };
  } catch (error) {
    if (error instanceof StatelessModelResponseError) throw error;
    throw new StatelessModelResponseError("incomplete_response");
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
