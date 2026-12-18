import { randomUUID } from "node:crypto";
import {
  OWNER_PRINCIPAL_ID,
  type MemoryType,
  type MemoryProposalKind,
  type OperatorMemoryProposalRecord,
  type OperatorMemoryRecord,
  type OperatorMergeMemoriesInput,
  type OperatorResolveMemoryProposalInput,
  type OperatorSaveMemoryInput,
  type OperatorSubmitMemoryProposalInput,
  type PrincipalRecord,
  type TriageState,
} from "../shared/im-operator";
import type { OperatorStore } from "./operator-store";

const SECRET_REJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "百炼工作空间 API Key", regex: /\bsk-ws-[A-Za-z0-9._-]{12,}/i },
  { label: "明文密码", regex: /(?:密码|口令|\bpassword|\bpasswd)\s*(?:是|为|[:：=])\s*\S{4,}/i },
  { label: "私钥内容", regex: /-----BEGIN\s+[A-Z0-9\s]*PRIVATE KEY-----/i },
  { label: "OpenAI/Anthropic 风格 API Key", regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/ },
  { label: "GitHub Token", regex: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { label: "Bearer Token", regex: /\bAuthorization\s*:\s*Bearer\s+[A-Za-z0-9._-]{16,}/i },
  {
    label: "明文 app_secret / api_key 赋值",
    regex: /\b(?:app_secret|api_key|access_token)\s*[:=]\s*["']?[A-Za-z0-9._-]{12,}/i,
  },
];

const SENSITIVE_POLICY_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: "涉及身份定级或信任等级调整",
    regex: /(?:升级为|降级为|定级|信任等级|角色改|设为\s*(?:owner|trusted|colleague|guest)|principal\s*role)/i,
  },
  {
    label: "涉及权限放宽或授权范围变更",
    regex: /(?:放宽权限|开放权限|允许访问|授权项目|免审批|跳过审批|跳过需求卡|绕过审批|allow_all|allowedProjects)/i,
  },
  {
    label: "涉及审批规则、红线或外发复核策略修改",
    regex: /(?:审批规则|审批策略|免复核|直接外发|自动外发|红线规则|安全红线|autoDeliverReply|外发策略)/i,
  },
];

export function detectMemorySecretViolation(text: string): string | undefined {
  for (const rule of SECRET_REJECTION_PATTERNS) {
    if (rule.regex.test(text)) {
      return rule.label;
    }
  }
  return undefined;
}

export function classifyMemoryProposalSensitivity(
  input: Pick<
    OperatorSubmitMemoryProposalInput,
    "subjectPrincipalId" | "type" | "visibilityScope" | "title" | "content" | "reason"
  >,
): { kind: MemoryProposalKind; sensitivityReason?: string } {
  if (input.subjectPrincipalId) {
    return {
      kind: "sensitive_policy",
      sensitivityReason: "人物身份/关系画像变更需主人确认后生效",
    };
  }
  if (input.type === "preference") {
    return {
      kind: "sensitive_policy",
      sensitivityReason: "主人规则与长期决策属于敏感配置，需主人确认后生效",
    };
  }
  const combined = `${input.title}\n${input.content}\n${input.reason ?? ""}`;
  for (const rule of SENSITIVE_POLICY_PATTERNS) {
    if (rule.regex.test(combined)) {
      return {
        kind: "sensitive_policy",
        sensitivityReason: rule.label,
      };
    }
  }
  return { kind: "ordinary" };
}

export interface ConversationHistoryHit {
  conversationId: string;
  title: string;
  snippet: string;
  workspacePath: string;
  occurredAt?: string;
  role?: string;
}

export interface OperatorMemoryServiceDeps {
  store: OperatorStore;
  /** Conversation V2 FTS5 history search (must respect allowedProjects for non-owners). */
  searchConversationHistory?: (input: {
    query: string;
    allowedProjects?: readonly string[];
    projectPath?: string;
    limit: number;
  }) => ConversationHistoryHit[];
  reportError?: (error: unknown) => void;
  onIndexed?: () => void;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function shouldRecallMemory(query: string): boolean {
  const text = query.replace(/(?:^|\s)@\S+/gu, " ").replace(/[^\p{L}\p{N}]/gu, "");
  return [...text].length >= 4 && !detectMemorySecretViolation(query);
}

/** Supplied by the runtime or host, never taken from model tool arguments. */
export type MemoryCaller = string | {
  channelId: string;
  senderPlatformId: string;
  expectedPrincipalId?: string;
};

// Only synthetic non-owner triage previews lack a real account. They have no project grants.
export const PUBLIC_MEMORY_PREVIEW = Symbol("public memory preview");
export type MemoryReadCaller = MemoryCaller | typeof PUBLIC_MEMORY_PREVIEW;

export type MemoryReader = Pick<PrincipalRecord, "id" | "role" | "allowedProjects">;
export type MemoryFilters = { type?: MemoryType; projectPath?: string };

export function memoryReadScope(principal: MemoryReader) {
  if (principal.id === OWNER_PRINCIPAL_ID && principal.role === "owner") return { all: true } as const;
  if (principal.role === "guest") return { all: false, projects: [], self: null } as const;
  return { all: false, projects: principal.allowedProjects, self: principal.id } as const;
}

export function resolveAssistantPrincipal(
  store: OperatorStore,
  caller: MemoryCaller,
  resource: string,
): PrincipalRecord {
  const principal =
    typeof caller === "string"
      ? store.getPrincipal(caller)
      : caller?.channelId && caller.senderPlatformId
        ? store.findPrincipalByIdentity(caller.channelId, caller.senderPlatformId)
        : undefined;
  if (!principal) throw new Error(`无法确认${resource}访问身份。`);
  if (
    typeof caller !== "string" &&
    caller.expectedPrincipalId !== undefined &&
    caller.expectedPrincipalId !== principal.id
  )
    throw new Error(`${resource}访问身份已变更。`);
  return principal;
}

export class OperatorMemoryService {
  constructor(private readonly deps: OperatorMemoryServiceDeps) {}

  private requirePrincipal(caller: MemoryCaller): PrincipalRecord {
    return resolveAssistantPrincipal(this.deps.store, caller, "记忆");
  }

  requireOwner(caller: MemoryCaller): PrincipalRecord {
    const principal = this.requirePrincipal(caller);
    if (principal.id !== OWNER_PRINCIPAL_ID || principal.role !== "owner") {
      throw new Error("仅主人可以修改长期记忆或审批记忆提议。");
    }
    return principal;
  }

  private indexChanges(): void {
    if (!this.deps.store.mem0.configured) return;
    void this.deps.store.mem0.syncPending()
      .catch(error => this.deps.reportError?.(error))
      .finally(() => this.deps.onIndexed?.());
  }

  saveMemory(caller: MemoryCaller, input: OperatorSaveMemoryInput): { record: OperatorMemoryRecord } {
    this.requireOwner(caller);
    const violation = detectMemorySecretViolation(`${input.title}：${input.content}`);
    if (violation) {
      throw new Error(
        `记忆内容疑似包含敏感凭据（${violation}），已拒绝写入记忆库。敏感凭据请统一存入 Mori 密码箱。`,
      );
    }
    const result = this.deps.store.saveMemory(input);
    this.indexChanges();
    return result;
  }

  deleteMemory(caller: MemoryCaller, id: string): boolean {
    this.requireOwner(caller);
    return this.deps.store.deleteMemory(id);
  }

  mergeMemories(
    caller: MemoryCaller,
    input: OperatorMergeMemoriesInput,
  ): { record: OperatorMemoryRecord; removedIds: string[] } {
    this.requireOwner(caller);
    const violation = detectMemorySecretViolation(`${input.title}：${input.content}`);
    if (violation) {
      throw new Error(
        `合并后的记忆内容疑似包含敏感凭据（${violation}），已拒绝写入记忆库。敏感凭据请统一存入 Mori 密码箱。`,
      );
    }
    const result = this.deps.store.mergeMemories(input);
    this.indexChanges();
    return result;
  }

  /**
   * Direct Conversation V2 FTS5 session search strictly scoped by principal authorization.
   */
  searchConversationHistoryForPrincipal(
    caller: MemoryCaller,
    query: string,
    options?: { projectPath?: string; limit?: number },
  ): ConversationHistoryHit[] {
    const scope = memoryReadScope(this.requirePrincipal(caller));
    if (!this.deps.searchConversationHistory || !query.trim()) return [];
    const limit = Math.max(1, Math.min(20, options?.limit ?? 8));
    if (!scope.all) {
      const projects: readonly string[] = scope.projects;
      if (!projects.length || (options?.projectPath && !projects.includes(options.projectPath))) return [];
    }
    return this.deps.searchConversationHistory({
      query,
      ...(!scope.all ? { allowedProjects: scope.projects } : {}),
      ...(options?.projectPath ? { projectPath: options.projectPath } : {}),
      limit,
    });
  }

  async search(
    caller: MemoryReadCaller,
    query: string,
    options: MemoryFilters & { limit?: number } = {},
  ): Promise<OperatorMemoryRecord[]> {
    const resolveReader = (): MemoryReader => caller === PUBLIC_MEMORY_PREVIEW
      ? { id: "", role: "guest", allowedProjects: [] }
      : this.requirePrincipal(caller);
    const initial = resolveReader();
    const currentReader = () => {
      const current = resolveReader();
      if (current.id !== initial.id) throw new Error("记忆检索期间身份已变更。");
      return current;
    };
    const limit = Math.max(1, Math.min(50, options.limit ?? 12));
    if (!query.trim()) return this.deps.store.visibleMemories(initial, options).slice(0, limit);
    if (detectMemorySecretViolation(query)) throw new Error("检索内容疑似含凭据，未发送到 Embedding 服务。");
    return this.deps.store.mem0.search(query.trim(), {
      topK: limit,
      filters: options,
      reader: currentReader,
      visible: ids => this.deps.store.visibleMemories(currentReader(), options, ids),
    });
  }

  async recallForTriage(
    caller: MemoryReadCaller,
    query: string,
  ): Promise<TriageState["recalledMemories"]> {
    if (!shouldRecallMemory(query) || !this.deps.store.mem0.configured) return [];
    try {
      const matches = await this.search(caller, query);
      return matches.map(m => ({
        memoryId: m.id,
        type: m.type,
        summary: m.type === "event"
          ? `[记录于 ${m.createdAt.slice(0, 10)}] ${m.title}：${m.content}`
          : `${m.title}：${m.content}`,
      }));
    } catch (error) {
      // A failed embedding request is visible in settings. Never substitute
      // conversation hits, pinned records or another assistant's index.
      this.deps.reportError?.(error);
      this.deps.onIndexed?.();
      return [];
    }
  }

  /**
   * Processes a memory proposal from a work Agent (`operator_deliver`):
   * - Rejects secrets/credentials immediately.
   * - Only auto-archives ordinary proposals from Owner tasks.
   * - Routes sensitive proposals (identity/role changes, permission relaxation, approval/redline rules,
   *   preferences and identity changes) to `pending_owner` for explicit Owner approval.
   */
  submitMemoryProposal(
    caller: MemoryCaller,
    input: OperatorSubmitMemoryProposalInput,
  ): {
    proposal: OperatorMemoryProposalRecord;
    autoArchived: boolean;
    savedMemory?: OperatorMemoryRecord;
  } {
    const principal = this.requirePrincipal(caller);
    const projectPath = input.projectPath?.trim() || undefined;
    if (principal.role === "guest") throw new Error("访客不能提交记忆提议。");
    if (principal.role !== "owner" && (
      !projectPath || !principal.allowedProjects.includes(projectPath) || input.visibilityScope !== "project_shared"
    )) {
      throw new Error("成员只能提交已授权项目的项目共享记忆提议。");
    }
    const title = input.title.trim();
    const content = input.content.trim();
    if (!title || !content) {
      throw new Error("记忆提议的标题和正文均不能为空。");
    }
    const violation = detectMemorySecretViolation(`${title}：${content}`);
    if (violation) {
      throw new Error(
        `记忆提议疑似包含敏感凭据（${violation}），已拒绝接收。敏感凭据请统一存入 Mori 密码箱。`,
      );
    }

    const visibilityScope =
      input.visibilityScope === "project_shared" && !projectPath
        ? "owner_only"
        : input.visibilityScope;
    const importance = Math.max(1, Math.min(5, Math.round(input.importance ?? 3)));
    const pinned = input.pinned === true;
    const sensitivity = classifyMemoryProposalSensitivity({
      type: input.type,
      ...(input.subjectPrincipalId ? { subjectPrincipalId: input.subjectPrincipalId } : {}),
      visibilityScope,
      title,
      content,
      ...(input.reason ? { reason: input.reason } : {}),
    });

    const now = nowIso();
    const proposalId = `mpr_${randomUUID().slice(0, 12)}`;

    if (principal.role === "owner" && sensitivity.kind === "ordinary") {
      const saved = this.saveMemory(caller, {
        type: input.type,
        visibilityScope,
        ...(projectPath ? { projectPath } : {}),
        ...(input.subjectPrincipalId ? { subjectPrincipalId: input.subjectPrincipalId } : {}),
        title: title.slice(0, 100),
        content: content.slice(0, 1200),
        importance,
        pinned: false,
        ...(input.sourceBatchId ? { sourceBatchId: input.sourceBatchId } : {}),
      });
      const proposal = this.deps.store.saveMemoryProposal({
        id: proposalId,
        ...(input.sourceJobId ? { sourceJobId: input.sourceJobId } : {}),
        ...(input.sourceThreadId ? { sourceThreadId: input.sourceThreadId } : {}),
        ...(input.sourceBatchId ? { sourceBatchId: input.sourceBatchId } : {}),
        ...(projectPath ? { projectPath } : {}),
        ...(input.subjectPrincipalId ? { subjectPrincipalId: input.subjectPrincipalId } : {}),
        type: input.type,
        visibilityScope,
        title: title.slice(0, 100),
        content: content.slice(0, 1200),
        importance,
        pinned: false,
        proposalKind: "ordinary",
        reason: input.reason?.trim() || "工作任务交付沉淀",
        status: "auto_archived",
        memoryId: saved.record.id,
        createdAt: now,
        updatedAt: now,
        resolvedAt: now,
      });
      return { proposal, autoArchived: true, savedMemory: saved.record };
    }

    const proposal = this.deps.store.saveMemoryProposal({
      id: proposalId,
      ...(input.sourceJobId ? { sourceJobId: input.sourceJobId } : {}),
      ...(input.sourceThreadId ? { sourceThreadId: input.sourceThreadId } : {}),
      ...(input.sourceBatchId ? { sourceBatchId: input.sourceBatchId } : {}),
      ...(projectPath ? { projectPath } : {}),
      ...(input.subjectPrincipalId ? { subjectPrincipalId: input.subjectPrincipalId } : {}),
      type: input.type,
      visibilityScope,
      title: title.slice(0, 100),
      content: content.slice(0, 1200),
      importance,
      pinned,
      proposalKind: sensitivity.kind,
      sensitivityReason: [principal.role !== "owner" && "成员发起的任务需主人确认", sensitivity.sensitivityReason]
        .filter(Boolean).join("。"),
      reason: input.reason?.trim() || "工作任务交付沉淀，等待主人审批",
      status: "pending_owner",
      createdAt: now,
      updatedAt: now,
    });
    return { proposal, autoArchived: false };
  }

  resolveMemoryProposal(
    caller: MemoryCaller,
    input: OperatorResolveMemoryProposalInput,
  ): { proposal: OperatorMemoryProposalRecord; savedMemory?: OperatorMemoryRecord } {
    const resolverId = this.requireOwner(caller).id;
    const existing = this.deps.store.getMemoryProposal(input.proposalId.trim());
    if (!existing) {
      throw new Error(`未找到记忆提议：${input.proposalId}`);
    }
    if (existing.status !== "pending_owner") {
      throw new Error(`记忆提议 ${existing.id} 已处理（当前状态：${existing.status}），请勿重复操作。`);
    }

    const now = nowIso();

    if (input.action === "reject") {
      const updated = this.deps.store.saveMemoryProposal({
        ...existing,
        status: "rejected",
        resolvedByPrincipalId: resolverId,
        ...(input.note?.trim() ? { resolutionNote: input.note.trim() } : {}),
        updatedAt: now,
        resolvedAt: now,
      });
      return { proposal: updated };
    }

    const finalType = input.type ?? existing.type;
    const finalScope = input.visibilityScope ?? existing.visibilityScope;
    const finalTitle = (input.title ?? existing.title).trim();
    const finalContent = (input.content ?? existing.content).trim();
    const finalPinned = input.pinned ?? existing.pinned;
    const finalImportance = input.importance ?? existing.importance;

    const saved = this.saveMemory(caller, {
      type: finalType,
      visibilityScope: finalScope,
      ...(existing.projectPath ? { projectPath: existing.projectPath } : {}),
      ...(existing.subjectPrincipalId ? { subjectPrincipalId: existing.subjectPrincipalId } : {}),
      title: finalTitle,
      content: finalContent,
      pinned: finalPinned,
      importance: finalImportance,
      ...(existing.sourceBatchId ? { sourceBatchId: existing.sourceBatchId } : {}),
    });

    const updated = this.deps.store.saveMemoryProposal({
      ...existing,
      type: finalType,
      visibilityScope: finalScope,
      title: finalTitle,
      content: finalContent,
      pinned: finalPinned,
      importance: finalImportance,
      status: "approved",
      memoryId: saved.record.id,
      resolvedByPrincipalId: resolverId,
      ...(input.note?.trim() ? { resolutionNote: input.note.trim() } : {}),
      updatedAt: now,
      resolvedAt: now,
    });
    return { proposal: updated, savedMemory: saved.record };
  }
}
