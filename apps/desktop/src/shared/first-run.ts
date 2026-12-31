/** Local presentation state only. Never confers model, account, channel or project permission. */
export type FirstRunKind = "software" | "assistant";
export type FirstRunOutcome = "completed" | "skipped";
export type FirstRunStatus = "pending" | FirstRunOutcome | "existing";
export interface FirstRunState {
  software: FirstRunStatus;
  assistant: FirstRunStatus;
}

export const FIRST_RUN_CHANNELS = {
  get: "app:first-run-state:get",
  finish: "app:first-run-state:finish",
} as const;

export function isFirstRunKind(value: unknown): value is FirstRunKind {
  return value === "software" || value === "assistant";
}
export function isFirstRunOutcome(value: unknown): value is FirstRunOutcome {
  return value === "completed" || value === "skipped";
}
