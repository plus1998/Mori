/** Mori queue controls act on the exact revision that the user saw; never silently retarget an active turn. */
export type MoriQueueControl = { assistantId: string; followUpId: string; expectedContentVersion: number };
export type MoriQueueEdit = MoriQueueControl & { prompt: string };
export interface MoriQueueReorder {
  assistantId: string;
  followUpIds: string[];
  expectedVersions: Record<string, number>;
}

const invalid = () => new Error("排队消息已更新，请刷新后再试。");
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === "string" && v.length <= 256 && !!v.trim();
const version = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

export function readQueueControl(v: unknown): MoriQueueControl {
  if (!record(v) || !id(v.assistantId) || !id(v.followUpId) || !version(v.expectedContentVersion))
    throw invalid();
  return {
    assistantId: v.assistantId,
    followUpId: v.followUpId,
    expectedContentVersion: v.expectedContentVersion,
  };
}
export function readQueueEdit(v: unknown): MoriQueueEdit {
  const base = readQueueControl(v);
  if (!record(v) || typeof v.prompt !== "string" || !v.prompt.trim()) throw invalid();
  return { ...base, prompt: v.prompt };
}
export function readQueueReorder(v: unknown): MoriQueueReorder {
  if (!record(v) || !id(v.assistantId) || !Array.isArray(v.followUpIds) || !record(v.expectedVersions))
    throw invalid();
  const ids = v.followUpIds;
  const versions = v.expectedVersions;
  if (
    !ids.every(id) ||
    new Set(ids).size !== ids.length ||
    Object.keys(versions).length !== ids.length ||
    !ids.every((k) => Object.hasOwn(versions, k) && version(versions[k]))
  )
    throw invalid();
  return {
    assistantId: v.assistantId,
    followUpIds: ids,
    expectedVersions: Object.fromEntries(ids.map((k) => [k, versions[k] as number])),
  };
}
