import { randomUUID } from "node:crypto";
import {
  OWNER_PRINCIPAL_ID,
  type MemoryLayer,
  type MemoryProposalKind,
  type OperatorMemoryProposalRecord,
  type OperatorMemoryRecord,
  type OperatorMergeMemoriesInput,
  type OperatorResolveMemoryProposalInput,
  type OperatorSaveMemoryInput,
  type OperatorSubmitMemoryProposalInput,
  type PrincipalRecord,
  type ProjectProfileRecord,
  type TriageState,
} from "../shared/im-operator";
import type { OperatorStore } from "./operator-store";

const SECRET_REJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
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
    "layer" | "visibilityScope" | "title" | "content" | "reason"
  >,
): { kind: MemoryProposalKind; sensitivityReason?: string } {
  if (input.layer === "people") {
    return {
      kind: "sensitive_policy",
      sensitivityReason: "人物身份/关系画像变更需主人确认后生效",
    };
  }
  if (input.layer === "owner_facts") {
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
  /** Optional provider of enabled project profiles for Frozen Snapshot micro-index. */
  listVisibleProjects?: (
    principal: Pick<PrincipalRecord, "id" | "role" | "allowedProjects">,
  ) => Array<Pick<ProjectProfileRecord, "projectPath" | "displayName" | "aliases" | "description">>;
  snapshotTtlMs?: number;
  now?: () => number;
}

interface FrozenSnapshotEntry {
  revision: number;
  createdAtMs: number;
  text: string;
  memoryIds: string[];
  charCount: number;
}

export interface FrozenSnapshotBudgets {
  totalChars: number;
  projectsIndexChars: number;
  perLayerChars: Record<MemoryLayer, number>;
}

/**
 * Default hard character budgets (~4800 chars ≈ 1.5K~2K tokens) to keep
 * the Frozen Snapshot concise and protect Prompt Cache prefix stability.
 */
export const DEFAULT_FROZEN_SNAPSHOT_BUDGETS: FrozenSnapshotBudgets = {
  totalChars: 4800,
  projectsIndexChars: 1100,
  perLayerChars: {
    owner_facts: 1500,
    people: 700,
    projects: 1000,
    episodic: 700,
  },
};

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Manages Mori Operator's 4-layer global memory:
 * - Secret/credential guard before persistence
 * - Hermes-inspired Frozen Snapshot cache + per-session immutable Prompt Cache freeze
 * - SQL-level visibilityScope hard filtering for Triage, Operator & External Reception
 * - Memory proposal governance (auto-archive ordinary project lessons; gate sensitive rules on owner approval)
 * - Conversation V2 FTS5 history recall strictly scoped by principal authorization
 */
export class OperatorMemoryService {
  private readonly frozenCache = new Map<string, FrozenSnapshotEntry>();
  /**
   * Session-scoped immutable snapshots: once frozen when a conversation starts,
   * mid-session add/replace/remove writes persist immediately to SQLite/FTS5
   * WITHOUT mutating this frozen prefix (preventing Anthropic/OpenAI Prompt Cache busting).
   */
  private readonly sessionFrozenSnapshots = new Map<string, FrozenSnapshotEntry>();
  private revision = 1;
  private readonly ttlMs: number;

  constructor(private readonly deps: OperatorMemoryServiceDeps) {
    this.ttlMs = deps.snapshotTtlMs ?? 30 * 60_000;
  }

  private nowMs(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  saveMemory(input: OperatorSaveMemoryInput): { record: OperatorMemoryRecord; evictedCount: number } {
    const violation =
      detectMemorySecretViolation(input.title) ?? detectMemorySecretViolation(input.content);
    if (violation) {
      throw new Error(
        `记忆内容疑似包含敏感凭据（${violation}），已拒绝写入记忆库。敏感凭据请统一存入 Mori 密码箱。`,
      );
    }
    const result = this.deps.store.saveMemory(input);
    this.invalidateSnapshots();
    return result;
  }

  deleteMemory(id: string): boolean {
    const deleted = this.deps.store.deleteMemory(id);
    if (deleted) {
      this.invalidateSnapshots();
    }
    return deleted;
  }

  mergeMemories(
    input: OperatorMergeMemoriesInput,
  ): { record: OperatorMemoryRecord; removedIds: string[]; evictedCount: number } {
    const violation =
      detectMemorySecretViolation(input.title) ?? detectMemorySecretViolation(input.content);
    if (violation) {
      throw new Error(
        `合并后的记忆内容疑似包含敏感凭据（${violation}），已拒绝写入记忆库。敏感凭据请统一存入 Mori 密码箱。`,
      );
    }
    const result = this.deps.store.mergeMemories(input);
    this.invalidateSnapshots();
    return result;
  }

  /**
   * Invalidates non-session rolling cache while intentionally preserving active
   * `sessionFrozenSnapshots` so mid-session memory mutations never bust Prompt Cache.
   */
  invalidateSnapshots(): void {
    this.revision += 1;
    this.frozenCache.clear();
  }

  releaseSessionSnapshot(sessionKey: string): void {
    this.sessionFrozenSnapshots.delete(sessionKey);
  }

  private buildSnapshotEntry(
    principal: Pick<PrincipalRecord, "id" | "role" | "allowedProjects" | "displayName">,
    options?: {
      includeMicroIndex?: boolean;
      budgets?: Partial<FrozenSnapshotBudgets>;
    },
  ): FrozenSnapshotEntry {
    const budgets: FrozenSnapshotBudgets = {
      totalChars: options?.budgets?.totalChars ?? DEFAULT_FROZEN_SNAPSHOT_BUDGETS.totalChars,
      projectsIndexChars:
        options?.budgets?.projectsIndexChars ?? DEFAULT_FROZEN_SNAPSHOT_BUDGETS.projectsIndexChars,
      perLayerChars: {
        ...DEFAULT_FROZEN_SNAPSHOT_BUDGETS.perLayerChars,
        ...(options?.budgets?.perLayerChars ?? {}),
      },
    };
    const isOwner = principal.role === "owner";
    const sections: string[] = [];
    const memoryIds: string[] = [];
    let usedChars = 0;

    const appendSection = (sectionText: string): void => {
      const trimmed = sectionText.trim();
      if (!trimmed) return;
      const sep = sections.length > 0 ? 2 : 0;
      const remaining = budgets.totalChars - usedChars - sep;
      if (remaining <= 20) return;
      const clipped =
        trimmed.length > remaining ? `${trimmed.slice(0, Math.max(0, remaining - 1))}…` : trimmed;
      sections.push(clipped);
      usedChars += sep + clipped.length;
    };

    if (options?.includeMicroIndex) {
      const identityLine = isOwner
        ? `当前身份：主人（${principal.displayName || OWNER_PRINCIPAL_ID}，role=owner）`
        : `当前身份：${principal.displayName || principal.id}（role=${principal.role}）`;
      appendSection(identityLine);

      const projects = this.deps.listVisibleProjects?.(principal) ?? [];
      if (projects.length > 0) {
        const projLines: string[] = ["[项目名录]"];
        let projChars = projLines[0]!.length;
        for (const p of projects) {
          const aliasPart = p.aliases.length > 0 ? `（别名：${p.aliases.join("/")}）` : "";
          const descPart = p.description.trim() ? `：${p.description.trim().slice(0, 80)}` : "";
          const line = `- ${p.displayName}${aliasPart}${descPart}`;
          if (projChars + line.length + 1 > budgets.projectsIndexChars) break;
          projLines.push(line);
          projChars += line.length + 1;
        }
        if (projLines.length > 1) {
          appendSection(projLines.join("\n"));
        }
      }
    }

    const layerOrder: MemoryLayer[] = isOwner
      ? ["owner_facts", "projects", "people", "episodic"]
      : ["projects", "people", "episodic"];
    const memoryLines: string[] = [];
    const layerUsed: Record<MemoryLayer, number> = {
      owner_facts: 0,
      people: 0,
      projects: 0,
      episodic: 0,
    };

    const pinned = this.deps.store.recallMemoriesForPrincipal(principal, "", {
      limit: 32,
      includePinned: true,
    });
    const pinnedByLayer = new Map<MemoryLayer, OperatorMemoryRecord[]>();
    for (const item of pinned) {
      // Double-guard: non-owner NEVER includes owner_only even if mis-tagged
      if (!isOwner && item.visibilityScope === "owner_only") continue;
      const bucket = pinnedByLayer.get(item.layer) ?? [];
      bucket.push(item);
      pinnedByLayer.set(item.layer, bucket);
    }

    for (const layer of layerOrder) {
      const layerBudget = budgets.perLayerChars[layer];
      const entries = pinnedByLayer.get(layer) ?? [];
      for (const item of entries) {
        const line = `- [${item.layer}/${item.visibilityScope}] ${item.title}: ${item.content}`;
        if (layerUsed[layer] + line.length + 1 > layerBudget) {
          const room = layerBudget - layerUsed[layer] - 1;
          if (room > 36) {
            const clippedLine = `${line.slice(0, room - 1)}…`;
            memoryLines.push(clippedLine);
            layerUsed[layer] += clippedLine.length + 1;
            memoryIds.push(item.id);
          }
          break;
        }
        memoryLines.push(line);
        layerUsed[layer] += line.length + 1;
        memoryIds.push(item.id);
      }
    }

    if (memoryLines.length > 0) {
      appendSection(memoryLines.join("\n"));
    }

    const text = sections.join("\n\n");
    return {
      revision: this.revision,
      createdAtMs: this.nowMs(),
      text,
      memoryIds,
      charCount: text.length,
    };
  }

  /**
   * Returns a byte-stable Frozen Snapshot of pinned/core memories visible to `principal`.
   * Rebuilt only when memory revision changes or TTL expires, keeping Prompt Cache warm.
   */
  getFrozenSnapshot(
    scopeKey: string,
    principal: Pick<PrincipalRecord, "id" | "role" | "allowedProjects"> & { displayName?: string },
    options?: { includeMicroIndex?: boolean; budgets?: Partial<FrozenSnapshotBudgets> },
  ): { text: string; memoryIds: string[]; cacheHit: boolean; revision: number; charCount: number } {
    const now = this.nowMs();
    const cached = this.frozenCache.get(scopeKey);
    if (cached && cached.revision === this.revision && now - cached.createdAtMs < this.ttlMs) {
      return {
        text: cached.text,
        memoryIds: cached.memoryIds,
        cacheHit: true,
        revision: cached.revision,
        charCount: cached.charCount,
      };
    }

    const entry = this.buildSnapshotEntry(
      { ...principal, displayName: principal.displayName ?? principal.id },
      options,
    );
    this.frozenCache.set(scopeKey, entry);
    return {
      text: entry.text,
      memoryIds: entry.memoryIds,
      cacheHit: false,
      revision: entry.revision,
      charCount: entry.charCount,
    };
  }

  /**
   * Session-level Hermes Frozen Snapshot for System Prompt prefix injection.
   * Frozen ONCE when a session opens and remains byte-identical across turns even if
   * memories are added/replaced/deleted mid-session (preventing Prompt Cache invalidation).
   */
  getOrFreezeSessionSnapshot(
    sessionKey: string,
    principal: Pick<PrincipalRecord, "id" | "role" | "allowedProjects"> & { displayName?: string },
    options?: { includeMicroIndex?: boolean; budgets?: Partial<FrozenSnapshotBudgets> },
  ): { text: string; memoryIds: string[]; frozen: boolean; revision: number; charCount: number } {
    const existing = this.sessionFrozenSnapshots.get(sessionKey);
    if (existing) {
      return {
        text: existing.text,
        memoryIds: existing.memoryIds,
        frozen: true,
        revision: existing.revision,
        charCount: existing.charCount,
      };
    }
    const entry = this.buildSnapshotEntry(
      { ...principal, displayName: principal.displayName ?? principal.id },
      { includeMicroIndex: options?.includeMicroIndex ?? true, ...(options?.budgets ? { budgets: options.budgets } : {}) },
    );
    this.sessionFrozenSnapshots.set(sessionKey, entry);
    return {
      text: entry.text,
      memoryIds: entry.memoryIds,
      frozen: false,
      revision: entry.revision,
      charCount: entry.charCount,
    };
  }

  /**
   * Direct Conversation V2 FTS5 session search strictly scoped by principal authorization.
   */
  searchConversationHistoryForPrincipal(
    principal: Pick<PrincipalRecord, "id" | "role" | "allowedProjects">,
    query: string,
    options?: { projectPath?: string; limit?: number },
  ): ConversationHistoryHit[] {
    if (!this.deps.searchConversationHistory || !query.trim()) return [];
    const limit = Math.max(1, Math.min(20, options?.limit ?? 8));
    if (principal.role !== "owner") {
      if (principal.allowedProjects.length === 0) return [];
      if (options?.projectPath && !principal.allowedProjects.includes(options.projectPath)) {
        return [];
      }
    }
    return this.deps.searchConversationHistory({
      query,
      ...(principal.role === "owner" ? {} : { allowedProjects: principal.allowedProjects }),
      ...(options?.projectPath ? { projectPath: options.projectPath } : {}),
      limit,
    });
  }

  /**
   * Recalls structured memories + authorized Conversation V2 FTS5 history for Gate 1 TriageState
   * and Gate 2 dynamic per-turn user context injection.
   * Strictly enforces SQL-level visibilityScope so non-owners NEVER receive owner_only or unauthorized project facts.
   */
  recallForTriage(
    principal: Pick<PrincipalRecord, "id" | "role" | "allowedProjects">,
    query: string,
    options?: { limit?: number; layer?: MemoryLayer; projectPath?: string },
  ): TriageState["recalledMemories"] {
    const limit = Math.max(1, Math.min(20, options?.limit ?? 8));
    const memories = this.deps.store.recallMemoriesForPrincipal(principal, query, {
      ...(options?.layer ? { layer: options.layer } : {}),
      ...(options?.projectPath ? { projectPath: options.projectPath } : {}),
      limit,
      includePinned: true,
    });

    const items: TriageState["recalledMemories"] = memories.map((m) => ({
      memoryId: m.id,
      layer: m.layer,
      summary: `${m.title}：${m.content.slice(0, 220)}`,
    }));

    // Augment with Conversation V2 FTS5 history strictly scoped to authorized projects.
    // Skip ultra-short / generic follow-up phrases ("再试试", "继续", "你在做什么", "好的")
    // so they never hijack live IM context with stale unrelated project threads.
    if (
      this.deps.searchConversationHistory &&
      shouldQueryConversationHistoryFts(query) &&
      items.length < limit
    ) {
      const remaining = Math.min(3, limit - items.length);
      const hits = this.searchConversationHistoryForPrincipal(principal, query, {
        ...(options?.projectPath ? { projectPath: options.projectPath } : {}),
        limit: remaining,
      });
      for (const hit of hits) {
        const projectTag = hit.workspacePath
          ? hit.workspacePath.split(/[\\/]/).filter(Boolean).pop() ?? hit.workspacePath
          : "未知项目";
        const dateTag = hit.occurredAt ? ` · ${hit.occurredAt.slice(0, 10)}` : "";
        items.push({
          memoryId: `conv:${hit.conversationId}`,
          layer: "episodic",
          summary: `[跨项目历史会话 · ${projectTag}${dateTag} · ${hit.title}] ${hit.snippet.slice(0, 200)}`,
        });
      }
    }

    return items.slice(0, limit);
  }

  /**
   * Processes a memory proposal from a work Agent (`operator_deliver`) or background reflection:
   * - Rejects secrets/credentials immediately.
   * - Auto-archives ordinary project lessons / episodic summaries with provenance.
   * - Routes sensitive proposals (identity/role changes, permission relaxation, approval/redline rules,
   *   owner_facts/people changes) to `pending_owner` for explicit Owner approval.
   */
  submitMemoryProposal(
    input: OperatorSubmitMemoryProposalInput,
  ): {
    proposal: OperatorMemoryProposalRecord;
    autoArchived: boolean;
    savedMemory?: OperatorMemoryRecord;
  } {
    const title = input.title.trim();
    const content = input.content.trim();
    if (!title || !content) {
      throw new Error("记忆提议的标题和正文均不能为空。");
    }
    const violation =
      detectMemorySecretViolation(title) ?? detectMemorySecretViolation(content);
    if (violation) {
      throw new Error(
        `记忆提议疑似包含敏感凭据（${violation}），已拒绝接收。敏感凭据请统一存入 Mori 密码箱。`,
      );
    }

    const projectPath = input.projectPath?.trim() || undefined;
    const visibilityScope =
      input.visibilityScope === "project_shared" && !projectPath
        ? "owner_only"
        : input.visibilityScope;
    const importance = Math.max(1, Math.min(5, Math.round(input.importance ?? 3)));
    const pinned = input.pinned === true;
    const sensitivity = classifyMemoryProposalSensitivity({
      layer: input.layer,
      visibilityScope,
      title,
      content,
      ...(input.reason ? { reason: input.reason } : {}),
    });

    const now = nowIso();
    const proposalId = `mpr_${randomUUID().slice(0, 12)}`;

    if (sensitivity.kind === "ordinary") {
      const saved = this.saveMemory({
        layer: input.layer,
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
        layer: input.layer,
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
      layer: input.layer,
      visibilityScope,
      title: title.slice(0, 100),
      content: content.slice(0, 1200),
      importance,
      pinned,
      proposalKind: "sensitive_policy",
      ...(sensitivity.sensitivityReason
        ? { sensitivityReason: sensitivity.sensitivityReason }
        : {}),
      reason: input.reason?.trim() || "涉及敏感规则或人物画像变更，等待主人审批",
      status: "pending_owner",
      createdAt: now,
      updatedAt: now,
    });
    return { proposal, autoArchived: false };
  }

  resolveMemoryProposal(
    input: OperatorResolveMemoryProposalInput,
  ): { proposal: OperatorMemoryProposalRecord; savedMemory?: OperatorMemoryRecord } {
    const existing = this.deps.store.getMemoryProposal(input.proposalId.trim());
    if (!existing) {
      throw new Error(`未找到记忆提议：${input.proposalId}`);
    }
    if (existing.status !== "pending_owner") {
      throw new Error(`记忆提议 ${existing.id} 已处理（当前状态：${existing.status}），请勿重复操作。`);
    }

    const now = nowIso();
    const resolverId = input.resolvedByPrincipalId || OWNER_PRINCIPAL_ID;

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

    const finalLayer = input.layer ?? existing.layer;
    const finalScope = input.visibilityScope ?? existing.visibilityScope;
    const finalTitle = (input.title ?? existing.title).trim();
    const finalContent = (input.content ?? existing.content).trim();
    const finalPinned = input.pinned ?? existing.pinned;
    const finalImportance = input.importance ?? existing.importance;

    const saved = this.saveMemory({
      layer: finalLayer,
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
      layer: finalLayer,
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

  /**
   * Records a concise episodic memory after a project dispatch completes (silently skips if content contains secrets).
   */
  recordCompletedDispatchEpisode(input: {
    projectPath: string;
    title: string;
    summary: string;
    principalRole: PrincipalRecord["role"];
    batchId?: string;
  }): OperatorMemoryRecord | undefined {
    const cleanSummary = input.summary.trim().slice(0, 400);
    if (!cleanSummary) return undefined;
    if (detectMemorySecretViolation(input.title) || detectMemorySecretViolation(cleanSummary)) {
      return undefined;
    }
    const visibilityScope = input.principalRole === "owner" ? "owner_only" : "project_shared";
    return this.saveMemory({
      layer: "episodic",
      visibilityScope,
      projectPath: input.projectPath,
      title: input.title.slice(0, 80),
      content: cleanSummary,
      importance: 3,
      pinned: false,
      ...(input.batchId ? { sourceBatchId: input.batchId } : {}),
    }).record;
  }
}

const GENERIC_FOLLOWUP_QUERY_RE =
  /^(再试试|再试一次|再试下|试一下|试试看|重新试试|重试一下|再来一次|继续|继续吧|好的|好吧|可以|收到|嗯|谢谢|感谢|你在做什么|你在干嘛|你在干什么|这是什么|怎么了|为什么|好了吗|好了没|怎么样了|进展如何|完成了吗|看下这个|看看这个|try\s*again|retry|continue|ok|okay|thanks|thank\s*you|what\s+are\s+you\s+doing)$/i;

/**
 * Prevents ultra-short or generic conversational follow-ups ("再试试", "你在做什么", etc.)
 * from matching stale unrelated project threads via Conversation V2 FTS5.
 */
export function shouldQueryConversationHistoryFts(rawQuery: string): boolean {
  const normalized = rawQuery
    .replace(/@\S+/g, " ")
    .replace(/[\p{P}\p{S}\s]+/gu, " ")
    .trim();
  if (!normalized) return false;
  const compact = normalized.replace(/\s+/g, "");
  if (compact.length < 4) return false;
  if (GENERIC_FOLLOWUP_QUERY_RE.test(normalized) || GENERIC_FOLLOWUP_QUERY_RE.test(compact)) {
    return false;
  }
  return true;
}
