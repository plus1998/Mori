import { validateRecommendedAccountPolicy, type RecommendedAccountPolicy } from "../shared/recommended-accounts";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isAntigravityIndividualQuotaError } from "@eco/runtime";
import type { CoreKind } from "@eco/runtime/core-runtime";
import { COMPOSER_REFERENCE_PATTERN, parseComposerReference, type ComposerReference } from "../shared/composer-references";
import type { ThreadPendingPlan, ThreadSummary } from "../shared/ipc";
import {
  isMultiAgentsMemberThread,
  type MultiAgentsConfig,
  type MultiAgentsMember,
  type MultiAgentsRun,
  type MultiAgentsTask,
  type MultiAgentsTaskStatus,
} from "../shared/multi-agents";
import { isThreadRuntimeConfig, type ThreadRuntimeConfig } from "../shared/thread-runtime-config";
import { coreSupportsMidTurnFollowUp } from "../shared/thread-follow-up-core";
import { isAntigravityAccountId } from "./antigravity-accounts";
import { migrateGrokMultiAgents } from "./grok-migration";
import { ACCOUNT_BURST_MS, type AccountLoads, type ResolvedRecommendedAccount } from "./recommended-account-resolver";

interface Host {
  resolveRecommended(policy: RecommendedAccountPolicy, loads: AccountLoads): Promise<ResolvedRecommendedAccount>;
  thread(id: string): ThreadSummary | undefined;
  busy(id: string): boolean;
  latestAttempt(id: string): { attemptId: string; status: string } | undefined;
  cancel(threadId: string): Promise<void>;
  cancelNotifications(threadId: string, runId: string): void;
  changed(threadId: string): void;
  validateMember(config: MultiAgentsConfig): void;
  nativeAgentKeys(threadId: string): string[];
  hasMemberReported?(memberThreadId: string, sourceThreadId: string, sinceMs: number): boolean;
  latestSourceWakeupAt?(memberThreadId: string, sourceThreadId: string): number | undefined;
  notifySourceThread?(input: {
    runId: string;
    sourceThreadId: string;
    memberThreadId: string;
    clientCommandId: string;
    content: string;
    meta: Record<string, unknown>;
  }): Promise<{ status: string; reason?: string }>;
}

/**
 * Use non-destructive mid-turn steer when the source conversation supports it and is not
 * awaiting user interaction; otherwise fall back to queue so we neither get rejected by
 * awaiting-user gates nor interrupt/cancel an active non-mid-turn run (e.g. Grok ACP).
 */
export function resolveMultiAgentsSourceNotificationDelivery(input: {
  coreKind?: string | undefined;
  acpAgentId?: string | undefined;
  awaitingUser: boolean;
}): "steer" | "queue" {
  if (input.awaitingUser) return "queue";
  return coreSupportsMidTurnFollowUp(input.coreKind, input.acpAgentId) ? "steer" : "queue";
}

export interface PreparedMemberSpawn {
  runId: string;
  taskId: string;
  threadId: string;
  member: MultiAgentsMember;
  coreKind: CoreKind;
  runtimeConfig: ThreadRuntimeConfig;
  title: string;
  prompt: string;
  useWorktree: boolean;
}

const activeStatuses = new Set(["planning", "running", "awaiting_review", "paused", "interrupted", "stopping"]);
const trackingStatuses = new Set(["running", "awaiting_review", "paused"]);
const agentWritableRunStatuses = new Set<MultiAgentsRun["status"]>([
  "running",
  "awaiting_review",
  "completed",
  "paused",
  "cancelled",
]);
const agentWritableTaskStatuses = new Set<MultiAgentsTaskStatus>([
  "queued",
  "running",
  "succeeded",
  "failed",
  "blocked",
  "cancelled",
]);
const taskAttemptKey = (task: MultiAgentsTask) =>
  task.runtimeAttemptId || `attempt:${task.attempt}`;
const isAgentManagedTaskStatus = (task: MultiAgentsTask) =>
  task.agentStatusAttempt !== undefined &&
  (task.agentStatusAttempt === taskAttemptKey(task) ||
    task.agentStatusAttempt === `attempt:${task.attempt}`);
const notifiedTerminalStatuses = new Set([
  "started_turn",
  "queued",
  "steered",
  "logged_only",
  "blocked_muted",
  "blocked_circuit_open",
]);
const MAX_NOTIFICATION_ATTEMPTS = 3;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isQuotaExhaustedMessage = (error: string) =>
  isAntigravityIndividualQuotaError(error) ||
  /\b(?:quota\s+(?:reached|exceeded)|resource_exhausted|insufficient_quota|usage\s+limit|rate\s+limit)\b/i.test(
    error,
  ) ||
  /额度已耗尽|额度不足|限额/.test(error);

// Normalize both saved teams and run snapshots. Never copy old account scopes into a pool.
function normalizeTeam(config: MultiAgentsConfig) {
  for (const member of config.members) {
    const legacy = member as MultiAgentsMember & { autoSelectAntigravityAccount?: boolean; antigravityAccountIds?: unknown };
    const runtime = member.runtimeConfig;
    if (!member.recommendedAccounts && member.coreKind === "acp") {
      if (legacy.autoSelectAntigravityAccount) {
        if (runtime.antigravityAccountId || runtime.antigravityLoginGeneration || runtime.grokModelId || runtime.grokAccountId)
          throw new Error(`${member.name}: 自动选择时不能绑定账号。`);
        member.recommendedAccounts = { providers: [{
          provider: "antigravity",
          ...(runtime.antigravityModelId ? { modelId: runtime.antigravityModelId } : {}),
          ...(runtime.antigravityThinkingLevel ? { thinkingLevel: runtime.antigravityThinkingLevel } : {}),
        }] };
      } else if (runtime.grokModelId && !runtime.grokAccountId && !runtime.antigravityAccountId && !runtime.antigravityModelId) {
        member.recommendedAccounts = { providers: [{ provider: "grok",
          ...(runtime.grokModelId !== "auto" ? { modelId: runtime.grokModelId } : {}) }] };
      }
    }
    delete legacy.autoSelectAntigravityAccount;
    delete legacy.antigravityAccountIds;
    if (member.recommendedAccounts) {
      const checked = validateRecommendedAccountPolicy(member.recommendedAccounts);
      if (!checked.ok) throw new Error(`${member.name} · ${checked.error}`);
      member.recommendedAccounts = checked.value;
      member.coreKind = checked.value.providers[0]?.provider === "codex" ? "codex" : "acp";
      delete runtime.mainAgentModelOverride;
      delete runtime.resolvedOrchestrationSnapshot;
      if (runtime.orchestrationSelection) delete runtime.orchestrationSelection.mainModel;
      delete runtime.grokAccountId;
      delete runtime.grokModelId;
      delete runtime.antigravityAccountId;
      delete runtime.antigravityLoginGeneration;
      delete runtime.antigravityModelId;
      delete runtime.antigravityThinkingLevel;
    }
  }
  return config;
}

function taskModel(runtime: ThreadRuntimeConfig): MultiAgentsTask["model"] {
  if (runtime.antigravityAccountId && runtime.antigravityModelId)
    return { providerId: "antigravity", accountId: runtime.antigravityAccountId, modelId: runtime.antigravityModelId };
  if (runtime.grokAccountId && runtime.grokModelId)
    return { providerId: "grok", accountId: runtime.grokAccountId, modelId: runtime.grokModelId };
  const selected = runtime.resolvedOrchestrationSnapshot?.mainAgent.modelRef ?? runtime.orchestrationSelection?.mainModel;
  const model = runtime.mainAgentModelOverride ?? selected;
  if (!model) return;
  const accountId = selected?.providerId === model.providerId ? selected.accountId : undefined;
  return { providerId: model.providerId, modelId: model.modelId, ...(accountId ? { accountId } : {}) };
}

export class MultiAgentsService {
  private timer?: ReturnType<typeof setInterval>;
  private ticking = false;
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly stopRequests = new Map<
    string,
    { scope: { includeSource: boolean }; result: Promise<MultiAgentsRun> }
  >();
  private readonly referenceGrants = new Map<string, Map<string, { configId: string; prompt: string }>>();
  private readonly notifyFailures = new Map<string, number>();

  private async exclusive<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(id) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task);
    this.pending.set(id, next);
    try {
      return await next;
    } finally {
      if (this.pending.get(id) === next) this.pending.delete(id);
    }
  }

  constructor(
    private readonly db: DatabaseSync,
    private readonly host: Host,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS multi_agents_configs (id TEXT PRIMARY KEY, value_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS multi_agents_runs (id TEXT PRIMARY KEY, value_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS spawned_conversation_links (
        parent_thread_id TEXT NOT NULL,
        child_thread_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (parent_thread_id, child_thread_id)
      );`);
    migrateGrokMultiAgents(db);
    for (const run of this.runs()) {
      if (run.status === "stopping" && !run.stop?.requestsIssued) {
        run.message = "应用重启时停止请求尚未确认，请重试停止。";
        this.save(run);
      } else if (run.status === "running" || run.status === "planning") {
        let changed = false;
        for (const task of run.tasks) {
          if (task.status === "running") {
            task.status = "succeeded";
            task.notifiedTerminalKey ??= "recovered_on_restart";
            changed = true;
          } else if (!task.notifiedTerminalKey) {
            task.notifiedTerminalKey = "preexisting";
            changed = true;
          }
        }
        if (changed) this.save(run);
      }
    }
  }

  start() {
    this.timer ??= setInterval(() => {
      void this.tick().catch((error) => console.error("[multi-agents]", error));
    }, 1500);
    this.timer.unref();
  }

  close() {
    clearInterval(this.timer);
    this.db.close();
  }

  configs(): MultiAgentsConfig[] {
    return this.db
      .prepare("SELECT value_json FROM multi_agents_configs ORDER BY id")
      .all()
      .map((row) => normalizeTeam(JSON.parse(row.value_json as string)));
  }

  references(): ComposerReference[] {
    return this.configs().map((config) => ({
      kind: "multi_agents",
      id: config.id,
      label: config.name,
      detail: `${config.mode === "sessions" ? "独立会话" : "原生 SubAgents"} · ${
        config.mode === "sessions"
          ? config.members.map((member) => member.name).join(", ")
          : config.agentKeys.join(", ")
      } · 并发 ${config.maxConcurrency}`,
    }));
  }

  resolveReference(threadId: string, configId: string, prompt: string) {
    const config = this.configs().find((value) => value.id === configId);
    if (!config) throw new Error("Multi-Agents 配置已删除，请重新选择。");
    const grants =
      this.referenceGrants.get(threadId) ?? new Map<string, { configId: string; prompt: string }>();
    const requestId = `multi_ref_${randomUUID()}`;
    grants.set(requestId, { configId, prompt });
    this.referenceGrants.set(threadId, grants);
    return {
      type: "multi_agents",
      configId,
      requestId,
      name: config.name,
      mode: config.mode,
      maxConcurrency: config.maxConcurrency,
      members:
        config.mode === "sessions"
          ? config.members.map(({ id, name, responsibility, coreKind, recommendedAccounts }) => ({
              memberId: id,
              name,
              responsibility,
              harness: recommendedAccounts ? recommendedAccounts.providers.map(rule => rule.provider) : coreKind,
            }))
          : config.agentKeys,
      tool: "mori_context.multi_agents_start",
      instructions:
        "用户明确选择此团队配置协作完成本条消息的任务。在 Agent 模式先调用 mori_context.multi_agents_start(configId, requestId) 激活成员名片，然后自由使用 spawn_conversation（传入 memberId）和 send_conversation_message 并行或串联协作；不需要先进入计划模式。计划模式下先形成计划，等待用户批准后执行。",
    };
  }

  disposeThread(threadId: string) {
    this.referenceGrants.delete(threadId);
  }

  recordConversationLink(parentThreadId: string, childThreadId: string): void {
    if (!parentThreadId || !childThreadId || parentThreadId === childThreadId) return;
    this.db
      .prepare(
        "INSERT OR IGNORE INTO spawned_conversation_links (parent_thread_id, child_thread_id, created_at) VALUES (?, ?, ?)",
      )
      .run(parentThreadId, childThreadId, new Date().toISOString());
    this.host.changed(parentThreadId);
  }

  private async startReferenced(threadId: string, args: Record<string, unknown>) {
    if (typeof args.configId !== "string" || typeof args.requestId !== "string")
      throw new Error("需要引用中的 configId 和 requestId。");
    const grant = this.referenceGrants.get(threadId)?.get(args.requestId);
    if (!grant || grant.configId !== args.configId)
      throw new Error("只能启动用户在当前会话明确 @ 引用的 Multi-Agents 配置。");
    const thread = this.host.thread(threadId);
    if (!thread) throw new Error("来源主会话已删除。");
    if (thread.runtimeConfig?.sessionMode !== "agent" || thread.status === "awaiting_plan")
      throw new Error("@Multi-Agents 启动需要 Agent 模式；计划模式请先批准计划。");
    // Never forward executable composer tokens to members as new user selections.
    const request = grant.prompt.replace(
      COMPOSER_REFERENCE_PATTERN,
      (_token, kind: string, encoded: string) =>
        `[${kind}: ${parseComposerReference(kind, encoded)?.label ?? kind}]`,
    );
    const run = await this.exclusive(`prepare:${threadId}`, () =>
      this.prepareRun(
        args.requestId as string,
        threadId,
        grant.configId,
        undefined,
        thread.workLocation?.worktree?.worktreePath ?? thread.workspacePath,
        "",
        request,
      ),
    );
    return {
      run,
      instructions:
        run.status === "stopping"
          ? "协作正在停止，请查看状态。"
          : activeStatuses.has(run.status)
            ? this.prompt(threadId)
            : "此请求已结束，请根据返回的状态说明结果。",
    };
  }

  runs(): MultiAgentsRun[] {
    return this.db
      .prepare("SELECT value_json FROM multi_agents_runs ORDER BY rowid DESC")
      .all()
      .map((row) => {
        const run: MultiAgentsRun = JSON.parse(row.value_json as string);
        normalizeTeam(run.config);
        return run;
      });
  }

  snapshot() {
    const runs = this.runs().map((run) => this.formatRunStatus(run));
    const relations: { source: string; child: string }[] = runs.flatMap((run) =>
      run.tasks.flatMap((task) =>
        task.threadId ? [{ source: run.sourceThreadId, child: task.threadId }] : [],
      ),
    );
    for (const row of this.db
      .prepare("SELECT parent_thread_id, child_thread_id FROM spawned_conversation_links")
      .all()) {
      relations.push({
        source: row.parent_thread_id as string,
        child: row.child_thread_id as string,
      });
    }
    if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='plan_execution_links'").get()) {
      for (const row of this.db
        .prepare("SELECT source_thread_id, execution_thread_id FROM plan_execution_links")
        .all())
        relations.push({
          source: row.source_thread_id as string,
          child: row.execution_thread_id as string,
        });
    }
    const groups = [...new Set(relations.map((value) => value.source))].flatMap((id) => {
      const source = this.host.thread(id);
      if (!source) return [];
      const children = [
        ...new Set(relations.filter((value) => value.source === id).map((value) => value.child)),
      ].flatMap((childId) => {
        const thread = this.host.thread(childId);
        return thread ? [thread] : [];
      });
      return children.length ? [{ source, children }] : [];
    });
    return { configs: this.configs(), runs, groups };
  }

  private validateMembers(config: MultiAgentsConfig) {
    for (const member of config.members) {
      if (member.recommendedAccounts || member.coreKind !== "acp") continue;
      const { antigravityAccountId, antigravityModelId, grokModelId, grokAccountId } = member.runtimeConfig;
      if (antigravityAccountId !== undefined || antigravityModelId !== undefined) {
        if (!isAntigravityAccountId(antigravityAccountId))
          throw new Error(`${member.name}: 请选择 Antigravity 账号。`);
        if (!antigravityModelId?.trim()) throw new Error(`${member.name}: 请选择 Antigravity 模型。`);
        if (grokModelId || grokAccountId)
          throw new Error(`${member.name}: 不能同时配置 Grok 和 Antigravity。`);
      } else if (!grokModelId?.trim()) {
        throw new Error(`${member.name}: 请选择 Grok 模型。`);
      }
    }
    this.host.validateMember(config);
  }

  saveConfig(raw: MultiAgentsConfig): MultiAgentsConfig {
    if (
      !raw ||
      typeof raw.id !== "string" ||
      !raw.id.trim() ||
      typeof raw.name !== "string" ||
      !raw.name.trim()
    )
      throw new Error("配置 ID 和名称不能为空。");
    if (!["sessions", "subagents"].includes(raw.mode)) throw new Error("无效的 Multi-Agents 执行方式。");
    if (!Number.isInteger(raw.maxConcurrency) || raw.maxConcurrency < 1 || raw.maxConcurrency > 16)
      throw new Error("并发数必须为 1–16。");
    if (!Array.isArray(raw.members) || !Array.isArray(raw.agentKeys)) throw new Error("成员配置无效。");
    if (raw.mode === "sessions" && (!raw.members.length || raw.members.length > 16))
      throw new Error("请选择 1–16 个成员。");
    if (
      raw.mode === "subagents" &&
      (!raw.agentKeys.length ||
        raw.agentKeys.some((key) => typeof key !== "string" || !key.trim()) ||
        new Set(raw.agentKeys).size !== raw.agentKeys.length)
    )
      throw new Error("请选择不同的原生 SubAgents。");
    const ids = new Set<string>();
    for (const member of raw.mode === "sessions" ? raw.members : []) {
      if (
        !member ||
        typeof member.id !== "string" ||
        !member.id ||
        ids.has(member.id) ||
        typeof member.name !== "string" ||
        !member.name.trim() ||
        typeof member.responsibility !== "string" ||
        !member.responsibility.trim()
      )
        throw new Error("成员 ID 需唯一，名称和职责不能为空。");
      ids.add(member.id);
      if (
        !["codex", "claude", "pi", "acp"].includes(member.coreKind) ||
        !isThreadRuntimeConfig(member.runtimeConfig)
      )
        throw new Error("成员 Harness 或运行配置无效。");
      const model = member.runtimeConfig.orchestrationSelection?.mainModel;
      if (!member.recommendedAccounts && member.coreKind !== "acp" && (!model?.providerId || !model.modelId))
        throw new Error(`请为 ${member.name} 选择模型。`);
      if (!member.recommendedAccounts && model?.providerId === "eco-coding-chatgpt" && !model.accountId)
        throw new Error(`请为 ${member.name} 指定账号。`);
      if (member.runtimeConfig.sessionMode !== "agent") throw new Error("成员必须使用 Agent 模式。");
      if (member.runtimeConfig.orchestrationSelection?.subagents.mode !== "none")
        throw new Error("执行成员不能再派发 SubAgents。");
    }
    const config = structuredClone({
      ...raw,
      id: raw.id.trim(),
      name: raw.name.trim(),
      members: raw.mode === "sessions" ? raw.members : [],
      agentKeys: raw.mode === "subagents" ? raw.agentKeys : [],
    });
    normalizeTeam(config);
    this.validateMembers(config);
    this.db
      .prepare(
        "INSERT INTO multi_agents_configs VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json",
      )
      .run(config.id, JSON.stringify(config));
    return config;
  }

  deleteConfig(id: string) {
    this.db.prepare("DELETE FROM multi_agents_configs WHERE id=?").run(id);
  }

  private save(run: MultiAgentsRun) {
    this.db
      .prepare(
        "INSERT INTO multi_agents_runs VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json",
      )
      .run(run.id, JSON.stringify(run));
    this.host.changed(run.sourceThreadId);
  }

  private update(run: MultiAgentsRun) {
    run.revision++;
    this.save(run);
  }

  forThread(id: string) {
    return this.runs().filter(
      (run) => run.sourceThreadId === id || run.tasks.some((task) => task.threadId === id),
    );
  }

  isMemberThread(id: string): boolean {
    if (!id) return false;
    return isMultiAgentsMemberThread(this.runs(), id);
  }

  async memberAttemptStarted(threadId: string, attemptId: string): Promise<void> {
    const initial = this.forThread(threadId).find(
      (run) =>
        trackingStatuses.has(run.status) &&
        run.tasks.some((task) => task.threadId === threadId),
    );
    if (!initial) return;
    await this.exclusive(initial.id, async () => {
      const run = this.runs().find((value) => value.id === initial.id);
      const task = run?.tasks.find((value) => value.threadId === threadId);
      if (!run || !task || !trackingStatuses.has(run.status) || task.runtimeAttemptId === attemptId) return;
      const isSubsequentAttempt =
        task.status !== "running" || task.runtimeAttemptId !== undefined;
      if (isSubsequentAttempt) {
        task.status = "running";
        task.attempt++;
        task.attemptStartedAt = Date.now();
      } else if (task.attemptStartedAt === undefined) {
        task.attemptStartedAt = task.dispatchedAt ?? Date.now();
      }
      delete task.agentStatusAttempt;
      delete task.notifiedTerminalKey;
      task.runtimeAttemptId = attemptId;
      delete task.error;
      const config = this.host.thread(threadId)?.runtimeConfig;
      const model = config && taskModel(config);
      if (model) task.model = model;
      this.update(run);
    });
  }

  async prepare(
    id: string,
    sourceThreadId: string,
    configId: string,
    plan: ThreadPendingPlan,
    workspacePath: string,
    additionalMessage = "",
  ) {
    return this.exclusive(`prepare:${sourceThreadId}`, () =>
      this.prepareRun(id, sourceThreadId, configId, plan, workspacePath, additionalMessage),
    );
  }

  private async prepareRun(
    id: string,
    sourceThreadId: string,
    configId: string,
    plan: ThreadPendingPlan | undefined,
    workspacePath: string,
    additionalMessage: string,
    request?: string,
  ) {
    const existing = this.runs().find((run) => run.id === id);
    if (existing) return existing;
    if (!plan && !request?.trim()) throw new Error("Multi-Agents 缺少用户任务或已批准计划。");
    const activeSameSource = this.runs().find(
      (run) => run.sourceThreadId === sourceThreadId && activeStatuses.has(run.status),
    );
    if (activeSameSource) {
      if (activeSameSource.status === "stopping") {
        throw new Error("当前主会话的 Multi-Agents 协作正在停止，请等待停止完成后再启动新的协作。");
      }
      // Allow switching or restarting collaboration cleanly if no member sessions are actively running.
      const hasBusyMember = activeSameSource.tasks.some(
        (task) => task.threadId && this.isThreadActive(task.threadId),
      );
      if (hasBusyMember) {
        throw new Error("当前主会话已有正在运行的 Multi-Agents 成员会话，请先等待结束或停止。");
      }
      activeSameSource.status = "completed";
      this.update(activeSameSource);
    }
    const config = this.configs().find((value) => value.id === configId);
    if (!config) throw new Error("Multi-Agents 配置已删除，请重新选择。");
    this.validateMembers(config);
    if (config.mode === "subagents") {
      const thread = this.host.thread(sourceThreadId);
      if (!["claude", "codex", "pi"].includes(thread?.coreKind ?? ""))
        throw new Error("当前主会话 Harness 不支持原生 SubAgents，请选择独立会话配置。");
      const keys = this.host.nativeAgentKeys(sourceThreadId);
      for (const key of config.agentKeys)
        if (!keys.includes(key))
          throw new Error(`原生 SubAgents「${key}」不在当前会话锁定的编排中。`);
    }
    const run: MultiAgentsRun = {
      id,
      sourceThreadId,
      config: structuredClone(config),
      ...(plan ? { plan: structuredClone(plan) } : { request: request! }),
      workspacePath,
      additionalMessage,
      status: "running",
      tasks: [],
      revision: 0,
      notifiedRevision: 0,
      createdAt: new Date().toISOString(),
    };
    this.save(run);
    return run;
  }

  private requestContext(run: MultiAgentsRun): string {
    return run.plan
      ? `<approved_plan version="${run.plan.version}" planId="${run.plan.referenceId}">\n${run.plan.plan}\n</approved_plan>`
      : `<user_request>\n${run.request}\n</user_request>`;
  }

  prompt(threadId: string): string {
    const run = this.runs().find(
      (value) =>
        value.sourceThreadId === threadId &&
        activeStatuses.has(value.status) &&
        value.status !== "stopping",
    );
    if (!run) return "";
    const members =
      run.config.mode === "sessions"
        ? run.config.members.map(({ id, name, responsibility, coreKind, runtimeConfig, recommendedAccounts }) => ({
            memberId: id,
            name,
            responsibility,
            harness: recommendedAccounts ? recommendedAccounts.providers.map(rule => rule.provider) : coreKind,
            model:
              runtimeConfig.antigravityModelId ??
              runtimeConfig.grokModelId ??
              runtimeConfig.orchestrationSelection?.mainModel,
            tools: runtimeConfig.resolvedOrchestrationSnapshot?.mainAgent.tools,
            skills: runtimeConfig.skillsEnabled,
            mcp: runtimeConfig.mcpServersEnabled,
            bashReviewMode: runtimeConfig.bashReviewMode,
          }))
        : run.config.agentKeys;
    return `\n<Multi-Agents runId="${run.id}">\n用户选择了团队配置「${run.config.name}」。由你自主决定如何拆分任务、哪些并行、哪些串联、以及如何沟通和验收。可用成员：${JSON.stringify(members)}\n并发上限 ${run.config.maxConcurrency}（同一 memberId 可以同时派生多个独立会话，只要当前运行中的成员会话总数不超过 ${run.config.maxConcurrency}）。补充要求：${run.additionalMessage}\n${this.requestContext(run)}\n${
      run.config.mode === "sessions"
        ? `使用 mori_context.spawn_conversation 派生成员会话（传入 memberId 指定上述成员名片，由宿主套用其 Harness、模型和账号；并发写代码时传 useWorktree: true 创建标准 Git 工作树，只读调研/评审可传 useWorktree: false 避免多余工作树）。成员之间以及你与成员之间均可通过 mori_context.send_conversation_message 自由沟通与实时纠偏（steer/queue/log_only）；需要成员互相配合时把对方的 conversationId 告知彼此。成员在独立工作树分支开发完成后应自行测试并 git commit，将分支名、commit 和摘要发给你，由你自行审查并用标准 Git（如 git merge / git cherry-pick）整合到当前分支。等待成员回复时直接结束本轮，不要轮询；若成员因账号额度耗尽、失败、阻塞或未回报即结束，宿主会自动向你发通知（遇到额度耗尽时可重新调用 spawn_conversation 派生新会话，自动选择模式会避开已耗尽账号）。协作状态与各任务状态由你主动维护：通过 multi_agents_status 查看实时会话与工作树分支；通过 multi_agents_update 更新任务状态（例如某成员失败后你重新派发了新会话，将旧失败任务标为 cancelled；验收后记录 result / integratedCommit）以及更新整体状态（全部合并验收完成后调用 multi_agents_update({ runId, status: "completed", review: "..." }) 结单，切勿用 multi_agents_stop 结束已完成的协作；multi_agents_stop 仅用于中途强行中止协作）。`
        : `使用当前 Harness 原生子代理工具，将任务拆给选中的 ${run.config.agentKeys.join(", ")}，最多 ${run.config.maxConcurrency} 个并行。由你自主决定并发与串联节奏，等待真实结果后统一检查代码和测试再交付给用户。`
    }\n</Multi-Agents>`;
  }

  private isThreadActive(threadId: string): boolean {
    if (this.host.busy(threadId)) return true;
    const thread = this.host.thread(threadId);
    if (!thread) return false;
    return (
      thread.status === "running" ||
      thread.status === "queued" ||
      this.host.latestAttempt(threadId)?.status === "running"
    );
  }

  private accountLoads(runs: readonly MultiAgentsRun[]): AccountLoads {
    const loads = { codex: new Map<string, number>(), antigravity: new Map<string, number>(), grok: new Map<string, number>() };
    const cutoff = Date.now() - ACCOUNT_BURST_MS;
    for (const active of runs) {
      if (active.config.mode !== "sessions" || !activeStatuses.has(active.status)) continue;
      for (const task of active.tasks) {
        if (!task.threadId || !task.dispatchedAt || task.dispatchedAt <= cutoff) continue;
        const thread = this.host.thread(task.threadId);
        if (task.status !== "running" && !(thread && this.isThreadActive(task.threadId))) continue;
        // A worktree can still be starting before its conversation is registered.
        const model = (thread?.runtimeConfig && taskModel(thread.runtimeConfig)) ?? task.model;
        if (!model?.accountId) continue;
        const provider = model.providerId === "openai" ? "codex" : model.providerId;
        if (provider !== "codex" && provider !== "antigravity" && provider !== "grok") continue;
        const counts = loads[provider];
        counts.set(model.accountId, (counts.get(model.accountId) ?? 0) + 1);
      }
    }
    return loads;
  }

  private formatMemberPrompt(
    run: MultiAgentsRun,
    member: MultiAgentsMember,
    rawPrompt: string,
    useWorktree: boolean,
  ): string {
    const worktreeHint = useWorktree
      ? "你运行在独立的标准 Git 工作树分支中：请直接在当前分支完成改动与验证，完成后执行 git commit，并通过 mori_context.send_conversation_message 将你的分支名、commit hash、改动摘要和测试结果发回发起会话。"
      : "你与发起会话共享工作区目录，请避免覆盖他人正在编辑的文件；完成后通过 mori_context.send_conversation_message 将结果发回发起会话。";
    const conciseReportHint =
      "汇报给发起会话时请保持精简结构化摘要（分支、commit、关键改动、验证结论与阻塞项，尽量控制在 300–500 字内；详细日志与长清单保留在当前会话中，主会话如需细节会调用 read_conversation 查看）。收到纯通知类消息时不要礼貌性重复汇报。";
    return [
      `你是协作团队「${run.config.name}」的成员 ${member.name}（memberId: ${member.id}），职责：${member.responsibility}。`,
      `发起本次协作的主会话 ID：${run.sourceThreadId}。你可以随时通过 mori_context.send_conversation_message 与主会话或同组其他协作会话自由沟通。`,
      worktreeHint,
      conciseReportHint,
      "",
      rawPrompt,
    ].join("\n");
  }

  /**
   * Resolve and reserve a member spawn for `spawn_conversation(memberId=...)`.
   * Same memberId can run concurrently in multiple sessions up to `run.config.maxConcurrency`.
   */
  async prepareMemberSpawn(
    callerThreadId: string,
    input: {
      memberId: string;
      prompt: string;
      title?: string;
      useWorktree?: boolean;
    },
  ): Promise<PreparedMemberSpawn> {
    const active = this.runs().find(
      (run) =>
        run.sourceThreadId === callerThreadId &&
        run.config.mode === "sessions" &&
        activeStatuses.has(run.status),
    );
    if (!active) {
      throw new Error(
        "当前会话没有已启动的独立会话 Multi-Agents 协作；请先调用 multi_agents_start，或省略 memberId 直接派生普通会话。",
      );
    }
    return this.exclusive(active.id, async () => {
      const runs = this.runs();
      const run = runs.find((value) => value.id === active.id);
      if (!run || !activeStatuses.has(run.status)) {
        throw new Error("本次 Multi-Agents 协作已结束。");
      }
      if (this.stopRequests.has(run.id) || run.status === "stopping") {
        throw new Error("协作正在停止，不能再派生新成员会话。");
      }
      if (run.status === "paused") {
        throw new Error("协作已暂停，请先恢复后再派生新成员会话。");
      }
      const member = run.config.members.find((value) => value.id === input.memberId);
      if (!member) {
        throw new Error(
          `成员「${input.memberId}」不在当前协作配置「${run.config.name}」中。可用成员：${run.config.members.map((item) => `${item.id}(${item.name})`).join("、")}`,
        );
      }

      // Refresh live status of existing spawned member sessions before checking concurrency.
      this.syncLiveTasks(run);
      const activeCount = run.tasks.filter(
        (task) => task.status === "running" || (task.threadId && this.isThreadActive(task.threadId)),
      ).length;
      if (activeCount >= run.config.maxConcurrency) {
        throw new Error(
          `当前活跃成员会话数已达并发上限（${activeCount}/${run.config.maxConcurrency}），请等待已有成员空闲或停止部分成员后再派生。`,
        );
      }

      const runtimeConfig = structuredClone(member.runtimeConfig);
      let coreKind = member.coreKind;
      if (member.recommendedAccounts) {
        const picked = await this.host.resolveRecommended(member.recommendedAccounts, this.accountLoads(runs));
        if (this.stopRequests.has(run.id)) throw new Error("协作正在停止，已取消本次成员派生。");
        coreKind = picked.provider === "codex" ? "codex" : "acp";
        if (picked.provider === "codex") {
          if (!runtimeConfig.orchestrationSelection) throw new Error("成员缺少 Codex 运行配置。");
          runtimeConfig.orchestrationSelection.mainModel = {
            providerId: "openai", modelId: picked.modelId, accountId: picked.accountId,
            ...(picked.reasoningEffort ? { thinkingEffort: picked.reasoningEffort } : {}),
          };
        } else if (picked.provider === "antigravity") {
          if (!isAntigravityAccountId(picked.accountId) || !picked.generation)
            throw new Error("推荐的 Antigravity 账号缺少有效登录信息。");
          runtimeConfig.antigravityAccountId = picked.accountId;
          runtimeConfig.antigravityLoginGeneration = picked.generation;
          runtimeConfig.antigravityModelId = picked.modelId;
          if (picked.thinkingLevel) runtimeConfig.antigravityThinkingLevel = picked.thinkingLevel;
        } else {
          runtimeConfig.grokAccountId = picked.accountId;
          runtimeConfig.grokModelId = picked.modelId;
        }
      }

      const index = run.tasks.length + 1;
      const taskId = `m${index}_${randomUUID().slice(0, 8)}`;
      const threadId = `thr_${randomUUID()}`;
      const rawTitle = input.title?.trim() || `${member.name} #${index}`;
      const effectiveTitle = rawTitle.startsWith(member.name)
        ? rawTitle
        : `${member.name} · ${rawTitle}`;
      const useWorktree = input.useWorktree ?? false;
      const effectivePrompt = this.formatMemberPrompt(run, member, input.prompt, useWorktree);

      const now = Date.now();
      const reservedModel = taskModel(runtimeConfig);
      const task: MultiAgentsTask = {
        id: taskId,
        memberId: member.id,
        title: rawTitle,
        instructions: input.prompt,
        scope: [],
        dependsOn: [],
        acceptance: "",
        status: "running",
        attempt: 1,
        dispatchedAt: now,
        attemptStartedAt: now,
        threadId,
        ...(reservedModel ? { model: reservedModel } : {}),
      };
      run.tasks.push(task);
      if (run.status !== "running") run.status = "running";
      this.update(run);

      return {
        runId: run.id,
        taskId,
        threadId,
        member,
        coreKind,
        runtimeConfig,
        title: effectiveTitle,
        prompt: effectivePrompt,
        useWorktree,
      };
    });
  }

  async rollbackMemberSpawn(runId: string, taskId: string, threadId: string, error?: unknown): Promise<void> {
    await this.exclusive(runId, async () => {
      const run = this.runs().find((value) => value.id === runId);
      if (!run) return;
      if (!this.host.thread(threadId)) {
        run.tasks = run.tasks.filter((task) => task.id !== taskId);
      } else {
        const task = run.tasks.find((item) => item.id === taskId);
        if (task) {
          task.status = "failed";
          task.error = error ? message(error) : "成员会话启动失败。";
        }
      }
      this.update(run);
    });
  }

  private formatRunStatus(run: MultiAgentsRun) {
    return {
      ...run,
      tasks: run.tasks.map((task) => {
        const thread = task.threadId ? this.host.thread(task.threadId) : undefined;
        const worktree = thread?.workLocation?.worktree;
        const active = task.threadId ? this.isThreadActive(task.threadId) : false;
        return {
          ...task,
          ...(task.threadId ? { conversationId: task.threadId } : {}),
          busyState: thread?.status === "awaiting_plan" ? "awaiting_user" : active ? "running" : "idle",
          ...(worktree?.worktreePath ? { worktreePath: worktree.worktreePath } : {}),
          ...((worktree?.checkoutBranch ?? worktree?.branchName)
            ? { branchName: worktree.checkoutBranch ?? worktree.branchName }
            : {}),
          ...(worktree?.targetBranch ? { targetBranch: worktree.targetBranch } : {}),
        };
      }),
    };
  }

  private async updateByAgent(threadId: string, args: Record<string, unknown>) {
    if (args.runId !== undefined && (typeof args.runId !== "string" || !args.runId.trim())) {
      throw new Error("runId 无效。");
    }
    const requestedRunId = typeof args.runId === "string" ? args.runId.trim() : undefined;
    const ownedRuns = this.runs().filter((value) => value.sourceThreadId === threadId);
    const target =
      requestedRunId !== undefined
        ? ownedRuns.find((value) => value.id === requestedRunId)
        : (ownedRuns.find((value) => activeStatuses.has(value.status)) ?? ownedRuns[0]);
    if (!target) throw new Error("当前主会话没有对应的 Multi-Agents 执行。");

    const hasStatus = args.status !== undefined;
    const hasReview = args.review !== undefined;
    const hasMessage = args.message !== undefined;
    const hasTasks = args.tasks !== undefined;
    if (!hasStatus && !hasReview && !hasMessage && !hasTasks) {
      throw new Error("multi_agents_update 至少需要提供 status、review、message 或 tasks 之一。");
    }

    if (
      hasStatus &&
      (typeof args.status !== "string" ||
        !agentWritableRunStatuses.has(args.status as MultiAgentsRun["status"]))
    ) {
      throw new Error(`无效的 Multi-Agents 运行状态：${String(args.status)}`);
    }
    if (hasReview && typeof args.review !== "string") throw new Error("review 必须为字符串。");
    if (hasMessage && typeof args.message !== "string") throw new Error("message 必须为字符串。");
    if (hasTasks && (!Array.isArray(args.tasks) || args.tasks.length === 0)) {
      throw new Error("tasks 必须为非空数组。");
    }

    const allowedTaskPatchKeys = new Set([
      "taskId",
      "conversationId",
      "status",
      "title",
      "result",
      "error",
      "resultCommit",
      "integratedCommit",
    ]);
    const taskPatches: Array<Record<string, unknown>> = [];
    if (Array.isArray(args.tasks)) {
      for (const rawItem of args.tasks) {
        if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
          throw new Error("tasks 中的每一项必须为对象。");
        }
        const item = rawItem as Record<string, unknown>;
        for (const key of Object.keys(item)) {
          if (!allowedTaskPatchKeys.has(key)) {
            throw new Error(`任务更新包含不允许的字段：${key}`);
          }
        }
        if (
          (item.taskId === undefined || typeof item.taskId !== "string" || !item.taskId.trim()) &&
          (item.conversationId === undefined ||
            typeof item.conversationId !== "string" ||
            !item.conversationId.trim())
        ) {
          throw new Error("每条任务更新必须提供 taskId 或 conversationId。");
        }
        if (
          item.status !== undefined &&
          (typeof item.status !== "string" ||
            !agentWritableTaskStatuses.has(item.status as MultiAgentsTaskStatus))
        ) {
          throw new Error(`无效的任务状态：${String(item.status)}`);
        }
        for (const key of ["title", "result", "error", "resultCommit", "integratedCommit"] as const) {
          if (item[key] !== undefined && typeof item[key] !== "string") {
            throw new Error(`任务字段 ${key} 必须为字符串。`);
          }
        }
        if (typeof item.title === "string" && !item.title.trim()) {
          throw new Error("任务 title 不能为空。");
        }
        taskPatches.push(item);
      }
    }

    let shouldStopActiveSessions = false;
    let shouldCancelQueuedNotifications = false;
    const updated = await this.exclusive(target.id, async () => {
      const run = this.runs().find((value) => value.id === target.id);
      if (!run) throw new Error("Multi-Agents 执行不存在。");
      if (run.status === "stopping" || this.stopRequests.has(run.id)) {
        throw new Error("协作正在停止，暂不可更新状态。");
      }

      for (const patch of taskPatches) {
        const byTaskId =
          typeof patch.taskId === "string" && patch.taskId.trim()
            ? run.tasks.find((task) => task.id === (patch.taskId as string).trim())
            : undefined;
        const byConvId =
          typeof patch.conversationId === "string" && patch.conversationId.trim()
            ? run.tasks.find((task) => task.threadId === (patch.conversationId as string).trim())
            : undefined;
        if (patch.taskId !== undefined && patch.conversationId !== undefined && byTaskId !== byConvId) {
          throw new Error("taskId 与 conversationId 指向了不同的任务。");
        }
        const task = byTaskId ?? byConvId;
        if (!task) {
          throw new Error(
            `未找到目标任务：${String(patch.taskId ?? patch.conversationId ?? "")}`,
          );
        }

        if (task.threadId) {
          const latestAttempt = this.host.latestAttempt(task.threadId);
          if (latestAttempt && task.runtimeAttemptId !== latestAttempt.attemptId) {
            task.runtimeAttemptId = latestAttempt.attemptId;
          }
        }
        if (patch.status !== undefined) {
          const nextStatus = patch.status as MultiAgentsTaskStatus;
          task.status = nextStatus;
          if (nextStatus === "running") {
            // Marking a task "running" must not lock out host lifecycle sync or
            // idle_unreported detection when the member thread later finishes or fails.
            delete task.agentStatusAttempt;
          } else {
            task.agentStatusAttempt = taskAttemptKey(task);
          }
          if (
            (nextStatus === "cancelled" || nextStatus === "succeeded" || nextStatus === "running") &&
            patch.error === undefined
          ) {
            delete task.error;
          }
        }
        if (typeof patch.title === "string") task.title = patch.title.trim();
        if (typeof patch.result === "string") {
          if (patch.result.trim()) task.result = patch.result;
          else delete task.result;
        }
        if (typeof patch.error === "string") {
          if (patch.error.trim()) task.error = patch.error;
          else delete task.error;
        }
        if (typeof patch.resultCommit === "string") {
          if (patch.resultCommit.trim()) task.resultCommit = patch.resultCommit.trim();
          else delete task.resultCommit;
        }
        if (typeof patch.integratedCommit === "string") {
          if (patch.integratedCommit.trim()) task.integratedCommit = patch.integratedCommit.trim();
          else delete task.integratedCommit;
        }
      }

      if (typeof args.review === "string") {
        if (args.review.trim()) run.review = args.review.trim();
        else delete run.review;
      }
      if (typeof args.message === "string") {
        if (args.message.trim()) run.message = args.message.trim();
        else delete run.message;
      }

      if (hasStatus) {
        const nextRunStatus = args.status as MultiAgentsRun["status"];
        if (nextRunStatus === "completed") {
          const activeMembers = run.tasks.filter(
            (task) =>
              task.status !== "cancelled" &&
              task.threadId &&
              this.isThreadActive(task.threadId),
          );
          if (activeMembers.length > 0) {
            throw new Error(
              `仍有运行中的成员会话（${activeMembers.map((task) => `${task.title}(${task.threadId})`).join("、")}），请等待结束或先停止后再标记为 completed。`,
            );
          }
          run.status = "completed";
          shouldCancelQueuedNotifications = true;
          if (!hasMessage) delete run.message;
        } else if (nextRunStatus === "cancelled") {
          const hasActiveMember = run.tasks.some(
            (task) => task.threadId && this.isThreadActive(task.threadId),
          );
          if (hasActiveMember && run.config.mode === "sessions") {
            shouldStopActiveSessions = true;
          } else {
            run.status = "cancelled";
            shouldCancelQueuedNotifications = true;
          }
        } else {
          run.status = nextRunStatus;
          if (!hasMessage && nextRunStatus === "running") delete run.message;
        }
      }

      this.update(run);
      return run;
    });

    if (shouldCancelQueuedNotifications) {
      try {
        this.host.cancelNotifications(updated.sourceThreadId, updated.id);
      } catch (error) {
        console.warn(`[multi-agents] failed to cancel stale notifications for ${updated.id}:`, error);
      }
    }
    if (shouldStopActiveSessions) {
      const stopped = await this.stopSessions(updated.id, false);
      return this.formatRunStatus(stopped);
    }
    return this.formatRunStatus(updated);
  }

  async tool(threadId: string, name: string, args: Record<string, unknown>) {
    if (name === "multi_agents_start") return this.startReferenced(threadId, args);
    if (name === "multi_agents_update") return this.updateByAgent(threadId, args);
    if (name === "multi_agents_stop") {
      if (typeof args.runId !== "string" || !args.runId.trim())
        throw new Error("需要本次协作的 runId。");
      const run = this.runs().find(
        (value) => value.id === args.runId && value.sourceThreadId === threadId,
      );
      if (!run) throw new Error("只能停止当前主会话发起的 Multi-Agents 执行。");
      if (run.config.mode !== "sessions")
        throw new Error("当前配置使用原生 SubAgents，请通过 Harness 的 SubAgents 控制停止。");
      const stopped = await this.stopSessions(run.id, false);
      return {
        runId: stopped.id,
        status: stopped.status,
        message: stopped.message,
        failures: stopped.stop?.failures ?? [],
        tasks: stopped.tasks.map(({ id, status, threadId: childId }) => ({
          id,
          status,
          ...(childId ? { conversationId: childId } : {}),
        })),
      };
    }
    if (name === "multi_agents_status") {
      if (args.runId !== undefined && (typeof args.runId !== "string" || !args.runId.trim()))
        throw new Error("runId 无效。");
      const run = this.forThread(threadId).find(
        (value) =>
          value.sourceThreadId === threadId &&
          (args.runId === undefined || value.id === args.runId),
      );
      if (!run) throw new Error("当前主会话没有对应的 Multi-Agents 执行。");
      return this.formatRunStatus(run);
    }
    throw new Error("未知 Multi-Agents 工具。");
  }

  async control(id: string, action: "pause" | "resume" | "stop") {
    if (action === "stop" && this.runs().find((run) => run.id === id)?.config.mode === "sessions")
      return this.stopSessions(id, true);
    return this.exclusive(id, () => this.executeControl(id, action));
  }

  private async stopSessions(id: string, includeSource: boolean): Promise<MultiAgentsRun> {
    const pending = this.stopRequests.get(id);
    if (pending) {
      pending.scope.includeSource ||= includeSource;
      return pending.result;
    }
    const scope = { includeSource };
    const result = this.exclusive(id, () => this.executeSessionStop(id, scope));
    this.stopRequests.set(id, { scope, result });
    try {
      return await result;
    } finally {
      if (this.stopRequests.get(id)?.result === result) this.stopRequests.delete(id);
    }
  }

  private async executeSessionStop(
    id: string,
    scope: { includeSource: boolean },
  ): Promise<MultiAgentsRun> {
    const run = this.runs().find((value) => value.id === id);
    if (!run) throw new Error("Multi-Agents 执行不存在。");
    if (!activeStatuses.has(run.status) || (run.stop?.includeSource && !scope.includeSource))
      return run;

    const stop: NonNullable<MultiAgentsRun["stop"]> = {
      includeSource: scope.includeSource,
      requestsIssued: false,
      failures: [],
    };
    run.stop = stop;
    run.status = "stopping";
    run.message = "正在停止协作，等待会话退出。";
    delete run.pendingNotification;
    for (const task of run.tasks) if (task.status === "queued") task.status = "cancelled";
    this.update(run);

    try {
      this.host.cancelNotifications(run.sourceThreadId, id);
    } catch (error) {
      stop.failures.push({
        threadId: run.sourceThreadId,
        message: `撤销协作通知失败：${message(error)}`,
      });
    }
    const cancel = async (threadId: string) => {
      try {
        await this.host.cancel(threadId);
      } catch (error) {
        stop.failures.push({ threadId, message: message(error) });
      }
    };
    const targets = [
      ...new Set(
        run.tasks.flatMap((task) =>
          task.threadId && (task.status === "running" || this.isThreadActive(task.threadId))
            ? [task.threadId]
            : [],
        ),
      ),
    ];
    if (stop.includeSource) targets.push(run.sourceThreadId);
    await Promise.all(targets.map(cancel));
    if (scope.includeSource && !stop.includeSource) {
      stop.includeSource = true;
      this.update(run);
      await cancel(run.sourceThreadId);
    }
    stop.requestsIssued = true;
    if (stop.failures.length)
      run.message = `部分停止操作失败，可以重试：${stop.failures
        .map(({ threadId, message: errMsg }) => `${threadId}: ${errMsg}`)
        .join("；")}`;
    this.reconcileStop(run);
    this.update(run);
    return run;
  }

  private reconcileStop(run: MultiAgentsRun): boolean {
    const stop = run.stop;
    if (!stop?.requestsIssued) return false;
    let changed = false;
    for (const task of run.tasks) {
      if (task.status !== "running") continue;
      if (
        task.threadId &&
        (this.isThreadActive(task.threadId) ||
          stop.failures.some(({ threadId }) => threadId === task.threadId))
      )
        continue;
      task.status = "cancelled";
      changed = true;
    }
    if (
      stop.failures.length ||
      run.tasks.some((task) => task.status === "running") ||
      (stop.includeSource && this.isThreadActive(run.sourceThreadId))
    )
      return changed;
    run.status = "cancelled";
    delete run.stop;
    delete run.message;
    return true;
  }

  private async executeControl(id: string, action: "pause" | "resume" | "stop") {
    const run = this.runs().find((value) => value.id === id);
    if (!run || !activeStatuses.has(run.status)) throw new Error("执行已结束。");
    if (action === "stop") {
      run.status = "cancelled";
      this.update(run);
      const ids = [
        ...run.tasks
          .filter((task) => task.status === "running" && task.threadId)
          .map((task) => task.threadId!),
        run.sourceThreadId,
      ];
      const outcomes = await Promise.allSettled(ids.map((threadId) => this.host.cancel(threadId)));
      const failed = new Set(
        outcomes.flatMap((outcome, index) => (outcome.status === "rejected" ? [ids[index]!] : [])),
      );
      const latest = this.runs().find((value) => value.id === id)!;
      for (const task of latest.tasks)
        if (["running", "queued"].includes(task.status) && !failed.has(task.threadId ?? ""))
          task.status = "cancelled";
      if (failed.size) {
        latest.status = "interrupted";
        latest.message = `部分会话停止失败，请检查后重试：${outcomes
          .flatMap((outcome, index) =>
            outcome.status === "rejected" ? [`${ids[index]}: ${message(outcome.reason)}`] : [],
          )
          .join("；")}`;
      }
      this.update(latest);
      return latest;
    }
    if (run.status === "stopping" || this.stopRequests.has(id)) throw new Error("协作正在停止。");
    if (action === "pause") {
      run.status = "paused";
      this.update(run);
      return run;
    }
    if (action !== "resume") throw new Error("未知调度操作。");
    if (this.host.thread(run.sourceThreadId)?.status === "awaiting_plan")
      throw new Error("计划审批尚未完成，请停止这次执行，再从计划卡片重新批准。");
    run.status = "running";
    delete run.message;
    this.update(run);
    return run;
  }

  private syncLiveTasks(run: MultiAgentsRun): boolean {
    let changed = false;
    for (const task of run.tasks) {
      if (this.stopRequests.has(run.id)) return changed;
      if (!task.threadId || task.status === "cancelled") continue;
      const thread = this.host.thread(task.threadId);
      if (!thread) continue;
      const attempt = this.host.latestAttempt(task.threadId);
      if (attempt && task.runtimeAttemptId !== attempt.attemptId) {
        task.runtimeAttemptId = attempt.attemptId;
        changed = true;
      }
      if (isAgentManagedTaskStatus(task) && task.status !== "running") continue;
      if (thread.status === "awaiting_plan") {
        const error = thread.message || "成员等待用户处理计划或审批，请打开成员会话。";
        if (task.error !== error || task.status !== "running") {
          task.status = "running";
          task.error = error;
          changed = true;
        }
        continue;
      }
      const active = this.isThreadActive(task.threadId);
      if (active) {
        if (task.status !== "running" || task.error) {
          task.status = "running";
          delete task.error;
          changed = true;
        }
        continue;
      }
      if (thread.status === "failed" || thread.status === "blocked") {
        const nextError = thread.message || "成员会话执行失败或已阻塞。";
        if (
          task.status !== "failed" ||
          task.error !== nextError ||
          task.agentStatusAttempt !== undefined
        ) {
          task.status = "failed";
          task.error = nextError;
          delete task.agentStatusAttempt;
          changed = true;
        }
      } else if (task.status === "running") {
        task.status = "succeeded";
        delete task.error;
        delete task.agentStatusAttempt;
        changed = true;
      }
    }
    return changed;
  }

  private collectPendingLifecycleNotifications(run: MultiAgentsRun): Array<{
    taskId: string;
    memberThreadId: string;
    attemptKey: string;
    terminalKey: string;
    failKey: string;
    payload: {
      runId: string;
      sourceThreadId: string;
      memberThreadId: string;
      clientCommandId: string;
      content: string;
      meta: Record<string, unknown>;
    };
  }> {
    if (run.status !== "running" || !this.host.notifySourceThread) return [];
    const sourceThread = this.host.thread(run.sourceThreadId);
    if (!sourceThread || sourceThread.status === "awaiting_plan") return [];

    const pending: Array<{
      taskId: string;
      memberThreadId: string;
      attemptKey: string;
      terminalKey: string;
      failKey: string;
      payload: {
        runId: string;
        sourceThreadId: string;
        memberThreadId: string;
        clientCommandId: string;
        content: string;
        meta: Record<string, unknown>;
      };
    }> = [];
    for (const task of run.tasks) {
      if (this.stopRequests.has(run.id)) return pending;
      if (!task.threadId || task.status === "cancelled") continue;
      if (isAgentManagedTaskStatus(task) && task.status !== "running") continue;
      const thread = this.host.thread(task.threadId);
      if (!thread) continue;

      let outcome: "failed" | "blocked" | "awaiting_plan" | "idle_unreported" | undefined;
      if (thread.status === "awaiting_plan") {
        outcome = "awaiting_plan";
      } else if (!this.isThreadActive(task.threadId)) {
        if (thread.status === "failed" || thread.status === "blocked") {
          outcome = thread.status;
        } else if (
          (task.status === "succeeded" || task.status === "running") &&
          this.host.hasMemberReported
        ) {
          const dispatchedAt = task.dispatchedAt ?? 0;
          const latestSourceWakeupAt = this.host.latestSourceWakeupAt?.(
            task.threadId,
            run.sourceThreadId,
          );
          const reportSinceMs =
            latestSourceWakeupAt !== undefined && latestSourceWakeupAt > dispatchedAt
              ? latestSourceWakeupAt
              : this.host.latestSourceWakeupAt
                ? Math.max(0, dispatchedAt - 1000)
                : Math.max(0, (task.attemptStartedAt ?? dispatchedAt) - 1000);
          if (!this.host.hasMemberReported(task.threadId, run.sourceThreadId, reportSinceMs)) {
            outcome = "idle_unreported";
          }
        }
      }
      if (!outcome) continue;

      const attemptKey = taskAttemptKey(task);
      const terminalKey = `${attemptKey}:${outcome}`;
      if (task.notifiedTerminalKey === terminalKey) continue;

      const member = run.config.members.find((item) => item.id === task.memberId);
      const memberName = member?.name ?? task.memberId;
      const branchName =
        thread.workLocation?.worktree?.checkoutBranch ??
        thread.workLocation?.worktree?.branchName;
      const branchSuffix = branchName ? `，分支 ${branchName}` : "";
      const errorText = (task.error || thread.message || "").trim();
      const quotaExhausted =
        (outcome === "failed" || outcome === "blocked") && isQuotaExhaustedMessage(errorText);

      let content: string;
      if (outcome === "failed" || outcome === "blocked") {
        const reason = errorText || "成员会话执行失败或已阻塞。";
        content = quotaExhausted
          ? [
              `【Multi-Agents 成员异常通知】成员「${memberName}」任务「${task.title}」（会话 ${task.threadId}${branchSuffix}）因账号额度耗尽而失败，未能自行回报：`,
              `错误详情：${reason}`,
              `原会话绑定的账号当前已无可用额度，请勿向原会话继续发送消息；可先检查该会话/分支已有改动，再直接调用 mori_context.spawn_conversation（传入 memberId: "${task.memberId}"）派生新成员会话接管（自动选择模式会避开已耗尽账号），并用 multi_agents_update 将该失败任务（taskId: "${task.id}"）标为 cancelled 以保持进度准确。`,
            ].join("\n")
          : [
              `【Multi-Agents 成员异常通知】成员「${memberName}」任务「${task.title}」（会话 ${task.threadId}${branchSuffix}）执行${outcome === "blocked" ? "阻塞" : "失败"}，未能自行回报：`,
              `错误详情：${reason}`,
              `请调用 mori_context.read_conversation 查看该成员会话现场，决定通过 send_conversation_message 纠偏重试，或重新调用 spawn_conversation 派生新会话接管（若改派新会话，可用 multi_agents_update 将旧任务标为 cancelled）。`,
            ].join("\n");
      } else if (outcome === "awaiting_plan") {
        content = [
          `【Multi-Agents 成员状态通知】成员「${memberName}」任务「${task.title}」（会话 ${task.threadId}${branchSuffix}）正在等待用户处理计划或审批。`,
          ...(errorText ? [`说明：${errorText}`] : []),
        ].join("\n");
      } else {
        content = [
          `【Multi-Agents 成员结束提醒】成员「${memberName}」任务「${task.title}」（会话 ${task.threadId}${branchSuffix}）已结束本轮执行（当前空闲），但未向主会话发送回报消息。`,
          `请调用 mori_context.read_conversation 查看其输出与改动，并按需通过 send_conversation_message 跟进或重新派发。`,
        ].join("\n");
      }

      pending.push({
        taskId: task.id,
        memberThreadId: task.threadId,
        attemptKey,
        terminalKey,
        failKey: `${run.id}:${task.id}:${terminalKey}`,
        payload: {
          runId: run.id,
          sourceThreadId: run.sourceThreadId,
          memberThreadId: task.threadId,
          clientCommandId: `${run.id}:results:${task.id}:${terminalKey}`,
          content,
          meta: {
            kind: "multi_agents.member_lifecycle",
            runId: run.id,
            taskId: task.id,
            memberId: task.memberId,
            memberConversationId: task.threadId,
            outcome,
            ...(quotaExhausted ? { quotaExhausted: true } : {}),
          },
        },
      });
    }
    return pending;
  }

  private async dispatchPendingLifecycleNotifications(
    runId: string,
    pending: ReturnType<MultiAgentsService["collectPendingLifecycleNotifications"]>,
  ): Promise<void> {
    if (pending.length === 0 || !this.host.notifySourceThread) return;
    const notifySourceThread = this.host.notifySourceThread;
    const settled = await Promise.all(
      pending.map(async (item) => {
        try {
          const delivery = await notifySourceThread(item.payload);
          return { item, ok: notifiedTerminalStatuses.has(delivery.status), delivery };
        } catch (error) {
          return { item, ok: false, error };
        }
      }),
    );

    await this.exclusive(runId, async () => {
      const run = this.runs().find((value) => value.id === runId);
      if (!run) return;
      let changed = false;
      for (const result of settled) {
        const { item } = result;
        const task = run.tasks.find((value) => value.id === item.taskId);
        if (result.ok) {
          this.notifyFailures.delete(item.failKey);
          if (task && taskAttemptKey(task) === item.attemptKey && task.notifiedTerminalKey !== item.terminalKey) {
            task.notifiedTerminalKey = item.terminalKey;
            changed = true;
          }
          continue;
        }
        const attempts = (this.notifyFailures.get(item.failKey) ?? 0) + 1;
        this.notifyFailures.set(item.failKey, attempts);
        if (result.error !== undefined) {
          console.error(
            `[multi-agents] error notifying source thread ${item.payload.sourceThreadId} for ${item.memberThreadId}:`,
            result.error,
          );
        } else {
          console.warn(
            `[multi-agents] failed to notify source thread ${item.payload.sourceThreadId} for ${item.memberThreadId} (${result.delivery?.status ?? "unknown"}): ${result.delivery?.reason ?? "unknown"}`,
          );
        }
        if (attempts >= MAX_NOTIFICATION_ATTEMPTS) {
          this.notifyFailures.delete(item.failKey);
          if (task && taskAttemptKey(task) === item.attemptKey && task.notifiedTerminalKey !== item.terminalKey) {
            task.notifiedTerminalKey = item.terminalKey;
            changed = true;
          }
        }
      }
      if (changed) this.update(run);
    });
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const initial of this.runs()) {
        if (initial.status === "stopping") {
          await this.exclusive(initial.id, async () => {
            const run = this.runs().find((value) => value.id === initial.id);
            if (run?.status === "stopping" && this.reconcileStop(run)) this.update(run);
          });
          continue;
        }
        if (!trackingStatuses.has(initial.status) || initial.config.mode !== "sessions") continue;
        const pendingNotifications = await this.exclusive(initial.id, async () => {
          const run = this.runs().find((value) => value.id === initial.id);
          if (!run || !trackingStatuses.has(run.status) || this.stopRequests.has(run.id)) return [];
          if (!this.host.thread(run.sourceThreadId)) {
            run.status = "cancelled";
            run.message = "来源主会话已删除，协作已结束。";
            this.update(run);
            return [];
          }
          const synced = this.syncLiveTasks(run);
          if (synced) this.update(run);
          return this.collectPendingLifecycleNotifications(run);
        });
        if (pendingNotifications.length > 0) {
          await this.dispatchPendingLifecycleNotifications(initial.id, pendingNotifications);
        }
      }
    } finally {
      this.ticking = false;
    }
  }
}
