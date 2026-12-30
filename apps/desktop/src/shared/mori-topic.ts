/** Persistent, per-assistant business identity. Native threads remain execution details. */
export type TopicPlatform = "desktop" | "feishu" | "wechat" | "legacy";
export type TopicAudience = "direct" | "group" | "local" | "legacy";
export type TopicLifecycle = "open" | "archived" | "closed";
export interface TopicScopeInput {
  platform: TopicPlatform;
  channelId: string;
  chatId: string;
  threadKey: string;
  tenantKey?: string;
  chatType: TopicAudience;
  principalId: string;
  authorityVersion: string;
}
export interface TopicScope extends Omit<TopicScopeInput, "principalId" | "authorityVersion"> {
  id: string;
}
/** Must be constructed by the authenticated host, never from untrusted model arguments. */
export interface TopicAuthority {
  scopeId: string;
  principalId: string;
  authorityVersion: string;
  contextFingerprint: string;
  /** Explicitly verified topic grants for other participants in the same audience. */
  allowedTopicIds?: string[];
  /** A private, owner-only read/write grant, verified by the host. */
  isOwner?: boolean;
}
export interface TopicRecord {
  id: string;
  scopeId: string;
  title: string;
  summary: string;
  creatorPrincipalId: string;
  lifecycle: TopicLifecycle;
  revision: number;
  createdAt: string;
  updatedAt: string;
  legacyThreadId?: string;
  needsClassification: boolean;
}
export interface TopicSession {
  topicId: string;
  threadId: string;
  generation: number;
  state: "current" | "retired" | "interrupted";
  principalId: string;
  authorityVersion: string;
  contextFingerprint: string;
}
export interface TopicLease {
  topicId: string;
  threadId: string;
  generation: number;
  token: string;
  owner: string;
  expiresAt: number;
  principalId: string;
  authorityVersion: string;
  contextFingerprint: string;
}
/** Exact body turn identity, separate from the Topic session's physical pointer.
 * A scope-decision body may select a Topic whose current session is another thread. */
export interface TopicLeaseBodyBinding {
  assistantId: string;
  scopeId: string;
  threadId: string;
  commandId: string;
  runId: string;
  messageId: string;
  sourceKey: string;
  inboxKey?: string;
  inboxAttemptId?: string;
  processId: number;
  processEpoch: string;
}
export interface TopicLeaseRecoveryState {
  state: "needs_reconciliation";
  reason: string;
}
export interface TopicLeaseRecoveryCandidate extends TopicLease {
  scopeId: string;
  body?: TopicLeaseBodyBinding;
  bindingMalformed?: boolean;
  recovery?: TopicLeaseRecoveryState;
}
/** Only the trusted body host constructs a proof from exact durable V2 records. */
export interface TopicLeaseRecoveryProof {
  kind: "body_completed" | "pre_native_unstarted";
  body: Omit<TopicLeaseBodyBinding, "processId" | "processEpoch"> & { processId?: number; processEpoch?: string };
  evidenceRef: string;
  retireSession: boolean;
}
export type TopicBusinessState =
  | "open"
  | "awaiting_review"
  | "changes_requested"
  | "accepted"
  | "cancelled"
  | "legacy_closed";
export type TopicExecutionState =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "blocked"
  | "cancelled"
  | "interrupted"
  | "unknown";
export interface TopicWorkItem {
  id: string;
  topicId: string;
  title: string;
  objective: string;
  status: string;
  revision: number;
  specRevision: number;
  businessState: TopicBusinessState;
}
export type TopicActionState = "prepared" | "committed" | "unknown" | "cancelled" | "rejected";
export interface TopicActionInput {
  sourceKey: string;
  actionKey: string;
  scopeId: string;
  topicId: string;
  itemId?: string;
  intent: string;
  targetRef: string;
  payload: unknown;
  expectedSpecRevision?: number;
  auth: TopicAuthority;
}
export interface TopicAction {
  id: string;
  sourceKey: string;
  actionKey: string;
  topicId: string;
  itemId?: string;
  intent: string;
  targetRef: string;
  status: TopicActionState;
  payloadHash: string;
  expectedSpecRevision?: number;
  receipt?: unknown;
}
export interface TopicReplyAddress {
  platform: TopicPlatform;
  channelId: string;
  chatId: string;
  threadKey: string;
  replyToMessageId?: string;
  mentionPlatformUserId?: string;
  replyInThread?: boolean;
}
export interface TopicReplySubscription {
  id: string;
  topicId: string;
  itemId: string;
  requestRef: string;
  scopeId: string;
  address: TopicReplyAddress;
  principalId: string;
  authorityVersion: string;
  contextFingerprint: string;
  status: "active" | "revoked";
  createdAt: string;
}
export interface TopicCatalogEntry {
  topic: TopicRecord;
  items: TopicWorkItem[];
  sharedSummaries?: Array<{ shareId: string; summary: string; state: TopicShareGrant["state"] }>;
}

/** A host-confirmed, material-limited cross-scope publication. Never grants raw
 * history, execution tools or permission to move the source WorkItem. */
export interface TopicShareGrant {
  id: string;
  sourceTopicId: string;
  targetTopicId: string;
  itemId: string;
  specRevision: number;
  sourceAuthority: TopicAuthority;
  targetAuthority: TopicAuthority;
  sourceApprovalRef: string;
  targetApprovalRef: string;
  approvedSummary: string;
  targetAddress: TopicReplyAddress;
  state: "approved" | "sent" | "unknown" | "revoked";
  receipt?: unknown;
}
export interface TopicShareApproval {
  actionKey: string;
  sourceTopicId: string;
  targetTopicId: string;
  itemId: string;
  expectedSpecRevision: number;
  sourceAuthority: TopicAuthority;
  targetAuthority: TopicAuthority;
  sourceApprovalRef: string;
  targetApprovalRef: string;
  approvedSummary: string;
  targetAddress: TopicReplyAddress;
}

/** Durable direct-work intent, bound to the actual native Main run before
 * that run's final result is available. It never authorizes a retry. */
export interface TopicDirectWorkStart {
  itemId:string;topicId:string;specRevision:number;auth:TopicAuthority;
  threadId:string;runId:string;sourceKey:string;actionKey:string;
}
export function topicDirectExecutionKey(itemId:string,runId:string,specRevision:number):string {
  return "direct:"+itemId+":"+runId+(specRevision===1?"":":r"+specRevision);
}

export interface TopicDirectWorkIntent {
  actionId: string;
  itemId: string;
  topicId: string;
  specRevision: number;
  auth: TopicAuthority;
  threadId: string;
  runId: string;
  evidence: string;
  review?: { sourceKey: string; actionKey: string; evidence: string };
}

/** Durable outbox for one Main-only re-evaluation of an exact, already executed
 * WorkItem version. This is not a native execution retry or an acceptance. */
export interface TopicMainReviewWake {
  actionId:string;
  itemId:string;
  topicId:string;
  specRevision:number;
  auth:TopicAuthority;
  originalSourceKey:string;
  sourceKey:string;
  actionKey:string;
  executionKeys:string[];
  body:string;
  /** Exact persisted host intent and review-only conclusion; neither is an execution retry. */
  evidenceFingerprint?:string;
  native?:{busMessageId:string;threadId:string;runId:string};
  outcome?:"no_conclusion"|"unknown"|"settled";
  retryOf?:string;
}

/** Recorded by a trusted desktop confirmation, not an externally writable grant. */
export type DesktopRevisionTarget =
  | { kind: "subtask"; id: string; runId: string }
  | { kind: "project"; id: string; attempt?: string }
  | { kind: "assistant"; id: string };
export interface DesktopRevisionDelivery {
  threadId: string;
  expectedRevision: number;
  target: DesktopRevisionTarget;
  state: "pending" | "registered" | "superseded";
  busMessageId?: string;
}
