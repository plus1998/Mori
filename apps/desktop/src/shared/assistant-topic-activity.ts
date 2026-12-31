import type { TopicLeaseRecoveryState } from "./mori-topic";
/** Renderer contract: logical references are opaque and never shown or sent to an executor. */
export const topicActivityControls = [
  "append",
  "revise",
  "stop",
  "resume",
  "answer",
  "approve",
  "reject",
  "recover",
  "review",
  "waive_review",
  "retry_review",
  "move",
  "cancel_future",
] as const;
export type TopicActivityControl = (typeof topicActivityControls)[number];
export type TopicActivityStage =
  | "received"
  | "queued"
  | "running"
  | "decision"
  | "review"
  | "review_pending"
  | "user_review"
  | "done"
  | "stopping"
  | "stopped"
  | "historical"
  | "blocked"
  | "reconcile"
  | "changes";
export interface TopicActivityCommand {
  threadId: string;
  topicId: string;
  itemId: string;
  expectedRevision: number;
  expectedSpecRevision: number;
  commandId: string;
  action: TopicActivityControl;
  text?: string;
  targetTopicId?: string;
  decisionToken?: string;
  /** Opaque CAS guards identifying one real execution or the exact stoppable set. */
  branchToken?: string;
  stopAllToken?: string;
}
export interface TopicActivityBranch {
  token: string;
  title: string;
  stage: TopicActivityStage;
  actions: TopicActivityControl[];
  decision?: TopicActivityRuntimeFacts["decision"];
  progress?: string;
  result?: string;
  files?: string[];
  inputStatus?: TopicActivityRuntimeFacts["inputStatus"];
  previousVersion?: boolean;
  /** Current native turn evidence, not just a persisted running label. */
  activeExecution?: true;
}
export interface TopicActivityRuntimeFacts {
  actions: TopicActivityControl[];
  decision?: { token: string; kind: "question" | "approval"; prompt: string; detail?: string };
  /** Explicit original owner handoff, never inferred from awaiting_review or native success. */
  ownerReview?:{token:string;prompt:string};
  /** Original human obligation: current exact owner may explicitly waive it, even during rework. */
  ownerReviewHold?:{token:string;prompt:string};
  /** The one automatic review ended without a conclusion or its receipt is uncertain. */
  reviewRecovery?:{state:"no_conclusion"|"unknown";token?:string};
  progress?: string;
  result?: string;
  files?: string[];
  inputStatus?: "submitted" | "accepted" | "consumed" | "unknown" | "rejected";
  stopPending?: boolean;
  branches?: TopicActivityBranch[];
  activeExecution?: true;
  stopAllToken?: string;
}
export interface TopicActivityItem extends TopicActivityRuntimeFacts {
  id: string;
  title: string;
  objective: string;
  revision: number;
  specRevision: number;
  stage: TopicActivityStage;
  nextFollowUpAt?: string;
  moveTargets?: string[];
  timeline: Array<{ at: string; summary: string }>;
}
export interface TopicActivityGroup {
  id: string;
  title: string;
  summary: string;
  open: boolean;
  leaseRecovery?: TopicLeaseRecoveryState;
  items: TopicActivityItem[];
}
/** Minimum read view for an original project thread; key is an opaque stale-binding guard, not authority. */
export interface BoundProjectGoal {
  bindingKey: string;
  topicTitle: string;
  title: string;
  objective: string;
  revision: number;
  specRevision: number;
}
export interface ProjectGoalRevision {
  bindingKey: string;
  expectedRevision: number;
  expectedSpecRevision: number;
  commandId: string;
  text: string;
}
export interface TopicActivityView {
  topics: TopicActivityGroup[];
}
/** Owner desktop navigation, separate from the selected conversation's mutation API. */
export interface TopicSidebarSession {
  threadId: string;
  title: string;
  kind: "conversation" | "project";
  platform?: "desktop"|"feishu"|"wechat";
  state?: "current" | "retired" | "interrupted";
}
/** A specifically evidenced user action, not a general unfinished status. */
export interface TopicSidebarAttention {kind:"decision"|"review";prompt:string}
export interface TopicSidebarView {
  topics: Array<{
    id: string;
    title: string;
    summary?: string;
    updatedAt: string;
    /** Only explicitly settled work gets a historical bucket. Never infer completion from a native success. */
    completedAt?: string;
    unfinished: boolean;
    /** At least one actual, currently working native execution or Main review. */
    inProgress?: true;
    /** Migration metadata with no current execution/real work, presented read-only. */
    historyOnly?: boolean;
    open: boolean;
    leaseRecovery?: TopicLeaseRecoveryState;
    sessions: TopicSidebarSession[];
    /** Exact original scope for item detail/authorization, NOT an execution
     * conversation. The UI never renders this as a linked session. */
    detailContext?: {platform:"desktop"|"feishu"|"wechat";threadId?:string;state?:"current"|"retired"|"interrupted"};
    items: Array<{ id: string; title: string; stage: TopicActivityStage; progress?:string;activeExecution?:true;attention?:TopicSidebarAttention }>;
  }>;
  unassigned: TopicSidebarSession[];
}
/** Read-only natural conversation page, authorized by the current Activity projection. */
export interface TopicSidebarHistory {
  session: TopicSidebarSession;
  historyRevision?: number;
  olderCursor?: string;
  messages: Array<{
    key: string;
    role: "user"|"assistant";
    body: string;
    at?: string;
    source?: string;
    attachmentCount?: number;
  }>;
}
export type JevClassification =
  | { status: "classified"; related: number; urgent: number; correction: number; risk: number }
  | { status: "unavailable"; reason: string };

export function validateTopicActivityCommand(value: unknown): TopicActivityCommand {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("事项操作参数无效。");
  const v = value as Record<string, unknown>;
  const keys = ["threadId", "topicId", "itemId", "commandId"];
  if (
    keys.some((k) => typeof v[k] !== "string" || !(v[k] as string).trim() || (v[k] as string).length > 256) ||
    ["expectedRevision", "expectedSpecRevision"].some(
      (k) => !Number.isSafeInteger(v[k]) || Number(v[k]) < 1,
    ) ||
    !topicActivityControls.includes(v.action as TopicActivityControl)
  )
    throw new Error("事项已发生变化，请刷新后再试。");
  if (v.text !== undefined && (typeof v.text !== "string" || v.text.length > 32000))
    throw new Error("请核对事项内容。");
  if (
    ["append", "revise", "answer"].includes(String(v.action)) &&
    (typeof v.text !== "string" || !v.text.trim())
  )
    throw new Error("请填写要提交的内容。");
  if (
    v.action === "move" &&
    (typeof v.targetTopicId !== "string" ||
      !v.targetTopicId.trim() ||
      v.targetTopicId.length > 256 ||
      v.targetTopicId === v.topicId)
  )
    throw new Error("请选择另一个可见的话题。");
  if (
    ["approve", "reject", "answer", "review", "waive_review", "retry_review"].includes(String(v.action)) &&
    (typeof v.decisionToken !== "string" || !v.decisionToken.trim() || v.decisionToken.length > 1024)
  )
    throw new Error("此问题或审批已改变，请查看最新内容。");
  for(const key of ["branchToken","stopAllToken"])
    if(v[key]!==undefined&&(typeof v[key]!=="string"||!(/^[a-f0-9]{64}$/).test(v[key] as string)))
      throw Error("原执行已改变，请重新选择。");
  if((v.branchToken!==undefined&&!["append","revise","stop","resume","approve","reject","answer"].includes(String(v.action)))||
    (v.stopAllToken!==undefined&&(v.action!=="stop"||v.branchToken!==undefined)))
    throw Error("原执行已改变，请重新选择。");
  return {
    ...(typeof v.branchToken==="string"?{branchToken:v.branchToken}:{}),
    ...(typeof v.stopAllToken==="string"?{stopAllToken:v.stopAllToken}:{}),
    threadId: v.threadId as string,
    topicId: v.topicId as string,
    itemId: v.itemId as string,
    commandId: v.commandId as string,
    action: v.action as TopicActivityControl,
    expectedRevision: Number(v.expectedRevision),
    expectedSpecRevision: Number(v.expectedSpecRevision),
    ...(typeof v.text === "string" ? { text: v.text } : {}),
    ...(v.action === "move" ? { targetTopicId: v.targetTopicId as string } : {}),
    ...(["approve", "reject", "answer", "review", "waive_review", "retry_review"].includes(String(v.action))
      ? { decisionToken: v.decisionToken as string }
      : {}),
  };
}

/** Local owner approval view; source and destination are independently verified by the IM host. */
export interface TopicShareCandidate {
  candidateId: string;
  sourceName: string;
  targetName: string;
  summary: string;
  sourceTopicName: string;
  itemName: string;
  targetTopicName?: string;
  state: "ready" | "awaiting_target" | "ambiguous" | "sent" | "unknown" | "failed";
}
export interface TopicShareSendResult {
  sent: boolean;
  messageId?: string;
  state: string;
}
