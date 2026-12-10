import { randomUUID } from "node:crypto";
import path from "node:path";
import type { CoreKind } from "@eco/runtime/core-runtime";
import type { BashReviewMode } from "../shared/bash-review-ui";
import type { ChannelAddress, OutboundCardSpec } from "../shared/im-channel";
import {
  DEFAULT_OPERATOR_DISPATCH_DEFAULTS,
  type DispatchJobMode,
  type DispatchJobRecord,
  type OperatorDispatchDefaults,
  type OperatorPolicyBundle,
  type OperatorResolveDraftReplyInput,
  type PrincipalRecord,
  type ProjectProfileRecord,
} from "../shared/im-operator";
import type { ProjectTodoStatus } from "../shared/project-todos";
import type { IMChannelRegistry } from "./im-channel-registry";
import type { OperatorStore } from "./operator-store";

export interface DispatchStartThreadRequest {
  workspacePath: string;
  prompt: string;
  coreKind: CoreKind;
  developmentMode?: "direct" | "isolated";
  providerId?: string;
  modelId?: string;
  accountId?: string;
  antigravityAccountId?: string;
  cursorAccountId?: string;
  bashReviewMode: BashReviewMode;
}

/**
 * Single source of truth for resolving effective work Agent dispatch settings:
 * Project Profile override -> Policy global dispatchDefaults -> Hard default (codex + allow_all 完全访问).
 */
export function resolveProjectDispatchDefaults(
  policy: OperatorPolicyBundle,
  profile?: ProjectProfileRecord,
): OperatorDispatchDefaults {
  const globalDefaults = policy.dispatchDefaults ?? DEFAULT_OPERATOR_DISPATCH_DEFAULTS;
  const coreKind: CoreKind = profile?.defaultCoreKind ?? globalDefaults.coreKind;
  const sameHarnessAsGlobal = !profile?.defaultCoreKind || profile.defaultCoreKind === globalDefaults.coreKind;

  const providerId =
    profile?.defaultProviderId ?? (sameHarnessAsGlobal ? globalDefaults.providerId : undefined);
  const modelId =
    profile?.defaultModelId ??
    (profile?.defaultProviderId
      ? undefined
      : sameHarnessAsGlobal
        ? globalDefaults.modelId
        : undefined);
  const accountId =
    profile?.defaultAccountId ?? (sameHarnessAsGlobal ? globalDefaults.accountId : undefined);
  const antigravityAccountId =
    profile?.defaultAntigravityAccountId ??
    (sameHarnessAsGlobal ? globalDefaults.antigravityAccountId : undefined);
  const cursorAccountId =
    profile?.defaultCursorAccountId ??
    (sameHarnessAsGlobal ? globalDefaults.cursorAccountId : undefined);
  const bashReviewMode: BashReviewMode =
    profile?.defaultBashReviewMode ?? globalDefaults.bashReviewMode ?? "allow_all";

  return {
    coreKind,
    ...(providerId ? { providerId } : {}),
    ...(modelId ? { modelId } : {}),
    ...(accountId ? { accountId } : {}),
    ...(antigravityAccountId ? { antigravityAccountId } : {}),
    ...(cursorAccountId ? { cursorAccountId } : {}),
    bashReviewMode,
  };
}

export interface DispatchStartThreadResult {
  threadId: string;
  title: string;
  status: string;
  message?: string;
  worktreePath?: string;
}

export interface DispatchSendToThreadResult {
  messageId?: string;
}

export interface DispatchThreadSnapshot {
  id: string;
  workspacePath: string;
  title: string;
  status: string;
  message: string;
  worktreePath?: string;
  latestAssistantText?: string;
}

export interface OperatorDispatchServiceDeps {
  store: OperatorStore;
  registry: IMChannelRegistry;
  getPolicy(): OperatorPolicyBundle;
  getProjectProfile(projectPath: string): ProjectProfileRecord | undefined;
  startProjectThread(request: DispatchStartThreadRequest): Promise<DispatchStartThreadResult>;
  sendToProjectThread(input: {
    threadId: string;
    text: string;
    clientCommandId: string;
  }): Promise<DispatchSendToThreadResult>;
  cancelProjectThread?(threadId: string): Promise<void>;
  getThreadSnapshot(threadId: string): DispatchThreadSnapshot | undefined;
  /** Returns count of enabled projects (used to decide whether to show "改派项目" button on owner cards). */
  getEnabledProjectCount?(): number;
  /** Optional ProjectTodo lifecycle bridge (marks linked todo in_progress on start and completed on completion). */
  projectTodos?: {
    updateStatus(todoId: string, status: ProjectTodoStatus): void;
    appendReference?(prompt: string, todoId: string): string;
  };
  /** Optional owner alert notifier (e.g. when a job awaits draft review or fails). */
  notifyOwner?(payload: {
    originChannelId: string;
    title: string;
    body: string;
    jobId: string;
  }): Promise<void>;
  /** Optional post-completion hook (episodic memory capture + async background reflection). */
  onJobCompleted?(payload: {
    job: DispatchJobRecord;
    thread: DispatchThreadSnapshot;
    summary: string;
  }): void | Promise<void>;
  /** Called whenever a failed outbound send is enqueued into SQLite im_outbox. */
  onOutboxEnqueued?: () => void;
  onChanged?: () => void;
  reportError?: (error: unknown) => void;
}

export interface EnqueueDispatchInput {
  batchId?: string;
  requestCardId?: string;
  todoId?: string;
  principal: PrincipalRecord;
  approvedByPrincipalId: string;
  ownerIdentity?: DispatchJobRecord["ownerIdentity"];
  originChannelId: string;
  originAddress: ChannelAddress;
  projectPath: string;
  targetThreadId?: string;
  mode: DispatchJobMode;
  promptBrief: string;
  /** Override whether final result can be sent directly to originAddress without owner draft review. */
  autoDeliverReply?: boolean;
}

function nowIso(): string {
  return new Date().toISOString();
}

function shortProjectName(projectPath: string, profile?: ProjectProfileRecord): string {
  return profile?.displayName?.trim() || path.basename(projectPath) || projectPath;
}

/**
 * Manages dispatching IM-originated engineering work into Mori project Agent threads:
 * - Enforces principal project authorization (defense-in-depth)
 * - Auto-isolates execute tasks in Git Worktrees while keeping work Agents on allow_all
 * - Caps concurrent running Agents via policy.flowControl.maxRunningAgents
 * - Tracks every terminal/waiting state (completed / failed / blocked / awaiting_plan) and pushes results back
 */
export class OperatorDispatchService {
  private readonly handlingThreads = new Set<string>();
  private draining = false;

  constructor(private readonly deps: OperatorDispatchServiceDeps) {}

  requireEnabledProject(projectPath: string): ProjectProfileRecord {
    const profile = this.deps.getProjectProfile(projectPath);
    if (!profile?.enabledForOperator) {
      throw new Error(`项目「${shortProjectName(projectPath, profile)}」未接入接线员，请先在「项目与描述」中添加。`);
    }
    return profile;
  }

  async enqueueAndMaybeStart(input: EnqueueDispatchInput): Promise<DispatchJobRecord> {
    const ownerIdentity = input.ownerIdentity;
    if (
      ownerIdentity &&
      this.deps.store.findPrincipalByIdentity(ownerIdentity.channelId, ownerIdentity.platformUserId)?.role !== "owner"
    ) {
      throw new Error("授权该任务的账号已解除主人绑定。");
    }
    // Defense-in-depth authorization check
    if (input.principal.role !== "owner") {
      const allowed = new Set(input.principal.allowedProjects);
      if (!allowed.has(input.projectPath)) {
        throw new Error(
          `发送人 ${input.principal.displayName || input.principal.id} 无权调度项目 ${input.projectPath}。`,
        );
      }
    }

    const profile = this.requireEnabledProject(input.projectPath);
    const policy = this.deps.getPolicy();
    const isGroup = input.originAddress.chatType === "group";
    const defaultAutoDeliver =
      input.principal.role === "owner"
        ? true
        : input.principal.autoDeliverReply &&
          !(isGroup && policy.operatorGuidance.defaultRequireReplyReviewForGroup) &&
          !(input.mode === "execute" && policy.operatorGuidance.defaultRequireReplyReviewForDelivery);

    const autoDeliverReply = input.autoDeliverReply ?? defaultAutoDeliver;
    const now = nowIso();
    const job: DispatchJobRecord = {
      id: `job_${randomUUID()}`,
      ...(input.batchId ? { batchId: input.batchId } : {}),
      ...(input.requestCardId ? { requestCardId: input.requestCardId } : {}),
      ...(input.todoId ? { todoId: input.todoId } : {}),
      principalId: input.principal.id,
      approvedByPrincipalId: input.approvedByPrincipalId,
      ...(ownerIdentity ? { ownerIdentity } : {}),
      originChannelId: input.originChannelId,
      originAddress: input.originAddress,
      projectPath: input.projectPath,
      ...(input.targetThreadId &&
      input.targetThreadId !== "new_thread" &&
      input.targetThreadId !== "none"
        ? { threadId: input.targetThreadId }
        : {}),
      mode: input.mode,
      autoDeliverReply,
      promptBrief: input.promptBrief,
      status: "queued",
      createdAt: now,
      updatedAt: now,
    };

    this.deps.store.saveDispatchJob(job);
    if (job.batchId) {
      this.deps.store.appendTraceStep({
        batchId: job.batchId,
        stage: "dispatch",
        status: "ok",
        summary: `已创建调度任务 ${job.id}（项目：${shortProjectName(job.projectPath, profile)}，模式：${job.mode}）`,
        detail: {
          jobId: job.id,
          projectPath: job.projectPath,
          targetThreadId: job.threadId ?? "new_thread",
          mode: job.mode,
          autoDeliverReply: job.autoDeliverReply,
        },
      });
    }
    this.deps.onChanged?.();

    await this.drainQueue();
    const afterDrain = this.deps.store.getDispatchJob(job.id) ?? job;
    // If still queued due to maxRunningAgents concurrency gate, honestly notify IM with exact queue rank
    if (afterDrain.status === "queued") {
      const policy = this.deps.getPolicy();
      const maxRunning = Math.max(1, policy.flowControl.maxRunningAgents);
      const activeCount = this.deps.store.listDispatchJobsByStatus(["starting", "running"]).length;
      const queuedList = this.deps.store.listDispatchJobsByStatus(["queued"]);
      queuedList.sort((a, b) => {
        const aOwner = a.principalId === "owner" ? 0 : 1;
        const bOwner = b.principalId === "owner" ? 0 : 1;
        if (aOwner !== bOwner) return aOwner - bOwner;
        return a.createdAt.localeCompare(b.createdAt);
      });
      const rank = Math.max(1, queuedList.findIndex((item) => item.id === afterDrain.id) + 1);
      const projectName = shortProjectName(afterDrain.projectPath, profile);
      const queuedMsgId = await this.sendOrUpdateStatusCard(afterDrain, {
        title: `排队中（第 ${rank} 位）· ${projectName}`,
        tone: "orange",
        markdownBody: [
          `**状态**：本机并发工作 Agent 已满（${activeCount}/${maxRunning}），当前排在第 **${rank}** 位，空出槽位后将自动开始执行。`,
          `**项目**：${projectName}`,
          `**模式**：${afterDrain.mode === "execute" ? "工程执行（Worktree 隔离）" : "只读排查"}`,
        ].join("\n"),
        buttons: [
          {
            label: "取消排队",
            style: "danger",
            actionName: "dispatch_job_cancel",
            value: { jobId: afterDrain.id },
          },
        ],
      });
      if (queuedMsgId) {
        const updatedQueued: DispatchJobRecord = {
          ...afterDrain,
          statusCardMessageId: queuedMsgId,
          progressText: `并发已满（${activeCount}/${maxRunning}），排在第 ${rank} 位等待执行`,
          updatedAt: nowIso(),
        };
        this.deps.store.saveDispatchJob(updatedQueued);
        this.deps.onChanged?.();
        return updatedQueued;
      }
    }
    return afterDrain;
  }

  async drainQueue(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      const policy = this.deps.getPolicy();
      const maxRunning = Math.max(1, policy.flowControl.maxRunningAgents);

      while (true) {
        const activeCount = this.deps.store.listDispatchJobsByStatus(["starting", "running"]).length;
        if (activeCount >= maxRunning) break;

        const queued = this.deps.store.listDispatchJobsByStatus(["queued"]);
        if (queued.length === 0) break;

        // Owner jobs first, then FIFO by createdAt
        queued.sort((a, b) => {
          const aOwner = a.principalId === "owner" ? 0 : 1;
          const bOwner = b.principalId === "owner" ? 0 : 1;
          if (aOwner !== bOwner) return aOwner - bOwner;
          return a.createdAt.localeCompare(b.createdAt);
        });

        const next = queued[0];
        if (!next) break;
        await this.startJob(next);
      }
    } finally {
      this.draining = false;
    }
  }

  private async startJob(job: DispatchJobRecord): Promise<void> {
    const projectName = shortProjectName(job.projectPath, this.deps.getProjectProfile(job.projectPath));

    let current: DispatchJobRecord = {
      ...job,
      status: "starting",
      progressText: "正在启动项目工作会话…",
      updatedAt: nowIso(),
    };
    this.deps.store.saveDispatchJob(current);
    this.deps.onChanged?.();

    // Best-effort reaction ack on original message
    if (current.originAddress.replyToMessageId) {
      await this.safeChannelCall(() =>
        this.deps.registry.addReactionIfSupported(
          current.originChannelId,
          current.originAddress.replyToMessageId!,
          "eyes",
        ),
      );
    }

    try {
      if (this.deps.store.getDispatchJob(current.id)?.principalId !== current.principalId) {
        throw new Error("授权该任务的账号已解除主人绑定。");
      }
      const profile = this.requireEnabledProject(current.projectPath);
      const promptWithTodo =
        current.todoId && this.deps.projectTodos?.appendReference
          ? this.deps.projectTodos.appendReference(current.promptBrief, current.todoId)
          : current.promptBrief;

      if (current.todoId && this.deps.projectTodos) {
        try {
          this.deps.projectTodos.updateStatus(current.todoId, "in_progress");
        } catch (error) {
          this.deps.reportError?.(error);
        }
      }

      const canReuseThread =
        Boolean(current.threadId) &&
        this.deps.getThreadSnapshot(current.threadId!)?.workspacePath === current.projectPath;

      if (canReuseThread && current.threadId) {
        const receipt = await this.deps.sendToProjectThread({
          threadId: current.threadId,
          text: promptWithTodo,
          clientCommandId: `op-dispatch-${current.id}`,
        });
        current = {
          ...current,
          ...(receipt.messageId ? { targetTurnId: receipt.messageId } : {}),
          status: "running",
          progressText: `已向既有工作会话 ${current.threadId} 下发任务`,
          updatedAt: nowIso(),
        };
      } else {
        const useWorktree =
          current.mode === "execute" && (profile?.useWorktreeForIm ?? true);
        const resolved = resolveProjectDispatchDefaults(this.deps.getPolicy(), profile);
        const started = await this.deps.startProjectThread({
          workspacePath: current.projectPath,
          prompt: promptWithTodo,
          coreKind: resolved.coreKind,
          developmentMode: useWorktree ? "isolated" : "direct",
          ...(resolved.providerId ? { providerId: resolved.providerId } : {}),
          ...(resolved.modelId ? { modelId: resolved.modelId } : {}),
          ...(resolved.accountId ? { accountId: resolved.accountId } : {}),
          ...(resolved.antigravityAccountId ? { antigravityAccountId: resolved.antigravityAccountId } : {}),
          ...(resolved.cursorAccountId ? { cursorAccountId: resolved.cursorAccountId } : {}),
          bashReviewMode: resolved.bashReviewMode,
        });

        // Honest worktree / startup failure check (never silently proceed on blocked thread)
        if (started.status === "blocked" || started.status === "failed") {
          const reason = started.message?.trim() || `工作会话启动后即处于 ${started.status} 状态。`;
          current = {
            ...current,
            threadId: started.threadId,
            ...(started.worktreePath ? { worktreePath: started.worktreePath } : {}),
            status: "failed",
            progressText: reason,
            errorDiagnostics: { threadStatus: started.status, message: reason },
            completedAt: nowIso(),
            updatedAt: nowIso(),
          };
          this.deps.store.saveDispatchJob(current);
          if (current.batchId) {
            this.deps.store.appendTraceStep({
              batchId: current.batchId,
              stage: "agent_exec",
              status: "error",
              summary: `项目会话启动受阻（${started.status}）：${reason}`,
              detail: { jobId: current.id, threadId: started.threadId, useWorktree },
              error: reason,
            });
          }
          await this.sendTerminalUpdate(current, projectName, "red", `任务未能启动：${reason}`);
          this.deps.onChanged?.();
          return;
        }

        current = {
          ...current,
          threadId: started.threadId,
          ...(started.worktreePath ? { worktreePath: started.worktreePath } : {}),
          status: "running",
          progressText: useWorktree
            ? `已在隔离 Worktree 中启动工作会话（${started.title || started.threadId}）`
            : `已启动工作会话（${started.title || started.threadId}）`,
          updatedAt: nowIso(),
        };
      }

      // Send initial status card or concise text acknowledgment (with Cancel / Reassign actions for Owner)
      const actionButtons: OutboundCardSpec["buttons"] = [
        {
          label: "取消任务",
          style: "danger",
          actionName: "dispatch_job_cancel",
          value: { jobId: current.id },
        },
      ];
      if (
        current.principalId === "owner" &&
        (this.deps.getEnabledProjectCount?.() ?? 0) > 1
      ) {
        actionButtons.unshift({
          label: "改派其他项目",
          style: "default",
          actionName: "dispatch_job_reassign_picker",
          value: { jobId: current.id },
        });
      }

      const statusCardId = await this.sendOrUpdateStatusCard(current, {
        title: `执行中 · ${projectName}`,
        tone: "blue",
        markdownBody: [
          `**状态**：已派发给项目工作 Agent`,
          `**项目**：${projectName}`,
          `**模式**：${current.mode === "execute" ? "工程执行（Worktree 隔离）" : "只读排查"}`,
          current.threadId ? `**会话**：\`${current.threadId}\`` : "",
          current.worktreePath ? `**工作树**：\`${current.worktreePath}\`` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        buttons: actionButtons,
      });

      if (statusCardId) {
        current = {
          ...current,
          statusCardMessageId: statusCardId,
          updatedAt: nowIso(),
        };
      }

      this.deps.store.saveDispatchJob(current);
      if (current.batchId) {
        this.deps.store.appendTraceStep({
          batchId: current.batchId,
          stage: "agent_exec",
          status: "ok",
          summary: current.progressText ?? "项目工作会话运行中",
          detail: {
            jobId: current.id,
            threadId: current.threadId,
            worktreePath: current.worktreePath,
            statusCardMessageId: current.statusCardMessageId,
          },
        });
      }
      this.deps.onChanged?.();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      current = {
        ...current,
        status: "failed",
        progressText: msg,
        errorDiagnostics: { message: msg },
        completedAt: nowIso(),
        updatedAt: nowIso(),
      };
      this.deps.store.saveDispatchJob(current);
      if (current.batchId) {
        this.deps.store.appendTraceStep({
          batchId: current.batchId,
          stage: "agent_exec",
          status: "error",
          summary: `调度启动异常：${msg}`,
          detail: { jobId: current.id, projectPath: current.projectPath },
          error: msg,
        });
      }
      this.deps.reportError?.(error);
      await this.sendTerminalUpdate(current, projectName, "red", `任务启动失败：${msg}`);
      this.deps.onChanged?.();
    }
  }

  /**
   * Called whenever a project thread changes state (subscribed to desktopEventCenter).
   * Handles ALL terminal / blocking states: completed, failed, blocked, awaiting_plan.
   */
  async onThreadChanged(threadId: string): Promise<void> {
    if (this.handlingThreads.has(threadId)) return;
    const activeJobs = this.deps.store.listDispatchJobsByThread(threadId, true);
    if (activeJobs.length === 0) return;

    const thread = this.deps.getThreadSnapshot(threadId);
    if (!thread) return;

    const isTerminalOrWaiting =
      thread.status === "completed" ||
      thread.status === "failed" ||
      thread.status === "blocked" ||
      thread.status === "awaiting_plan";
    if (!isTerminalOrWaiting) return;

    this.handlingThreads.add(threadId);
    try {
      for (const job of activeJobs) {
        // Re-read fresh status to prevent double-handling
        const fresh = this.deps.store.getDispatchJob(job.id);
        if (!fresh || !["starting", "running"].includes(fresh.status)) continue;

        const profile = this.deps.getProjectProfile(fresh.projectPath);
        const projectName = shortProjectName(fresh.projectPath, profile);
        const now = nowIso();

        if (thread.status === "completed") {
          const summary =
            fresh.resultSummary?.trim() ||
            thread.latestAssistantText?.trim() ||
            thread.message.trim() ||
            `工作会话「${thread.title}」已完成，请在 Mori 桌面端查看完整记录。`;

          if (fresh.todoId && this.deps.projectTodos) {
            try {
              this.deps.projectTodos.updateStatus(fresh.todoId, "completed");
            } catch (error) {
              this.deps.reportError?.(error);
            }
          }

          let settledJob: DispatchJobRecord;
          if (fresh.autoDeliverReply) {
            const doneJob: DispatchJobRecord = {
              ...fresh,
              ...(thread.worktreePath ? { worktreePath: thread.worktreePath } : {}),
              status: "completed",
              resultSummary: summary.slice(0, 4000),
              progressText: "任务已完成并回推结果",
              completedAt: now,
              updatedAt: now,
            };
            settledJob = doneJob;
            this.deps.store.saveDispatchJob(doneJob);
            if (doneJob.batchId) {
              this.deps.store.appendTraceStep({
                batchId: doneJob.batchId,
                stage: "outbox",
                status: "ok",
                summary: `项目任务完成并已直发回原通道（${doneJob.originChannelId}）`,
                detail: {
                  jobId: doneJob.id,
                  threadId,
                  worktreePath: doneJob.worktreePath,
                },
              });
            }
            await this.sendTerminalUpdate(
              doneJob,
              projectName,
              "green",
              [
                summary.slice(0, 3500),
                doneJob.worktreePath ? `\n> 隔离工作树：\`${doneJob.worktreePath}\`` : "",
              ]
                .filter(Boolean)
                .join("\n"),
            );
            if (doneJob.originAddress.replyToMessageId) {
              await this.safeChannelCall(() =>
                this.deps.registry.addReactionIfSupported(
                  doneJob.originChannelId,
                  doneJob.originAddress.replyToMessageId!,
                  "done",
                ),
              );
            }
          } else {
            // Requires owner draft review before sending to external requester/group
            const reviewJob: DispatchJobRecord = {
              ...fresh,
              ...(thread.worktreePath ? { worktreePath: thread.worktreePath } : {}),
              status: "awaiting_reply_review",
              resultSummary: summary.slice(0, 4000),
              progressText: "项目任务已完成，等待主人审核回复草稿",
              updatedAt: now,
            };
            settledJob = reviewJob;
            this.deps.store.saveDispatchJob(reviewJob);
            if (reviewJob.batchId) {
              this.deps.store.appendTraceStep({
                batchId: reviewJob.batchId,
                stage: "outbox",
                status: "waiting",
                summary: "项目任务已完成，已生成草稿等待主人审核后再对外发送",
                detail: { jobId: reviewJob.id, threadId },
              });
            }
            await this.sendOrUpdateStatusCard(reviewJob, {
              title: `待确认发送 · ${projectName}`,
              tone: "orange",
              markdownBody: "项目处理已完成，正在等待负责人确认后同步结果。",
            });
            await this.deps.notifyOwner?.({
              originChannelId: reviewJob.originChannelId,
              title: `待审核回复草稿 · ${projectName}`,
              body: `任务 ${reviewJob.id}（会话 ${threadId}）已完成，草稿如下：\n\n${summary.slice(0, 1500)}`,
              jobId: reviewJob.id,
            });
          }
          if (this.deps.onJobCompleted) {
            try {
              await this.deps.onJobCompleted({ job: settledJob, thread, summary });
            } catch (error) {
              this.deps.reportError?.(error);
            }
          }
        } else {
          // failed / blocked / awaiting_plan — NEVER silently drop!
          const isWaitingPlan = thread.status === "awaiting_plan" || thread.status === "blocked";
          const statusLabel =
            thread.status === "awaiting_plan"
              ? "等待计划审批"
              : thread.status === "blocked"
                ? "执行已阻塞"
                : "执行失败";
          const detailMsg =
            thread.message.trim() ||
            thread.latestAssistantText?.trim() ||
            `工作会话处于 ${thread.status} 状态（未提供详细错误文本，请到 Mori 桌面端查看会话 ${threadId}）。`;

          const updatedJob: DispatchJobRecord = {
            ...fresh,
            status: isWaitingPlan ? "waiting_owner" : "failed",
            progressText: `${statusLabel}：${detailMsg.slice(0, 200)}`,
            errorDiagnostics: {
              threadStatus: thread.status,
              message: detailMsg.slice(0, 1000),
            },
            ...(isWaitingPlan ? {} : { completedAt: now }),
            updatedAt: now,
          };
          this.deps.store.saveDispatchJob(updatedJob);
          if (updatedJob.batchId) {
            this.deps.store.appendTraceStep({
              batchId: updatedJob.batchId,
              stage: "agent_exec",
              status: isWaitingPlan ? "waiting" : "error",
              summary: `工作会话进入 ${thread.status}：${detailMsg.slice(0, 240)}`,
              detail: { jobId: updatedJob.id, threadId, threadStatus: thread.status },
              error: detailMsg.slice(0, 500),
            });
          }

          await this.sendTerminalUpdate(
            updatedJob,
            projectName,
            isWaitingPlan ? "orange" : "red",
            `**${statusLabel}**（会话 \`${threadId}\`）\n${detailMsg.slice(0, 1500)}`,
          );

          if (updatedJob.principalId !== "owner") {
            await this.deps.notifyOwner?.({
              originChannelId: updatedJob.originChannelId,
              title: `${statusLabel} · ${projectName}`,
              body: `外部任务 ${updatedJob.id}（会话 ${threadId}）进入 ${thread.status}：\n${detailMsg.slice(0, 1000)}`,
              jobId: updatedJob.id,
            });
          }
        }
      }
      this.deps.onChanged?.();
    } finally {
      this.handlingThreads.delete(threadId);
      await this.drainQueue();
    }
  }

  private async sendOrUpdateStatusCard(
    job: DispatchJobRecord,
    card: OutboundCardSpec,
  ): Promise<string | undefined> {
    const adapter = this.deps.registry.get(job.originChannelId);
    if (!adapter) return undefined;

    try {
      if (job.statusCardMessageId && adapter.capabilities.cardUpdateInPlace) {
        await this.deps.registry.patchCard(job.originChannelId, job.statusCardMessageId, card);
        return job.statusCardMessageId;
      }
      if (adapter.capabilities.interactiveCards) {
        const sent = await this.deps.registry.sendCard(job.originAddress, card, {
          replyInThread: Boolean(job.originAddress.inThread),
        });
        return sent.messageId;
      }
      // Fallback for non-card channels (e.g. WeChat): concise plain text
      await this.deps.registry.sendText(job.originAddress, `${card.title}\n${card.markdownBody}`);
      return undefined;
    } catch (error) {
      // Persist to reliable outbox for retry instead of silently dropping
      const msg = error instanceof Error ? error.message : String(error);
      this.deps.store.enqueueOutbox({
        channelId: job.originChannelId,
        coalesceKey: `job-status:${job.id}`,
        opType: job.statusCardMessageId && adapter.capabilities.cardUpdateInPlace ? "patch_card" : adapter.capabilities.interactiveCards ? "send_card" : "send_message",
        payload: {
          jobId: job.id,
          ...(job.batchId ? { batchId: job.batchId } : {}),
          address: job.originAddress,
          cardMessageId: job.statusCardMessageId,
          card,
          opts: { replyInThread: Boolean(job.originAddress.inThread) },
          text: `${card.title}\n${card.markdownBody}`,
        },
        nextAttemptAt: new Date(Date.now() + 5_000).toISOString(),
      });
      this.deps.onOutboxEnqueued?.();
      this.deps.reportError?.(new Error(`出站状态通知已转入重试队列：${msg}`));
      return job.statusCardMessageId;
    }
  }

  private async sendTerminalUpdate(
    job: DispatchJobRecord,
    projectName: string,
    tone: "green" | "orange" | "red",
    markdownBody: string,
  ): Promise<void> {
    const titlePrefix = tone === "green" ? "已完成" : tone === "orange" ? "需关注" : "执行异常";
    await this.sendOrUpdateStatusCard(job, {
      title: `${titlePrefix} · ${projectName}`,
      tone,
      markdownBody,
    });
  }

  async cancelJob(jobId: string, reason: string): Promise<DispatchJobRecord> {
    const job = this.deps.store.getDispatchJob(jobId);
    if (!job) {
      throw new Error(`未找到调度任务：${jobId}`);
    }
    if (["completed", "failed", "cancelled"].includes(job.status)) {
      return job;
    }

    if (job.threadId && this.deps.cancelProjectThread) {
      try {
        await this.deps.cancelProjectThread(job.threadId);
      } catch (error) {
        this.deps.reportError?.(error);
      }
    }

    const now = nowIso();
    const cancelled: DispatchJobRecord = {
      ...job,
      status: "cancelled",
      progressText: reason,
      completedAt: now,
      updatedAt: now,
    };
    this.deps.store.saveDispatchJob(cancelled);
    if (cancelled.batchId) {
      this.deps.store.appendTraceStep({
        batchId: cancelled.batchId,
        stage: "agent_exec",
        status: "skipped",
        summary: `调度任务 ${cancelled.id} 已取消：${reason}`,
        detail: { jobId: cancelled.id, threadId: cancelled.threadId },
      });
    }

    const profile = this.deps.getProjectProfile(cancelled.projectPath);
    const projectName = shortProjectName(cancelled.projectPath, profile);
    await this.sendOrUpdateStatusCard(cancelled, {
      title: `已取消 · ${projectName}`,
      tone: "grey",
      markdownBody: `**状态**：${reason}${cancelled.threadId ? `\n**会话**：\`${cancelled.threadId}\`` : ""}`,
    });
    this.deps.onChanged?.();
    await this.drainQueue();
    return cancelled;
  }

  /**
   * Synchronizes desktop manual intervention (sending a follow-up message or cancelling
   * a thread directly in Mori Desktop) back to the active IM DispatchJob & status card.
   */
  async onDesktopTakeover(
    threadId: string,
    action: "message" | "cancel",
    note?: string,
  ): Promise<boolean> {
    const activeJobs = this.deps.store.listDispatchJobsByThread(threadId, true);
    if (activeJobs.length === 0) return false;

    for (const job of activeJobs) {
      if (action === "cancel") {
        await this.cancelJob(job.id, "主人在 Mori 桌面端手动停止了该工作会话");
        continue;
      }

      const snippet = note?.trim() ? note.trim().replace(/\s+/g, " ").slice(0, 120) : "";
      const progressText = snippet
        ? `主人在桌面端已介入指导：${snippet}`
        : "主人在桌面端手动介入了该工作会话";
      const updated: DispatchJobRecord = {
        ...job,
        status: job.status === "waiting_owner" ? "running" : job.status,
        progressText,
        updatedAt: nowIso(),
      };
      this.deps.store.saveDispatchJob(updated);
      if (updated.batchId) {
        this.deps.store.appendTraceStep({
          batchId: updated.batchId,
          stage: "agent_exec",
          status: "ok",
          summary: progressText,
          detail: { jobId: updated.id, threadId, source: "desktop_takeover" },
        });
      }
      const profile = this.deps.getProjectProfile(updated.projectPath);
      const projectName = shortProjectName(updated.projectPath, profile);
      await this.sendOrUpdateStatusCard(updated, {
        title: `桌面端接管推进中 · ${projectName}`,
        tone: "blue",
        markdownBody: [
          `**状态**：${progressText}`,
          `**项目**：${projectName}`,
          `**会话**：\`${threadId}\``,
        ].join("\n"),
      });
    }
    this.deps.onChanged?.();
    return true;
  }

  async resolveDraftReply(input: OperatorResolveDraftReplyInput): Promise<DispatchJobRecord> {
    const job = this.deps.store.getDispatchJob(input.jobId);
    if (!job) {
      throw new Error(`未找到调度任务：${input.jobId}`);
    }
    if (job.status !== "awaiting_reply_review") {
      throw new Error(`任务 ${job.id} 当前状态为 ${job.status}，不在待审核草稿状态。`);
    }

    const profile = this.deps.getProjectProfile(job.projectPath);
    const projectName = shortProjectName(job.projectPath, profile);
    const now = nowIso();

    if (input.action === "discard") {
      const updated: DispatchJobRecord = {
        ...job,
        status: "cancelled",
        progressText: "主人已取消对外发送该回复草稿",
        completedAt: now,
        updatedAt: now,
      };
      this.deps.store.saveDispatchJob(updated);
      if (updated.batchId) {
        this.deps.store.appendTraceStep({
          batchId: updated.batchId,
          stage: "outbox",
          status: "skipped",
          summary: "主人已放弃外发该结果草稿。",
          detail: { jobId: updated.id },
        });
      }
      this.deps.onChanged?.();
      return updated;
    }

    const finalReply = (input.editedReplyText ?? job.resultSummary ?? "").trim();
    if (!finalReply) {
      throw new Error("发送给请求方的回复内容不能为空。");
    }

    const doneJob: DispatchJobRecord = {
      ...job,
      status: "completed",
      resultSummary: finalReply.slice(0, 4000),
      progressText: "主人已审核并发送最终回复",
      completedAt: now,
      updatedAt: now,
    };
    this.deps.store.saveDispatchJob(doneJob);

    await this.sendTerminalUpdate(doneJob, projectName, "green", finalReply.slice(0, 3500));
    if (doneJob.originAddress.replyToMessageId) {
      await this.safeChannelCall(() =>
        this.deps.registry.addReactionIfSupported(
          doneJob.originChannelId,
          doneJob.originAddress.replyToMessageId!,
          "done",
        ),
      );
    }

    if (doneJob.batchId) {
      this.deps.store.appendTraceStep({
        batchId: doneJob.batchId,
        stage: "outbox",
        status: "ok",
        summary: `主人已审核确认，回复已发送至原通道（${doneJob.originChannelId}）`,
        detail: { jobId: doneJob.id, replyLength: finalReply.length },
      });
    }
    this.deps.onChanged?.();
    return doneJob;
  }

  private async safeChannelCall(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      this.deps.reportError?.(error);
    }
  }
}
