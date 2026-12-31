import type { ConversationFeedWindow } from "./conversation-feed-window";
import type { ConversationMessage } from "@eco/shared";
import type { ComputerUseActionApprovalMode } from "./computer-use";
import type { AssistantPortrait } from "./mori-avatar";
import type { MoriPetActionOverrides } from "./mori-pet-actions";
import type { ThinkingEffort, ThreadPendingFollowUp, ThreadSummary } from "./ipc";
import type { PendingContextHandoffSummary } from "./thread-context-handoff";
import type { OpenAIAccount } from "./openai-account";
import type { ScheduleDefinition, ScheduleOccurrence } from "./scheduling";
import type { MoriScheduledFeishuTarget } from "./mori-scheduled-action";
import type { MoriVaultApprovalMode, MoriVaultSavePromptRequest } from "./mori-vault";
import {
  type AssistantGroupPeerCollaborationSettings,
  type AssistantKind,
  type AssistantProjectScopeMode,
  type AssistantRoutingMode,
  DEFAULT_GROUP_PEER_COLLABORATION,
  PERSONAL_ASSISTANT_ID,
} from "./mori-assistants";
import {
  type AccountSelectionMode,
  cloneRecommendedAccountPolicy,
  DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
  type RecommendedAccountPolicy,
} from "./recommended-accounts";
import { MORI_BROWSER_SCOPE_ID } from "./browser";

export type MoriMcpApprovalMode = "always_ask" | "always_allow";
export const EGO_LITE_GUIDE_URL = "https://github.com/citrolabs/ego-lite#quick-start";

export type MoriAssistantNoticeKind = "completion" | "approval" | "question" | "reminder";

export interface MoriAssistantNotice {
  id: number;
  kind: MoriAssistantNoticeKind;
  title: string;
  body: string;
  threadId: string;
  pending: number;
  attentionId?: string;
  revision?: string;
}

export interface MoriAssistantSettings {
  agent: import("./assistant-subtask").AssistantAgent;
  /** Read-only legacy values preserved for migration and already-bound work. Not an independent configuration surface. */
  subtaskAgent: import("./assistant-subtask").AssistantAgent | "inherit";
  subtasksEnabled: boolean;
  subtaskLimit: number;
  subtaskProfiles: import("./assistant-subtask").WorkerProfile[];
  defaultSubtaskProfile: string;
  accountMode: AccountSelectionMode;
  recommendedAccounts: RecommendedAccountPolicy;
  grokAccountId: string;
  grokVersion: string;
  grokModel: string;
  agyAccountId: string;
  agyGeneration: string;
  agyModel: string;
  enabled: boolean;
  builtInBrowserEnabled: boolean;
  name: string;
  avatar: AssistantPortrait | null;
  instructions: string;
  workspaceGitRemote: string;
  modelSource: "chatgpt" | "custom";
  providerId: string;
  model: string;
  reasoningEffort: ThinkingEffort;
  /** Ordered account pool used independently by the assistant's ChatGPT connection. */
  accountIds: string[];
  /** Stable IDs of MCP servers explicitly assigned to Mori. */
  mcpServerIds: string[];
  /** Mori-only server permissions. Missing entries require confirmation for every call. */
  mcpApprovalModes: Record<string, MoriMcpApprovalMode>;
  /** Controls whether Mori Assistant must prompt before writing or updating vault entries. */
  vaultWriteApprovalMode: MoriVaultApprovalMode;
  /** Settings keys of user-level Skills explicitly assigned to Mori (SkillInfo.settingsKey). */
  skillKeys: string[];
  autoSwitchAccounts: boolean;
  floatingEnabled: boolean;
  petKey: string;
  petSizes: Record<string, number>;
  petActions: Record<string, MoriPetActionOverrides>;
  backgroundEnabled: boolean;
  shortcut: string;
  wechatEnabled: boolean;
  /** Role title shown in multi-assistant switcher & peer collaboration identity. */
  roleTitle: string;
  /** Short role responsibility description. */
  roleDescription: string;
  /** Historical v1 setting. New normal requests enter the durable assistant inbox. */
  routingMode: AssistantRoutingMode;
  /** Project visibility scope: "all" (personal default) vs "allowlist" (work default). */
  projectScopeMode: AssistantProjectScopeMode;
  /** Per-assistant opt-in for local Computer Use (default true for personal, false for work). */
  computerUseEnabled: boolean;
  /** Guardrails when multiple work assistants collaborate inside the same Feishu group. */
  groupPeerCollaboration: AssistantGroupPeerCollaborationSettings;
}

export interface MoriAssistantSession {
  threadId: string;
  title: string;
  createdAt: string;
  imPlatform?: "feishu" | "wechat";
  introducedChannels?: ("wechat" | "feishu")[];
}

export type MoriAssistantMessageSource = "desktop" | "wechat" | "feishu" | "task" | "schedule";

export interface MoriScheduledDelivery {
  occurrenceKey:string;
  itemId:string;
  topicId:string;
  specRevision:number;
  primarySubscriptionId:string;
  subscriptionIds:string[];
}
/** Host-verified older business request selected in this exact pure-mention turn. */
export interface MoriFeishuBusinessReply {
  messageId:string; sourceRef:string; inboxKey:string; contentVersion:number;
  /** Verified original business message explicitly asked not to be replied to. */
  noReply?:true;
}
export interface MoriAssistantImMessageMeta {
  /** Internal result wake only; original platformMessageId remains the trigger. */
  topicResultReply?: true;
  /** Exact durable SessionBus result wake; distinct work results do not coalesce. */
  topicResultReplyId?:string;
  /** Host-resolved original Task subscription, never model-supplied. */
  topicResultSubscriptionId?:string;
  topicResultSource?:MoriFeishuBusinessReply;
  /** Distinguish explicit user silence from merely discretionary ingress. */
  explicitNoFeishuReply?:true;
  topicResultReplyBlocked?:"suppressed"|"unverified";
  businessReplyTarget?: MoriFeishuBusinessReply;
  /** Trusted host-only occurrence and exact reply subscriptions, never tool args. */
  scheduledDelivery?:MoriScheduledDelivery;
  /** Verified at ingress: direct, standalone text with no quote or attachment. */
  standaloneFeishuText?: true;
  requireFeishuReply?: boolean;
  /** Ordinary ingress: the Agent decides whether to reply; keep receipt/origin
   * tracking without synthesizing a second model turn just to force a reply. */
  agentChoosesReply?: true;
  /** Host verified an uncertain, authorized group continuation. No automatic reply. */
  ambientReview?: true;
  platform: "feishu" | "wechat" | string;
  channelId?: string;
  chatType: "group" | "direct";
  chatId?: string;
  chatName?: string;
  platformMessageId?: string;
  inThread?: boolean;
  senderPlatformId?: string;
  senderDisplayName?: string;
  senderIsOwner?: boolean;
  mentionedBot?: boolean;
  mentionCandidateIds?: string[];
  gateOutcome?: string;
  workScope?: string;
  targetProjectName?: string;
  recalledMemoryCount?: number;
  recalledKnowledgeCount?: number;
}

export type MoriAssistantRequester =
  | "owner"
  | { channelId: string; senderPlatformId: string; expectedPrincipalId?: string; group?: true };

export interface MoriAssistantState {
  version: 1;
  settings: MoriAssistantSettings;
  sessions: MoriAssistantSession[];
  currentThreadId?: string;
  /** The single persistent owner desktop composer target; history selection is independent. */
  primaryDesktopThreadId?: string;
  /** Set only when an actual desktop entry is created or revalidated, never from legacy selection. */
  primaryDesktopEntryVersion?: 1;
  draft: string;
  taskIds: string[];
  /** Requesters are independent of taskOrigins, which only controls notification delivery. */
  taskRequesters?: Record<string, MoriAssistantRequester>;
  taskOrigins?: Record<string,
    | { channel: "desktop" | "wechat"; messageId?: string }
    | { channel: "feishu"; feishu: MoriScheduledFeishuTarget; sourceThreadId: string; requestId: string }
  >;
  wechatCompletionReceipts?: Record<string, string>;
  sourceByMessage: Record<string, MoriAssistantMessageSource>;
  /** Exact permitted native-context fingerprint, never used as a grant on its own. */
  topicContextsByThread?: Record<string,string>;
  topicDecisionThreadBySource?: Record<string,string>;
  topicProjectExecutions?: Record<string, {
    origin: import("../main/mori-assistant-subtasks").SubtaskOrigin;
    executionKey:string;
    attempt:string;
    requestId?:string;
    stopBusId?:string;
    lease?:import("../main/session-execution-resources").SessionExecutionLease;
  }>;
  imMessageMetaByMessage?: Record<string, MoriAssistantImMessageMeta>;
  /** Maps an IM chat key (`channelId::chatId`) to its dedicated assistant conversation threadId. */
  imSessionByKey?: Record<string, string>;
  ballPosition?: { x: number; y: number };
}

export interface MoriAssistantPendingInput {
  id: string;
  kind: "question" | "approval" | "vault_save";
  title: string;
  detail?: string;
  vaultSave?: MoriVaultSavePromptRequest;
  questions?: Array<{
    id: string;
    header: string;
    question: string;
    options?: Array<{ label: string; description: string }>;
  }>;
}

export interface MoriComputerUseStatus {
  enabled: boolean;
  available: boolean;
  reason?: string;
  engine?: import("./computer-use").ComputerUseEngine;
  actionApprovalMode: ComputerUseActionApprovalMode;
}

export interface MoriAssistantSnapshot {
  assistantId?: string;
  assistantKind?: AssistantKind;
  browserScopeId?: string;
  activeThreadId?: string;
  schedules: ScheduleDefinition[];
  scheduledOccurrences: ScheduleOccurrence[];
  settings: MoriAssistantSettings;
  sessions: MoriAssistantSession[];
  currentThreadId?: string;
  /** The single persistent owner desktop composer target; history selection is independent. */
  primaryDesktopThreadId?: string;
  draft: string;
  messages: ConversationMessage[];
  feed?: ConversationFeedWindow;
  pendingContextHandoff?: PendingContextHandoffSummary;
  hasMoreMessages: boolean;
  messageCursor?: string;
  sourceByMessage: MoriAssistantState["sourceByMessage"];
  imMessageMetaByMessage?: Record<string, MoriAssistantImMessageMeta>;
  status: "idle" | "running" | "waiting" | "error";
  hasRunningTasks: boolean;
  hasPendingTasks: boolean;
  /** Changing the assistant-wide execution route would affect live or waiting work. */
  routeLocked?: boolean;
  pendingFollowUps: ThreadPendingFollowUp[];
  followUpQueuePaused: boolean;
  accountId?: string;
  error?: string;
  activity?: string;
  pendingInput?: MoriAssistantPendingInput;
  accounts: OpenAIAccount[];
  customProviders: MoriAssistantCustomProvider[];
  models: Array<{ id: string; label: string }>;
  workspacePath: string;
  projects: string[];
  tasks: ThreadSummary[];
  computerUse: MoriComputerUseStatus;
  mcpServers: Array<{ id: string; name: string; transport: string; available: boolean; reason?: string }>;
  wechat: {
    status: "disconnected" | "waiting" | "connected" | "error";
    qrContent?: string;
    error?: string;
    feedbackError?: string;
  };
}

/** Public model choices only; credentials remain in ProviderStore / Gateway. */
export interface MoriAssistantCustomProvider {
  id: string;
  name: string;
  models: Array<{ id: string; label: string; modelId?: string; candidateModelId?: string }>;
}

export const MORI_ASSISTANT_CHANNELS = {
  snapshot: "mori-assistant:snapshot",
  saveSettings: "mori-assistant:save-settings",
  send: "mori-assistant:send",
  cancel: "mori-assistant:cancel",
  followUpCancel: "mori-assistant:follow-up-cancel",
  followUpEdit: "mori-assistant:follow-up-edit",
  followUpReorder: "mori-assistant:follow-up-reorder",
  followUpPause: "mori-assistant:follow-up-pause",
  topicActivity: "mori-assistant:topic-activity",
  topicSidebar: "mori-assistant:topic-sidebar",
  followUps:"mori-assistant:follow-ups",
  actOnFollowUp:"mori-assistant:act-on-follow-up",
  sidebarTopicActivity: "mori-assistant:sidebar-topic-activity",
  actOnSidebarTopicItem: "mori-assistant:act-on-sidebar-topic-item",
  pendingActivityChanged:"mori-assistant:pending-activity-changed",
  pendingActivityApprovals: "mori-assistant:pending-activity-approvals",
  resolvePendingActivityApproval: "mori-assistant:resolve-pending-activity-approval",
  openTopicSidebarSession: "mori-assistant:open-topic-sidebar-session", // explicit project navigation only
  readTopicSidebarHistory: "mori-assistant:read-topic-sidebar-history",
  projectTopicGoal: "mori-assistant:project-topic-goal",
  reviseProjectTopicGoal: "mori-assistant:revise-project-topic-goal",
  actOnTopicItem: "mori-assistant:act-on-topic-item",
  followUpEscalate: "mori-assistant:follow-up-escalate",
  draft: "mori-assistant:draft",
  newSession: "mori-assistant:new-session", // compatibility: opens the primary conversation
  openMainConversation: "mori-assistant:open-main-conversation",
  selectSession: "mori-assistant:select-session",
  respond: "mori-assistant:respond",
  floating: "mori-assistant:floating",
  toggleFloating: "mori-assistant:toggle-floating",
  show: "mori-assistant:show",
  openTask: "mori-assistant:open-task",
  changed: "mori-assistant:changed",
  openRequested: "mori-assistant:open-requested",
  projectOpenRequested: "mori-assistant:project-open-requested",
  wechatBind: "mori-assistant:wechat-bind",
  wechatDisconnect: "mori-assistant:wechat-disconnect",
  ballMove: "mori-assistant:ball-move",
  noticeGet: "mori-assistant:notice-get",
  noticeOpen: "mori-assistant:notice-open",
  petList: "mori-assistant:pet-list",
  petImport: "mori-assistant:pet-import",
  petAsset: "mori-assistant:pet-asset",
  petLook: "mori-assistant:pet-look",
  petPaused: "mori-assistant:pet-paused",
  petReaction: "mori-assistant:pet-reaction",
  petReactionClear: "mori-assistant:pet-reaction-clear",
  petHitMap: "mori-assistant:pet-hit-map",
  petDragging: "mori-assistant:pet-dragging",
  vaultList: "mori-assistant:vault-list",
  vaultReveal: "mori-assistant:vault-reveal",
  vaultSave: "mori-assistant:vault-save",
  vaultDelete: "mori-assistant:vault-delete",
  vaultSaveRespond: "mori-assistant:vault-save-respond",
} as const;

export const PERSONAL_ASSISTANT_PERSONA_PRESETS = [
  {
    id: "pragmatic",
    instructions:
      "沟通直接自然，先给结论再补充细节。信息足够时直接动手做，做完汇报结果和关键变化；涉及删除、对外发消息、付款或不可逆操作前先向我确认。遇到不确定的地方直说，不编造。",
  },
  {
    id: "warm",
    instructions:
      "像熟悉的朋友和靠谱搭档一样交流，语气轻松自然，不说套话。日常提醒和跟进事项主动简洁地同步进展；涉及重要决定或对外发送消息前先征求我的确认。",
  },
  {
    id: "rigorous",
    instructions:
      "回答结构清晰、有条理，关键信息尽量给出依据和来源。涉及修改、发送、预订或重要决策时，先说明方案和潜在风险，等我确认后再执行；遇到信息不足时主动追问清楚。",
  },
  {
    id: "concise",
    instructions:
      "能一句话说清的事绝不绕弯，默认只给要点、结论和下一步行动。无需解释内部过程，除非我追问；重要或不可逆操作前用简短一句话向我确认。",
  },
] as const;

export type PersonalAssistantPersonaPresetId = typeof PERSONAL_ASSISTANT_PERSONA_PRESETS[number]["id"];

export function matchPersonalPersonaPresetId(instructions: string): PersonalAssistantPersonaPresetId | undefined {
  const normalized = instructions.trim();
  return PERSONAL_ASSISTANT_PERSONA_PRESETS.find((preset) => preset.instructions === normalized)?.id;
}

export const DEFAULT_MORI_ASSISTANT_SETTINGS: MoriAssistantSettings = {
  agent: "codex",
  subtaskAgent: "inherit",
  subtaskLimit: 3,
  subtaskProfiles: [],
  defaultSubtaskProfile: "",
  accountMode: "recommended",
  recommendedAccounts: cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY),
  grokAccountId: "",
  grokVersion: "",
  grokModel: "",
  agyAccountId: "",
  agyGeneration: "",
  agyModel: "",
  subtasksEnabled: false,
  enabled: false,
  builtInBrowserEnabled: true,
  name: "Mori",
  avatar: null,
  instructions: PERSONAL_ASSISTANT_PERSONA_PRESETS[0].instructions,
  workspaceGitRemote: "",
  modelSource: "chatgpt",
  providerId: "",
  model: "gpt-6-luna",
  reasoningEffort: "high",
  accountIds: [],
  mcpServerIds: [],
  mcpApprovalModes: {},
  vaultWriteApprovalMode: "always_ask",
  skillKeys: [],
  autoSwitchAccounts: false,
  floatingEnabled: false,
  petKey: "",
  petSizes: {},
  petActions: {},
  backgroundEnabled: false,
  shortcut: "CommandOrControl+Shift+M",
  wechatEnabled: false,
  roleTitle: "个人助理",
  roleDescription: "",
  routingMode: "direct",
  projectScopeMode: "all",
  computerUseEnabled: true,
  groupPeerCollaboration: { ...DEFAULT_GROUP_PEER_COLLABORATION },
};

export function createDefaultWorkAssistantSettings(overrides?: {
  name?: string;
  roleTitle?: string;
  roleDescription?: string;
  instructions?: string;
  modelSource?: "chatgpt" | "custom";
  providerId?: string;
  model?: string;
  reasoningEffort?: ThinkingEffort;
}): MoriAssistantSettings {
  return {
    ...DEFAULT_MORI_ASSISTANT_SETTINGS,
    enabled: false,
    subtasksEnabled: true,
    builtInBrowserEnabled: false,
    computerUseEnabled: false,
    floatingEnabled: false,
    backgroundEnabled: false,
    wechatEnabled: false,
    shortcut: "",
    name: overrides?.name?.trim() || "Kai",
    roleTitle: overrides?.roleTitle?.trim() || "工作助理",
    roleDescription: overrides?.roleDescription?.trim() || "",
    instructions:
      overrides?.instructions?.trim() ||
      "使用中文，专业、清晰、简洁地协作。基于授权知识库、记忆和项目边界开展工作；涉及写代码或敏感操作严格遵守审批规范，只有工具执行成功后才能确认完成。",
    routingMode: "direct",
    projectScopeMode: "allowlist",
    ...(overrides?.modelSource ? { modelSource: overrides.modelSource } : {}),
    ...(overrides?.providerId !== undefined ? { providerId: overrides.providerId } : {}),
    ...(overrides?.model ? { model: overrides.model } : {}),
    ...(overrides?.reasoningEffort ? { reasoningEffort: overrides.reasoningEffort } : {}),
    recommendedAccounts: cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY),
    accountIds: [],
    mcpServerIds: [],
    mcpApprovalModes: {},
    skillKeys: [],
    petSizes: {},
    petActions: {},
    groupPeerCollaboration: { ...DEFAULT_GROUP_PEER_COLLABORATION },
  };
}

export const DEFAULT_PERSONAL_ASSISTANT_ID = PERSONAL_ASSISTANT_ID;
export const DEFAULT_PERSONAL_BROWSER_SCOPE_ID = MORI_BROWSER_SCOPE_ID;

export const MORI_PET_SIZE_MIN = 48;
export const MORI_PET_SIZE_MAX = 192;
export const MORI_PET_SIZE_DEFAULT = 64;

export function moriPetSize(settings: Pick<MoriAssistantSettings, "petKey" | "petSizes">): number {
  return settings.petSizes[settings.petKey || "builtin:mori"] ?? MORI_PET_SIZE_DEFAULT;
}
