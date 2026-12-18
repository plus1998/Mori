import {
  dispatchCandidates,
  type OperatorDispatchCandidate,
  type OperatorDispatchDefaults,
  type ProjectProfileRecord,
} from "../shared/im-operator";
import type { DispatchQuota } from "../shared/operator-dispatch-quota";

type Candidate = OperatorDispatchCandidate;
export type DispatchProbe = (
  candidate: Candidate,
  projectPath: string,
) => Promise<{ candidate: Candidate; quota: DispatchQuota; resolveModel?: () => Promise<string> }>;
export type DispatchSelection = OperatorDispatchDefaults & { skipped: string[] };

export async function selectDispatch(
  defaults: OperatorDispatchDefaults,
  projectPath: string,
  profile: ProjectProfileRecord | undefined,
  probe: DispatchProbe,
  explicit: Partial<Candidate> = {},
): Promise<DispatchSelection> {
  const resolved = projectDefaults(defaults, profile);
  const { bashReviewMode } = resolved;
  let candidates = dispatchCandidates(resolved);
  if (Object.keys(explicit).length) {
    const kind =
      explicit.coreKind ??
      (explicit.cursorAccountId || explicit.antigravityAccountId
        ? "acp"
        : explicit.accountId
          ? "codex"
          : undefined);
    const matches = candidates.filter(
      (c) =>
        (!kind || c.coreKind === kind) &&
        (!explicit.providerId || c.providerId === explicit.providerId) &&
        (!explicit.accountId || c.accountId === explicit.accountId) &&
        (!explicit.cursorAccountId || c.cursorAccountId === explicit.cursorAccountId) &&
        (!explicit.antigravityAccountId || c.antigravityAccountId === explicit.antigravityAccountId),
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
  const reset = (q: DispatchQuota) => (q.resetAt && q.resetAt > now ? q.resetAt : Infinity);
  ready.sort(
    (a, b) =>
      Number(a.quota.weekly === undefined) - Number(b.quota.weekly === undefined) ||
      reset(a.quota) - reset(b.quota) ||
      a.index - b.index,
  );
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

export function projectDefaults(
  defaults: OperatorDispatchDefaults,
  profile?: ProjectProfileRecord,
): OperatorDispatchDefaults {
  const bashReviewMode = profile?.defaultBashReviewMode ?? defaults.bashReviewMode;

  const project = profile && {
    coreKind: profile.defaultCoreKind,
    providerId: profile.defaultProviderId,
    modelId: profile.defaultModelId,
    accountId: profile.defaultAccountId,
    antigravityAccountId: profile.defaultAntigravityAccountId,
    cursorAccountId: profile.defaultCursorAccountId,
  };
  if (project && Object.values(project).some(Boolean)) {
    const coreKind =
      project.coreKind ??
      (project.antigravityAccountId || project.cursorAccountId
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
      ...(project.cursorAccountId ? { cursorAccountId: project.cursorAccountId } : {}),
    };
  }
  return { ...defaults, bashReviewMode };
}
