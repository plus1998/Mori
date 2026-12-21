import type { AccountSelectionMode, RecommendedAccountPolicy } from "./recommended-accounts";

export const assistantAgents = ["codex", "antigravity", "claude", "pi", "grok"] as const;
export type AssistantAgent = (typeof assistantAgents)[number];

// Describes the current Mori adapters. Each session must also check its live turn before delivery.
export const assistantSteering = {
  codex: "confirmed",
  pi: "accepted",
  antigravity: "experimental",
  claude: "unsupported",
  grok: "unsupported",
} as const satisfies Record<AssistantAgent, string>;

export const workerResources = ["browser", "computer", "mcp", "files"] as const;
export type WorkerResource = (typeof workerResources)[number];

export interface WorkerProfile {
  name: string;
  agent: AssistantAgent;
  model: string;
  modelSource: "chatgpt" | "custom" | "acp" | "recommended";
  accountMode?: AccountSelectionMode;
  recommendedAccounts?: RecommendedAccountPolicy;
  accountId?: string;
  generation?: string;
  providerId?: string;
}

export type SubtaskAction = {
  action: "steer" | "cancel" | "resume" | "answer" | "approve" | "reject" | "recover" | "review" | "delete";
  taskId: string;
  runId: string;
  commandId: string;
  text?: string;
  questionId?: string;
};

export interface SubtaskView {
  taskId: string;
  runId: string;
  threadId: string;
  createdAt?: number;
  startedAt?: number;
  finishedAt?: number;
  agent: AssistantAgent;
  title: string;
  status:
    | "waiting"
    | "starting"
    | "running"
    | "question"
    | "stopping"
    | "completed"
    | "cancelled"
    | "failed"
    | "interrupted";
  progress: string;
  result?: string;
  question?: string;
  questionId?: string;
  workItemId?: string;
  profile?: string;
  model?: string;
  approvalDetail?: string;
  files?: string[];
  canRecover?: boolean;
  review?: "pending" | "reviewing" | "accepted" | "rework" | "failed";
  reviewText?: string;
  report?: "pending" | "sending" | "sent" | "unknown" | "failed";
  reportError?: string;
  inputs: Array<{
    id: string;
    text: string;
    status: "submitted" | "accepted" | "consumed" | "unknown" | "rejected";
  }>;
}

export function canDeleteSubtask(task: SubtaskView) {
  return (
    ["completed", "cancelled", "failed", "interrupted"].includes(task.status) &&
    task.review !== "pending" &&
    task.review !== "reviewing" &&
    task.report !== "pending" &&
    task.report !== "sending"
  );
}

/** Classifies control messages only. The host still checks principal, original thread and run. */
export function matchSubtaskCommand(body: string, quote?: string) {
  if (quote && /^(追加|停止|进度|回答|继续)(?:\s|$)/.test(body.trim())) {
    const ids = [...new Set(quote.toLowerCase().match(/\bs-[0-9a-f]{12}\b/g))];
    if (ids.length > 1) return "ambiguous";
    if (ids.length === 1) body = ids[0] + " " + body.trim();
  }
  return /^(S-[a-f0-9]{12})\s+(追加|停止|进度|回答|继续)(?:\s+([\s\S]*))?$/i.exec(body.trim());
}
