import type { ChannelConnectionState } from "./im-channel";

export type AssistantKind = "personal" | "work";
export type AssistantRoutingMode = "direct" | "triage";
export type AssistantProjectScopeMode = "all" | "allowlist";

export const PERSONAL_ASSISTANT_ID = "personal" as const;
export const DEFAULT_WORK_ASSISTANT_ID = "work_default" as const;

export interface AssistantGroupPeerCollaborationSettings {
  /** Allow other work assistants running on the same Mori instance to wake this assistant via @mention in a shared group. */
  enabled: boolean;
  /** Maximum consecutive peer-bot-to-peer-bot collaboration hops in a thread before circuit-breaking. */
  maxHops: number;
  /** Minimum cooldown seconds between consecutive peer-bot wakes in the same thread. */
  cooldownSeconds: number;
}

export const DEFAULT_GROUP_PEER_COLLABORATION: AssistantGroupPeerCollaborationSettings = {
  enabled: true,
  maxHops: 3,
  cooldownSeconds: 5,
};

export interface AssistantProfileRecord {
  id: string;
  kind: AssistantKind;
  name: string;
  roleTitle: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantProfileSummary extends AssistantProfileRecord {
  avatar?: import("./mori-avatar").AssistantPortrait | null;
  enabled: boolean;
  status: "idle" | "running" | "waiting" | "error";
  hasFeishuChannel: boolean;
  feishuStatus?: ChannelConnectionState;
  hasWechatChannel?: boolean;
  pendingApprovalCount?: number;
  /** Non-destructive removal is blocked while genuine work/approval/delivery remains unresolved. */
  removalBlocked?: boolean;
}

export interface CreateWorkAssistantInput {
  avatar?: import("./mori-avatar").AssistantPortrait | null;
  name: string;
  roleTitle?: string;
  description?: string;
  instructions?: string;
  /** Optional preset template ID for quick onboarding. */
  templateId?: "blank" | "developer" | "product" | "ops";
}

export interface UpdateAssistantProfileInput {
  assistantId: string;
  name?: string;
  roleTitle?: string;
  description?: string;
}

export interface DeleteWorkAssistantInput {
  assistantId: string;
  deleteData?: boolean;
}

export interface AssistantChangedEvent {
  assistantId?: string;
  reason: "registry" | "assistant" | "operator";
}

export const ASSISTANT_ID_PATTERN = /^(?:personal|work_[a-z0-9][a-z0-9_-]{1,39})$/;

export function isValidAssistantId(value: unknown): value is string {
  return typeof value === "string" && ASSISTANT_ID_PATTERN.test(value.trim());
}

export function isPersonalAssistantId(assistantId: string | undefined | null): boolean {
  return !assistantId || assistantId === PERSONAL_ASSISTANT_ID;
}

export function normalizeAssistantId(assistantId?: string | null): string {
  const trimmed = typeof assistantId === "string" ? assistantId.trim() : "";
  if (!trimmed) return PERSONAL_ASSISTANT_ID;
  if (!ASSISTANT_ID_PATTERN.test(trimmed)) {
    throw new Error(`无效的助理标识：${trimmed}`);
  }
  return trimmed;
}

export function defaultFeishuChannelIdForAssistant(assistantId: string): string {
  const id = normalizeAssistantId(assistantId);
  if (id === DEFAULT_WORK_ASSISTANT_ID) return "feishu:default";
  return `feishu:${id}`;
}

export function normalizeGroupPeerCollaborationSettings(
  input: unknown,
): AssistantGroupPeerCollaborationSettings {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ...DEFAULT_GROUP_PEER_COLLABORATION };
  }
  const raw = input as Record<string, unknown>;
  const enabled =
    typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_GROUP_PEER_COLLABORATION.enabled;
  const maxHopsRaw =
    typeof raw.maxHops === "number" && Number.isFinite(raw.maxHops)
      ? Math.round(raw.maxHops)
      : DEFAULT_GROUP_PEER_COLLABORATION.maxHops;
  const cooldownRaw =
    typeof raw.cooldownSeconds === "number" && Number.isFinite(raw.cooldownSeconds)
      ? Math.round(raw.cooldownSeconds)
      : DEFAULT_GROUP_PEER_COLLABORATION.cooldownSeconds;
  return {
    enabled,
    maxHops: Math.max(1, Math.min(5, maxHopsRaw)),
    cooldownSeconds: Math.max(0, Math.min(300, cooldownRaw)),
  };
}

export const MORI_ASSISTANTS_CHANNELS = {
  list: "mori-assistants:list",
  create: "mori-assistants:create",
  groups: "mori-assistants:feishu-groups",
  workGroupFeed: "mori-assistants:work-group-feed",
  updateMeta: "mori-assistants:update-meta",
  delete: "mori-assistants:delete",
  activeGet: "mori-assistants:active-get",
  activeSet: "mori-assistants:active-set",
  changed: "mori-assistants:changed",
} as const;

export const WORK_ASSISTANT_TEMPLATES: Record<
  NonNullable<CreateWorkAssistantInput["templateId"]>,
  { roleTitle: string; description: string; instructions: string }
> = {
  blank: {
    roleTitle: "工作助理",
    description: "",
    instructions:
      "使用中文，专业、清晰、简洁地协作。基于授权知识库、记忆和项目边界开展工作；涉及写代码或敏感操作严格遵守审批规范，只有工具执行成功后才能确认完成。",
  },
  developer: {
    roleTitle: "研发伙伴",
    description: "负责代码分析、故障排查、PR 审查与工程任务派发。",
    instructions:
      "你是团队的研发工作伙伴。回答技术问题时严谨准确，优先基于本助理的知识库、记忆和授权项目开展排查；改代码或执行工程任务优先派发项目 Agent，绝不编造未核实的代码细节。",
  },
  product: {
    roleTitle: "产品与文档伙伴",
    description: "负责需求澄清、PRD 整理、业务规则沉淀与文档维护。",
    instructions:
      "你是团队的产品与文档工作伙伴。擅长梳理需求背景、验收标准与业务规则，积极利用本助理知识库和记忆回答团队咨询，并协助将结论整理沉淀为清晰文档。",
  },
  ops: {
    roleTitle: "运维与测试伙伴",
    description: "负责故障定位、发布核对、测试回归与巡检追踪。",
    instructions:
      "你是团队的运维与测试工作伙伴。注重证据与复现步骤，遇到异常清晰报告根因与影响范围，严格遵守审批红线，不擅自执行未授权的生产变更。",
  },
};
