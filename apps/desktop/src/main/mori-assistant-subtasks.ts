import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { canDeleteSubtask, type SubtaskAction, type SubtaskView, type WorkerResource } from "../shared/assistant-subtask";
import type { MoriAssistantSettings, MoriAssistantRequester, MoriAssistantImMessageMeta, MoriAssistantMessageSource } from "../shared/mori-assistant";
import type { MoriScheduledFeishuTarget } from "../shared/mori-scheduled-action";
import { appendDeliveryInstructions, deliveryHint } from "./message-delivery";
import type { AssistantSession } from "./mori-assistant-session";
import { steerDeliveryUnknown } from "./mori-assistant-session";

/** Preflight failed before any outbound attempt. Transport errors remain unknown. */
export class SubtaskReportBlocked extends Error {}

export interface SubtaskTopicWork {
  auth: import("../shared/mori-topic").TopicAuthority;
  topicId: string;
  itemId: string;
  specRevision: number;
  subscriptionId: string;
  sourceKey: string;
}
export interface SubtaskOrigin {
  topicWork?: SubtaskTopicWork;
  requester?: MoriAssistantRequester;
  source?: MoriAssistantMessageSource;
  commandId?: string;
  imMeta?: MoriAssistantImMessageMeta;
  wechatAuthorized?: boolean;
  knowledgeRefs?: string[];
  notification?: { channel: "desktop" | "wechat" | "feishu"; messageId?: string; feishu?: MoriScheduledFeishuTarget };
  threadId: string;
  feishu?: MoriScheduledFeishuTarget;
}
export type WorkerBinding = Pick<
  MoriAssistantSettings,
  "agent" | "modelSource" | "model" | "providerId" | "reasoningEffort"
> & {
  accountId?: string;
  generation?: string;
  agyThinkingLevel?: string;
  profile?: string;
  recommended?: boolean;
  // Persist the dispatch-time ceiling. Old tasks and automatic rework keep their limited tools.
  assistantTools?: string[];
  resources?: WorkerResource[];
  mcpIds?: string[];
};
export interface WorkerTask extends SubtaskView {
  origin: SubtaskOrigin;
  key: string;
  prompt: string;
  binding: WorkerBinding;
  nativeId?: string;
  recovery?: { commandId: string; instruction: string };
  batch?: string;
  revision?: number;
  summaryFor?: string[];
  previous?: string;
  order: number;
  pendingSpecRevisions?: Record<string, number>;
  quotaAttempts?: Array<{nativeId?:string;accountId?:string;state:"quota_exhausted"}>;
  stopCommandId?:string;
  stopReceipt?:{nativeId:string;turnId:string;status:"completed"|"failed"|"interrupted"|"cancelled"};
}

type Task = WorkerTask;
export interface WorkerEvents {
  signal: AbortSignal;
  noteTool():void;
  file(path: string): void;
  captured(id: string): void;
  ready(turnId?:string): void;
  terminal(receipt:NonNullable<WorkerTask["stopReceipt"]>):void;
  activity(message: string): void;
  text(id: string, text: string, final: boolean): void;
  interrupted(id: string): void;
  consumed(id: string): void;
  ask(question: string, signal?: AbortSignal, approvalDetail?: string): Promise<string>;
}

interface Host {
  dir: string;
  settings(): MoriAssistantSettings;
  canRun?(task:Readonly<Task>):boolean;
  create(task: Readonly<Task>, events: WorkerEvents): Promise<AssistantSession>;
  retryBinding?(task:Readonly<Task>,excluded:ReadonlySet<string>):Promise<WorkerBinding|undefined>;
  isQuotaError?(error:string):boolean;
  busy(): boolean;
  release?(key: string): void;
  review?(
    tasks: ReadonlyArray<Readonly<Task>>,
    signal: AbortSignal,
  ): Promise<{ decision: "accept" | "rework"; text: string; taskId?: string }>;
  track(task: Readonly<Task>): void;
  question(task: Readonly<Task>): Promise<void>;
  report(task: Readonly<Task>): Promise<void>;
  changed(): void;
  error(error: unknown): void;
}
interface Active {
  abort: AbortController;
  session?: AssistantSession;
  chain: Promise<void>;
  answer?: { resolve(text: string): void; reject(error: Error): void };
  done?: Promise<void>;
  turnId?:string;
  terminal?:WorkerTask["stopReceipt"];
  onTerminal?:()=>void;
}
function reason(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
function inScope(task: Task, origin: SubtaskOrigin) {
  if (task.origin.topicWork || origin.topicWork) {
    const a=task.origin.topicWork,b=origin.topicWork;
    return !!a&&!!b&&a.auth.scopeId===b.auth.scopeId&&a.auth.principalId===b.auth.principalId&&
      a.auth.authorityVersion===b.auth.authorityVersion&&a.auth.contextFingerprint===b.auth.contextFingerprint&&a.topicId===b.topicId;
  }
  return (
    task.threadId === origin.threadId &&
    task.origin.feishu?.channelId === origin.feishu?.channelId &&
    task.origin.feishu?.chatId === origin.feishu?.chatId &&
    task.origin.feishu?.mentionPlatformUserId === origin.feishu?.mentionPlatformUserId
  );
}
function view(task: Task, desktop = false): SubtaskView {
  const {
    origin,
    key,
    prompt,
    binding,
    nativeId,
    previous,
    order,
    recovery,
    batch,
    revision,
    summaryFor,
    approvalDetail,
    pendingSpecRevisions,
    quotaAttempts,
    stopCommandId,
    stopReceipt,
    files,
    ...publicFields
  } = task;
  return structuredClone({
    ...publicFields,
    ...(desktop && approvalDetail !== undefined ? { approvalDetail } : {}),
    ...(files ? { files: desktop ? files : files.map((file) => path.basename(file)) } : {}),
    ...(nativeId && task.status === "interrupted" ? { canRecover: true } : {}),
  });
}
const unfinished = new Set(["starting", "running", "stopping", "question"]);

/** One registry per assistant. No worker shares the foreground run, turn lock or reply callbacks. */
export class AssistantSubtasks {
  private tasks = new Map<string, Task>();
  private active = new Map<string, Active>();
  private closed = false;
  private sequence = 0;
  private reviewAbort = new AbortController();
  private reporting: Promise<void> | undefined;

  constructor(private host: Host) {}

  private save(task: Task) {
    if (task.status !== "waiting" && !unfinished.has(task.status)) task.finishedAt ??= Date.now();
    const dir = this.host.dir;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, task.taskId + ".json");
    const tmp = file + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify(task), { mode: 0o600, flag: "wx" });
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, { force: true });
    }
    this.tasks.set(task.taskId, task);
    this.track(task);
    this.host.changed();
  }

  private track(task: Task) {
    try {
      this.host.track(task);
    } catch (error) {
      this.host.error(error);
    }
  }

  load() {
    if (!existsSync(this.host.dir)) return;
    for (const file of readdirSync(this.host.dir).sort()) {
      if (!/^S-[0-9a-f]{12}\.json$/.test(file)) continue;
      const task = JSON.parse(readFileSync(path.join(this.host.dir, file), "utf8")) as Task;
      if (
        task.taskId + ".json" !== file ||
        task.threadId !== task.origin.threadId ||
        !Array.isArray(task.inputs)
      )
        throw new Error("分身记录损坏，原文件已保留。");
      this.sequence = Math.max(this.sequence, task.order);
      if(this.host.canRun&&!this.host.canRun(task)){
        if(task.status==="waiting"||unfinished.has(task.status)){
          task.status="interrupted";
          task.progress="旧执行归属或授权待核对，未自动启动。";
        }
        if(task.report==="pending"||task.report==="sending"){
          task.report="failed";
          task.reportError="原消息权限待确认，未自动回投。";
        }
        this.save(task);
        continue;
      }
      if (unfinished.has(task.status)) {
        task.status = "interrupted";
        task.progress = "应用退出时任务尚未结束，请核对已执行的操作后再继续。";
        delete task.question;
        delete task.questionId;
        delete task.approvalDetail;
        for (const input of task.inputs) if (input.status === "submitted") input.status = "unknown";
        this.save(task);
      } else if (task.review === "reviewing") {
        task.review = "pending";
        this.save(task);
      } else if (task.report === "sending") {
        task.report = "unknown";
        this.save(task);
      } else this.tasks.set(task.taskId, task);
    }
    this.tasks = new Map([...this.tasks].sort(([, a], [, b]) => a.order - b.order));
    for (const task of this.tasks.values()) this.track(task);
  }

  async invalidate(agent: "antigravity" | "grok", accountId: string) {
    const changes = [];
    for (const task of this.tasks.values()) {
      if (task.agent !== agent || task.binding.accountId !== accountId) continue;
      if (task.status === "waiting") {
        task.status = "interrupted";
        task.progress = "账号已变更，任务未启动。";
        this.save(task);
      } else if (unfinished.has(task.status)) {
        changes.push(
          this.control({ taskId: task.taskId, runId: task.runId, commandId: randomUUID(), action: "cancel" }),
        );
      }
    }
    await Promise.all(changes);
  }

  invalidateReview() {
    this.reviewAbort.abort(new Error("验收账号已变更，请重新验收。"));
    this.reviewAbort = new AbortController();
  }

  get hasRunning() {
    return this.active.size > 0 || [...this.tasks.values()].some((t) => t.review === "reviewing");
  }

  get hasPending() {
    return [...this.tasks.values()].some(
      (task) =>
        task.status === "question" ||
        task.status === "waiting" ||
        task.review === "failed" ||
        task.review === "pending",
    );
  }

  /** Historical profile preferences are not model references. Only the actual bound work can need it. */
  hasActiveModelBinding(providerId: string, candidateId: string, modelId?: string): boolean {
    return [...this.tasks.values()].some(task =>
      (!["completed","cancelled","failed"].includes(task.status) || task.review==="pending") &&
      task.binding.modelSource==="custom" && task.binding.providerId===providerId &&
      (task.binding.model===candidateId || (!!modelId && task.binding.model===modelId)));
  }

  forThread(threadId?: string) {
    const result: SubtaskView[] = [];
    let waiting = 0;
    for (const task of this.tasks.values()) {
      if (task.status === "waiting") waiting++;
      if (task.threadId !== threadId) continue;
      const item = view(task, true);
      if (this.active.has(task.taskId)) delete item.canRecover;
      if (item.status === "waiting")
        item.progress = this.host.settings().subtasksEnabled
          ? "等待执行，第 " + waiting + " 位"
          : "已暂停派发";
      result.push(item);
    }
    return result;
  }

  async controlFromDesktop(input: SubtaskAction, threadId?: string) {
    if (!threadId || this.tasks.get(input.taskId)?.threadId !== threadId)
      throw new Error("当前会话无此分身。");
    return this.control(input);
  }

  summaries(origin: SubtaskOrigin) {
    return [...this.tasks.values()]
      .filter((task) => inScope(task, origin))
      .map(({ taskId, runId, title, status, agent }) => ({ taskId, runId, title, status, agent }));
  }

  list(origin?: SubtaskOrigin) {
    return [...this.tasks.values()].filter((task) => !origin || inScope(task, origin)).map((t) => view(t));
  }

  start(
    origin: SubtaskOrigin,
    key: string,
    title: string,
    prompt: string,
    binding: WorkerBinding,
    previous?: string,
    workItemId?: string,
    batch?: string,
    revision?: number,
  ) {
    const duplicate = [...this.tasks.values()].find((task) => task.key === key && inScope(task, origin));
    if (duplicate) return view(duplicate);
    const settings = this.host.settings();
    if (this.closed || !settings.enabled || !settings.subtasksEnabled) throw new Error("后台分身未启用。");
    if (!title.trim() || !prompt.trim() || prompt.length > 60000 || title.length > 160)
      throw new Error("分身需要 1–160 字标题和不超过 60000 字的任务说明。");
    const task: Task = {
      order: ++this.sequence,
      createdAt: Date.now(),
      ...(workItemId ? { workItemId } : {}),
      taskId: "S-" + randomUUID().replaceAll("-", "").slice(0, 12),
      runId: randomUUID(),
      threadId: origin.threadId,
      title,
      origin,
      key,
      prompt,
      binding,
      agent: binding.agent,
      model: binding.model,
      ...(binding.profile ? { profile: binding.profile } : {}),
      ...(batch ? { batch } : {}),
      ...(revision ? { revision } : {}),
      status: "waiting",
      progress: "等待执行名额",
      inputs: [],
      ...(previous ? { previous } : {}),
    };
    this.save(task);
    this.pump();
    return view(task);
  }

  private reviewGroup(task: Task) {
    if (!this.host.review || task.review !== "pending" || this.active.has(task.taskId)) return [];
    if (!task.batch) return [task];
    const group = [...this.tasks.values()].filter((t) => t.batch === task.batch && inScope(t, task.origin));
    if (group.some((t) => unfinished.has(t.status) || t.status === "waiting" || this.active.has(t.taskId)))
      return [];
    return group.filter((t) => t.review === "pending");
  }

  private hasReports() {
    return [...this.tasks.values()].some((t) => t.report === "pending" || this.reviewGroup(t).length > 0);
  }

  private async evaluate(group: Task[]) {
    const lead = group[0]!;
    for (const item of group) {
      item.review = "reviewing";
      item.progress = "本体验收中";
      this.save(item);
    }
    try {
      const incomplete = lead.batch
        ? [...this.tasks.values()].filter(
            (t) => t.batch === lead.batch && inScope(t, lead.origin) && t.status !== "completed",
          )
        : [];
      const notice = incomplete.length
        ? "仅汇报已完成的部分。以下同组任务未完成：" +
          incomplete.map((t) => t.taskId + " " + t.title).join("、") +
          "。\n\n"
        : "";
      const signal = this.reviewAbort.signal;
      const verdict = await this.host.review!(group, signal);
      signal.throwIfAborted();
      if (this.closed) throw new Error("应用退出，等待重新验收。");
      if (verdict.decision === "rework") {
        const target = group.find((t) => t.taskId === verdict.taskId);
        if (!target) throw new Error("验收返回的返工编号不属于本组。");
        if (target.revision) throw new Error("返工后仍未通过验收，请人工核对。" + verdict.text);
        const prompt = [
          target.prompt,
          ...target.inputs
            .filter((i) => i.status === "consumed" || i.status === "accepted")
            .map((i) => i.text),
          "以下是前次结果，仅供参考。",
          target.result,
          "本体验收意见，仅补充缺漏，不得重复对外操作。",
          verdict.text,
        ].join("\n");
        // Rework cannot repeat desktop, MCP or file writes without a new user request.
        const { assistantTools: _tools, ...reworkBinding } = target.binding;
        const next = this.start(
          target.origin,
          "revise:" + target.runId,
          target.title,
          prompt,
          { ...reworkBinding, resources: target.binding.resources?.filter((r) => r === "browser") ?? [] },
          target.taskId,
          target.workItemId,
          target.batch,
          1,
        );
        for (const item of group) {
          item.review = item === target ? "rework" : "pending";
          item.progress = item === target ? "已返工 · " + next.taskId : "等待同组返工";
          if (item === target) item.reviewText = verdict.text;
          this.save(item);
        }
        return;
      }
      lead.summaryFor = group.map((t) => t.taskId);
      for (const item of group) {
        item.review = "accepted";
        item.reviewText = notice + verdict.text;
        item.progress = "已验收";
        if (item === lead) item.report = "pending";
        else item.progress = "已验收 · 合并至 " + lead.taskId;
        this.save(item);
      }
    } catch (error) {
      for (const item of group) {
        item.review = this.closed ? "pending" : "failed";
        item.progress = this.closed ? "等待重新验收" : "验收未通过";
        item.reviewText = reason(error);
        this.save(item);
      }
    }
  }

  pump() {
    if (this.closed) return;
    const settings = this.host.settings();
    if (!settings.enabled) return;
    for (const task of this.tasks.values()) {
      if (this.active.size >= settings.subtaskLimit || !settings.subtasksEnabled) break;
      if (task.status !== "waiting") continue;
      if(this.host.canRun&&!this.host.canRun(task)){
        task.status="interrupted";task.progress="原授权需核对，未执行。";this.save(task);continue;
      }
      task.startedAt = Date.now();
      task.status = "starting";
      task.progress = "正在连接";
      this.save(task);
      const active: Active = { abort: new AbortController(), chain: Promise.resolve() };
      this.active.set(task.taskId, active);
      active.done = this.run(task, active)
        .catch((error) => this.host.error(error))
        .finally(() => {
          this.active.delete(task.taskId);
          this.host.changed();
          this.pump();
        });
    }
    if (!this.host.busy() && !this.reporting && this.hasReports()) {
      this.reporting = Promise.resolve()
        .then(() => this.flush())
        .catch((error) => this.host.error(error))
        .finally(() => {
          this.reporting = undefined;
          if (this.hasReports()) this.pump();
        });
    }
  }

  private async flush() {
    for (const task of this.tasks.values()) {
      if (this.closed || this.host.busy() || !this.host.settings().enabled) break;
      const group = this.reviewGroup(task);
      if (group.length) await this.evaluate(group);
      if (this.closed || this.host.busy() || !this.host.settings().enabled) break;
      if (task.report !== "pending") continue;
      if(this.host.canRun&&!this.host.canRun(task)){task.report="failed";task.reportError="原授权需核对，未回投。";this.save(task);continue;}
      task.report = "sending";
      this.save(task);
      try {
        await this.host.report(task);
        task.report = "sent";
      } catch (error) {
        task.report = error instanceof SubtaskReportBlocked ? "failed" : "unknown";
        task.reportError = reason(error);
      }
      this.save(task);
    }
  }

  private async run(task: Task, active: Active) {
    let sending = false;
    let toolInvocations=0;
    const excludedAccounts=new Set<string>();
    const finals = new Map<string, string>();
    const alive = () =>
      !this.closed &&
      this.active.get(task.taskId) === active &&
      ["starting", "running", "question"].includes(task.status);
    const events: WorkerEvents = {
      signal: active.abort.signal,
      noteTool:()=>{toolInvocations++;},
      file: (file) => {
        if (alive()) {
          (task.files ??= []).push(file);
          this.save(task);
        }
      },
      captured: (id) => {
        if (alive()) {
          if (task.recovery && task.nativeId !== id) throw new Error("原生会话 ID 不一致，未继续执行。");
          task.nativeId = id;
          this.save(task);
        }
      },
      ready: (turnId) => {
        if (!alive()) return;
        if(turnId){active.turnId=turnId;delete active.terminal;}
        task.status = "running";
        const recovery = task.inputs.find((i) => i.id === task.recovery?.commandId);
        if (recovery) recovery.status = "accepted";
        task.progress = "执行中";
        this.save(task);
      },
      terminal: receipt=>{
        if(this.active.get(task.taskId)!==active||receipt.nativeId!==task.nativeId||receipt.turnId!==active.turnId)return;
        active.terminal=receipt;active.onTerminal?.();
      },
      activity: (message) => {
        if (alive() && task.status === "running" && message !== task.progress) {
          task.progress = message;
          this.host.changed();
        }
      },
      text: (id, text, final) => {
        if (alive() && final) finals.set(id, text);
      },
      interrupted: (id) => {
        finals.delete(id);
      },
      consumed: (id) => {
        const entry = task.inputs.find((item) => item.id === id);
        if (entry && this.active.get(task.taskId) === active) {
          entry.status = "consumed";
          if (task.origin.topicWork && task.pendingSpecRevisions?.[id]) {
            task.origin.topicWork.specRevision = task.pendingSpecRevisions[id]!;
            delete task.pendingSpecRevisions[id];
          }
          this.save(task);
        }
      },
      ask: async (question, signal, approvalDetail) => {
        signal?.throwIfAborted();
        if (!alive() || active.answer || !question.trim()) throw new Error("当前分身无法提问。");
        task.status = "question";
        task.question = question;
        if (approvalDetail !== undefined) task.approvalDetail = approvalDetail;
        task.questionId = randomUUID();
        const questionId = task.questionId;
        this.save(task);
        void this.host.question(task).catch((error) => {
          if (task.questionId === questionId) {
            task.progress = "提问通知失败：" + reason(error);
            this.save(task);
          }
        });
        const abort = () => active.answer?.reject(new Error("提问已取消。"));
        try {
          return await new Promise<string>((resolve, reject) => {
            active.answer = { resolve, reject };
            signal?.addEventListener("abort", abort, { once: true });
          });
        } finally {
          signal?.removeEventListener("abort", abort);
          delete active.answer;
          delete task.question;
          delete task.questionId;
          delete task.approvalDetail;
          if (alive()) task.status = "running";
          this.save(task);
        }
      },
    };
    try {
      while(true){
        try{
          const session = (active.session = await this.host.create(task, events));
          if (!alive()) return;
          const settings = { ...this.host.settings(), ...task.binding };
          const existing = task.recovery ? task.nativeId : undefined;
          if (task.recovery && !existing) throw new Error("缺少原生会话，未执行恢复。");
          const nativeId = await session.openThread(settings, existing, task.taskId);
          if (existing && nativeId !== existing) throw new Error("原生会话 ID 不一致，未继续执行。");
          if (nativeId) task.nativeId = nativeId;
          if (!alive()) return;
          this.save(task);
          sending = true;
          const taskPrompt = task.recovery
            ? "原任务曾中断。先核对原生历史和已执行操作，避免重复副作用。只执行本次补充要求。\n" +
                task.recovery.instruction
            : task.prompt;
          await session.send(
            task.origin.source === "wechat"
              ? appendDeliveryInstructions(taskPrompt, deliveryHint({ kind: "remote_message", source: "wechat" }, !!existing))
              : taskPrompt,
            settings,
            "task",
          );
          if (!alive()) return;
          const result = [...finals.values()].at(-1)?.trim();
          if (!result) throw new Error("分身结束但没有可核验的最终答复。");
          task.result = result;
          task.progress = "已完成";
          task.status = "completed";
          break;
        }catch(error){
          const accountId=task.binding.accountId;
          if(!accountId||!this.host.retryBinding||!this.host.isQuotaError?.(reason(error))||toolInvocations||
             task.inputs.length||task.recovery||!alive())throw error;
          const exclusion=task.binding.recommended?task.binding.agent+":"+accountId:accountId;
          excludedAccounts.add(exclusion);
          if(excludedAccounts.size>=8)throw error;
          const next=await this.host.retryBinding(task,excludedAccounts);
          if(!next||next.accountId===accountId||next.agent!==task.binding.agent||next.model!==task.binding.model||
             next.reasoningEffort!==task.binding.reasoningEffort||next.agyThinkingLevel!==task.binding.agyThinkingLevel)throw error;
          // Quota denied a pure model attempt. No tool/accepted steer crossed the
          // boundary, so a fresh same-model native handle is safe; keep old handle as evidence.
          await active.session?.close();
          delete active.session;
          task.quotaAttempts??=[];
          task.quotaAttempts.push({...(task.nativeId?{nativeId:task.nativeId}:{}),accountId,state:"quota_exhausted"});
          delete task.nativeId;
          task.binding=next;
          task.status="starting";
          task.progress="额度不足，正在由兼容授权账号继续";
          finals.clear();
          this.save(task);
        }
      }

    } catch (error) {
      if (alive()) {
        task.progress = reason(error);
        task.status = task.recovery && !sending ? "interrupted" : "failed";
        const recovery = task.inputs.find((i) => i.id === task.recovery?.commandId);
        if (recovery?.status === "submitted") recovery.status = sending ? "unknown" : "rejected";
      }
    } finally {
      if (task.status === "stopping") {
        // Native cancellation RPC acceptance is not itself terminal. Give the
        // matching native turn/completed receipt a bounded opportunity to arrive.
        if(!active.terminal&&active.turnId)await new Promise<void>(resolve=>{
          const timer=setTimeout(resolve,1500);
          active.onTerminal=()=>{clearTimeout(timer);resolve();};
        });
        delete active.onTerminal;
        if(active.terminal&&(active.terminal.status==="interrupted"||active.terminal.status==="cancelled"||active.terminal.status==="completed")){
          task.stopReceipt=active.terminal;
          task.status="cancelled";
          task.progress="原生执行已停止";
        }else{
          task.status="interrupted";
          task.progress="停止已请求，原生执行终止待核对";
        }
      } else if (unfinished.has(task.status)) {
        task.status = "interrupted";
        task.progress = "应用退出，执行结果待核对";
      }
      active.abort.abort();
      active.answer?.reject(new Error("分身已结束。"));
      delete task.question;
      delete task.questionId;
      delete task.approvalDetail;
      if (task.status === "completed" && this.host.review) {
        task.review = "pending";
        task.progress = "等待本体验收";
      } else if (task.status === "completed" || task.status === "failed" || task.status === "interrupted" || task.status==="cancelled"&&task.stopReceipt) task.report = "pending";
      try {
        this.save(task);
        await active.chain;
      } finally {
        try {
          await active.session?.close();
        } finally {
          this.host.release?.(task.runId);
        }
      }
    }
  }

  getWorker(taskId:string): Readonly<WorkerTask> | undefined { return this.tasks.get(taskId); }
  workersForItem(itemId:string): ReadonlyArray<Readonly<WorkerTask>> {
    return [...this.tasks.values()].filter(t=>t.origin.topicWork?.itemId===itemId).sort((a,b)=>b.order-a.order);
  }
  findByKey(key:string): Readonly<WorkerTask> | undefined { return [...this.tasks.values()].find(t=>t.key===key); }
  probeWorker(taskId:string) {
    const task=this.tasks.get(taskId), active=this.active.get(taskId);
    return {busy:!!active||task?.status==="waiting",awaitingUser:task?.status==="question",canSteer:task?.status==="waiting"||(task?.status==="running"&&!!active?.session?.canSteer)};
  }

  async control(input: SubtaskAction, origin?: SubtaskOrigin, revision?:number) {
    const task = this.tasks.get(input.taskId);
    if (!task || (origin && !inScope(task, origin)) || this.closed) throw new Error("当前会话无此分身。");
    if (task.runId !== input.runId || !input.commandId?.trim()) throw new Error("分身轮次不匹配。");
    const active = this.active.get(task.taskId);
    if (input.action === "delete") {
      if (origin) throw new Error("仅可从桌面删除分身记录。");
      if (active || !canDeleteSubtask(task)) throw new Error("分身仍在处理，请稍后再删除。");
      rmSync(path.join(this.host.dir, task.taskId + ".json"));
      this.tasks.delete(task.taskId);
      this.host.changed();
      return view(task);
    }
    if (input.action === "cancel") {
      if (task.status === "waiting") {
        task.stopCommandId=input.commandId;
        task.status = "cancelled";
        task.progress = "尚未启动，已取消";
        this.save(task);
        this.pump();
      } else if (active && unfinished.has(task.status) && task.status !== "stopping") {
        task.stopCommandId=input.commandId;
        task.status = "stopping";
        task.progress = "正在停止";
        this.save(task);
        active.abort.abort();
        active.answer?.reject(new Error("分身已停止。"));
        try {
          await active.session?.cancel();
        } catch (error) {
          await active.session?.close();
          throw new Error("取消未获确认，已关闭分身连接，请核对已执行操作。" + reason(error));
        }
      }
      return view(task);
    }
    if (input.action === "review") {
      if (origin || task.review !== "failed" || !this.host.review) throw new Error("当前任务不可重试验收。");
      for (const item of this.tasks.values()) {
        if (
          item !== task &&
          (!task.batch ||
            item.batch !== task.batch ||
            !inScope(item, task.origin) ||
            item.review !== "failed")
        )
          continue;
        item.review = "pending";
        delete item.reviewText;
        item.progress = "等待本体验收";
        this.save(item);
      }
      this.pump();
      return view(task);
    }
    if (input.action === "approve" || input.action === "reject") {
      if (
        origin ||
        !active?.answer ||
        task.status !== "question" ||
        task.approvalDetail === undefined ||
        input.questionId !== task.questionId
      )
        throw new Error("审批已失效或来源无权批准。");
      active.answer.resolve(input.action === "approve" ? "允许" : "拒绝");
      delete active.answer;
      return view(task);
    }
    const text = input.text?.trim();
    if (!text || text.length > 20000) throw new Error("请输入 1–20000 字的补充消息。");
    if (input.action === "recover") {
      if (
        active ||
        task.status !== "interrupted" ||
        !task.nativeId ||
        !this.host.settings().subtasksEnabled ||
        !this.host.settings().enabled
      )
        throw new Error("当前分身无法恢复原生会话。");
      task.runId = randomUUID();
      task.recovery = { commandId: input.commandId, instruction: text };
      task.inputs.push({ id: input.commandId, text, status: "submitted" });
      task.status = "waiting";
      task.progress = "等待恢复原生会话";
      delete task.startedAt;
      delete task.finishedAt;
      task.createdAt = Date.now();
      this.save(task);
      this.pump();
      return view(task);
    }
    if (input.action === "resume") {
      if (active || task.status === "waiting" || task.review === "pending" || task.review === "reviewing")
        throw new Error("任务仍在执行。");
      return this.start(
        revision&&task.origin.topicWork?{...task.origin,topicWork:{...task.origin.topicWork,specRevision:revision}}:task.origin,
        input.commandId,
        task.title,
        [
          "关联任务 " + task.taskId,
          task.prompt,
          ...task.inputs.filter((i) => i.status === "consumed").map((i) => i.text),
          task.result ?? task.progress,
          "仅按以下补充要求继续，先核对已有操作，避免重复执行。",
          text,
        ].join("\n"),
        task.binding,
        task.taskId,
        task.workItemId,
      );
    }
    if (input.action === "answer") {
      if (task.inputs.some((i) => i.id === input.commandId)) return view(task);
      if (
        task.approvalDetail !== undefined ||
        !active?.answer ||
        task.status !== "question" ||
        input.questionId !== task.questionId
      )
        throw new Error("此问题已失效。");
      task.inputs.push({ id: input.commandId, text, status: "consumed" });
      active.answer.resolve(text);
      delete active.answer;
      return view(task);
    }
    if (input.action !== "steer") throw new Error("未知分身操作。");
    if (task.inputs.some((i) => i.id === input.commandId)) return view(task);
    if (task.status === "waiting") {
      if ((task.prompt + text).length > 59998) throw new Error("追加内容超出分身任务长度限制。");
      if (task.recovery) task.recovery.instruction += "\n" + text;
      else task.prompt += "\n" + text;
      if(revision&&task.origin.topicWork)task.origin.topicWork.specRevision=revision;
      task.inputs.push({ id: input.commandId, text, status: "accepted" });
      this.save(task);
      return view(task);
    }
    if (!active || task.status !== "running" || !active.session?.canSteer)
      throw new Error("目标没有可插话的活跃轮次，未排队。");
    const entry: SubtaskView["inputs"][number] = { id: input.commandId, text, status: "submitted" };
    if(revision&&task.origin.topicWork){task.pendingSpecRevisions??={};task.pendingSpecRevisions[input.commandId]=revision;}
    task.inputs.push(entry);
    this.save(task);
    const work = active.chain.then(async () => {
      if (this.closed || task.status !== "running" || !active.session?.canSteer) {
        entry.status = "rejected";
        this.save(task);
        throw new Error("目标轮次已不可插话，未排队。");
      }
      try {
        const prompt = task.origin.source === "wechat"
          ? appendDeliveryInstructions(text, deliveryHint({ kind: "remote_message", source: "wechat" }, true))
          : text;
        await active.session.steer(prompt, "task", [], entry.id, entry.id);
        if (entry.status === "submitted") entry.status = "accepted";
      } catch (error) {
        if (entry.status === "consumed") return;
        entry.status = steerDeliveryUnknown(error) ? "unknown" : "rejected";
        throw new Error((entry.status === "unknown" ? "插话送达未知，未重试。" : "未送达。") + reason(error));
      } finally {
        this.save(task);
      }
    });
    active.chain = work.catch(() => {});
    await work;
    return view(task);
  }

  async close() {
    this.closed = true;
    this.reviewAbort.abort();
    await Promise.all(
      [...this.active.values()].map(async (active) => {
        active.abort.abort();
        active.answer?.reject(new Error("应用正在退出。"));
        try {
          await active.session?.cancel();
        } catch (error) {
          this.host.error(error);
        }
        await active.done;
      }),
    );
    await this.reporting;
  }
}
