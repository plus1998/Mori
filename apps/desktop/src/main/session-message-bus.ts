import { randomUUID } from "node:crypto";
import type { ConversationMessageOrigin } from "@eco/shared";
import {
  DEFAULT_CIRCUIT_COOLDOWN_MS,
  DEFAULT_CIRCUIT_MAX_EXCHANGES,
  DEFAULT_CIRCUIT_WINDOW_MS,
  DEFAULT_STEER_BATCH_MAX_CHARS,
  DEFAULT_STEER_BATCH_MAX_ITEMS,
  DEFAULT_STEER_COALESCE_MS,
  DEFAULT_THROTTLE_COALESCE_MS,
  DEFAULT_THROTTLE_SOFT_LIMIT,
  DEFAULT_THROTTLE_WINDOW_MS,
  type SessionConversationBusyState,
  type SessionConversationListItem,
  type SessionMessageControlState,
  type SessionMessageDeliveryMode,
  type SessionMessageSendResult,
  type SessionMessagingChangedEvent,
} from "../shared/session-messaging";
import {
  GLOBAL_SESSION_MESSAGE_CONTROL_ID,
  type ListSessionMessagesQuery,
  type ListSessionMessagesResult,
  type SessionMessageStore,
  type StoredSessionMessage,
  toPublicSessionMessageRecord,
} from "./session-message-store";

import type { SessionEndpointCommand, SessionEndpointAdapter, SessionEndpointAck, SessionEndpointReceipt, SessionEndpointAttempt } from "./session-endpoint";
import {sessionEndpointControlId, stableEndpointJson, sessionCollaborationOwner, SESSION_COLLABORATION_PREFIX, type EndpointRecord} from "./session-endpoint-record";

export const SESSION_MESSAGE_MIN_CONTENT_LENGTH = 1;
export const SESSION_MESSAGE_MAX_CONTENT_LENGTH = 64_000;
export const SESSION_MESSAGE_MAX_META_BYTES = 4 * 1024;
export const SESSION_MESSAGE_MAX_TITLE_LENGTH = 200;
export const SESSION_MESSAGE_MAX_ID_LENGTH = 200;
export const SESSION_MESSAGE_MAX_PATH_LENGTH = 4096;

export interface SessionThreadInfo {
  conversationId: string;
  title: string;
  workspacePath: string;
  projectName?: string;
  coreKind?: string;
  updatedAt: string;
  permissionProfile?: Record<string, unknown>;
  /** When false, this virtual endpoint only accepts log_only records and cannot be woken via steer/queue. */
  deliverable?: boolean;
}

export interface SessionThreadLiveState {
  busy: boolean;
  awaitingUser: boolean;
  awaitingReason?: string;
}

export interface SessionSpawnThreadRequest {
  callerConversationId: string;
  prompt: string;
  title?: string;
  memberId?: string;
  workspacePath: string;
  coreKind?: string;
  useWorktree?: boolean;
  permissionProfile?: Record<string, unknown>;
}

export interface SessionSpawnThreadResult {
  conversationId: string;
  title: string;
  workspacePath: string;
  projectName?: string;
  coreKind?: string;
  status?: string;
  startedMessageId?: string;
  updatedAt: string;
  memberId?: string;
  memberName?: string;
  worktreePath?: string;
  branchName?: string;
}

export interface SessionDeliverToThreadRequest {
  conversationId: string;
  clientCommandId: string;
  text: string;
  delivery: "steer" | "queue";
  origin: Extract<ConversationMessageOrigin, { kind: "session_message" }>;
  meta?: Record<string, unknown>;
}

export interface SessionDeliverToThreadResult {
  status: "steered" | "started_turn" | "queued" | "failed" | "unknown" | "not_delivered";
  reason?: string;
  v2MessageId?: string;
  followUpId?: string;
  turnId?: string;
}

export interface SessionListConversationsArgs {
  query?: string;
  project?: string;
  workspacePath?: string;
  status?: SessionConversationBusyState;
  includeCurrent?: boolean;
  includeMuted?: boolean;
  limit?: number;
  cursor?: string;
}

export interface SessionConversationListEntry extends SessionConversationListItem {
  incomingMuted: boolean;
}

export interface SessionConversationListPage {
  currentConversationId: string;
  items: SessionConversationListEntry[];
  hasMore: boolean;
  nextCursor?: string;
}

export interface SessionSpawnConversationArgs {
  prompt: string;
  title?: string;
  memberId?: string;
  workspacePath?: string;
  coreKind?: string;
  useWorktree?: boolean;
  permissionProfile?: Record<string, unknown>;
  elevatePermissions?: boolean;
}

export interface SessionSendMessageArgs {
  toConversationId: string;
  content: string;
  delivery: SessionMessageDeliveryMode;
  replyTo?: string;
  meta?: Record<string, unknown>;
  clientCommandId?: string;
}

export interface SessionMessageBusSendResult extends SessionMessageSendResult {
  batchId?: string;
  throttled?: boolean;
  v2MessageId?: string;
}

export interface SessionMessageHost {
  listThreads(args?: SessionListConversationsArgs): SessionThreadInfo[] | Promise<SessionThreadInfo[]>;
  getThread(conversationId: string): SessionThreadInfo | undefined | Promise<SessionThreadInfo | undefined>;
  getThreadLiveState(conversationId: string): SessionThreadLiveState | Promise<SessionThreadLiveState>;
  spawnThread(request: SessionSpawnThreadRequest): Promise<SessionSpawnThreadResult>;
  deliverToThread(request: SessionDeliverToThreadRequest): Promise<SessionDeliverToThreadResult>;
  notifyChanged(event: SessionMessagingChangedEvent): void;
}

export type SessionMessageListener = (message: StoredSessionMessage) => void;

type TimerHandle = ReturnType<typeof setTimeout>;

export interface SessionMessageBusOptions {
  steerCoalesceMs?: number;
  steerBatchMaxItems?: number;
  steerBatchMaxChars?: number;
  throttleWindowMs?: number;
  throttleSoftLimit?: number;
  throttleCoalesceMs?: number;
  circuitWindowMs?: number;
  circuitMaxExchanges?: number;
  circuitCooldownMs?: number;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => TimerHandle;
  clearTimeout?: (handle: TimerHandle) => void;
  isGlobalPaused?: () => boolean;
}

interface PendingBatchEntry {
  message: StoredSessionMessage;
  resolve: (result: SessionMessageBusSendResult) => void;
  throttled: boolean;
  coalesceDelayMs: number;
  exemptFromCircuit: boolean;
}

interface PendingSteerBatch {
  batchId: string;
  toConversationId: string;
  entries: PendingBatchEntry[];
  timer: TimerHandle;
  delayMs: number;
  startedAtMs: number;
  deadlineMs: number;
}

const SANDBOX_RANK: Record<string, number> = {
  "read-only": 1,
  "workspace-write": 2,
  "danger-full-access": 3,
  "full-access": 3,
};

const PERMISSION_MODE_RANK: Record<string, number> = {
  plan: 1,
  default: 2,
  ask: 2,
  agent: 3,
  acceptEdits: 3,
  auto: 3,
  bypassPermissions: 4,
};

const APPROVAL_POLICY_RANK: Record<string, number> = {
  untrusted: 1,
  "on-request": 2,
  "on-failure": 2,
  never: 3,
};

const BASH_REVIEW_MODE_RANK: Record<string, number> = {
  always: 1,
  strict: 1,
  ask: 1,
  review: 2,
  balanced: 2,
  auto: 3,
  allow: 4,
  allow_all: 4,
};

const DANGEROUS_BOOLEAN_PERMISSION_KEYS = new Set([
  "dangerouslySkipPermissions",
  "bypassPermissions",
  "allowAllTools",
  "fullAccess",
  "elevatePermissions",
  "autoApproveAll",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toBusyState(live: SessionThreadLiveState): SessionConversationBusyState {
  if (live.awaitingUser) return "awaiting_user";
  if (live.busy) return "running";
  return "idle";
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;")
    .replaceAll("\n", "&#10;");
}

function neutralizeEnvelopeTags(body: string): string {
  return body.replace(/<(\/?mori_session_message)/gi, "&lt;$1");
}

function buildEnvelopeAttributes(message: StoredSessionMessage): string {
  const attrs: Array<[string, string]> = [
    ["id", message.busMessageId],
    ["from", message.fromConversationId],
    ["from_title", message.fromTitle],
  ];
  if (message.fromProject !== undefined) {
    attrs.push(["from_project", message.fromProject]);
  }
  attrs.push(["delivery", message.delivery]);
  if (message.replyTo !== undefined) {
    attrs.push(["reply_to", message.replyTo]);
  }
  if (message.metaKind !== undefined) {
    attrs.push(["meta_kind", message.metaKind]);
  }
  attrs.push(["sent_at", message.createdAt]);
  return attrs.map(([k, v]) => `${k}="${escapeXmlAttr(v)}"`).join(" ");
}

function formatSingleEnvelope(message: StoredSessionMessage): string {
  const attrs = buildEnvelopeAttributes(message);
  return `<mori_session_message ${attrs}>\n${neutralizeEnvelopeTags(message.body)}\n</mori_session_message>`;
}

function formatBatchEnvelope(messages: StoredSessionMessage[], batchId: string): string {
  if (messages.length === 1 && messages[0]) {
    return formatSingleEnvelope(messages[0]);
  }
  const sections = messages.map((msg) => formatSingleEnvelope(msg)).join("\n\n");
  return `<mori_session_message_batch id="${escapeXmlAttr(batchId)}" count="${messages.length}">\n${sections}\n</mori_session_message_batch>`;
}

function validateNonEmptyText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string") {
    throw new Error(`${label}必须是字符串。`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${label}不能为空。`);
  }
  if (trimmed.length > maxLength) {
    throw new Error(`${label}长度超出上限（最大 ${maxLength} 字符）。`);
  }
  return trimmed;
}

function validateContent(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("消息内容必须是字符串。");
  }
  if (
    value.trim().length < SESSION_MESSAGE_MIN_CONTENT_LENGTH ||
    value.length > SESSION_MESSAGE_MAX_CONTENT_LENGTH
  ) {
    throw new Error(
      `消息内容长度必须为 ${SESSION_MESSAGE_MIN_CONTENT_LENGTH}..${SESSION_MESSAGE_MAX_CONTENT_LENGTH} 字符。`,
    );
  }
  return value;
}

function validateMeta(meta: unknown): { metaJson?: string; metaKind?: string } {
  if (meta === undefined) return {};
  if (!isPlainObject(meta)) {
    throw new Error("meta 必须是普通对象。");
  }
  let metaJson: string;
  try {
    metaJson = JSON.stringify(meta);
  } catch (error) {
    throw new Error(`meta 无法序列化为 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  if (Buffer.byteLength(metaJson, "utf8") > SESSION_MESSAGE_MAX_META_BYTES) {
    throw new Error(`meta 序列化后超过 ${SESSION_MESSAGE_MAX_META_BYTES} 字节上限。`);
  }
  let metaKind: string | undefined;
  if (meta.kind !== undefined) {
    metaKind = validateNonEmptyText(meta.kind, "meta.kind", SESSION_MESSAGE_MAX_TITLE_LENGTH);
  }
  return {
    metaJson,
    ...(metaKind !== undefined ? { metaKind } : {}),
  };
}

function assertRankedPermissionNotEscalated(
  key: string,
  ranks: Record<string, number>,
  callerValue: unknown,
  requestedValue: unknown,
): void {
  if (requestedValue === undefined) return;
  if (typeof requestedValue !== "string") {
    throw new Error(`权限参数 ${key} 类型无效。`);
  }
  const requestedRank = ranks[requestedValue];
  if (requestedRank === undefined) {
    throw new Error(`权限参数 ${key} 包含不支持的值：${requestedValue}。`);
  }
  if (typeof callerValue !== "string") {
    throw new Error(`不允许在调用方未配置 ${key} 时指定提权值：${requestedValue}。`);
  }
  const callerRank = ranks[callerValue];
  if (callerRank === undefined) {
    throw new Error(`无法验证调用方 ${key} 权限等级：${callerValue}。`);
  }
  if (requestedRank > callerRank) {
    throw new Error(`不允许提权：${key} 不能从 ${callerValue} 提升为 ${requestedValue}。`);
  }
}

function resolveSpawnPermissionProfile(
  callerProfile: Record<string, unknown> | undefined,
  requestedProfile: unknown,
  elevatePermissions: unknown,
): Record<string, unknown> | undefined {
  if (elevatePermissions === true) {
    throw new Error("不允许新建提权会话（elevatePermissions=true 被拒绝）。");
  }
  if (requestedProfile === undefined) {
    return callerProfile ? { ...callerProfile } : undefined;
  }
  if (!isPlainObject(requestedProfile)) {
    throw new Error("permissionProfile 必须是普通对象。");
  }

  for (const key of Object.keys(requestedProfile)) {
    const requestedVal = requestedProfile[key];
    const callerVal = callerProfile?.[key];
    if (DANGEROUS_BOOLEAN_PERMISSION_KEYS.has(key)) {
      if (requestedVal === true && callerVal !== true) {
        throw new Error(`不允许提权：不能开启 ${key}。`);
      }
      continue;
    }
    if (key === "sandboxMode") {
      assertRankedPermissionNotEscalated(key, SANDBOX_RANK, callerVal, requestedVal);
      continue;
    }
    if (key === "permissionMode" || key === "sessionMode") {
      assertRankedPermissionNotEscalated(key, PERMISSION_MODE_RANK, callerVal, requestedVal);
      continue;
    }
    if (key === "approvalPolicy") {
      assertRankedPermissionNotEscalated(key, APPROVAL_POLICY_RANK, callerVal, requestedVal);
      continue;
    }
    if (key === "bashReviewMode") {
      assertRankedPermissionNotEscalated(key, BASH_REVIEW_MODE_RANK, callerVal, requestedVal);
      continue;
    }
    if (requestedVal !== callerVal) {
      throw new Error(`不允许修改未授权的权限字段：${key}。`);
    }
  }

  return {
    ...(callerProfile ?? {}),
    ...requestedProfile,
  };
}

function buildSendResult(
  message: StoredSessionMessage,
  extra?: { coalesceDelayMs?: number },
): SessionMessageBusSendResult {
  const record = toPublicSessionMessageRecord(message);
  return {
    busMessageId: message.busMessageId,
    fromConversationId: message.fromConversationId,
    toConversationId: message.toConversationId,
    delivery: message.delivery,
    status: message.status,
    ...(message.statusReason !== undefined ? { statusReason: message.statusReason } : {}),
    ...(message.targetBusyState !== undefined ? { targetBusyState: message.targetBusyState } : {}),
    ...(extra?.coalesceDelayMs !== undefined ? { coalesceDelayMs: extra.coalesceDelayMs } : {}),
    ...(message.followUpId !== undefined ? { followUpId: message.followUpId } : {}),
    ...(message.turnId !== undefined ? { turnId: message.turnId } : {}),
    ...(message.v2MessageId !== undefined ? { v2MessageId: message.v2MessageId } : {}),
    ...(message.batchId !== undefined ? { batchId: message.batchId } : {}),
    ...(message.throttled ? { throttled: true } : {}),
    ...(message.error !== undefined ? { error: message.error } : {}),
    record,
  };
}

function toOrigin(
  message: StoredSessionMessage,
  delivery: "steer" | "queue",
): Extract<ConversationMessageOrigin, { kind: "session_message" }> {
  return {
    kind: "session_message",
    busMessageId: message.busMessageId,
    fromConversationId: message.fromConversationId,
    fromTitle: message.fromTitle,
    ...(message.fromProject !== undefined ? { fromProject: message.fromProject } : {}),
    delivery,
    ...(message.replyTo !== undefined ? { replyTo: message.replyTo } : {}),
    ...(message.metaKind !== undefined ? { metaKind: message.metaKind } : {}),
  };
}

function errorToText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as PromiseLike<T>).then === "function"
  );
}

export class SessionMessageBus {
  private readonly steerCoalesceMs: number;
  private readonly steerBatchMaxItems: number;
  private readonly steerBatchMaxChars: number;
  private readonly throttleWindowMs: number;
  private readonly throttleSoftLimit: number;
  private readonly throttleCoalesceMs: number;
  private readonly circuitWindowMs: number;
  private readonly circuitMaxExchanges: number;
  private readonly circuitCooldownMs: number;
  private readonly now: () => number;
  private readonly setTimeoutFn: (fn: () => void, ms: number) => TimerHandle;
  private readonly clearTimeoutFn: (handle: TimerHandle) => void;
  private readonly externalGlobalPaused?: () => boolean;

  private readonly pendingBatches = new Map<string, PendingSteerBatch>();
  private readonly targetLocks = new Map<string, Promise<void>>();
  private readonly immediateDeliveries = new Map<string, Promise<void>>();
  private readonly listeners = new Set<SessionMessageListener>();
  private disposed = false;
  private readonly adapters = new Map<string, SessionEndpointAdapter>();
  private readonly endpointTimers = new Map<string, TimerHandle>();
  private readonly endpointBusy = new Set<string>();

  constructor(
    private readonly store: SessionMessageStore,
    private readonly host: SessionMessageHost,
    options: SessionMessageBusOptions = {},
  ) {
    this.steerCoalesceMs = options.steerCoalesceMs ?? DEFAULT_STEER_COALESCE_MS;
    this.steerBatchMaxItems = Math.max(1, options.steerBatchMaxItems ?? DEFAULT_STEER_BATCH_MAX_ITEMS);
    this.steerBatchMaxChars = Math.max(1, options.steerBatchMaxChars ?? DEFAULT_STEER_BATCH_MAX_CHARS);
    this.throttleWindowMs = options.throttleWindowMs ?? DEFAULT_THROTTLE_WINDOW_MS;
    this.throttleSoftLimit = options.throttleSoftLimit ?? DEFAULT_THROTTLE_SOFT_LIMIT;
    this.throttleCoalesceMs = options.throttleCoalesceMs ?? DEFAULT_THROTTLE_COALESCE_MS;
    this.circuitWindowMs = options.circuitWindowMs ?? DEFAULT_CIRCUIT_WINDOW_MS;
    this.circuitMaxExchanges = options.circuitMaxExchanges ?? DEFAULT_CIRCUIT_MAX_EXCHANGES;
    this.circuitCooldownMs = options.circuitCooldownMs ?? DEFAULT_CIRCUIT_COOLDOWN_MS;
    this.now = options.now ?? (() => Date.now());
    this.setTimeoutFn =
      options.setTimeout ??
      ((fn, ms) => {
        const handle = globalThis.setTimeout(fn, ms);
        const maybeTimer = handle as unknown as { unref?: () => void } | null;
        if (maybeTimer && typeof maybeTimer.unref === "function") {
          maybeTimer.unref();
        }
        return handle;
      });
    this.clearTimeoutFn = options.clearTimeout ?? ((handle) => globalThis.clearTimeout(handle));
    if (options.isGlobalPaused) {
      this.externalGlobalPaused = options.isGlobalPaused;
    }
  }

  onMessage(listener: SessionMessageListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async withTargetLock<T>(targetKey: string, fn: () => T | Promise<T>): Promise<T> {
    const previous = this.targetLocks.get(targetKey);
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous ? previous.then(() => current) : current;
    this.targetLocks.set(targetKey, tail);
    if (previous) {
      await previous;
    }
    try {
      const result = fn();
      return isPromiseLike(result) ? await result : result;
    } finally {
      release();
      if (this.targetLocks.get(targetKey) === tail) {
        this.targetLocks.delete(targetKey);
      }
    }
  }

  private emitMessage(message: StoredSessionMessage): void {
    for (const listener of this.listeners) {
      try {
        listener(message);
      } catch (error) {
        console.error("[session-message-bus] onMessage listener failed:", error);
      }
    }
    const publicRecord = toPublicSessionMessageRecord(message);
    const at = new Date(this.now()).toISOString();
    this.host.notifyChanged({
      conversationId: message.toConversationId,
      kind: "message",
      message: publicRecord,
      at,
    });
    if (message.fromConversationId !== message.toConversationId) {
      this.host.notifyChanged({
        conversationId: message.fromConversationId,
        kind: "message",
        message: publicRecord,
        at,
      });
    }
  }

  private emitControl(conversationId: string, control: SessionMessageControlState): void {
    this.host.notifyChanged({
      conversationId,
      kind: "control",
      control,
      at: new Date(this.now()).toISOString(),
    });
  }

  private isGlobalPaused(nowMs: number): boolean {
    return Boolean(this.externalGlobalPaused?.()) || this.store.isGlobalPaused(nowMs);
  }

  async listConversations(
    currentThreadId: string,
    args: SessionListConversationsArgs = {},
  ): Promise<SessionConversationListEntry[]> {
    const page = await this.listConversationsPage(currentThreadId, args);
    return page.items;
  }

  async listConversationsPage(
    currentThreadId: string,
    args: SessionListConversationsArgs = {},
  ): Promise<SessionConversationListPage> {
    const nowMs = this.now();
    const rawThreads = await this.host.listThreads(args);
    const queryText = args.query?.trim().toLowerCase();
    const projectFilter = args.project?.trim().toLowerCase();
    const workspaceFilter = args.workspacePath?.trim();
    const statusFilter = args.status;
    const includeCurrent = args.includeCurrent ?? false;
    const includeMuted = args.includeMuted ?? true;
    const limit = Math.max(1, Math.min(200, Math.trunc(args.limit ?? 50)));
    let offset = 0;
    if (args.cursor !== undefined) {
      if (!/^\d+$/.test(args.cursor)) {
        throw new Error(`无效的分页 cursor：${args.cursor}`);
      }
      offset = Number(args.cursor);
      if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new Error(`无效的分页 cursor：${args.cursor}`);
      }
    }

    const matched: SessionConversationListEntry[] = [];
    for (const thread of rawThreads) {
      if (thread.deliverable === false) continue;
      if (!includeCurrent && thread.conversationId === currentThreadId) continue;
      if (
        projectFilter &&
        !(thread.projectName ?? "").toLowerCase().includes(projectFilter)
      ) {
        continue;
      }
      if (
        workspaceFilter &&
        thread.workspacePath !== workspaceFilter &&
        !thread.workspacePath.startsWith(`${workspaceFilter}/`)
      ) {
        continue;
      }
      if (queryText) {
        const haystack = [
          thread.conversationId,
          thread.title,
          thread.projectName ?? "",
          thread.workspacePath,
        ]
          .join("\n")
          .toLowerCase();
        if (!haystack.includes(queryText)) continue;
      }
      const control = this.store.getControl(thread.conversationId, nowMs);
      if (!includeMuted && control.muted) continue;
      const liveState = await this.host.getThreadLiveState(thread.conversationId);
      const busyState = toBusyState(liveState);
      if (statusFilter && busyState !== statusFilter) continue;
      matched.push({
        conversationId: thread.conversationId,
        title: thread.title,
        workspacePath: thread.workspacePath,
        ...(thread.projectName !== undefined ? { projectName: thread.projectName } : {}),
        ...(thread.coreKind !== undefined ? { coreKind: thread.coreKind } : {}),
        busyState,
        updatedAt: thread.updatedAt,
        muted: control.muted,
        incomingMuted: control.muted,
        circuitOpen: control.circuitOpen,
        ...(control.circuitOpenUntil !== undefined
          ? { circuitOpenUntil: control.circuitOpenUntil }
          : {}),
      });
    }
    const items = matched.slice(offset, offset + limit);
    const hasMore = offset + items.length < matched.length;
    return {
      currentConversationId: currentThreadId,
      items,
      hasMore,
      ...(hasMore ? { nextCursor: String(offset + items.length) } : {}),
    };
  }

  async spawnConversation(
    callerThreadId: string,
    args: SessionSpawnConversationArgs,
  ): Promise<SessionSpawnThreadResult> {
    if (this.disposed) {
      throw new Error("SessionMessageBus 已关闭。");
    }
    const caller = await this.host.getThread(callerThreadId);
    if (!caller) {
      throw new Error(`调用方会话不存在：${callerThreadId}`);
    }
    const prompt = validateContent(args.prompt);
    const title =
      args.title !== undefined
        ? validateNonEmptyText(args.title, "会话标题", SESSION_MESSAGE_MAX_TITLE_LENGTH)
        : undefined;
    const memberId =
      args.memberId !== undefined
        ? validateNonEmptyText(args.memberId, "memberId", SESSION_MESSAGE_MAX_ID_LENGTH)
        : undefined;
    const workspacePath =
      args.workspacePath !== undefined
        ? validateNonEmptyText(args.workspacePath, "workspacePath", SESSION_MESSAGE_MAX_PATH_LENGTH)
        : caller.workspacePath;
    if (workspacePath.includes("\u0000")) {
      throw new Error("workspacePath 不能包含空字符。");
    }
    const coreKind =
      args.coreKind !== undefined
        ? validateNonEmptyText(args.coreKind, "coreKind", 64)
        : caller.coreKind;
    const permissionProfile = resolveSpawnPermissionProfile(
      caller.permissionProfile,
      args.permissionProfile,
      args.elevatePermissions,
    );

    return await this.host.spawnThread({
      callerConversationId: callerThreadId,
      prompt,
      ...(title !== undefined ? { title } : {}),
      ...(memberId !== undefined ? { memberId } : {}),
      workspacePath,
      ...(coreKind !== undefined ? { coreKind } : {}),
      ...(args.useWorktree !== undefined ? { useWorktree: args.useWorktree } : {}),
      ...(permissionProfile !== undefined ? { permissionProfile } : {}),
    });
  }

  sendMessage(fromThreadId: string,args:SessionSendMessageArgs):Promise<SessionMessageBusSendResult> {
    return this.sendProjectMessage(fromThreadId,args);
  }

  /** Trusted MultiAgents lifecycle only. Reopen a *known* unattempted message, preserving
   * its original command, envelope and Bus identity. Never retry a generic failure/timeout. */
  sendLifecycleNotice(fromThreadId:string,args:SessionSendMessageArgs,logicalMemberId:string):Promise<SessionMessageBusSendResult> {
    if (!args.clientCommandId || args.meta?.kind!=="multi_agents.member_lifecycle") throw new Error("缺少结果通知逻辑键。");
    return this.sendProjectMessage(fromThreadId,args,logicalMemberId);
  }

  /** A typed revision from the already authenticated project Main to its own bound member.
   * The host validates the run relation; ordinary free conversation never edits a goal. */
  sendMemberRevision(from:string,args:SessionSendMessageArgs):Promise<SessionMessageBusSendResult> {
    if(!args.clientCommandId || args.meta?.kind!=="multi_agents.goal_revision") throw new Error("缺少目标修订动作键。");
    return this.sendProjectMessage(from,args,from);
  }

  private async sendProjectMessage(
    fromThreadId: string, args: SessionSendMessageArgs, lifecycleMember?:string,
  ): Promise<SessionMessageBusSendResult> {
    if (this.disposed) {
      throw new Error("SessionMessageBus 已关闭，无法发送消息。");
    }
    // Never trust caller-supplied sender identity; always resolve from the host.
    const sender = await this.host.getThread(fromThreadId);
    if (!sender) {
      throw new Error(`发送方会话不存在：${fromThreadId}`);
    }

    const toConversationId = validateNonEmptyText(
      args.toConversationId,
      "目标会话 ID",
      SESSION_MESSAGE_MAX_ID_LENGTH,
    );
    if (toConversationId === fromThreadId) {
      throw new Error("不允许向当前会话自身发送跨会话消息。");
    }
    const recipient = await this.host.getThread(toConversationId);
    if (!recipient) {
      throw new Error(`目标会话不存在：${toConversationId}`);
    }

    const delivery = args.delivery;
    if (delivery !== "steer" && delivery !== "queue" && delivery !== "log_only") {
      throw new Error(`无效的投递模式：${String(delivery)}`);
    }

    const body = validateContent(args.content);
    const replyTo =
      args.replyTo !== undefined
        ? validateNonEmptyText(args.replyTo, "replyTo", SESSION_MESSAGE_MAX_ID_LENGTH)
        : undefined;
    const clientCommandId =
      args.clientCommandId !== undefined
        ? validateNonEmptyText(args.clientCommandId, "clientCommandId", SESSION_MESSAGE_MAX_ID_LENGTH)
        : undefined;
    const { metaJson, metaKind } = validateMeta(args.meta);
    if (metaKind==="multi_agents.goal_revision" && !lifecycleMember) throw new Error("目标修订只能从经校验的主会话动作提交。");
    if (metaKind==="multi_agents.member_lifecycle" && !lifecycleMember && !(sender.deliverable===false && sender.conversationId==="eco-multi-agents"))
      throw new Error("成员状态通知只能从经校验的协作生命周期提交。");

    if (delivery !== "log_only" && recipient.deliverable === false) {
      throw new Error(`目标会话 ${toConversationId} 为只读虚拟通道，仅支持 log_only，不支持 ${delivery} 唤醒。`);
    }

    // Serialize decisions and batch reservations per target conversation so concurrent
    // workers arriving at an idle target do not race into multiple immediate dispatches.
    const exemptFromCircuit = sender.deliverable === false;
    type PreparedSend =
      | { kind: "done"; result: SessionMessageBusSendResult }
      | {
          kind: "deliver_immediate";
          accepted: StoredSessionMessage;
          delivery: "steer" | "queue";
          targetBusyState: SessionConversationBusyState;
          meta?: Record<string, unknown>;
          releaseImmediate?: () => void;
        }
      | {
          kind: "coalesce";
          promise: Promise<SessionMessageBusSendResult>;
        };

    const prepared = await this.withTargetLock<PreparedSend>(recipient.conversationId, () => {
      if (this.disposed) {
        throw new Error("SessionMessageBus 已关闭，无法发送消息。");
      }
      if (clientCommandId !== undefined) {
        const existing = this.store.findByClientCommandId(sender.conversationId, clientCommandId);
        if (existing) {
          if (existing.toConversationId !== toConversationId || existing.body !== body ||
              existing.replyTo !== replyTo || (!lifecycleMember && existing.delivery !== delivery) ||
              stableEndpointJson(existing.metaJson ? JSON.parse(existing.metaJson) : null) !== stableEndpointJson(args.meta ?? null))
            throw new Error("同一跨会话指令的目标、内容或投递参数冲突。");
          const now=this.now();
          const retryable=["blocked_muted","blocked_circuit_open","not_delivered"].includes(existing.status);
          if (lifecycleMember && retryable && !this.isGlobalPaused(now) && !this.store.getControl(toConversationId,now).muted &&
              !this.store.getPairControl(lifecycleMember,toConversationId,now).circuitOpen &&
              this.store.claimUndeliveredNotice(existing.busMessageId,now)) {
            // The original record, never a new wake/effect. Queue mode does not interrupt a running Main.
            return {kind:"deliver_immediate",accepted:existing,delivery:"queue",targetBusyState:existing.targetBusyState??"idle",
              ...(args.meta?{meta:args.meta}:{})};
          }
          return { kind: "done", result: buildSendResult(existing) };
        }
      }

      const nowMs = this.now();
      const busMessageId = `smsg_${randomUUID()}`;
      const baseInput = {
        busMessageId,
        ...(clientCommandId !== undefined ? { clientCommandId } : {}),
        fromConversationId: sender.conversationId,
        fromTitle: sender.title,
        ...(sender.projectName !== undefined ? { fromProject: sender.projectName } : {}),
        toConversationId: recipient.conversationId,
        toTitle: recipient.title,
        ...(recipient.projectName !== undefined ? { toProject: recipient.projectName } : {}),
        delivery,
        body,
        ...(replyTo !== undefined ? { replyTo } : {}),
        ...(metaKind !== undefined ? { metaKind } : {}),
        ...(metaJson !== undefined ? { metaJson } : {}),
        createdAtMs: nowMs,
      };

      if (delivery === "log_only") {
        const stored = this.store.createMessage({
          ...baseInput,
          status: "logged_only",
          countsForWake: false,
        });
        this.emitMessage(stored);
        return { kind: "done", result: buildSendResult(stored) };
      }

      const targetControl = this.store.getControl(toConversationId, nowMs);
      if (this.isGlobalPaused(nowMs)) {
        const stored = this.store.createMessage({
          ...baseInput,
          status: "blocked_muted",
          error: "全局跨会话通讯已暂停，消息未投递。",
          countsForWake: false,
        });
        this.emitMessage(stored);
        return { kind: "done", result: buildSendResult(stored) };
      }
      if (targetControl.muted) {
        const stored = this.store.createMessage({
          ...baseInput,
          status: "blocked_muted",
          error: "目标会话已静音跨会话消息（incoming_muted），消息未投递。",
          countsForWake: false,
        });
        this.emitMessage(stored);
        return { kind: "done", result: buildSendResult(stored) };
      }

      if (lifecycleMember && this.store.getPairControl(lifecycleMember,toConversationId,nowMs).circuitOpen) {
        const stored=this.store.createMessage({...baseInput,status:"blocked_circuit_open",statusReason:"成员与主会话的通讯熔断，暂缓通知。",countsForWake:false});
        this.emitMessage(stored);
        return {kind:"done",result:buildSendResult(stored)};
      }
      // One-way non-deliverable virtual channels (e.g. eco-multi-agents host notices)
      // cannot form bidirectional ping-pong loops, so exempt them from pair circuit breaking.
      if (!exemptFromCircuit) {
        const pairControl = this.store.getPairControl(fromThreadId, toConversationId, nowMs);
        if (pairControl.circuitOpen) {
          const untilText =
            pairControl.circuitOpenUntilMs !== undefined
              ? new Date(pairControl.circuitOpenUntilMs).toISOString()
              : undefined;
          const stored = this.store.createMessage({
            ...baseInput,
            status: "blocked_circuit_open",
            error:
              pairControl.circuitReason ??
              `双向会话熔断中，冷却至 ${untilText ?? "手动重置"}。`,
            countsForWake: false,
          });
          this.emitMessage(stored);
          const result = buildSendResult(stored);
          if (untilText !== undefined) {
            result.circuitOpenUntil = untilText;
          }
          return { kind: "done", result };
        }

        const pairWindowSinceMs = Math.max(
          nowMs - this.circuitWindowMs,
          pairControl.windowStartedAtMs ?? 0,
        );
        const pairExchangeCount = this.store.countPairExchangesSince(
          fromThreadId,
          toConversationId,
          pairWindowSinceMs,
        );
        if (pairExchangeCount >= this.circuitMaxExchanges) {
          const untilMs = nowMs + this.circuitCooldownMs;
          const untilIso = new Date(untilMs).toISOString();
          const reason = `与会话「${recipient.title}」在 ${Math.round(this.circuitWindowMs / 1000)} 秒内双向唤醒超过 ${this.circuitMaxExchanges} 次，已自动熔断至 ${untilIso}。`;
          const opened = this.store.openPairCircuit({
            threadA: fromThreadId,
            threadB: toConversationId,
            untilMs,
            reason,
            recentExchangeCount: pairExchangeCount + 1,
            windowStartedAtMs: pairControl.windowStartedAtMs ?? Math.max(0, pairWindowSinceMs),
            nowMs,
          });
          this.emitControl(fromThreadId, opened.controlA);
          this.emitControl(toConversationId, opened.controlB);

          const stored = this.store.createMessage({
            ...baseInput,
            status: "blocked_circuit_open",
            error: reason,
            countsForWake: false,
          });
          this.emitMessage(stored);
          return {
            kind: "done",
            result: {
              ...buildSendResult(stored),
              circuitOpenUntil: untilIso,
            },
          };
        }
      }

      const finishWithLiveState = (liveState: SessionThreadLiveState): PreparedSend => {
        if (this.disposed) {
          const stored = this.store.createMessage({
            ...baseInput,
            status: "failed",
            error: "SessionMessageBus 已关闭，消息未投递。",
            targetBusyState: toBusyState(liveState),
            countsForWake: false,
          });
          this.emitMessage(stored);
          return { kind: "done", result: buildSendResult(stored) };
        }
        const targetBusyState = toBusyState(liveState);

        if (liveState.awaitingUser && delivery === "steer" && !lifecycleMember) {
          const reasonDetail = liveState.awaitingReason ? `（${liveState.awaitingReason}）` : "";
          const stored = this.store.createMessage({
            ...baseInput,
            status: "failed",
            error: `目标会话正在等待用户处理${reasonDetail}，已拒绝 steer 投递（未自动降级为 queue）。`,
            targetBusyState,
            countsForWake: false,
          });
          this.emitMessage(stored);
          return { kind: "done", result: buildSendResult(stored) };
        }

        const targetRecentCount = this.store.countTargetMessagesSince(
          toConversationId,
          nowMs - this.throttleWindowMs,
        );
        const throttled = targetRecentCount >= this.throttleSoftLimit;
        if (throttled) {
          const updatedControl = this.store.setThrottledUntil(
            toConversationId,
            nowMs + this.throttleCoalesceMs,
            nowMs,
          );
          this.emitControl(toConversationId, updatedControl);
        }

        if (delivery === "queue" || lifecycleMember && liveState.awaitingUser) {
          const accepted = this.store.createMessage({
            ...baseInput,
            status: "accepted",
            ...(throttled ? { throttled: true } : {}),
            targetBusyState,
            countsForWake: true,
          });
          this.emitMessage(accepted);
          return {
            kind: "deliver_immediate",
            accepted,
            delivery: "queue",
            targetBusyState,
            ...(args.meta ? { meta: args.meta } : {}),
          };
        }

        // Persist the exact typed command at the receiver. Never hide a business goal/result
        // in a mixed in-memory steer batch: a crash cannot later attribute batch consumption
        // to the exact revision, and the synthetic sender must not obscure a member's mute.
        if(lifecycleMember) {
          const accepted=this.store.createMessage({...baseInput,status:"accepted",targetBusyState,countsForWake:true});
          this.emitMessage(accepted);
          return {kind:"deliver_immediate",accepted,delivery:throttled || this.pendingBatches.has(toConversationId) || this.immediateDeliveries.has(toConversationId)?"queue":"steer",targetBusyState,...(args.meta?{meta:args.meta}:{})};
        }
        // delivery === "steer"
        const existingBatch = this.pendingBatches.get(toConversationId);
        const immediateInFlight = this.immediateDeliveries.has(toConversationId);
        if (!liveState.busy && !liveState.awaitingUser && !existingBatch && !immediateInFlight) {
          const accepted = this.store.createMessage({
            ...baseInput,
            status: "accepted",
            ...(throttled ? { throttled: true } : {}),
            targetBusyState: "idle",
            countsForWake: true,
          });
          this.emitMessage(accepted);
          let release!: () => void;
          const inflight = new Promise<void>((resolve) => {
            release = resolve;
          });
          this.immediateDeliveries.set(toConversationId, inflight);
          const releaseImmediate = () => {
            release();
            if (this.immediateDeliveries.get(toConversationId) === inflight) {
              this.immediateDeliveries.delete(toConversationId);
            }
          };
          return {
            kind: "deliver_immediate",
            accepted,
            delivery: "steer",
            targetBusyState: "idle",
            ...(args.meta ? { meta: args.meta } : {}),
            releaseImmediate,
          };
        }

        const delayMs = throttled ? this.throttleCoalesceMs : this.steerCoalesceMs;
        return {
          kind: "coalesce",
          promise: this.enqueueCoalescedSteer({
            baseInput,
            throttled,
            delayMs,
            targetBusyState: immediateInFlight ? "running" : targetBusyState,
            nowMs,
            exemptFromCircuit,
          }),
        };
      };

      const liveStateOrPromise = this.host.getThreadLiveState(toConversationId);
      return isPromiseLike(liveStateOrPromise)
        ? liveStateOrPromise.then(finishWithLiveState)
        : finishWithLiveState(liveStateOrPromise);
    });

    if (prepared.kind === "done") {
      return prepared.result;
    }
    if (prepared.kind === "deliver_immediate") {
      try {
        return await this.deliverImmediate(
          prepared.accepted,
          prepared.delivery,
          prepared.targetBusyState,
          prepared.meta,
        );
      } finally {
        prepared.releaseImmediate?.();
      }
    }
    return await prepared.promise;
  }

  private async deliverImmediate(
    accepted: StoredSessionMessage,
    delivery: "steer" | "queue",
    targetBusyState: SessionConversationBusyState,
    meta?: Record<string, unknown>,
  ): Promise<SessionMessageBusSendResult> {
    let deliveryResult: SessionDeliverToThreadResult;
    try {
      deliveryResult = await this.host.deliverToThread({
        conversationId: accepted.toConversationId,
        clientCommandId: accepted.clientCommandId ?? accepted.busMessageId,
        text: formatSingleEnvelope(accepted),
        delivery,
        origin: toOrigin(accepted, delivery),
        ...(meta ? { meta } : {}),
      });
    } catch (error) {
      deliveryResult = {
        status: "unknown",
        reason: `投递异常：${errorToText(error)}`,
      };
    }

    const updatedAtMs = this.now();
    const isFailure = ["failed","not_delivered","unknown"].includes(deliveryResult.status);
    const statusReason = isFailure
      ? (deliveryResult.reason ?? "投递失败")
      : (deliveryResult.reason ?? null);
    const updated = this.store.updateMessage(accepted.busMessageId, {
      status: deliveryResult.status,
      statusReason,
      error: isFailure ? (deliveryResult.reason ?? "投递失败") : null,
      ...(isFailure ? { countsForWake: false } : {}),
      followUpId: deliveryResult.followUpId ?? null,
      v2MessageId: deliveryResult.v2MessageId ?? null,
      turnId: deliveryResult.turnId ?? null,
      targetBusyState,
      deliveredAtMs: isFailure ? null : updatedAtMs,
      updatedAtMs,
    });
    this.emitMessage(updated);
    return buildSendResult(updated);
  }

  private enqueueCoalescedSteer(args: {
    baseInput: {
      busMessageId: string;
      clientCommandId?: string;
      fromConversationId: string;
      fromTitle: string;
      fromProject?: string;
      toConversationId: string;
      toTitle: string;
      toProject?: string;
      delivery: SessionMessageDeliveryMode;
      body: string;
      replyTo?: string;
      metaKind?: string;
      metaJson?: string;
      createdAtMs: number;
    };
    throttled: boolean;
    delayMs: number;
    targetBusyState: SessionConversationBusyState;
    nowMs: number;
    exemptFromCircuit: boolean;
  }): Promise<SessionMessageBusSendResult> {
    const toConversationId = args.baseInput.toConversationId;
    let batch = this.pendingBatches.get(toConversationId);
    const isNewBatch = !batch;
    const batchId = batch?.batchId ?? `sbatch_${randomUUID()}`;
    const effectiveDelayMs = batch
      ? args.throttled && args.delayMs > batch.delayMs
        ? args.delayMs
        : batch.delayMs
      : args.delayMs;

    const stored = this.store.createMessage({
      ...args.baseInput,
      status: "coalescing",
      batchId,
      ...(args.throttled ? { throttled: true } : {}),
      targetBusyState: args.targetBusyState,
      countsForWake: true,
    });
    this.emitMessage(stored);

    return new Promise<SessionMessageBusSendResult>((resolve) => {
      const entry: PendingBatchEntry = {
        message: stored,
        resolve,
        throttled: args.throttled,
        coalesceDelayMs: effectiveDelayMs,
        exemptFromCircuit: args.exemptFromCircuit,
      };
      if (!batch) {
        const created: PendingSteerBatch = {
          batchId,
          toConversationId,
          entries: [entry],
          timer: undefined as unknown as TimerHandle,
          delayMs: args.delayMs,
          startedAtMs: args.nowMs,
          deadlineMs: args.nowMs + args.delayMs,
        };
        this.pendingBatches.set(toConversationId, created);
        created.timer = this.setTimeoutFn(() => {
          void this.flushBatch(toConversationId);
        }, args.delayMs);
        batch = created;
      } else {
        batch.entries.push(entry);
        if (args.throttled && args.delayMs > batch.delayMs) {
          const nextDeadlineMs = Math.max(batch.deadlineMs, args.nowMs + args.delayMs);
          const remainingMs = Math.max(0, nextDeadlineMs - args.nowMs);
          this.clearTimeoutFn(batch.timer);
          batch.delayMs = args.delayMs;
          batch.deadlineMs = nextDeadlineMs;
          batch.timer = this.setTimeoutFn(() => {
            void this.flushBatch(toConversationId);
          }, remainingMs);
        }
      }
      if (!isNewBatch) {
        entry.coalesceDelayMs = batch.delayMs;
      }
    });
  }

  private async flushBatch(toConversationId: string): Promise<void> {
    const batch = this.pendingBatches.get(toConversationId);
    if (!batch) return;
    this.pendingBatches.delete(toConversationId);
    this.clearTimeoutFn(batch.timer);

    const entries = batch.entries;
    if (entries.length === 0) return;

    // Wait for any in-flight immediate wake of this target so liveState reflects the started turn.
    const inflight = this.immediateDeliveries.get(toConversationId);
    if (inflight) {
      await inflight.catch(() => {});
    }

    const nowMs = this.now();
    if (this.disposed) {
      this.failBatchEntries(
        entries,
        "failed",
        "SessionMessageBus 已关闭，待合批消息未投递。",
        nowMs,
      );
      return;
    }

    if (this.isGlobalPaused(nowMs)) {
      this.failBatchEntries(
        entries,
        "blocked_muted",
        "全局跨会话通讯已暂停，待合批消息未投递。",
        nowMs,
      );
      return;
    }

    const control = this.store.getControl(toConversationId, nowMs);
    if (control.muted) {
      this.failBatchEntries(
        entries,
        "blocked_muted",
        "目标会话已静音跨会话消息（incoming_muted），待合批消息未投递。",
        nowMs,
      );
      return;
    }

    const deliverableEntries: PendingBatchEntry[] = [];
    for (const entry of entries) {
      if (!entry.exemptFromCircuit) {
        const pairControl = this.store.getPairControl(
          entry.message.fromConversationId,
          toConversationId,
          nowMs,
        );
        if (pairControl.circuitOpen) {
          const untilText =
            pairControl.circuitOpenUntilMs !== undefined
              ? new Date(pairControl.circuitOpenUntilMs).toISOString()
              : undefined;
          const reason =
            pairControl.circuitReason ??
            `双向会话熔断中，待合批消息未投递（冷却至 ${untilText ?? "手动重置"}）。`;
          const updated = this.store.updateMessage(entry.message.busMessageId, {
            status: "blocked_circuit_open",
            statusReason: reason,
            error: reason,
            coalescedCount: entries.length,
            countsForWake: false,
            deliveredAtMs: null,
            updatedAtMs: nowMs,
          });
          this.emitMessage(updated);
          const result = buildSendResult(updated, { coalesceDelayMs: batch.delayMs });
          if (untilText !== undefined) {
            result.circuitOpenUntil = untilText;
          }
          entry.resolve(result);
          continue;
        }
      }
      deliverableEntries.push(entry);
    }
    if (deliverableEntries.length === 0) return;

    let liveState: SessionThreadLiveState;
    try {
      liveState = await this.host.getThreadLiveState(toConversationId);
    } catch (error) {
      this.failBatchEntries(
        deliverableEntries,
        "failed",
        `读取目标会话状态失败：${errorToText(error)}`,
        this.now(),
      );
      return;
    }

    const targetBusyState = toBusyState(liveState);
    if (liveState.awaitingUser) {
      const reasonDetail = liveState.awaitingReason ? `（${liveState.awaitingReason}）` : "";
      this.failBatchEntries(
        deliverableEntries,
        "failed",
        `目标会话正在等待用户处理${reasonDetail}，已拒绝 steer 合批投递（未自动降级为 queue）。`,
        this.now(),
        targetBusyState,
      );
      return;
    }

    // Partition large fan-in batches so a single steer payload stays bounded.
    const chunks: PendingBatchEntry[][] = [];
    let currentChunk: PendingBatchEntry[] = [];
    let currentChars = 0;
    for (const entry of deliverableEntries) {
      const entryChars = entry.message.body.length;
      if (
        currentChunk.length > 0 &&
        (currentChunk.length >= this.steerBatchMaxItems ||
          currentChars + entryChars > this.steerBatchMaxChars)
      ) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentChars = 0;
      }
      currentChunk.push(entry);
      currentChars += entryChars;
    }
    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const chunkEntries = chunks[chunkIndex]!;
      const chunkBatchId =
        chunks.length === 1 ? batch.batchId : `${batch.batchId}_${chunkIndex + 1}`;
      const messages = chunkEntries.map((entry) => entry.message);
      const primary = messages[0]!;
      const isMulti = messages.length > 1;
      const text = formatBatchEnvelope(messages, chunkBatchId);

      let deliveryResult: SessionDeliverToThreadResult;
      try {
        deliveryResult = await this.host.deliverToThread({
          conversationId: toConversationId,
          clientCommandId: isMulti
            ? chunkBatchId
            : (primary.clientCommandId ?? primary.busMessageId),
          text,
          delivery: "steer",
          origin: toOrigin(primary, "steer"),
        });
      } catch (error) {
        deliveryResult = {
          status: "unknown",
          reason: `合批投递异常：${errorToText(error)}`,
        };
      }

      const updatedAtMs = this.now();
      const isFailure = ["failed","not_delivered","unknown"].includes(deliveryResult.status);
      const statusReason = isFailure
        ? (deliveryResult.reason ?? "投递失败")
        : (deliveryResult.reason ?? null);
      for (const entry of chunkEntries) {
        const isPrimary = entry.message.busMessageId === primary.busMessageId;
        const updated = this.store.updateMessage(entry.message.busMessageId, {
          status: deliveryResult.status,
          statusReason,
          error: isFailure ? (deliveryResult.reason ?? "投递失败") : null,
          ...(isFailure ? { countsForWake: false } : {}),
          batchId: chunkBatchId,
          coalescedCount: messages.length,
          coalescedIntoBusMessageId: isMulti && !isPrimary ? primary.busMessageId : null,
          followUpId: deliveryResult.followUpId ?? null,
          v2MessageId: deliveryResult.v2MessageId ?? null,
          turnId: deliveryResult.turnId ?? null,
          targetBusyState,
          deliveredAtMs: isFailure ? null : updatedAtMs,
          updatedAtMs,
        });
        this.emitMessage(updated);
        entry.resolve(
          buildSendResult(updated, {
            coalesceDelayMs: batch.delayMs,
          }),
        );
      }
    }
  }

  private failBatchEntries(
    entries: PendingBatchEntry[],
    status: "failed" | "blocked_muted",
    reason: string,
    updatedAtMs: number,
    targetBusyState?: SessionConversationBusyState,
  ): void {
    for (const entry of entries) {
      const updated = this.store.updateMessage(entry.message.busMessageId, {
        status,
        error: reason,
        coalescedCount: entries.length,
        countsForWake: false,
        ...(targetBusyState !== undefined ? { targetBusyState } : {}),
        deliveredAtMs: null,
        updatedAtMs,
      });
      this.emitMessage(updated);
      entry.resolve(buildSendResult(updated, { coalesceDelayMs: entry.coalesceDelayMs }));
    }
  }

  get executionResources() { return this.store.executionResources; }

  /** Private host API. Existing project MCP tools cannot enumerate, send to or read these endpoints. */
  registerEndpointAdapter(owner: string, adapter: SessionEndpointAdapter): () => void {
    if (owner.startsWith(SESSION_COLLABORATION_PREFIX)) throw new Error("协作路由不能替换助理端点。");
    return this.installAdapter(owner,adapter);
  }

  /** A narrow host-to-host bridge on the existing Bus. A route is NOT a trust grant:
   * the manager's adapter must validate its persisted original-human grant, both identities,
   * authorities, scope, allowlist and causal budget anew at each call and native effect. */
  registerCollaborationAdapter(source:string,target:string,adapter:SessionEndpointAdapter):()=>void {
    const owner=sessionCollaborationOwner(source,target);
    return this.installAdapter(owner,{
      authorize:c=>c.assistantId===owner && c.from.kind==="assistant" && c.from.id===source &&
        c.to.kind==="assistant" && c.to.id===target && (c.operation==="append" || c.operation==="result") && adapter.authorize(c),
      probe:c=>adapter.probe(c),deliver:(c,attempt)=>adapter.deliver(c,attempt),
      ...(adapter.reconcile?{reconcile:(c,attempt)=>adapter.reconcile!(c,attempt)}:{}),
      ...(adapter.onReceipt?{onReceipt:(c,receipt)=>adapter.onReceipt!(c,receipt)}:{}),
    });
  }

  dispatchCollaboration(source:string,target:string,c:Omit<SessionEndpointCommand,"assistantId"|"from"|"to">):Promise<SessionEndpointReceipt>{
    return this.dispatchEndpoint({...c,assistantId:sessionCollaborationOwner(source,target),
      from:{kind:"assistant",id:source},to:{kind:"assistant",id:target}});
  }
  private installAdapter(owner:string,adapter:SessionEndpointAdapter):()=>void {
    validateNonEmptyText(owner, "助理", SESSION_MESSAGE_MAX_ID_LENGTH);
    if (this.disposed || this.adapters.has(owner)) throw new Error("助理端点已注册或总线已关闭。");
    this.adapters.set(owner, adapter);
    this.store.resumeEndpointWakes(owner);
    this.scheduleEndpointDrain(owner);
    return () => {
      if (this.adapters.get(owner) !== adapter) return;
      this.adapters.delete(owner);
      const timer = this.endpointTimers.get(owner);
      if (timer) this.clearTimeoutFn(timer);
      this.endpointTimers.delete(owner);
    };
  }

  private scheduleEndpointDrain(owner: string): void {
    if (this.disposed || !this.adapters.has(owner) || this.endpointTimers.has(owner)) return;
    this.endpointTimers.set(owner,this.setTimeoutFn(() => {
      this.endpointTimers.delete(owner);
      void this.drainEndpoints(owner).catch(e => console.warn("[session-message-bus] endpoint drain",errorToText(e)))
        .finally(() => this.scheduleEndpointDrain(owner));
    }, 2000));
  }

  async dispatchEndpoint(input: SessionEndpointCommand): Promise<SessionEndpointReceipt> {
    const c = structuredClone(input);
    c.delivery ??= "steer";
    for (const s of [c.assistantId,c.scopeId,c.subjectId,c.permissionKey,c.sourceKey,c.actionKey,c.from?.id,c.to?.id])
      validateNonEmptyText(s,"会话动作标识",2048);
    if (!["start","append","cancel","resume","result"].includes(c.operation) ||
      ![c.from.kind,c.to.kind].every(k => ["assistant","subtask","project"].includes(k)) ||
      !["steer","queue","log_only"].includes(c.delivery) || !Number.isSafeInteger(c.revision) || c.revision<0)
      throw new Error("无效的会话操作、端点或目标版本。");
    if (c.from.kind===c.to.kind && c.from.id===c.to.id) throw new Error("不允许向同一端点回环。");
    validateContent(c.body);
    const adapter=this.adapters.get(c.assistantId);
    if (this.disposed || !adapter?.authorize(c)) throw new Error("无权访问会话端点或当前目标版本。");
    const record=this.store.reserveEndpoint(c,`smsg_${randomUUID()}`,this.now(),()=>adapter.validateFresh?.(structuredClone(c)));
    // A retried call reads its own durable receipt. Only an explicit read-only reconcile
    // may resolve an unknown; a fresh physical sender/turn never generates another effect.
    return record.fresh ? this.pumpEndpoint(record) : record.receipt;
  }

  private acknowledgeEndpoint(record: EndpointRecord, next: Omit<SessionEndpointReceipt,"busMessageId">,
    options: {attempt?:boolean; nextTurn?:boolean; hold?:boolean; afterMs?:number; countsForWake?:boolean} = {}) {
    const change=this.store.advanceEndpoint(record,{...next,busMessageId:record.receipt.busMessageId},this.now(),options);
    const adapter=this.adapters.get(record.command.assistantId);
    if (change.applied && !options.attempt && adapter?.onReceipt && adapter.authorize(record.command)) {
      try { adapter.onReceipt(structuredClone(record.command),structuredClone(change.receipt)); }
      catch { console.warn("[session-message-bus] endpoint receipt projection unavailable"); }
    }
    return change;
  }

  private finishEndpoint(record: EndpointRecord, ack: SessionEndpointAck): SessionEndpointReceipt {
    const previous=record.receipt;
    if (!ack || !["accepted","consumed","not_delivered","unknown","stopped"].includes(ack.state) ||
      (ack.state==="stopped" && record.command.operation!=="cancel")) throw new Error("无效的原生回执。");
    if ((previous.nativeId && ack.nativeId && previous.nativeId!==ack.nativeId) ||
        (previous.turnId && ack.turnId && previous.turnId!==ack.turnId)) throw new Error("原生回执标识不符，须核对。");
    if(previous.state==="consumed" || previous.state==="stopped" || previous.state==="not_delivered"){
      if(["consumed","stopped","not_delivered"].includes(ack.state) && ack.state!==previous.state)throw new Error("原生终态回执冲突，须核对。");
      return previous;
    }
    if (!["unknown","accepted"].includes(previous.state)) throw new Error("动作尚未进入原生投递。");
    // A provider can accept a queue and later report a lost consumption receipt.
    // Record that fact explicitly; neither state is a license to resubmit.
    const merged={...previous,...ack};
    if(!ack.detail && (ack.state==="accepted"||ack.state==="stopped"||ack.state==="consumed"))delete merged.detail;
    if(!ack.detail && ack.state==="unknown")merged.detail="原生消费状态待核对，不自动重投。";
    // Persist a derived business obligation before a verified consumed receipt
    // becomes terminal. The hook is synchronous/idempotent, not native dispatch.
    const adapter=this.adapters.get(record.command.assistantId);
    if(ack.state==="consumed"&&adapter?.prepareReceipt&&adapter.authorize(record.command))
      adapter.prepareReceipt(structuredClone(record.command),{...structuredClone(merged),busMessageId:previous.busMessageId});
    if (ack.state==="not_delivered") {
      // Known non-delivery, including a steer race: preserve the same message and its text
      // for a later native turn; unknown dispatch must never fall through to this branch.
      const hold=record.attempts>=3;
      return this.acknowledgeEndpoint(record,{...merged,state:hold?"deferred":"queued",detail:ack.detail ?? "原生端点未收件，保留待投递。"},
        {nextTurn:true,hold,afterMs:this.now()+Math.min(30_000,1000*record.attempts)}).receipt;
    }
    return this.acknowledgeEndpoint(record,merged,{afterMs:this.now()+2000}).receipt;
  }

  /** Host-only reconciliation: exact trusted endpoint id, no delivery or wake. */
  readEndpointReceipt(owner:string,id:string):SessionEndpointReceipt|undefined {
    const record=this.store.getEndpoint(owner,id);
    const adapter=this.adapters.get(owner);
    return record&&adapter?.authorize(record.command)?structuredClone(record.receipt):undefined;
  }

  /** Host-only exact result lookup for a current WorkItem. No queue or wake is
   * created: this reads the original authorized logical action and receipt. */
  readEndpointResult(owner:string,scopeId:string,subjectId:string,sourceKey:string,actionKey:string):
    {command:SessionEndpointCommand;receipt:SessionEndpointReceipt}|undefined {
    const record=this.store.getEndpointBySource(owner,scopeId,sourceKey,actionKey);
    if(!record||record.command.subjectId!==subjectId||record.command.operation!=="result"||
      !this.adapters.get(owner)?.authorize(record.command))return;
    return {command:structuredClone(record.command),receipt:structuredClone(record.receipt)};
  }

  /** Asynchronous, actual native acknowledgement. Not an MCP/IPC method. */
  recordEndpointReceipt(owner: string, id: string, ack: SessionEndpointAck): SessionEndpointReceipt {
    const record=this.store.getEndpoint(owner,id);
    if (!record || !this.adapters.has(owner)) throw new Error("找不到该助理的原生投递。");
    return this.finishEndpoint(record,ack);
  }

  /** Explicit owner resume after a log-only instruction or retry budget holds a result. */
  async continueEndpoint(owner: string, id: string): Promise<SessionEndpointReceipt> {
    const record=this.store.getEndpoint(owner,id);
    if (!record || !this.adapters.get(owner)?.authorize(record.command)) throw new Error("端点权限已失效。");
    if (!record.held || record.receipt.state!=="deferred") return record.receipt;
    const next=this.acknowledgeEndpoint(record,{state:"queued"},{hold:false,nextTurn:true});
    return this.pumpEndpoint(next);
  }

  private pumpEndpoint(input: EndpointRecord, allowReconcile=false): Promise<SessionEndpointReceipt> {
    if (input.command.operation==="cancel") return this.pumpEndpointLocked(input,allowReconcile);
    return this.withTargetLock(sessionEndpointControlId(input.command,input.command.to),()=>this.pumpEndpointLocked(input,allowReconcile));
  }

  private async pumpEndpointLocked(input: EndpointRecord, allowReconcile=false): Promise<SessionEndpointReceipt> {
    const id=input.receipt.busMessageId, owner=input.command.assistantId;
    // Never queue a new control behind an in-flight long model call. Claims serialize
    // the individual operation only, and the native adapter returns once accepted.
    if (this.endpointBusy.has(id)) return (this.store.getEndpoint(owner,id) ?? input).receipt;
    this.endpointBusy.add(id);
    try {
      const record=this.store.getEndpoint(owner,id)!;
      const {command:c,receipt:r}=record;
      const adapter=this.adapters.get(owner);
      if (!adapter || this.disposed || record.held) return r;
      if (!adapter.authorize(c)) {
        this.store.delayEndpointInspection(record,this.now()+10000);
        if (["queued","deferred"].includes(r.state)) return this.acknowledgeEndpoint(record,{state:"not_delivered",detail:"权限、代次或目标版本已变更；未再投递。"}).receipt;
        return r;
      }
      if (r.state==="accepted" || r.state==="unknown") {
        if (allowReconcile && adapter.reconcile) {
          const evidence=await adapter.reconcile(structuredClone(c),{busMessageId:id,receipt:structuredClone(r)});
          if (evidence) return this.finishEndpoint(record,evidence);
        }
        this.store.delayEndpointInspection(record,this.now()+5000);
        return r;
      }
      if (r.state!=="queued" && r.state!=="deferred") return r;
      const now=this.now();
      const to=sessionEndpointControlId(c,c.to), from=sessionEndpointControlId(c,c.from);
      const hold=(detail:string,held=false,afterMs=now+2000) => {
        if (r.state==="deferred" && r.detail===detail && record.held===held) {this.store.delayEndpointInspection(record,afterMs);return r;}
        return this.acknowledgeEndpoint(record,{state:"deferred",detail},{hold:held,afterMs}).receipt;
      };
      if (c.delivery==="log_only" && !record.nextTurn) return hold("仅记录，待原负责人恢复。",true);
      // A user-initiated stop is a control, not an inter-agent wake. Mute must never
      // turn a real requested stop into an unreported continuing worker.
      if (c.operation!=="cancel") {
        if (this.isGlobalPaused(now) || this.store.getControl(to,now).muted) return hold("通知暂缓：会话通讯已暂停。");
        const pair=this.store.getPairControl(from,to,now);
        if (pair.circuitOpen) return hold("通知暂缓：会话对熔断。",false,pair.circuitOpenUntilMs ?? now+2000);
        const since=Math.max(now-this.circuitWindowMs,pair.windowStartedAtMs ?? 0);
        const n=this.store.countPairExchangesSince(from,to,since);
        if (n>=this.circuitMaxExchanges) {
          this.store.openPairCircuit({threadA:from,threadB:to,untilMs:now+this.circuitCooldownMs,
            reason:"端点双向唤醒超过保护限额。",recentExchangeCount:n,windowStartedAtMs:since,nowMs:now});
          return hold("通知暂缓：会话对熔断。",false,now+this.circuitCooldownMs);
        }
        if (this.store.countTargetMessagesSince(to,now-this.throttleWindowMs)>=this.throttleSoftLimit) {
          this.store.setThrottledUntil(to,now+this.throttleCoalesceMs,now);
          return hold("通知暂缓：目标会话限流。",false,now+this.throttleCoalesceMs);
        }
      }
      let live: ReturnType<SessionEndpointAdapter["probe"]>;
      try { live=adapter.probe(c); } catch {return hold("无法确认原生端点状态，未投递。");}
      const control=c.operation==="cancel";
      const canSteer=!record.nextTurn && c.delivery!=="queue" && live.canSteer && c.operation!=="start" && c.operation!=="resume";
      if (!control && (live.awaitingUser || (live.busy && !canSteer))) {
        const detail=live.awaitingUser?"原端点等待用户，已保留下一轮。":"原端点不接受本轮插话，已保留下一轮。";
        if (r.state==="queued"&&r.detail===detail) {this.store.delayEndpointInspection(record,now+1000);return r;}
        return this.acknowledgeEndpoint(record,{state:"queued",detail},{nextTurn:true,afterMs:now+1000}).receipt;
      }
      const mode:SessionEndpointAttempt["mode"]=control?"control":live.busy?"steer":"next_turn";
      if (this.adapters.get(owner)!==adapter || !adapter.authorize(c)) return hold("端点绑定已变更。");
      const claimed=this.acknowledgeEndpoint(record,{state:"unknown",detail:"原生投递待核对。"},{attempt:true,countsForWake:true,afterMs:now+2000});
      if (!claimed.applied) return claimed.receipt;
      let ack: SessionEndpointAck;
      try { ack=await adapter.deliver(structuredClone(c),{busMessageId:id,mode,previousReceipt:structuredClone(r)}); }
      catch {ack={state:"unknown",detail:"未收到原生回执，须核对；未自动重投。"};}
      return this.finishEndpoint(claimed,ack);
    } finally {this.endpointBusy.delete(id);}
  }

  async drainEndpoints(owner: string): Promise<void> {
    const adapter=this.adapters.get(owner);
    if (!adapter || this.disposed) return;
    const ready=this.store.readyEndpointIds(owner,this.now(),!!adapter.reconcile);
    await Promise.all(ready.map(id=>this.pumpEndpoint(this.store.getEndpoint(owner,id)!,true)));
  }


  listMessages(
    currentThreadId: string,
    args: Omit<ListSessionMessagesQuery, "threadId"> = {},
  ): ListSessionMessagesResult {
    return this.store.listMessages({
      threadId: currentThreadId,
      ...args,
    });
  }

  listByBatchId(batchId: string): StoredSessionMessage[] {
    return this.store.listByBatchId(batchId);
  }

  getControl(threadId: string): SessionMessageControlState {
    return this.store.getControl(threadId, this.now());
  }

  setMuted(threadId: string, muted: boolean): SessionMessageControlState {
    const control = this.store.setMuted(threadId, muted, this.now());
    this.emitControl(threadId, control);
    if(!muted) for (const owner of this.adapters.keys()) this.store.resumeEndpointWakes(owner,threadId);
    return control;
  }

  setGlobalPaused(paused: boolean): SessionMessageControlState {
    const control = this.store.setGlobalPaused(paused, this.now());
    this.emitControl(GLOBAL_SESSION_MESSAGE_CONTROL_ID, control);
    if(!paused) for (const owner of this.adapters.keys()) this.store.resumeEndpointWakes(owner);
    return control;
  }

  resetCircuit(threadId: string): SessionMessageControlState {
    const { control, affectedPeers } = this.store.resetCircuit(threadId, this.now());
    this.emitControl(threadId, control);
    for (const peer of affectedPeers) this.emitControl(peer.conversationId, peer);
    for (const owner of this.adapters.keys()) {
      this.store.resumeEndpointWakes(owner,threadId);
      for(const peer of affectedPeers)this.store.resumeEndpointWakes(owner,peer.conversationId);
    }
    return control;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const nowMs = this.now();
    for (const batch of this.pendingBatches.values()) {
      this.clearTimeoutFn(batch.timer);
      this.failBatchEntries(
        batch.entries,
        "failed",
        "SessionMessageBus 已关闭，待合批消息未投递。",
        nowMs,
      );
    }
    for (const timer of this.endpointTimers.values()) this.clearTimeoutFn(timer);
    this.endpointTimers.clear();
    this.adapters.clear();
    this.pendingBatches.clear();
    this.listeners.clear();
  }
}
