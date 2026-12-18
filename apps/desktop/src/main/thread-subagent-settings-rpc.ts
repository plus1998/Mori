import type { CoreKind } from "@eco/runtime/core-runtime";
import type { CandidateModelView, ProviderConfigView } from "../shared/ipc";
import { parseProjectSubagentRoles, type ProjectSubagentModelRef } from "../shared/project-subagent-config";
import type {
  ProjectSubagentSettingsRequest, ProjectSubagentSettingsUpdate, ProjectSubagentSettingsView,
} from "../shared/project-subagent-settings";

export interface ThreadSubagentApiChoice {
  label: string;
  group: string;
  model: ProjectSubagentModelRef;
}

type HostView = ProjectSubagentSettingsView & { mobileApiChoices?: ThreadSubagentApiChoice[] };
type HostThread = { id: string; workspacePath: string; coreKind?: CoreKind };

type ThreadSettingsDeps = {
  getThread: (id: string) => HostThread | undefined;
  isBusy: (id: string) => boolean;
  get: (scope: ProjectSubagentSettingsRequest) => Promise<HostView>;
  save: (update: ProjectSubagentSettingsUpdate) => Promise<HostView>;
};

function supported(coreKind: CoreKind | undefined): coreKind is "codex" | "claude" | "pi" {
  return coreKind === "codex" || coreKind === "claude" || coreKind === "pi";
}

function parseInput(value: unknown, additionalKeys: readonly string[]) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("SubAgents 会话配置参数无效。");
  const record = value as Record<string, unknown>;
  const allowed = new Set(["threadId", ...additionalKeys]);
  const threadId = record.threadId;
  if (Object.keys(record).some(key => !allowed.has(key)) ||
      !Object.hasOwn(record, "threadId") || typeof threadId !== "string" ||
      !threadId || threadId.length > 256 || threadId.trim() !== threadId || /[\x00-\x1f\x7f]/u.test(threadId)) {
    throw new Error("SubAgents 只能配置指定的当前会话。");
  }
  return { record, threadId };
}

/** Only a display projection; the exact candidate and permission checks stay in the normal host save. */
export function threadSubagentApiChoices(
  candidates: readonly CandidateModelView[],
  eligibleCandidateIds: readonly string[],
  providers: readonly ProviderConfigView[],
): ThreadSubagentApiChoice[] {
  const eligible = new Set(eligibleCandidateIds);
  const byProvider = new Map(providers.map(provider => [provider.id, provider]));
  return candidates.filter(candidate => eligible.has(candidate.id)).map(candidate => {
    const provider = byProvider.get(candidate.providerId);
    const endpoint = provider?.endpoints?.find(entry => entry.id === candidate.endpointId);
    const group = provider?.name ?? candidate.providerId;
    return {
      label: candidate.displayName || candidate.modelId,
      group: endpoint?.name ? `${group} · ${endpoint.name}` : group,
      model: { providerId: candidate.providerId, modelId: candidate.modelId, candidateModelId: candidate.id },
    };
  });
}

export function presentThreadSubagents(view: HostView, id: string, busy: boolean) {
  // No role prompt/template, API endpoint URL, workspace path, or raw provider records cross this RPC.
  return {
    supported: true as const, threadId: id, coreKind: view.coreKind, busy,
    revision: view.revision, roles: view.roles,
    definitions: view.definitions.map(({ roleId, name, source }) => ({ roleId, name, source })),
    issues: view.issues, capability: view.capability,
    modelChoices: view.mobileApiChoices ?? [],
    codexLoginChoices: view.codexLoginChoices,
    codexGatewayChoices: view.codexGatewayChoices,
    codexGatewayOAuthPending: view.codexGatewayOAuthPending,
    codexApplication: view.codexApplication,
  };
}

/** Paired mobile never gets the project editor. The host derives every write scope from a real conversation. */
export function createThreadSubagentSettingsRpc(deps: ThreadSettingsDeps) {
  function requireThread(threadId: string) {
    const thread = deps.getThread(threadId);
    if (!thread || thread.id !== threadId) throw new Error("找不到这个 SubAgents 会话。");
    return thread;
  }

  return {
    async get(payload: unknown) {
      const { threadId } = parseInput(payload, []);
      const thread = requireThread(threadId);
      if (!supported(thread.coreKind)) return { supported: false as const, threadId, coreKind: thread.coreKind ?? null };
      const view = await deps.get({ threadId, workspacePath: thread.workspacePath, coreKind: thread.coreKind });
      return presentThreadSubagents(view, threadId, deps.isBusy(threadId));
    },

    async save(payload: unknown) {
      const { record, threadId } = parseInput(payload, ["expectedRevision", "roles", "restoreAppliedCodex"]);
      const expectedRevision = record.expectedRevision;
      const roles = parseProjectSubagentRoles(record.roles);
      if (typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) ||
          expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER || !roles ||
          (Object.hasOwn(record, "restoreAppliedCodex") && record.restoreAppliedCodex !== true)) {
        throw new Error("SubAgents 会话配置无效；未保存。");
      }
      const thread = requireThread(threadId);
      if (!supported(thread.coreKind)) throw new Error("此 Harness 的角色由原生运行时管理。");
      const view = await deps.save({
        threadId, workspacePath: thread.workspacePath, coreKind: thread.coreKind, expectedRevision, roles,
        ...(record.restoreAppliedCodex === true ? { restoreAppliedCodex: true as const } : {}),
      });
      return presentThreadSubagents(view, threadId, deps.isBusy(threadId));
    },
  };
}
