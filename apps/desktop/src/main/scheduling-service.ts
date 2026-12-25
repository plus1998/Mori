import type {
  ScheduleCreateInput, ScheduleDefinition, ScheduleExecutionProfile, ScheduleOccurrence,
  ScheduleOccurrenceStatus, ScheduleUpdateInput,
  ScheduledMessageNewThread, ScheduledPlanApproval,
} from "../shared/scheduling";
import { stableHash } from "@eco/shared";
import { normalizeScheduleTrigger, nextScheduleTime } from "./schedule-time";
import { normalizeSchedulingAttachments } from "./scheduling-attachments";
import { newScheduleId, SchedulingStore } from "./scheduling-store";
import { moriScheduledActionSchema, moriScheduledNotificationSchema, type MoriScheduledAction, type MoriScheduledNotification } from "../shared/mori-scheduled-action";

export interface SchedulingActor { source: "user" | "agent"; threadId?: string; wakeDelaySeconds?: number }
export interface SchedulingDeps {
  inheritProfile(threadId: string): { workspacePath: string; executionProfile: ScheduleExecutionProfile };
  validateProfile(profile: ScheduleExecutionProfile, kind: "session_message" | "scheduled_task"): void;
  assertThread(threadId: string): void;
  assertAssistantAction?(threadId: string, action: MoriScheduledAction, notification: MoriScheduledNotification): void;
  assertPlanApproval?(threadId: string, approval: ScheduledPlanApproval, plan: string): void;
  createThreadWithSchedule?(definition: ScheduleDefinition, creationKey: string, input: ScheduledMessageNewThread): void;
  canDispatch(occurrence: ScheduleOccurrence): boolean;
  dispatch(occurrence: ScheduleOccurrence): Promise<{ threadId: string; followUpId?: string }>;
  inspect(occurrence: ScheduleOccurrence): { status: ScheduleOccurrenceStatus; error?: string };
  onChanged(): void;
  onError(error: unknown): void;
}
const requiredText = (value: string, label: string, max = 100_000) => {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`${label}不能为空，且最多 ${max} 字符。`);
  return value.trim();
};
const lateness = (value = 86400) => {
  if (!Number.isSafeInteger(value) || value < 0 || value > 86400) throw new Error("补跑窗口须为 0–86400 秒。");
  return value;
};

export class SchedulingService {
  private timer: ReturnType<typeof setInterval> | undefined;
  private ticking = false;
  private stopped = false;
  constructor(readonly store: SchedulingStore, private readonly deps: SchedulingDeps, private readonly clock = Date.now) {}

  hasWorkRequiringAwake(): boolean {
    return !this.stopped && this.store.hasWorkRequiringAwake();
  }

  canCreateScheduledMessage(threadId: string): boolean {
    return !this.store.isScheduledTaskThread(threadId);
  }

  create(input: ScheduleCreateInput, actor: SchedulingActor = { source: "user" }): ScheduleDefinition {
    // Use durable host provenance, including after restart or deletion of the parent schedule.
    // Enforce before idempotent receipts so stale tool calls cannot bypass this restriction.
    if (actor.source === "agent" && input.kind === "session_message" && actor.threadId &&
      !this.canCreateScheduledMessage(actor.threadId)) throw new Error("当前会话不允许创建定时消息。");
    const requestId = requiredText(input.requestId, "请求标识", 200);
    const key = `${actor.source}:${actor.threadId ?? "local"}:${requestId}`;
    const name = requiredText(input.name, "名称", 200);
    const attachments = normalizeSchedulingAttachments("attachments" in input ? input.attachments : undefined);
    if (input.kind !== "session_message" && attachments.length) throw new Error("独立任务不支持定时消息图片。");
    const prompt = attachments.length && typeof input.prompt === "string" && !input.prompt.trim()
      ? "" : requiredText(input.prompt, "指令");
    const maxLatenessSeconds = lateness(input.maxLatenessSeconds);
    const newThread = input.kind === "session_message" ? input.newThread : undefined;
    const planApproval = "planApproval" in input ? input.planApproval : undefined;
    if (planApproval !== undefined && (
      !planApproval || typeof planApproval !== "object" ||
      !Number.isSafeInteger(planApproval.expectedHistoryRevision) || planApproval.expectedHistoryRevision < 0 ||
      input.kind !== "session_message" || actor.source !== "user" || newThread || attachments.length
    )) throw new Error("定时执行计划参数无效，仅支持用户在原会话中批准计划。");
    if (newThread && actor.source !== "user") throw new Error("Agent 不能预建定时消息会话。");
    const requestedTrigger = normalizeScheduleTrigger(input.trigger);
    const assistant = input.kind === "assistant_action" ? {
      action: moriScheduledActionSchema.parse(input.action),
      notification: moriScheduledNotificationSchema.parse(input.notification),
    } : undefined;
    if (assistant && (actor.source !== "user" || requestedTrigger.type !== "at"))
      throw new Error("Mori 定时操作仅支持用户安排的一次性触发。");
    const assistantDelay = input.kind === "assistant_action" ? input.delaySeconds : undefined;
    if (assistantDelay !== undefined && (!Number.isSafeInteger(assistantDelay) || assistantDelay < 1 || assistantDelay > 31536000))
      throw new Error("延时须为 1–31536000 秒。");
    if (planApproval && requestedTrigger.type !== "at") throw new Error("计划执行仅支持一次性定时。");
    // Pinning can synthesize a new snapshot timestamp on a wire retry. It
    // isn't a model/permission change and must not break the creation receipt.
    const newThreadForReceipt = newThread?.draftSubagents && newThread.executionProfile.runtimeConfig.resolvedOrchestrationSnapshot
      ? { ...newThread, executionProfile: { ...newThread.executionProfile, runtimeConfig: {
        ...newThread.executionProfile.runtimeConfig,
        resolvedOrchestrationSnapshot: { ...newThread.executionProfile.runtimeConfig.resolvedOrchestrationSnapshot, resolvedAt: "" },
      } } } : newThread;
    const creationSignature = stableHash({ kind: input.kind, name, prompt, maxLatenessSeconds,
      ...(attachments.length ? { attachments } : {}),
      ...(newThreadForReceipt ? { newThread: newThreadForReceipt } : {}),
      ...(planApproval ? { planApproval } : {}),
      ...(assistant ?? {}),
      trigger: assistantDelay !== undefined ? { delaySeconds: assistantDelay } : actor.source === "agent" && input.kind === "session_message" && actor.wakeDelaySeconds !== undefined
        ? { delaySeconds: actor.wakeDelaySeconds } : requestedTrigger,
      ...(input.kind !== "scheduled_task" ? { threadId: input.threadId } : actor.source === "user" ? { workspacePath: input.workspacePath, executionProfile: input.executionProfile } : {}),
    });
    const existing = this.store.getByCreationKey(key);
    if (existing) {
      if (existing.creationSignature !== creationSignature) throw new Error("该请求标识已用于另一份定时配置或缺少原始请求凭据。");
      return existing;
    }
    if (planApproval && input.kind === "session_message") {
      if (!this.deps.assertPlanApproval) throw new Error("当前服务不支持定时执行计划。");
      this.deps.assertPlanApproval(input.threadId, planApproval, prompt);
    }
    const nowMs = this.clock();
    if (this.store.list().length >= 1000) throw new Error("定时项目数量已达到 1000 个，请先删除不需要的项目。");
    const now = new Date(nowMs).toISOString();
    if (actor.wakeDelaySeconds !== undefined && (!Number.isSafeInteger(actor.wakeDelaySeconds) || actor.wakeDelaySeconds < 60 || actor.wakeDelaySeconds > 86400 || actor.source !== "agent" || input.kind !== "session_message")) throw new Error("Agent 唤醒间隔须为 60–86400 秒。");
    const trigger = assistantDelay !== undefined ? { type: "at" as const, at: new Date(nowMs + assistantDelay * 1000).toISOString() } : actor.wakeDelaySeconds !== undefined ? { type: "at" as const, at: new Date(nowMs + actor.wakeDelaySeconds * 1000).toISOString() } : requestedTrigger;
    const nextRunAt = nextScheduleTime(trigger, nowMs);
    if (!nextRunAt) throw new Error("触发时间必须在未来。");
    let target: Pick<ScheduleDefinition, "threadId" | "workspacePath" | "executionProfile">;
    if (input.kind === "assistant_action") {
      requiredText(input.threadId, "Mori 会话", 200);
      if (!this.deps.assertAssistantAction) throw new Error("当前服务不支持 Mori 定时操作。");
      this.deps.assertAssistantAction(input.threadId, assistant!.action, assistant!.notification);
      target = { threadId: input.threadId };
    } else if (input.kind === "session_message") {
      requiredText(input.threadId, "目标会话", 200);
      if (newThread) {
        requiredText(newThread.workspacePath, "工作目录");
        this.deps.validateProfile(newThread.executionProfile, "session_message");
        if (!this.deps.createThreadWithSchedule) throw new Error("当前服务不支持新会话定时消息。");
      } else this.deps.assertThread(input.threadId);
      if (actor.source === "agent") {
        if (actor.threadId !== input.threadId) throw new Error("Agent 只能唤醒当前会话。");
        if (trigger.type !== "at" || Date.parse(nextRunAt) - nowMs < 60_000 || Date.parse(nextRunAt) - nowMs > 86400_000) throw new Error("Agent 唤醒必须为 60 秒至 24 小时之间的一次性消息。");
        if (this.store.countAgentWakeups(input.threadId, nowMs - 86400_000) >= 24) throw new Error("该会话在过去 24 小时内已创建 24 次自动唤醒，请由用户安排后续消息。");
        const pendingScheduleIds = new Set(this.store.occurrences(["pending"]).map(item => item.scheduleId));
        if (this.store.list().some(item => item.source === "agent" && item.kind === "session_message" && item.threadId === input.threadId && item.enabled &&
          (item.nextRunAt !== null || pendingScheduleIds.has(item.id)))) throw new Error("该会话已有待触发的自动唤醒，请先取消或等待触发。");
      }
      target = { threadId: input.threadId };
    } else if (input.kind === "scheduled_task") {
      target = actor.source === "agent"
        ? this.deps.inheritProfile(requiredText(actor.threadId!, "来源会话"))
        : { workspacePath: requiredText(input.workspacePath, "工作目录"), executionProfile: input.executionProfile };
      this.deps.validateProfile(target.executionProfile!, "scheduled_task");
    } else throw new Error("不支持的定时类型。");
    const definition: ScheduleDefinition = {
      id: newScheduleId(), kind: input.kind, name, prompt, trigger, enabled: true, maxLatenessSeconds, creationSignature,
      ...(attachments.length ? { attachments } : {}),
      ...(planApproval ? { planApproval: structuredClone(planApproval) } : {}),
      ...(assistant ? structuredClone(assistant) : {}),
      source: actor.source, ...(actor.threadId ? { originThreadId: actor.threadId } : {}), ...structuredClone(target),
      revision: 1, nextRunAt, createdAt: now, updatedAt: now,
    };
    if (newThread) this.deps.createThreadWithSchedule!(definition, key, newThread);
    else this.store.insert(definition, key);
    this.deps.onChanged();
    return definition;
  }

  private owned(id: string, actor: SchedulingActor): ScheduleDefinition {
    const definition = this.store.get(id);
    if (!definition) throw new Error("定时项目不存在。");
    if (actor.source === "agent" && !this.canManage(definition, actor.threadId)) throw new Error("Agent 只能管理从当前会话创建的定时项目或当前运行所属的任务。");
    return definition;
  }

  canManage(definition: ScheduleDefinition, threadId?: string): boolean {
    return Boolean(threadId && (definition.originThreadId === threadId ||
      this.store.ownsTaskRun(definition.id, threadId)));
  }

  update(input: ScheduleUpdateInput, actor: SchedulingActor = { source: "user" }): ScheduleDefinition {
    const current = this.owned(input.id, actor);
    if (current.revision !== input.expectedRevision) throw new Error("配置已被修改，请刷新后重试。");
    if (actor.source === "agent" && (current.kind !== "scheduled_task" || input.executionProfile || input.workspacePath)) throw new Error("Agent 只能修改独立任务的指令、名称和时间，运行配置由用户管理。");
    if (current.kind !== "scheduled_task" && (input.executionProfile || input.workspacePath)) throw new Error("定时消息沿用目标会话配置，不能设置独立运行配置。");
    if (input.executionProfile) this.deps.validateProfile(input.executionProfile, "scheduled_task");
    if (input.enabled !== undefined && typeof input.enabled !== "boolean") throw new Error("enabled 必须为布尔值。");
    const trigger = input.trigger ? normalizeScheduleTrigger(input.trigger) : current.trigger;
    if (current.kind === "assistant_action" && trigger.type !== "at") throw new Error("Mori 定时操作仅支持一次性触发。");
    if (current.planApproval && (trigger.type !== "at" ||
      (input.prompt !== undefined && input.prompt !== current.prompt) || input.attachments?.length)) {
      throw new Error("定时执行计划只能调整时间和名称，不能修改计划内容或重复执行。");
    }
    const triggerChanged = JSON.stringify(trigger) !== JSON.stringify(current.trigger);
    const now = new Date(this.clock()).toISOString();
    const enabled = input.enabled ?? current.enabled;
    const nextRunAt = triggerChanged || (enabled && !current.enabled)
      ? nextScheduleTime(trigger, this.clock()) : current.nextRunAt;
    if (enabled && !nextRunAt && (triggerChanged || !current.enabled)) throw new Error("一次性项目已到期，请设置新的未来时间。");
    const attachments = normalizeSchedulingAttachments(input.attachments ?? current.attachments);
    if (current.kind !== "session_message" && attachments.length) throw new Error("独立任务不支持定时消息图片。");
    const prompt = input.prompt ?? current.prompt;
    if (!attachments.length || prompt.trim()) requiredText(prompt, "指令");
    const { error: _error, ...clean } = current;
    const updated: ScheduleDefinition = {
      ...clean, ...(input.name !== undefined ? { name: requiredText(input.name, "名称", 200) } : {}),
      ...(input.prompt !== undefined ? { prompt: prompt.trim() } : {}),
      ...(input.attachments !== undefined ? { attachments } : {}),
      ...(input.executionProfile ? { executionProfile: structuredClone(input.executionProfile) } : {}),
      ...(input.workspacePath !== undefined ? { workspacePath: requiredText(input.workspacePath, "工作目录") } : {}),
      maxLatenessSeconds: lateness(input.maxLatenessSeconds ?? current.maxLatenessSeconds),
      trigger, enabled, nextRunAt, revision: current.revision + 1, updatedAt: now,
    };
    this.store.updateDefinition(updated, triggerChanged);
    this.deps.onChanged();
    return updated;
  }

  remove(id: string, actor: SchedulingActor = { source: "user" }, expectedRevision?: number): void {
    const current = this.owned(id, actor);
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || current.revision !== expectedRevision))
      throw new Error("配置已被修改，请刷新后重试。");
    this.store.remove(id, new Date(this.clock()).toISOString());
    this.deps.onChanged();
  }

  pauseAutomaticMessages(threadId: string): void {
    const now = new Date(this.clock()).toISOString();
    for (const definition of this.store.list()) {
      if (definition.source === "agent" && definition.threadId === threadId && definition.kind === "session_message") {
        this.store.updateDefinition({ ...definition, enabled: false, revision: definition.revision + 1, updatedAt: now }, true);
      }
    }
    this.deps.onChanged();
  }
  threadDeleted(threadId: string): void {
    for (const definition of this.store.list()) if (definition.kind !== "scheduled_task" && definition.threadId === threadId) this.remove(definition.id);
  }
  runNow(id: string, requestId: string): ScheduleOccurrence {
    const definition = this.owned(id, { source: "user" });
    const normalizedRequestId = requiredText(requestId, "请求标识", 200);
    // The last runtime may have finished since the polling tick (including old
    // failures stored as waiting_user). Reconcile before the overlap guard.
    if (definition.kind === "scheduled_task" && this.reconcileActiveRuns(["running", "waiting_user"], id)) this.deps.onChanged();
    const occurrence = this.store.runNow(this.store.get(id)!, normalizedRequestId, this.clock());
    this.deps.onChanged();
    void this.tick();
    return occurrence;
  }

  start(): void {
    // A crash after SDK dispatch can have external effects. Inspect receipts; never replay blindly.
    for (const occurrence of this.store.occurrences(["dispatching", "running", "waiting_user"])) {
      const inspected = this.deps.inspect(occurrence);
      this.settle(occurrence, inspected.status, inspected.error, occurrence.status === "dispatching");
    }
    this.timer = setInterval(() => void this.tick(), 1000);
    this.timer.unref();
    // Restored future schedules must acquire the sleep assertion before the first due tick.
    this.deps.onChanged();
    void this.tick();
  }
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.deps.onChanged();
  }

  async tick(): Promise<void> {
    if (this.ticking || this.stopped) return;
    this.ticking = true;
    try {
      const dispatches: Promise<void>[] = [];
      let changed = this.store.collectDue(this.clock());
      changed = this.reconcileActiveRuns(["running", "waiting_user"]) || changed;
      for (const occurrence of this.store.occurrences(["pending"]).reverse()) {
        if (this.stopped) break;
        if (this.clock() - Date.parse(occurrence.scheduledAt) > occurrence.definition.maxLatenessSeconds * 1000) {
          this.settle(occurrence, "skipped", "等待执行时超过了补跑窗口。"); changed = true; continue;
        }
        // Mori has its own serial runtime. Reminders must never wait behind an Agent run.
        if (occurrence.definition.kind !== "assistant_action" && this.store.occurrences(["running", "dispatching"]).some(item => item.definition.kind !== "assistant_action")) continue;
        if (this.store.occurrences(["waiting_user"]).some(item => item.scheduleId === occurrence.scheduleId)) continue;
        if (!this.deps.canDispatch(occurrence)) continue;
        const dispatching: ScheduleOccurrence = {
          ...occurrence, status: "dispatching", updatedAt: new Date(this.clock()).toISOString(),
          threadId: occurrence.definition.kind === "scheduled_task" ? `thr_${occurrence.id}` : occurrence.definition.threadId!,
        };
        this.store.saveOccurrence(dispatching);
        // Publish before awaiting dispatch: even a paused/manual one-shot must stay awake.
        this.deps.onChanged();
        dispatches.push(this.dispatchOccurrence(dispatching));
        changed = true;
      }
      if (changed) this.deps.onChanged();
      // The persisted dispatch claim owns exclusion. A slow Agent startup must
      // not hold the polling lock and delay a reminder arriving on the next tick.
      this.ticking = false;
      await Promise.all(dispatches);
    } catch (error) { this.deps.onError(error); }
    finally { this.ticking = false; }
  }

  private async dispatchOccurrence(dispatching: ScheduleOccurrence): Promise<void> {
    try {
      if (dispatching.definition.executionProfile) this.deps.validateProfile(dispatching.definition.executionProfile, "scheduled_task");
      const receipt = await this.deps.dispatch(dispatching);
      this.store.saveOccurrence({ ...(this.store.getOccurrence(dispatching.id) ?? dispatching), ...receipt,
        status: "running", updatedAt: new Date(this.clock()).toISOString() });
      this.consumeOneShotMessage(dispatching);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const inspected = this.deps.inspect(dispatching);
      this.settle(dispatching, inspected.status === "running" || inspected.status === "unknown" ? "unknown" : "failed", message);
    }
    this.deps.onChanged();
  }

  private reconcileActiveRuns(statuses: ScheduleOccurrenceStatus[], scheduleId?: string): boolean {
    let changed = false;
    for (const occurrence of this.store.occurrences(statuses)) {
      if (scheduleId && occurrence.scheduleId !== scheduleId) continue;
      const inspected = this.deps.inspect(occurrence);
      if (inspected.status !== occurrence.status) {
        // A confirmed hand-off may fail without invalidating the next periodic
        // task. Dispatch/configuration failures still pause for user correction.
        this.settle(occurrence, inspected.status, inspected.error, occurrence.status === "dispatching");
        changed = true;
      }
    }
    return changed;
  }

  private settle(occurrence: ScheduleOccurrence, status: ScheduleOccurrenceStatus, error?: string, pauseOnFailure = true): void {
    const { error: _oldError, ...clean } = this.store.getOccurrence(occurrence.id) ?? occurrence;
    this.store.saveOccurrence({ ...clean, status, ...(error ? { error } : {}), updatedAt: new Date(this.clock()).toISOString() });
    // Recover a successful queue hand-off after a crash before definition cleanup.
    if (status === "running" || status === "completed") this.consumeOneShotMessage(occurrence);
    if (status !== "running" && status !== "dispatching" && status !== "pending" && status !== "waiting_user") {
      const definition = this.store.get(occurrence.scheduleId);
      if (definition?.trigger.type === "at" && !definition.nextRunAt) this.store.save({ ...definition, enabled: false, updatedAt: new Date(this.clock()).toISOString() });
    }
    if (status === "failed" || status === "unknown" || status === "waiting_user") {
      const definition = this.store.get(occurrence.scheduleId);
      if (definition) {
        const pause = status !== "failed" || pauseOnFailure || definition.kind !== "scheduled_task" || definition.trigger.type === "at";
        const updated = { ...definition, error: error ?? "执行状态不确定，请检查关联会话后再手动执行。", updatedAt: new Date(this.clock()).toISOString() };
        if (pause) this.store.updateDefinition({ ...updated, enabled: false }, true);
        else this.store.save(updated);
      }
    } else if (status === "completed") {
      const definition = this.store.get(occurrence.scheduleId);
      if (definition?.error) {
        const { error: _error, ...cleanDefinition } = definition;
        this.store.save({ ...cleanDefinition, updatedAt: new Date(this.clock()).toISOString() });
      }
    }
  }

  private consumeOneShotMessage(occurrence: ScheduleOccurrence): void {
    if (occurrence.definition.kind === "assistant_action") {
      const current = this.store.get(occurrence.scheduleId);
      if (current?.trigger.type === "at" && occurrence.definition.trigger.type === "at" && !current.nextRunAt && current.trigger.at === occurrence.definition.trigger.at)
        this.store.save({ ...current, enabled: false, updatedAt: new Date(this.clock()).toISOString() });
      return;
    }
    if (occurrence.definition.kind !== "session_message" || occurrence.definition.trigger.type !== "at") return;
    const current = this.store.get(occurrence.scheduleId);
    // A user may have scheduled another date while dispatch was in flight. Keep it.
    if (current?.trigger.type === "at" && !current.nextRunAt && current.trigger.at === occurrence.definition.trigger.at) {
      this.store.remove(current.id, new Date(this.clock()).toISOString());
    }
  }
}
