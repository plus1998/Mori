import { isDeepStrictEqual } from "node:util";
import type { MoriAssistantSettings } from "../shared/mori-assistant";
import type { OperatorPolicyBundle } from "../shared/im-operator";

/** Existing records keep their original fields for pending work and historical reads.
 * Current settings IPC may omit them or round-trip the same value, never change them.
 */
function keepReadOnly<T extends object>(raw: unknown, previous: T, keys: readonly (keyof T)[]): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const next = { ...raw } as Record<string, unknown>;
  for (const name of keys) {
    const key = String(name);
    if (Object.hasOwn(next, key) && !isDeepStrictEqual(next[key], previous[name]))
      throw new Error("旧版独立执行和路由设置仅用于历史记录，不能修改。");
    next[key] = previous[name];
  }
  return next;
}
export function currentAssistantSettingsInput(raw: unknown, previous: MoriAssistantSettings): unknown {
  return keepReadOnly(raw, previous, [
    "routingMode",
    "subtasksEnabled",
    "subtaskLimit",
    "subtaskAgent",
    "subtaskProfiles",
    "defaultSubtaskProfile",
  ]);
}
export function currentPolicyInput(raw: unknown, previous: OperatorPolicyBundle): unknown {
  return keepReadOnly(raw, previous, ["llmPrompt", "systemOneQuestions", "thresholds"]);
}
