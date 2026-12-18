import { randomBytes } from "node:crypto";
import { parseCodexTurnMetadataHeader } from "@eco/gateway";
import type { CandidateModelRequestRoute } from "./candidate-model-request-route";
import type { ChatApiCompat } from "../shared/api-compat";
import type { CodexGatewayReasoningEffort } from "../shared/codex-gateway-reasoning";
import type { CodexThreadAttributionRecord, CodexThreadMap } from "./codex-thread-map";
import { projectSubagentEndpointFingerprint } from "./project-subagent-runtime";

/** A turn-scoped local admission credential, never an upstream credential. */
export const CODEX_PROJECT_GATEWAY_HEADER = "x-mori-codex-project-route";

export interface CodexProjectGatewayActor {
  providerId: string;
  modelId: string;
  wireModel: string;
  apiCompat: ChatApiCompat;
  candidateId?: string;
  endpointFingerprint?: string;
  accountId?: string;
  /** Only independent child routes set this; null means use the selected upstream model's default. */
  childReasoningEffort?: CodexGatewayReasoningEffort | null;
}
export interface CodexProjectGatewayBinding {
  revision: number;
  main: CodexProjectGatewayActor;
  agents: Readonly<Record<string, CodexProjectGatewayActor>>;
}

type LeaseClose = "cancelled" | "route-changed" | "runtime-closed";
type ChildCompletion = "finished" | "no-native-child" | "child-timeout";
type InterruptNativeChild = (threadId: string, turnId: string) => void | Promise<void>;
type NativeSpawnGrant = { parentId: string; parentTurnId: string; owner: object; role: string; callId: string };
type NativeSpawn = Pick<NativeSpawnGrant, "role" | "callId"> & {
  childId?: string;
  turnId?: string;
  finished: boolean;
  outcome?: ChildCompletion;
  controller: AbortController;
  deadline?: ReturnType<typeof setTimeout>;
};

interface Active {
  threadId: string;
  state: CodexProjectGatewayBinding;
  controller: AbortController;
  parentController: AbortController;
  owner?: object;
  interruptNativeChild?: InterruptNativeChild | undefined;
  readonly nativeInterruptions: Promise<boolean>[];
  parentFinished: boolean;
  wake: Set<() => void>;
  /** Early native notices only, never a source of role or gateway authority. */
  childNotices: Map<string, { turnId: string; completed: boolean }>;
  sourceSignal?: AbortSignal | undefined;
  onSourceAbort?: () => void;
  childMaxRuntimeMs: number;
  closeReason?: LeaseClose;
  /** Native hook grants for this exact parent turn, unique by native tool call ID. */
  parentGrant?: Pick<NativeSpawnGrant, "parentId" | "parentTurnId">;
  readonly spawnsByCallId: Map<string, NativeSpawn>;
  readonly spawnsByChildId: Map<string, NativeSpawn>;
}
export type ProjectGatewayAdmission =
  | { kind: "legacy" }
  | { kind: "retired-main" }
  | { kind: "denied" }
  | { kind: "bound"; actor: CodexProjectGatewayActor; child: boolean; signal: AbortSignal; valid: () => boolean };

export class CodexProjectGatewayRoutes {
  private readonly tokenByThread = new Map<string, string>();
  private readonly active = new Map<string, Active>();
  /** An old native marker may linger after the roster closes. It grants no child access. */
  private readonly dormantThreads = new Set<string>();
  private readonly proofTimeoutMs: number;
  private readonly childMaxRuntimeMs: number;

  constructor(options?: { proofTimeoutMs?: number; childMaxRuntimeMs?: number }) {
    this.proofTimeoutMs = options?.proofTimeoutMs ?? 5_000;
    this.childMaxRuntimeMs = options?.childMaxRuntimeMs ?? 30 * 60_000;
  }

  begin(threadId: string, state: CodexProjectGatewayBinding,
    options?: { signal?: AbortSignal; childMaxRuntimeMs?: number }) {
    options?.signal?.throwIfAborted();
    // Keep a normally scoped session stable. Reopening a dormant scope is a
    // new generation: a late child can still carry the retired native marker.
    const previous = this.tokenByThread.get(threadId);
    if (previous && this.active.has(previous)) throw new Error("此 Codex 会话的模型线路正在使用。");
    const token = (!this.dormantThreads.has(threadId) ? previous : undefined) ?? randomBytes(32).toString("base64url");
    this.tokenByThread.set(threadId, token);
    this.dormantThreads.delete(threadId);
    const entry: Active = {
      threadId, state: structuredClone(state), controller: new AbortController(), parentController: new AbortController(),
      parentFinished: false, wake: new Set(), childNotices: new Map(), sourceSignal: options?.signal,
      spawnsByCallId: new Map(), spawnsByChildId: new Map(), nativeInterruptions: [],
      childMaxRuntimeMs: options?.childMaxRuntimeMs ?? this.childMaxRuntimeMs,
    };
    // A process owner is attached after runtime preparation, before dispatch.
    const cancel = () => this.close(token, entry, "cancelled");
    entry.onSourceAbort = cancel;
    options?.signal?.addEventListener("abort", cancel, { once: true });
    this.active.set(token, entry);
    return {
      token,
      recordAuthorizedSpawn: (grant: NativeSpawnGrant) => this.active.get(token) === entry &&
        this.recordAuthorizedSpawn({ ...grant, threadId }),
      setOwner: (owner: object, interruptNativeChild?: InterruptNativeChild) => {
        if (entry.owner && entry.owner !== owner) throw new Error("Codex SubAgents 运行实例已经改变。");
        if (this.active.get(token) === entry) {
          entry.owner = owner;
          entry.interruptNativeChild = interruptNativeChild;
        }
      },
      finishParent: () => this.finishParent(entry),
      release: cancel,
      confirmInterruption: async () => (await Promise.all(entry.nativeInterruptions)).every(Boolean),
    };
  }

  hasScope(threadId: string): boolean {
    return this.tokenByThread.has(threadId) && !this.dormantThreads.has(threadId);
  }

  scopeForRun(threadId: string, input: {
    hasIndependent: boolean;
    hasRoles: boolean;
    authorizedFollowMain: boolean;
  }): "scoped" | "rescope" | "ordinary" | "busy" {
    if (input.hasIndependent) return "scoped";
    if (!this.tokenByThread.has(threadId)) return "ordinary";
    if (this.dormantThreads.has(threadId)) return input.hasRoles && input.authorizedFollowMain ? "rescope" : "ordinary";
    if (input.hasRoles) return "scoped";
    return this.deactivateIfIdle(threadId) ? "ordinary" : "busy";
  }

  /** Return a drained thread to ordinary routing without cancelling live parent/child work. */
  deactivateIfIdle(threadId: string): boolean {
    const token = this.tokenByThread.get(threadId);
    if (!token) return true;
    if (this.active.has(token)) return false;
    this.dormantThreads.add(threadId);
    return true;
  }

  /** Notify after a trusted local mapping or host turn route becomes visible. */
  notifyHostEvidence(threadId: string): void {
    const entry = this.entryForThread(threadId);
    if (entry) this.wake(entry);
  }

  /** One grant for each distinct native call using an enabled role. */
  recordAuthorizedSpawn(input: NativeSpawnGrant & { threadId: string }): boolean {
    const entry = this.entryForThread(input.threadId);
    if (!entry) return false; // A scoped route already closed; cannot mint a grant.
    if (entry.owner !== input.owner || entry.parentFinished || entry.controller.signal.aborted ||
        !input.parentId || !input.parentTurnId || !input.callId ||
        entry.spawnsByCallId.has(input.callId) ||
        !Object.hasOwn(entry.state.agents, input.role)) return false;
    const parent = entry.parentGrant;
    if (parent && (parent.parentId !== input.parentId || parent.parentTurnId !== input.parentTurnId)) return false;
    entry.parentGrant ??= { parentId: input.parentId, parentTurnId: input.parentTurnId };
    entry.spawnsByCallId.set(input.callId, {
      role: input.role, callId: input.callId, controller: new AbortController(), finished: false,
    });
    this.wake(entry);
    return true;
  }

  hasSpawnGrant(parentId: string, parentTurnId: string, callId: string): boolean {
    return [...this.active.values()].some(entry => entry.parentGrant?.parentId === parentId &&
      entry.parentGrant.parentTurnId === parentTurnId && entry.spawnsByCallId.has(callId));
  }

  /** Called only from the live native spawn item, after persisting its role and call ID. */
  noteChildAttribution(childId: string, record: CodexThreadAttributionRecord, parentSpawnTurnId: string): void {
    if (!childId || !record.spawnCallId || !parentSpawnTurnId || childId === record.parentThreadId) return;
    for (const entry of this.active.values()) {
      const spawn = entry.spawnsByCallId.get(record.spawnCallId);
      if (!spawn || spawn.finished || entry.parentGrant?.parentId !== record.parentThreadId ||
          entry.parentGrant.parentTurnId !== parentSpawnTurnId || spawn.role !== record.agentRole ||
          (spawn.childId && spawn.childId !== childId)) continue;
      // The same native child cannot consume two grants, even when both roles
      // deliberately use the same model and native notices arrived first.
      if ([...this.active.values()].some(active => {
        const assigned = active.spawnsByChildId.get(childId);
        return assigned !== undefined && assigned !== spawn;
      })) continue;
      spawn.childId = childId;
      entry.spawnsByChildId.set(childId, spawn);
      const notice = entry.childNotices.get(childId);
      entry.childNotices.delete(childId);
      if (notice) this.applyChildNotice(entry, spawn, notice.turnId, notice.completed);
      this.wake(entry);
    }
  }

  /** Only the native process owning the lease can prove or end each child turn. */
  noteNativeTurn(owner: object, threadId: string, turnId: string, completed: boolean): void {
    if (!threadId || !turnId) return;
    for (const entry of this.active.values()) {
      if (entry.owner !== owner) continue;
      if (!entry.parentGrant || threadId === entry.parentGrant.parentId) {
        this.wake(entry);
        continue;
      }
      const known = entry.spawnsByChildId.get(threadId);
      if (known) this.applyChildNotice(entry, known, turnId, completed);
      else if ([...entry.spawnsByCallId.values()].some(spawn => !spawn.finished && !spawn.childId)) {
        const previous = entry.childNotices.get(threadId);
        if (!previous || previous.turnId === turnId) {
          if (!previous && entry.childNotices.size >= 128)
            entry.childNotices.delete(entry.childNotices.keys().next().value!);
          entry.childNotices.set(threadId, { turnId, completed: completed || previous?.completed === true });
        }
      }
      this.wake(entry);
    }
  }

  cancelTurn(threadId: string): void {
    const token = this.tokenByThread.get(threadId);
    const entry = token ? this.active.get(token) : undefined;
    if (token && entry) this.close(token, entry, "route-changed");
  }

  closeOwner(owner: object): void {
    for (const [token, entry] of this.active) if (entry.owner === owner) this.close(token, entry, "runtime-closed");
  }

  clear(): void {
    for (const [token, entry] of this.active) this.close(token, entry, "runtime-closed");
    this.tokenByThread.clear();
    this.dormantThreads.clear();
  }

  retire(threadId: string): void {
    this.cancelTurn(threadId);
    this.tokenByThread.delete(threadId);
    this.dormantThreads.delete(threadId);
  }

  private entryForThread(threadId: string): Active | undefined {
    const token = this.tokenByThread.get(threadId);
    return token ? this.active.get(token) : undefined;
  }

  private wake(entry: Active): void {
    for (const wake of [...entry.wake]) wake();
  }

  private close(token: string, entry: Active, reason: LeaseClose): void {
    if (entry.closeReason) return;
    entry.closeReason = reason;
    if (this.active.get(token) === entry) this.active.delete(token);
    if (entry.onSourceAbort) entry.sourceSignal?.removeEventListener("abort", entry.onSourceAbort);
    if (reason !== "runtime-closed") {
      for (const spawn of entry.spawnsByCallId.values()) this.interruptChild(entry, spawn);
    }
    entry.controller.abort();
    entry.parentController.abort();
    for (const spawn of entry.spawnsByCallId.values()) this.finishChild(entry, spawn);
    entry.childNotices.clear();
    this.wake(entry);
  }

  private interruptChild(entry: Active, spawn: NativeSpawn): void {
    const interrupt = entry.interruptNativeChild;
    const { childId, turnId } = spawn;
    // An HTTP abort alone would not stop a child already using a local tool.
    // Interrupt only a positively identified native turn on its own client.
    if (!spawn.finished && interrupt && childId && turnId)
      entry.nativeInterruptions.push(Promise.resolve().then(() => interrupt(childId, turnId)).then(() => true, () => false));
  }

  private finishChild(entry: Active, spawn: NativeSpawn, outcome: ChildCompletion = "finished"): void {
    if (spawn.finished) return;
    spawn.finished = true;
    spawn.outcome = outcome;
    if (spawn.deadline) clearTimeout(spawn.deadline);
    spawn.controller.abort();
    this.wake(entry);
  }

  private applyChildNotice(entry: Active, spawn: NativeSpawn, turnId: string, completed: boolean): void {
    if (spawn.finished || (spawn.turnId && spawn.turnId !== turnId)) return;
    if (completed) {
      this.finishChild(entry, spawn);
      return;
    }
    if (!spawn.turnId) {
      spawn.turnId = turnId;
      if (spawn.deadline) clearTimeout(spawn.deadline);
      spawn.deadline = setTimeout(() => {
        this.interruptChild(entry, spawn);
        this.finishChild(entry, spawn, "child-timeout");
      }, entry.childMaxRuntimeMs);
      spawn.deadline.unref();
    }
  }

  private async finishParent(entry: Active): Promise<ChildCompletion | LeaseClose> {
    const spawns = [...entry.spawnsByCallId.values()];
    if (!entry.parentFinished) {
      entry.parentFinished = true;
      entry.parentController.abort();
      // Give each emitted grant a bounded proof window. A known child's own
      // deadline takes over, independently of its siblings.
      for (const spawn of spawns) {
        if (spawn.finished || spawn.turnId) continue;
        spawn.deadline = setTimeout(() => this.finishChild(entry, spawn, "no-native-child"), this.proofTimeoutMs);
        spawn.deadline.unref();
      }
      this.wake(entry);
    }
    await this.wait(entry, () => spawns.every(spawn => spawn.finished) ? true : undefined, entry.controller.signal);
    return entry.closeReason ?? (spawns.some(spawn => spawn.outcome === "child-timeout") ? "child-timeout"
      : spawns.some(spawn => spawn.outcome === "no-native-child") ? "no-native-child" : "finished");
  }

  private wait<T>(entry: Active, probe: () => T | undefined, signal: AbortSignal, timeoutMs?: number): Promise<T | undefined> {
    if (signal.aborted) return Promise.resolve(undefined);
    const initial = probe();
    if (initial !== undefined) return Promise.resolve(initial);
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        entry.wake.delete(check);
        signal.removeEventListener("abort", stop);
        if (timer) clearTimeout(timer);
      };
      const stop = () => { cleanup(); resolve(undefined); };
      const check = () => {
        try {
          if (signal.aborted) return stop();
          const value = probe();
          if (value !== undefined) { cleanup(); resolve(value); }
        } catch (error) {
          cleanup();
          reject(error);
        }
      };
      const timer = timeoutMs !== undefined ? setTimeout(stop, timeoutMs) : undefined;
      entry.wake.add(check);
      signal.addEventListener("abort", stop, { once: true });
      check();
    });
  }

  async admit(input: {
    token?: string | null | undefined;
    headers: Headers;
    model: string | undefined;
    signal: AbortSignal;
    threads: Pick<CodexThreadMap, "getEcoThreadId" | "getThreadAttribution">;
    revision: (threadId: string) => number | undefined;
    matchesHostTurn: (threadId: string, turnId: string, main: CodexProjectGatewayActor) => boolean;
    matchesOrdinaryMainTurn?: (threadId: string, turnId: string, model: string) => boolean;
    childCapabilityStillValid?: (actor: CodexProjectGatewayActor) => boolean;
  }): Promise<ProjectGatewayAdmission> {
    const meta = parseCodexTurnMetadataHeader(input.headers);
    const persistedParent = meta && input.threads.getThreadAttribution(meta.threadId)?.parentThreadId;
    const parent = meta?.parentThreadId ?? persistedParent ?? meta?.threadId;
    const mapped = parent ? input.threads.getEcoThreadId(parent) : undefined;
    const expectedToken = mapped ? this.tokenByThread.get(mapped) : undefined;
    if (mapped && this.dormantThreads.has(mapped) && meta) {
      if (meta.parentThreadId || persistedParent) return { kind: "denied" }; // A late child cannot become an ordinary request.
      if (!input.token) return { kind: "legacy" }; // Newly prepared native config has no scoped marker.
      if (expectedToken !== input.token || !input.model || !input.matchesOrdinaryMainTurn) return { kind: "denied" };
      // A previously loaded Codex thread can still send its old local marker.
      // Only this exact root's new host-authorized turn may shed it.
      for (let attempt = 0; attempt < 30; attempt++) {
        if (input.signal.aborted || !this.dormantThreads.has(mapped) || this.tokenByThread.get(mapped) !== input.token)
          return { kind: "denied" };
        if (input.matchesOrdinaryMainTurn(meta.threadId, meta.turnId, input.model)) return { kind: "retired-main" };
        await new Promise<void>(resolve => setTimeout(resolve, 10));
      }
      return { kind: "denied" };
    }
    if (!input.token) return expectedToken ? { kind: "denied" } : { kind: "legacy" };
    const active = this.active.get(input.token);
    if (!active || !meta || !parent || this.tokenByThread.get(active.threadId) !== input.token ||
        (mapped && mapped !== active.threadId) || input.revision(active.threadId) !== active.state.revision ||
        meta.requestKind === "prewarm" || active.wake.size >= 32)
      return { kind: "denied" };
    const signal = AbortSignal.any([input.signal, active.controller.signal]);
    const current = () => !signal.aborted && this.active.get(input.token!) === active &&
      input.revision(active.threadId) === active.state.revision;
    const parentMapped = () => input.threads.getEcoThreadId(parent) === active.threadId;
    if (!meta.parentThreadId) {
      if (persistedParent || input.model !== active.state.main.wireModel) return { kind: "denied" };
      const parentSignal = AbortSignal.any([signal, active.parentController.signal]);
      const valid = () => current() && !active.parentFinished && parentMapped() &&
        input.matchesHostTurn(meta.threadId, meta.turnId, active.state.main);
      if (!await this.wait(active, () => !current() ? false : valid() ? true : undefined, parentSignal, this.proofTimeoutMs))
        return { kind: "denied" };
      return { kind: "bound", actor: active.state.main, child: false, signal: parentSignal, valid };
    }
    if (meta.threadId === meta.parentThreadId || meta.subagentKind !== "thread_spawn" ||
        input.threads.getEcoThreadId(meta.threadId)) return { kind: "denied" };
    const matchActor = (spawn: NativeSpawn) => {
      if (spawn.finished || (spawn.childId && spawn.childId !== meta.threadId) ||
          (spawn.turnId && spawn.turnId !== meta.turnId)) return undefined;
      const actor = active.state.agents[spawn.role];
      return actor && actor.wireModel === input.model && input.childCapabilityStillValid?.(actor) !== false
        ? actor : undefined;
    };
    const eligible = () => {
      if (!current() || active.parentGrant?.parentId !== parent || input.threads.getEcoThreadId(meta.threadId))
        return false;
      const record = input.threads.getThreadAttribution(meta.threadId);
      if (record && record.parentThreadId !== parent) return false;
      const child = active.spawnsByChildId.get(meta.threadId);
      // Wait only while an already granted role could legitimately produce
      // this request. Never bind by model name; siblings can share that name.
      if (!child) {
        if (record) {
          const candidate = record.spawnCallId && active.spawnsByCallId.get(record.spawnCallId);
          return candidate && candidate.role === record.agentRole && matchActor(candidate) ? undefined : false;
        }
        return [...active.spawnsByCallId.values()].some(spawn => matchActor(spawn) !== undefined) ? undefined : false;
      }
      const actor = matchActor(child);
      if (!actor || (record && (record.agentRole !== child.role || record.spawnCallId !== child.callId))) return false;
      // Nothing from HTTP can replace the exact hook grant, persisted native
      // attribution, and turn notification from the owner of this lease.
      if (!parentMapped() || !record || child.turnId !== meta.turnId) return undefined;
      return { actor, spawn: child };
    };
    const matched = await this.wait(active, eligible, signal, this.proofTimeoutMs);
    if (!matched) return { kind: "denied" };
    const childSignal = AbortSignal.any([signal, matched.spawn.controller.signal]);
    return {
      kind: "bound", actor: matched.actor, child: true, signal: childSignal,
      valid: () => {
        const valid = eligible();
        return !childSignal.aborted && Boolean(valid && valid.spawn === matched.spawn && valid.actor === matched.actor);
      },
    };
  }
}

export const codexProjectGatewayRoutes = new CodexProjectGatewayRoutes();

export function codexProjectGatewayCandidateMatches(
  actor: CodexProjectGatewayActor,
  route: CandidateModelRequestRoute | undefined,
): boolean {
  if (actor.accountId) return !route && actor.providerId === "eco-coding-chatgpt" && actor.apiCompat === "openai_responses";
  return Boolean(route && actor.candidateId === route.candidate.id && actor.providerId === route.provider.id &&
    actor.modelId === route.candidate.modelId && route.candidate.apiCompat === actor.apiCompat &&
    (!actor.childReasoningEffort || route.candidate.codexGatewayReasoningEfforts?.includes(actor.childReasoningEffort)) &&
    actor.endpointFingerprint === projectSubagentEndpointFingerprint(route.candidate));
}

/** Independent actor requests must not use a previous response from any other account or session. */
export function sanitizeBoundCodexChildBody(body: Record<string, unknown>,
  effort?: CodexGatewayReasoningEffort | null): boolean {
  if (body.previous_response_id != null || body.conversation != null) return false;
  for (const name of [
    "previous_response_id", "conversation", "client_metadata", "prompt_cache_key",
    "prompt_cache_retention", "session_id", "safety_identifier", "metadata",
  ]) delete body[name];
  if (effort !== undefined) {
    // The child may inherit a provider default even with no TOML override.
    // Never emit a parent-set effort on an explicitly selected child model.
    const source = body.reasoning;
    const reasoning = source && typeof source === "object" && !Array.isArray(source)
      ? { ...source } as Record<string, unknown> : {};
    if (effort === null) delete reasoning.effort;
    else reasoning.effort = effort;
    if (Object.keys(reasoning).length) body.reasoning = reasoning;
    else delete body.reasoning;
  }
  return true;
}
