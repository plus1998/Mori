import type { DispatchJobStatus } from "./im-operator";
import type { ThreadStatus } from "./ipc";

export const WORK_EVENTS = {
  completed: "Agent 完成",
  failed: "执行失败",
  blocked: "执行阻塞",
  awaiting_plan: "等待计划确认",
  waiting_owner: "需要主人决策",
  awaiting_reply_review: "等待外发审核",
  cancelled: "执行取消",
} as const;
export const EXECUTION_LABELS = {
  ...WORK_EVENTS,
  queued: "已排队",
  starting: "正在启动",
  running: "正在执行",
  idle: "会话空闲",
} satisfies Record<DispatchJobStatus | ThreadStatus, string>;

export const WORK_ACTIONS = {
  auto: "由助理验收",
  review: "转为等我处理",
  active: "转为推进中",
  log: "只记日志",
} as const;
export type WorkEvent = keyof typeof WORK_EVENTS;
export type WorkAction = keyof typeof WORK_ACTIONS;
export type WorkRules = Record<WorkEvent, WorkAction>;
export interface WorkExecution {
  topicSpecRevision?: number;
  topicAttempt?: string;
  key: string;
  status: DispatchJobStatus | ThreadStatus;
  projectPath?: string;
  // Only an item created for this execution can be settled automatically.
  standalone?: boolean;
  subtaskId?: string;
  review?: "accepted" | "rework" | "failed";
  reworkOf?: string;
  threadId?: string;
  sourceThreadId?: string;
  dispatchJobId?: string;
  requestCardId?: string;
  worktreePath?: string;
  branch?: string;
  todoId?: string;
}
export function isWorkEvent(value: string): value is WorkEvent {
  return Object.hasOwn(WORK_EVENTS, value);
}
