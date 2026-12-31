import type { DesktopEventCenter } from "./event-center";
import type { QuotaPoolStore } from "./quota-pool-store";
import { IPC_CHANNELS, type AntigravityAccountView, type CoreAvailabilitySnapshot, type GrokApiKeyView, type ThreadSummary } from "../shared/ipc";
import type { OpenAIAccount } from "../shared/openai-account";
import { codexQuotaPeriod, codexQuotaResetAt } from "../shared/codex-quota-window";
import { CODEX_QUOTA_REFRESH_MS, codexQuotaPredatesSubscriptionEnd } from "../shared/codex-quota-refresh";
import { DispatchQuotaDataError, type DispatchQuota, type QuotaPurpose } from "../shared/operator-dispatch-quota";
import { canRefreshCodexQuota, codexQuotaResetIsDue, rankPoolAccounts, summarizeAntigravityPoolAccount, summarizeCodexPoolAccount, summarizeGrokPoolAccount } from "../shared/quota-pool-recommendation";
import { antigravityQuotaResetIsDue, grokQuotaResetIsDue, canSwitchAntigravityAccount, canSwitchCodexAccount, canSwitchGrokAccount, resolveEffectiveGrokQuotaResult, resolveQuotaPoolSwitchPolicy, type QuotaPoolBlockReason } from "../shared/quota-pool-policy";
import { isContinuableThreadStatus } from "../shared/thread-continuation";
import { isCodexAuthThread } from "../shared/codex-auth-thread";
import type { ModelRef } from "../shared/agent-orchestration";
import { QUOTA_POOL_PROVIDERS, type QuotaPoolProvider, type QuotaPoolsState } from "../shared/quota-pool";
import type { CoreKind, AcpAgentId } from "@eco/runtime/core-runtime";

type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
}
function string(value: unknown): string | undefined {
  return typeof value === "string" && value.length <= 512 && value.trim() === value && value.length > 0 ? value : undefined;
}
function core(value: unknown): CoreKind | undefined {
  return value === "codex" || value === "claude" || value === "pi" || value === "acp" ? value : undefined;
}
function acp(value: unknown): AcpAgentId | undefined {
  return value === "antigravity" || value === "grok" ? value : undefined;
}
function draftModel(value: unknown): ModelRef | undefined {
  const source = record(value);
  if (!source) return undefined;
  const providerId = string(source.providerId), modelId = string(source.modelId), accountId = string(source.accountId);
  if (!providerId || !modelId) return undefined;
  return { providerId, modelId, ...(accountId ? { accountId } : {}) };
}
export interface MobileQuotaDraft {
  coreKind: CoreKind;
  acpAgentId?: AcpAgentId;
  codexModel?: ModelRef;
  antigravityAccountId?: string;
  antigravityModelId?: string;
  grokAccountId?: string;
}
export interface MobileQuotaRequest {
  threadId?: string;
  draft?: MobileQuotaDraft;
  moriOpen?: boolean;
}

/** Read just binding hints from unstarted mobile drafts. A supplied threadId
 * always uses the actual server-side thread, not the client's stale config. */
export function readMobileQuotaRequest(value: unknown): MobileQuotaRequest {
  const input = record(value);
  if (!input || (input.threadId !== undefined && !string(input.threadId)) ||
      (input.moriOpen !== undefined && typeof input.moriOpen !== "boolean"))
    throw new Error("Invalid quota pool request.");
  const threadId = string(input.threadId);
  if (threadId) return { threadId, ...(input.moriOpen === true ? { moriOpen: true } : {}) };
  const draft = record(input.draft);
  if (input.draft !== undefined && (!draft || !core(draft.coreKind) ||
    (draft.acpAgentId !== undefined && !acp(draft.acpAgentId)))) throw new Error("Invalid quota pool draft.");
  if (!draft) return { ...(input.moriOpen === true ? { moriOpen: true } : {}) };
  const runtime = record(draft.runtimeConfig);
  const selection = record(runtime?.orchestrationSelection);
  const resolved = record(record(runtime?.resolvedOrchestrationSnapshot)?.mainAgent);
  const codexModel = draftModel(selection?.mainModel) ?? draftModel(resolved?.modelRef) ?? draftModel(runtime?.mainAgentModelOverride);
  return {
    ...(input.moriOpen === true ? { moriOpen: true } : {}),
    draft: {
      coreKind: core(draft.coreKind)!,
      ...(acp(draft.acpAgentId) ? { acpAgentId: acp(draft.acpAgentId)! } : {}),
      ...(codexModel ? { codexModel } : {}),
      ...(string(runtime?.antigravityAccountId) ? { antigravityAccountId: string(runtime?.antigravityAccountId)! } : {}),
      ...(string(runtime?.antigravityModelId) ? { antigravityModelId: string(runtime?.antigravityModelId)! } : {}),
      ...(string(runtime?.grokAccountId) ? { grokAccountId: string(runtime?.grokAccountId)! } : {}),
    },
  };
}

export interface MobileQuotaWindow {
  kind: "weekly" | "fiveHour" | "monthly" | "other" | "total" | "auto" | "api";
  label?: string;
  group?: string;
  remainingPercent?: number;
  remainingCount?: number;
  resetAt?: number;
  limitWindowSeconds?: number;
}
export interface MobileQuotaAccount {
  id: string;
  name: string;
  inPool: boolean;
  eligible: boolean;
  canSwitch: boolean;
  refreshable: boolean;
  version?: string;
  quota?: DispatchQuota;
  quotaState: "known" | "unknown" | "blocked";
  quotaFetchedAt?: number;
  windows?: MobileQuotaWindow[];
  /** The visible client may request this real quota epoch once via the existing query API. */
  autoRefreshKey?: string;
  autoRefreshReason?: "reset" | "uncached";
}
interface MobileQuotaProvider {
  accounts: MobileQuotaAccount[];
  /** Continuation-aware suggestion, never an instruction to switch. */
  recommendedId?: string;
  /** Ranking used by the desktop pool modal, independently of continuation. */
  poolRecommendedId?: string;
  currentId?: string;
  blockedReason?: QuotaPoolBlockReason;
}
export interface MobileQuotaSnapshot {
  pools: QuotaPoolsState;
  providers: Record<QuotaPoolProvider, MobileQuotaProvider>;
  currentHarness?: QuotaPoolProvider;
  initialTab: QuotaPoolProvider;
  canSwitchHarness: boolean;
}

export interface MobileQuotaAccountSources {
  codex: readonly OpenAIAccount[];
  antigravity: readonly AntigravityAccountView[];
  grok: readonly GrokApiKeyView[];
  /** Last actual account-generation refresh failed; stale saved data is display-only. */
  antigravityRefreshFailures?: ReadonlySet<string>;
  grokRefreshFailures?: ReadonlySet<string>;
}
export interface MobileQuotaContext {
  request: MobileQuotaRequest;
  thread?: ThreadSummary;
  moriOwned?: boolean;
  runBusy?: boolean;
  pendingPlan?: boolean;
  pendingClarification?: boolean;
  availability: CoreAvailabilitySnapshot;
}
export function safeMobileQuotaPools(pools: QuotaPoolsState): QuotaPoolsState {
  // Do not transport SQLite errors or paths. The presence of an error is retained.
  return Object.fromEntries(QUOTA_POOL_PROVIDERS.map(provider => [provider, {
    ids: [...pools[provider].ids],
    ...(pools[provider].error ? { error: "quota_pool_unavailable" } : {}),
  }])) as QuotaPoolsState;
}

/** Both desktop-initiated and mobile-initiated membership changes enter this
 * publication path. Desktop gets the full local state, remote gets only the
 * redacted pool projection; sending the local event never replays a write. */
export function publishQuotaPoolsChange(
  center: DesktopEventCenter,
  pools: QuotaPoolsState,
  sendLocal: (pools: QuotaPoolsState) => void,
): QuotaPoolsState {
  sendLocal(pools);
  center.publish({ kind: "quota-pools.changed", payload: { pools: safeMobileQuotaPools(pools) }, aggregateKey: "quota-pools" });
  return pools;
}

function finite(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value);
}
function percent(value: number): number | undefined {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : undefined;
}
function windowKind(period: string): MobileQuotaWindow["kind"] {
  return period === "weekly" ? "weekly" : period === "5h" ? "fiveHour" : period === "monthly" ? "monthly" : "other";
}

function codexWindows(account: OpenAIAccount): Pick<MobileQuotaAccount, "quotaFetchedAt" | "windows"> {
  const quota = account.quota;
  if (!quota || !finite(quota.fetchedAt)) return {};
  return { quotaFetchedAt: quota.fetchedAt, windows: [quota.rateLimit.primaryWindow, quota.rateLimit.secondaryWindow].flatMap(window => {
    if (!window) return [];
    const period = codexQuotaPeriod(window.limitWindowSeconds);
    const remainingPercent = percent(100 - window.usedPercent);
    const resetAt = codexQuotaResetAt(window, quota.fetchedAt);
    return [{
      kind: period === "week" ? "weekly" : period === "month" ? "monthly" : window.limitWindowSeconds === 18000 ? "fiveHour" : "other",
      ...(remainingPercent !== undefined ? { remainingPercent } : {}),
      ...(finite(resetAt) ? { resetAt } : {}),
      ...(finite(window.limitWindowSeconds) ? { limitWindowSeconds: window.limitWindowSeconds } : {}),
    } satisfies MobileQuotaWindow];
  }) };
}
function antigravityWindows(account: AntigravityAccountView): Pick<MobileQuotaAccount, "quotaFetchedAt" | "windows"> {
  const quota = account.quota;
  if (!quota || !finite(quota.fetchedAt)) return {};
  return { quotaFetchedAt: quota.fetchedAt, windows: [
    ...quota.windows.map(w => {
      const remainingPercent = percent(w.remainingFraction * 100);
      return { kind: windowKind(w.window), label: w.name, group: w.group, ...(remainingPercent !== undefined ? { remainingPercent } : {}), ...(finite(w.resetAt) ? { resetAt: w.resetAt } : {}) };
    }),
    ...(quota.countedBuckets ?? []).map(w => ({ kind: windowKind(w.window), label: w.name, group: w.group, ...(finite(w.remainingAmount) ? { remainingCount: w.remainingAmount } : {}), ...(finite(w.resetAt) ? { resetAt: w.resetAt } : {}) })),
    ...(quota.unavailableBuckets ?? []).map(w => ({ kind: windowKind(w.window), label: w.name, group: w.group, ...(finite(w.resetAt) ? { resetAt: w.resetAt } : {}) })),
  ] };
}
function grokWindows(account: GrokApiKeyView): Pick<MobileQuotaAccount, "quotaFetchedAt" | "windows"> {
  const quota = account.quota;
  if (!quota || !finite(quota.fetchedAt)) return {};
  return { quotaFetchedAt: quota.fetchedAt, windows: quota.buckets.map(w => {
    const remainingPercent = percent(100 - w.usedPercent);
    return { kind: w.kind, ...(remainingPercent !== undefined ? { remainingPercent } : {}), ...(finite(quota.resetAt) ? { resetAt: quota.resetAt } : {}) };
  }) };
}
function safeSummary(summary: DispatchQuota | undefined): DispatchQuota | undefined {
  if (!summary) return undefined;
  const out: DispatchQuota = {};
  for (const key of ["weekly", "fiveHour", "other", "remainingCount", "resetAt", "fiveHourResetAt", "subscriptionEndsAt"] as const)
    if (finite(summary[key])) out[key] = summary[key]!;
  if (summary.blocked) out.blocked = summary.blocked;
  return out;
}

type AutoRefreshHint = Pick<MobileQuotaAccount, "autoRefreshKey" | "autoRefreshReason">;
function autoRefreshHint(
  provider: QuotaPoolProvider, accountId: string, version: string | undefined,
  fetchedAt: number | undefined, reason: AutoRefreshHint["autoRefreshReason"],
): AutoRefreshHint {
  if (!reason) return {};
  // Only public account identity and the actual cache epoch; no credentials,
  // changing request timestamp or failure counter that could create a retry loop.
  return { autoRefreshReason: reason, autoRefreshKey: JSON.stringify([provider, accountId, version ?? null, finite(fetchedAt) ? fetchedAt : null, reason]) };
}
function codexAutoRefreshReason(account: OpenAIAccount, now: number): AutoRefreshHint["autoRefreshReason"] {
  const state = account.quotaRefresh;
  if (state?.authRequired || (state?.retryAt ?? 0) > now || (state?.error && !state.retryAt)) return;
  const quota = account.quota;
  const expired = quota && codexQuotaPredatesSubscriptionEnd(quota, account.subscription, now);
  // Match the existing real query's view/reset cooldown. Otherwise a client
  // could consume its one trigger while the native query intentionally skips.
  if (!expired && ((state && now - state.attemptedAt < CODEX_QUOTA_REFRESH_MS) ||
      (quota && now - quota.fetchedAt < CODEX_QUOTA_REFRESH_MS))) return;
  if (!quota) return "uncached";
  return codexQuotaResetIsDue(account, now) ? "reset" : undefined;
}

export function buildMobileQuotaSnapshot(pools: QuotaPoolsState, sources: MobileQuotaAccountSources, context: MobileQuotaContext, now: number): MobileQuotaSnapshot {
  const { thread, request, availability } = context;
  const draft = request.draft;
  const moriOpen = Boolean(request.moriOpen || context.moriOwned);
  const coreKind = draft?.coreKind ?? thread?.coreKind ?? "codex";
  const draftAgy = coreKind === "acp" && draft?.acpAgentId === "antigravity";
  const busy = Boolean(context.runBusy || context.pendingClarification);
  const canEdit = !busy && !context.pendingPlan && (!thread || isContinuableThreadStatus(thread.status));
  const canEditPlanModel = !busy && thread?.status === "awaiting_plan" && (thread.coreKind === "codex" || thread.coreKind === "pi");
  const policy = resolveQuotaPoolSwitchPolicy({
    moriOpen, activeThread: thread,
    composerCoreKind: coreKind,
    composerAntigravity: draftAgy,
    composerAntigravityAccountId: draft?.antigravityAccountId,
    composerGrokAccountId: draft?.grokAccountId,
    composerCodexModel: draft?.codexModel,
    canEditComposerConfig: canEdit,
    canEditComposerModel: canEdit || canEditPlanModel,
    isStarting: busy,
    isSavingSettings: false,
    coreAvailability: availability,
  });
  const agyModelId = policy.currentHarness === "antigravity" ? (thread ? thread.runtimeConfig?.antigravityModelId : draft?.antigravityModelId) : undefined;
  const agyModel = agyModelId ? { id: agyModelId, displayName: agyModelId } : undefined;
  function project<T extends { id: string; name: string }>(
    provider: QuotaPoolProvider, accounts: readonly T[],
    eligible: (a: T) => boolean, summarize: (a: T, purpose: QuotaPurpose) => DispatchQuota | undefined,
    windows: (a: T) => Pick<MobileQuotaAccount, "quotaFetchedAt" | "windows">,
    refreshable: (a: T) => boolean,
    version: (a: T) => string | undefined = () => undefined,
    refreshReason: (a: T) => AutoRefreshHint["autoRefreshReason"] = () => undefined,
    refreshVersion: (a: T) => string | undefined = version,
  ): MobileQuotaProvider {
    const ids = pools[provider].ids;
    const byId = new Map(accounts.map(account => [account.id, account]));
    const summary = (account: T, purpose: QuotaPurpose) => {
      try { return summarize(account, purpose); }
      catch (error) {
        if (!(error instanceof DispatchQuotaDataError)) throw error;
        return undefined;
      }
    };
    const currentId = policy.currentAccountByTab[provider];
    const ranked = rankPoolAccounts(ids, byId, summary, now);
    const suggested = rankPoolAccounts(ids, byId, summary, now, thread && policy.currentHarness === provider ? currentId : undefined);
    const reason = policy.blockedByTab[provider];
    // Localized driver diagnostics may contain paths. Forward structural reason only.
    const blockedReason = reason?.kind === "harnessUnavailable" ? { kind: reason.kind, provider: reason.provider } as const : reason;
    const rows = [...ranked.accounts, ...accounts.filter(a => !ids.includes(a.id))];
    const noSuggestion = Boolean(pools[provider].error || blockedReason ||
      policy.currentHarness !== provider ||
      (provider === "codex" && (thread ? !isCodexAuthThread(thread) : draft?.codexModel?.providerId !== "openai")) ||
      (provider === "antigravity" && !agyModel));
    const poolRecommendedId = ranked.recommended?.id;
    const recommendedId = !noSuggestion && suggested.recommended?.id !== currentId ? suggested.recommended?.id : undefined;
    return {
      accounts: rows.map(account => {
        const membership = ids.includes(account.id);
        const selectable = eligible(account);
        const quota = safeSummary(summary(account, "recommend"));
        const currentVersion = version(account);
        const cachedWindows = windows(account);
        const canRefresh = refreshable(account);
        const refreshHint = membership && selectable && canRefresh && !pools[provider].error
          ? autoRefreshHint(provider, account.id, refreshVersion(account), cachedWindows.quotaFetchedAt, refreshReason(account))
          : {};
        return {
          id: account.id,
          name: account.name,
          inPool: membership,
          eligible: selectable,
          refreshable: canRefresh,
          canSwitch: membership && selectable && account.id !== currentId && !blockedReason && !pools[provider].error,
          ...(currentVersion ? { version: currentVersion } : {}),
          ...(quota ? { quota } : {}),
          quotaState: quota?.blocked || !selectable ? "blocked" : quota ? "known" : "unknown",
          ...cachedWindows,
          ...refreshHint,
        };
      }),
      ...(recommendedId ? { recommendedId } : {}),
      ...(poolRecommendedId && !pools[provider].error ? { poolRecommendedId } : {}),
      ...(currentId ? { currentId } : {}),
      ...(blockedReason ? { blockedReason } : {}),
    };
  }
  return {
    pools: safeMobileQuotaPools(pools),
    providers: {
      codex: project("codex", sources.codex, canSwitchCodexAccount, (a, purpose) => summarizeCodexPoolAccount(a, purpose, now), codexWindows, canRefreshCodexQuota, undefined, a => codexAutoRefreshReason(a, now), a => a.lastLogin),
      antigravity: project("antigravity", sources.antigravity, canSwitchAntigravityAccount, (a, purpose) => summarizeAntigravityPoolAccount(a, purpose, now, agyModel, sources.antigravityRefreshFailures?.has(a.id) ? { error: "quotaUnavailable" } : undefined), antigravityWindows, a => Boolean(a.connected && a.loginGeneration), a => a.loginGeneration,
        a => sources.antigravityRefreshFailures?.has(a.id) ? undefined : !a.quota ? "uncached" : antigravityQuotaResetIsDue(a.quota, now) ? "reset" : undefined),
      grok: project("grok", sources.grok, canSwitchGrokAccount, a => summarizeGrokPoolAccount(a, now, sources.grokRefreshFailures?.has(a.id) ? { ok: false, code: "quotaRequestFailed" } : resolveEffectiveGrokQuotaResult(undefined, a.quota)), grokWindows, a => Boolean(a.enabled && a.oauthExpiresAt && a.oauthExpiresAt > 0), a => a.updatedAt,
        a => sources.grokRefreshFailures?.has(a.id) ? undefined : !a.quota ? "uncached" : grokQuotaResetIsDue(a.quota, now) ? "reset" : undefined),
    },
    ...(policy.currentHarness ? { currentHarness: policy.currentHarness } : {}),
    initialTab: policy.initialTab,
    canSwitchHarness: policy.canSwitchHarness,
  };
}

/** Exact bound account for a conversation, or explicit draft account. The
 * empty first argument is allowed only with a real explicitly chosen account. */
export function resolveGrokQuotaReadTarget(
  threadId: unknown,
  accountId: unknown,
  findThread: (id: string) => Pick<ThreadSummary, "id" | "runtimeConfig"> | undefined,
  hasAccount: (id: string) => boolean,
): { threadId?: string; selectedId?: string } {
  if (threadId !== undefined && !string(threadId) && !(threadId === "" && accountId !== undefined))
    throw new Error("Grok 会话 ID 无效。");
  if (accountId !== undefined && (!string(accountId) || !hasAccount(String(accountId))))
    throw new Error("Grok 账号 ID 无效。");
  const thread = typeof threadId === "string" && threadId ? findThread(threadId) : undefined;
  if (threadId && !thread) throw new Error("Grok 会话 ID 无效。");
  if (thread && accountId !== undefined && accountId !== thread.runtimeConfig?.grokAccountId)
    throw new Error("当前会话的 Grok 账号已改变，请刷新后重试。");
  const selectedId = thread ? thread.runtimeConfig?.grokAccountId : typeof accountId === "string" ? accountId : undefined;
  return { ...(thread ? { threadId: thread.id } : {}), ...(selectedId ? { selectedId } : {}) };
}

/** The remote transport is authenticated by dispatchRemoteRequest. Do not
 * trust client whitespace or a client-supplied Mori flag for the actual target. */
export function assertMobileHarnessSwitchTarget(
  origin: { source: string } | undefined,
  payload: unknown,
  isMoriThread: (id: string) => boolean,
): void {
  const raw = record(payload)?.threadId;
  const id = typeof raw === "string" ? raw.trim() : "";
  if (origin?.source !== "mobile" || !id || isMoriThread(id))
    throw new Error("Cannot switch Harness for this conversation.");
}

export interface MobileQuotaBridgeDeps {
  store: QuotaPoolStore;
  listAccounts: () => Promise<MobileQuotaAccountSources>;
  resolveContext: (request: MobileQuotaRequest) => Promise<MobileQuotaContext>;
  publish: (pools: QuotaPoolsState) => void;
  now?: () => number;
}
export function registerMobileQuotaBridge(center: DesktopEventCenter, deps: MobileQuotaBridgeDeps): void {
  // Only remote paired mobile calls through the existing EventCenter admission.
  center.registerCommand(IPC_CHANNELS.quotaPoolsMobileSnapshot, async (args, origin) => {
    if (origin?.source !== "mobile") throw new Error("Mobile quota request requires a paired device.");
    const request = readMobileQuotaRequest(args[0]);
    const [sources, context] = await Promise.all([deps.listAccounts(), deps.resolveContext(request)]);
    if (request.threadId && !context.thread && !context.moriOwned) throw new Error("Conversation was not found.");
    return buildMobileQuotaSnapshot(deps.store.snapshot(), sources, context, deps.now?.() ?? Date.now());
  });
  center.registerCommand(IPC_CHANNELS.quotaPoolsMobileSetMember, async (args, origin) => {
    if (origin?.source !== "mobile") throw new Error("Mobile quota request requires a paired device.");
    const input = record(args[0]);
    const id = string(input?.id), provider = input?.provider;
    if (!id || !QUOTA_POOL_PROVIDERS.includes(provider as QuotaPoolProvider) || typeof input?.enabled !== "boolean" ||
      (input.expectedMember !== undefined && typeof input.expectedMember !== "boolean")) throw new Error("Invalid quota pool membership.");
    const selectedProvider = provider as QuotaPoolProvider;
    const sources = await deps.listAccounts();
    // No spoofed ID/provider membership. If a known account was deleted, the
    // desktop retains its existing management behavior; remote won't add it.
    if (!sources[selectedProvider].some(account => account.id === id)) throw new Error("Account was not found.");
    const current = deps.store.read(selectedProvider).includes(id);
    if (input.expectedMember !== undefined && current !== input.expectedMember && current !== input.enabled)
      throw new Error("Quota pool membership changed. Refresh and try again.");
    if (current === input.enabled) return safeMobileQuotaPools(deps.store.snapshot());
    const pools = deps.store.setMember(selectedProvider, id, input.enabled);
    deps.publish(pools);
    return safeMobileQuotaPools(pools);
  });
}
