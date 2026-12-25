import { setTimeout as delay } from "node:timers/promises";
import type { MoriAssistantMessageSource } from "../shared/mori-assistant";
import { AssistantSteerError, type AssistantTool } from "./mori-assistant-session";

const dispatchTools = new Set(["mori_start_task", "mori_start_subtask"]);

/** Dispatch is optional. A Feishu turn always needs the text reply route promised in the prompt. */
export function requiredAssistantTools(tools: AssistantTool[], source?: MoriAssistantMessageSource) {
  const required = tools.filter(({ name }) => dispatchTools.has(name)).map(({ name }) => name);
  if (source === "feishu") {
    if (!tools.some(({ name }) => name === "mori_im_send_message"))
      throw new AssistantSteerError("飞书回复工具 mori_im_send_message 未授权，消息未提交给模型。", false);
    required.unshift("mori_im_send_message");
    if (tools.some(({ name }) => name === "mori_im_send_card")) required.push("mori_im_send_card");
    if (tools.some(({ name }) => name === "mori_im_send_image")) required.push("mori_im_send_image");
    if (tools.some(({ name }) => name === "mori_im_send_file")) required.push("mori_im_send_file");
  }
  return required;
}

export function checkAssistantTools(agent: string, required: string[], available: readonly string[]) {
  const missing = required.filter((name) => !available.includes(name));
  if (missing.length)
    throw new AssistantSteerError(`${agent} 未加载工具 ${missing.join("、")}，消息未提交给模型。`, false);
}

/** Only wait for a pending handshake. Never retry a turn or invoke a tool as a probe. */
export async function waitForAssistantTools(
  agent: string,
  required: string[],
  signal: AbortSignal,
  ready: () => boolean | Promise<boolean>,
) {
  if (!required.length) return;
  signal.throwIfAborted();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  let rejectWait!: (error: Error) => void;
  const interrupted = new Promise<never>((_, reject) => { rejectWait = reject; });
  const stop = () => rejectWait(signal.aborted ? signal.reason : new Error(
    `${agent} 等待工具 ${required.join("、")} 加载超时，消息未提交给模型。`,
  ));
  deadline.addEventListener("abort", stop, { once: true });
  try {
    while (!(await Promise.race([ready(), interrupted]))) {
      await Promise.race([delay(100), interrupted]);
    }
  } finally {
    deadline.removeEventListener("abort", stop);
  }
}
