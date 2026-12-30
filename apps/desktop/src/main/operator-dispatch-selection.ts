import type { BashReviewMode } from "../shared/bash-review-ui";
import {
  dispatchCandidates, hasCompatibleDispatchAccount,
  type OperatorDispatchCandidate,
  type OperatorDispatchDefaults,
  type ProjectProfileRecord,
} from "../shared/im-operator";
import type { ThinkingEffort } from "../shared/ipc";
import { compareDispatchQuota, type DispatchQuota } from "../shared/operator-dispatch-quota";
import type { RecommendedAccountPolicy } from "../shared/recommended-accounts";
import type { ResolvedRecommendedAccount } from "./recommended-account-resolver";

type Candidate = OperatorDispatchCandidate;
export type DispatchProbe = (
  candidate: Candidate,
  projectPath: string,
) => Promise<{ candidate: Candidate; quota: DispatchQuota; resolveModel?: () => Promise<string> }>;
export type DispatchSelection = OperatorDispatchDefaults & {
  reasoningEffort?: ThinkingEffort;
  antigravityThinkingLevel?: string;
  skipped: string[];
};

export function recommendedToDispatchSelection(
  resolved: ResolvedRecommendedAccount,
  bashReviewMode: BashReviewMode,
): DispatchSelection {
  if (resolved.provider === "codex") {
    return {
      coreKind: "codex",
      providerId: "openai",
      accountId: resolved.accountId,
      modelId: resolved.modelId,
      ...(resolved.reasoningEffort ? { reasoningEffort: resolved.reasoningEffort } : {}),
      bashReviewMode,
      skipped: resolved.skipped,
    };
  }
  if (resolved.provider === "antigravity") {
    return {
      coreKind: "acp",
      antigravityAccountId: resolved.accountId,
      modelId: resolved.modelId,
      ...(resolved.thinkingLevel ? { antigravityThinkingLevel: resolved.thinkingLevel } : {}),
      bashReviewMode,
      skipped: resolved.skipped,
    };
  }
  return {
    coreKind: "acp",
    grokAccountId: resolved.accountId,
    modelId: resolved.modelId,
    bashReviewMode,
    skipped: resolved.skipped,
  };
}

export async function selectDispatch(
  defaults: OperatorDispatchDefaults,
  projectPath: string,
  profile: ProjectProfileRecord | undefined,
  probe: DispatchProbe,
  explicit: Partial<Candidate> = {},
  resolveRecommended?: (policy: RecommendedAccountPolicy) => Promise<ResolvedRecommendedAccount>,
): Promise<DispatchSelection> {
  const resolved = projectDefaults(defaults, profile);
  const { bashReviewMode } = resolved;
  const effectiveRecommended = !Object.keys(explicit).length && dispatchRecommendation(defaults, profile);
  if (effectiveRecommended) {
    if (!resolveRecommended) throw new Error("派发推荐账号服务未就绪");
    const picked = await resolveRecommended(effectiveRecommended);
    return recommendedToDispatchSelection(picked, bashReviewMode);
  }
  // An explicit native ACP provider/model request narrows the existing
  // recommended route, instead of dropping its quota-based account selection
  // or quietly falling through to another provider/model. No pool is changed.
  const requestedAcp=explicit.acpAgentId??(explicit.antigravityThinkingLevel?"antigravity":undefined);
  if(requestedAcp){
    const exact={...explicit,coreKind:explicit.coreKind??"acp"} as Candidate;
    if(!hasCompatibleDispatchAccount(exact))throw Error("账号与 Harness 或服务商不匹配");
    if(!explicit.accountId&&!explicit.antigravityAccountId&&!explicit.grokAccountId&&dispatchRecommendation(defaults,profile)){
      if(!resolveRecommended)throw Error("派发推荐账号服务未就绪");
      const preset=dispatchRecommendation(defaults,profile)!.providers.find(p=>p.provider===requestedAcp);
      const modelId=explicit.modelId??preset?.modelId;
      const thinkingLevel=requestedAcp==="antigravity"?(explicit.antigravityThinkingLevel??(modelId===preset?.modelId?preset?.thinkingLevel:undefined)):undefined;
      const picked=await resolveRecommended({providers:[{provider:requestedAcp,...(modelId?{modelId}:{}),...(thinkingLevel?{thinkingLevel}:{})}]});
      if(picked.provider!==requestedAcp||(modelId&&picked.modelId!==modelId)||
         (thinkingLevel&&(picked.provider!=="antigravity"||picked.thinkingLevel!==thinkingLevel)))
        throw Error("推荐账号未能满足明确指定的 ACP 模型与思考强度");
      return recommendedToDispatchSelection(picked,bashReviewMode);
    }
  }
  let candidates = dispatchCandidates(resolved);
  if (Object.keys(explicit).length) {
    const kind =
      explicit.coreKind ??
      (explicit.grokAccountId || explicit.antigravityAccountId || requestedAcp
        ? "acp"
        : explicit.accountId
          ? "codex"
          : undefined);
    const matches = candidates.filter(
      (c) =>
        (!kind || c.coreKind === kind) &&
        (!explicit.providerId || c.providerId === explicit.providerId) &&
        (!explicit.accountId || c.accountId === explicit.accountId) &&
        (!explicit.grokAccountId || c.grokAccountId === explicit.grokAccountId) &&
        (!explicit.antigravityAccountId || c.antigravityAccountId === explicit.antigravityAccountId) &&
        (requestedAcp!=="antigravity"||!c.grokAccountId) && (requestedAcp!=="grok"||!c.antigravityAccountId),
    );
    candidates = matches.length
      ? matches.map((c) => ({ ...c, ...explicit }))
      : [{ coreKind: kind ?? resolved.coreKind, ...explicit }];
  }
  const results = await Promise.all(
    candidates.map(async (row, index) => {
      try {
        const { candidate, quota, resolveModel } = await probe(row, projectPath);
        if (quota.blocked) throw new Error(quota.blocked);
        return { candidate, quota, resolveModel, index };
      } catch (error) {
        return {
          reason: `#${index + 1} ${row.coreKind} · ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    }),
  );
  const skipped = results.flatMap((r) => (r.reason ? [r.reason] : []));
  const ready = results.flatMap((r) => (r.candidate ? [r] : []));
  const now = Date.now();
  ready.sort((a, b) => compareDispatchQuota(a.quota, b.quota, now) || a.index - b.index);
  for (const { candidate, resolveModel, index } of ready) {
    try {
      const resolvedModel = resolveModel ? { modelId: await resolveModel() } : {};
      return { ...candidate, ...resolvedModel, bashReviewMode, skipped };
    } catch (error) {
      skipped.push(
        `#${index + 1} ${candidate.coreKind} · ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  throw new Error(`无可用派发候选 · ${skipped.join("，")}`);
}

export function dispatchRecommendation(defaults: OperatorDispatchDefaults, profile?: ProjectProfileRecord) {
  const project = profile?.defaultDispatchMode === "recommended";
  if (!project && (profile?.defaultDispatchMode || hasPinnedProjectCandidate(profile) || defaults.dispatchMode !== "recommended"))
    return undefined;
  const policy = project ? profile.defaultRecommendedAccounts : defaults.recommendedAccounts;
  if (!policy?.providers.length) throw new Error("推荐派发缺少提供商，请检查派发设置。");
  return policy;
}

function hasPinnedProjectCandidate(profile?: ProjectProfileRecord): boolean {
  if (!profile) return false;
  return Boolean(
    profile.defaultCoreKind ||
    profile.defaultProviderId ||
    profile.defaultModelId ||
    profile.defaultAccountId ||
    profile.defaultAntigravityAccountId ||
    profile.defaultGrokAccountId,
  );
}

export function projectDefaults(
  defaults: OperatorDispatchDefaults,
  profile?: ProjectProfileRecord,
): OperatorDispatchDefaults {
  const bashReviewMode = profile?.defaultBashReviewMode ?? defaults.bashReviewMode;

  if (profile?.defaultDispatchMode === "recommended" && profile.defaultRecommendedAccounts) {
    return {
      coreKind: profile.defaultRecommendedAccounts.providers[0]?.provider === "codex" ? "codex" : "acp",
      dispatchMode: "recommended",
      recommendedAccounts: profile.defaultRecommendedAccounts,
      bashReviewMode,
    };
  }

  const project = profile && {
    coreKind: profile.defaultCoreKind,
    providerId: profile.defaultProviderId,
    modelId: profile.defaultModelId,
    accountId: profile.defaultAccountId,
    antigravityAccountId: profile.defaultAntigravityAccountId,
    grokAccountId: profile.defaultGrokAccountId,
  };
  if (project && Object.values(project).some(Boolean)) {
    const coreKind =
      project.coreKind ??
      (project.antigravityAccountId || project.grokAccountId
        ? "acp"
        : project.accountId
          ? "codex"
          : defaults.coreKind);
    return {
      coreKind,
      bashReviewMode,
      ...(project.providerId ? { providerId: project.providerId } : {}),
      ...(project.modelId ? { modelId: project.modelId } : {}),
      ...(project.accountId ? { accountId: project.accountId } : {}),
      ...(project.antigravityAccountId ? { antigravityAccountId: project.antigravityAccountId } : {}),
      ...(project.grokAccountId ? { grokAccountId: project.grokAccountId } : {}),
    };
  }
  return { ...defaults, bashReviewMode };
}
