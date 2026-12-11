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
  enabled: boolean;
  status: "idle" | "running" | "waiting" | "error";
  hasFeishuChannel: boolean;
  feishuStatus?: ChannelConnectionState;
  hasWechatChannel?: boolean;
  pendingApprovalCount?: number;
}

export interface CreateWorkAssistantInput {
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
  updateMeta: "mori-assistants:update-meta",
  delete: "mori-assistants:delete",
  activeGet: "mori-assistants:active-get",
  activeSet: "mori-assistants:active-set",
  changed: "mori-assistants:changed",
} as const;
