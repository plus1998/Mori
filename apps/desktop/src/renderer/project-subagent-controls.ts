import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ModelRef } from "../shared/ipc";
import type { AgentModelControls } from "./ComposerAgentModels";
import type { ComposerAgentModelLabel } from "./composer-agent-model-labels";
import type { ComposerCapabilityReference } from "../shared/composer-capability-references";
import { formatModelDisplayName } from "../shared/model-id";
import { canMentionSubagentName } from "../shared/mori-subagent-mention";
import { roleHints } from "./composer-subagent-list";

import type {
  ProjectSubagentSettingsRequest as Scope,
  ProjectSubagentSettingsView as Snapshot,
  ProjectSubagentSettingsUpdate as Save,
} from "../shared/project-subagent-settings";

type ProjectSubagentBridge = {
  getProjectSubagentSettings?: (scope: Scope) => Promise<Snapshot>;
  saveProjectSubagentSettings?: (selection: Save) => Promise<Snapshot>;
};
const bridge = () => window.eco as (typeof window.eco & ProjectSubagentBridge) | undefined;

/** The same scoped IDs shown by the role switches, not the old orchestration's model list. */
export function projectSubagentReferences(view: Snapshot | undefined, zh: boolean): ComposerCapabilityReference[] {
  if (!view?.capability.canDispatch) return [];
  const enabled = new Map(view.roles.filter(role => role.enabled).map(role => [role.roleId, role]));
  const invalid = new Set(view.issues.map(issue => issue.roleId));
  const hints = roleHints(view.definitions.map(def => ({
    id: def.roleId, name: def.name, ...(def.description ? { description: def.description } : {}),
  })));
  return view.definitions.flatMap(def => {
    const selected = enabled.get(def.roleId);
    if (!selected || invalid.has(def.roleId) || !canMentionSubagentName(def.name)) return [];
    const model = selected.selection.mode === "explicit" ? formatModelDisplayName(selected.selection.model.modelId)
      : zh ? "跟随主模型" : "Follow main model";
    const source = def.source === "codex-native" ? (zh ? "Codex 内置" : "Built into Codex")
      : def.source === "claude-native" ? (zh ? "Claude 内置" : "Built into Claude") : hints.get(def.roleId);
    return [{ kind: "subagent", id: def.roleId, label: def.name, detail: source ? `${source} · ${model}` : model,
      searchTerms: `子代理 subagent SubAgents ${def.description ?? ""}` }];
  });
}

export function useProjectSubagentControls({
  workspacePath,
  coreKind,
  threadId,
  previewModel,
  enabled,
  refreshEpoch,
  zh,
}: {
  workspacePath: string | undefined;
  coreKind: Scope["coreKind"];
  threadId: string | undefined;
  previewModel: ModelRef | undefined;
  enabled: boolean;
  refreshEpoch: object;
  zh: boolean;
}) {
  const payload = JSON.stringify(workspacePath ? {
    workspacePath, coreKind, ...(threadId ? { threadId } : {}),
    ...(previewModel ? { mainModel: previewModel } : {}),
  } : null);
  const scope = useMemo(() => JSON.parse(payload) as Scope | null, [payload]);
  const [staged, setStaged] = useState<{ scope: Scope; view: Snapshot }>();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ scope: Scope; message: string }>();
  const [refresh, bumpRefresh] = useState(0);
  const mutation = useRef(false);
  const generation = useRef(0);
  const current = useRef(scope);
  current.current = scope;
  useEffect(() => {
    const eco = bridge();
    if (!enabled || !scope || mutation.current) return;
    let alive = true;
    const request = ++generation.current;
    setFailure(undefined);
    const failed = () => {
      if (alive && generation.current === request) {
        setStaged(undefined);
        setFailure({ scope, message: zh ? "无法读取 SubAgents 选择。" : "Could not load SubAgents selections." });
      }
    };
    if (!eco?.getProjectSubagentSettings) failed();
    else void eco.getProjectSubagentSettings(scope).then((view) => {
      if (alive && generation.current === request) setStaged(previous =>
        previous?.scope === scope && previous.view.revision > view.revision ? previous : { scope, view });
    }, failed);
    return () => { alive = false; };
  }, [scope, enabled, refresh, refreshEpoch, zh]);
  const view = staged && staged.scope === scope ? staged.view : undefined;
  const error = failure?.scope === scope ? failure.message : undefined;
  const save = useCallback(async (roles: Save["roles"], restoreAppliedCodex = false) => {
    const eco = bridge();
    if (!view || !scope || mutation.current || !eco?.saveProjectSubagentSettings) return;
    mutation.current = true;
    ++generation.current;
    setPending(true);
    setFailure(undefined);
    try {
      const next = await eco.saveProjectSubagentSettings({
        ...scope, roles, expectedRevision: view.revision,
        ...(restoreAppliedCodex ? { restoreAppliedCodex: true as const } : {}),
      });
      if (current.current === scope) setStaged({ scope, view: next });
    } catch (caught) {
      const fallback = zh ? "未能保存 SubAgents 配置，请重试。" : "SubAgents settings were not saved. Try again.";
      const details = caught instanceof Error ? caught.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, "") : "";
      const message = details && /Codex|SubAgents|会话|项目/u.test(details) ? details : fallback;
      if (current.current === scope) setFailure({ scope, message });
      throw new Error(message);
    } finally {
      mutation.current = false;
      setPending(false);
      if (current.current !== scope) bumpRefresh((n) => n + 1);
    }
  }, [scope, view, zh]);

  const issueLabels = Object.fromEntries((view?.issues ?? []).map(({ roleId, code }) => [
    roleId, subagentIssueText(code, zh),
  ]));
  const enabledByRole = Object.fromEntries((view?.roles ?? []).map((r) => [r.roleId, r.enabled]));
  const hasNativeCodex = view?.definitions.some(role => role.source === "codex-native") ?? false;
  const visible = (roleId: string, nativeCodex = false) => coreKind !== "codex" || !threadId ||
    nativeCodex || view?.capability.canEditExistingCodexSession || enabledByRole[roleId] === true;
  const labels: ComposerAgentModelLabel[] = (view?.definitions ?? []).filter(r => visible(r.roleId, r.source === "codex-native")).map((r) => ({
    role: r.roleId, displayName: r.name, title: r.description ?? r.name, main: false,
    ...(r.source === "claude-native" ? { nativeClaude: true } : {}),
    ...(r.source === "codex-native" ? { nativeCodex: true } : {}),
  }));
  for (const row of view?.roles ?? []) {
    if (visible(row.roleId) && !labels.some((label) => label.role === row.roleId)) labels.push({
      role: row.roleId, displayName: zh ? "已移除的角色" : "Removed role",
      title: issueLabels[row.roleId] ?? (zh ? "角色已从设置移除" : "The role was removed from Settings"), main: false,
    });
  }
  const update = (roleId: string, operation: (before: Save["roles"][number]) => Save["roles"][number]) => {
    if (!view) return Promise.resolve();
    const before = view.roles.find((x) => x.roleId === roleId);
    if (!before && !view.definitions.some((x) => x.roleId === roleId)) return Promise.resolve();
    const next = operation(before ?? { roleId, enabled: false, selection: { mode: "follow-main" } });
    if (!view.capability.canEditModels && !view.capability.canSelectRoles &&
        !(view.capability.canDisableUnavailableRoles && before?.enabled && !next.enabled &&
          next.selection === before.selection && issueLabels[roleId])) return Promise.resolve();
    return save(before ? view.roles.map((x) => x.roleId === roleId ? next : x) : [...view.roles, next]);
  };
  const toggle = (roleId: string, enabled: boolean) => update(roleId, (before) => ({ ...before, enabled }));
  const selectable = view?.capability.canEditModels || view?.capability.canSelectRoles;
  const manage = view && (selectable || (coreKind === "codex" && !!threadId && (view.revision > 0 || hasNativeCodex)));
  const modelControls: AgentModelControls | undefined = manage ? {
    coreKind,
    canMention: view.capability.canDispatch && (coreKind !== "codex" || !threadId || view.revision > 0),
    ...(coreKind === "codex" && !!threadId && !selectable && hasNativeCodex ? { codexRosterReadOnly: true } : {}),
    ...(view.codexApplication ? { codexApplication: view.codexApplication } : {}),
    ...(view.codexApplication?.canRestorePrevious ? {
      restoreAppliedCodex: () => { void save(view.roles, true).catch(() => {}); },
    } : {}),
    ...(coreKind === "codex" && view.capability.canSelectRoles ? { canResetCodexModel: true } : {}),
    ...(view.capability.canRestrictCodexFeatures ? {
      shellDisabledByRole: Object.fromEntries(view.roles.map(role => [role.roleId, role.disabledCodexFeatures?.includes("shell_tool") ?? false])),
      onToggleShellRestriction: (roleId: string, disabled: boolean) => void update(roleId, (before) => {
        const { disabledCodexFeatures: _previous, ...rest } = before;
        return disabled ? { ...rest, disabledCodexFeatures: ["shell_tool"] } : rest;
      }).catch(() => {}),
    } : {}),
    ...(view.codexLoginChoices ? { codexLoginChoices: view.codexLoginChoices } : {}),
    ...(view.codexGatewayChoices ? { codexGatewayChoices: view.codexGatewayChoices } : {}),
    ...(view.codexGatewayOAuthPending?.length ? {
      codexGatewayOAuthPending: view.codexGatewayOAuthPending,
      loadCodexGatewayOAuthModels: async (accountId: string) => {
        const eco = bridge();
        if (!view.codexGatewayOAuthPending?.some(account => account.id === accountId) ||
            !eco?.chatGptSubscriptionAccountModelsList) return;
        // The existing account-model read runs only by explicit user action.
        await eco.chatGptSubscriptionAccountModelsList(accountId, false);
        if (current.current === scope) bumpRefresh(n => n + 1);
      },
    } : {}),
    eligibleCandidateIds: new Set(view.eligibleCandidateIds ?? []),
    enabled: Object.fromEntries(labels.map((x) => [x.role, enabledByRole[x.role] ?? false])),
    models: Object.fromEntries(view.roles.map((x) => [
      x.roleId, x.selection.mode === "explicit" ? x.selection.model : undefined,
    ])),
    issues: issueLabels,
    onSelect: (roleId, model) => !view.capability.canEditModels &&
      !(coreKind === "codex" && view.capability.canSelectRoles && !model)
      ? undefined : update(roleId, (before) => ({
      ...before,
      selection: model ? { mode: "explicit", model: {
        providerId: model.providerId, modelId: model.modelId,
        ...(model.candidateModelId ? { candidateModelId: model.candidateModelId } : {}),
        ...(model.accountId ? { accountId: model.accountId } : {}),
        ...(model.thinkingEffort ? { thinkingEffort: model.thinkingEffort } : {}),
        ...(model.codexReasoningEffort ? { codexReasoningEffort: model.codexReasoningEffort } : {}),
        ...(model.codexGatewayReasoningEffort ? { codexGatewayReasoningEffort: model.codexGatewayReasoningEffort } : {}),
        ...(model.endpointId ? { endpointId: model.endpointId } : {}),
        ...(model.endpointFingerprint ? { endpointFingerprint: model.endpointFingerprint } : {}),
      } } : { mode: "follow-main" },
    })),
    ...(view.capability.canDisableUnavailableRoles
      ? { onlyDisableRoleIds: new Set(Object.keys(issueLabels)) } : {}),
    ...(selectable || view.capability.canDisableUnavailableRoles
      ? { onToggle: (roleId: string, enabled: boolean) => void toggle(roleId, enabled).catch(() => {}) } : {}),
  } : undefined;
  return { view, error, pending, modelControls, toggle, labels, issueLabels, enabledByRole,
    recovering: Boolean(enabled && scope && !view && !error),
    hasPendingMutation: () => mutation.current,
    refresh: () => bumpRefresh(n => n + 1),
  };
}

export function subagentIssueText(code: string, zh: boolean): string {
  const singular: Record<string, [string, string]> = {
    "role-missing": ["角色已删除或不在当前编排中。", "This role no longer exists in the current orchestration."],
    "role-disabled": ["角色未开启。", "This role is off."],
    "role-reference-mismatch": ["点名与启用的角色不一致，请移除引用或重新点名。", "This mention does not match an enabled role. Remove it or pick the role again."],
    "candidate-missing": ["候选模型已不存在，请重新选择。", "This model no longer exists. Choose another one."],
    "provider-missing": ["供应商已不存在。", "The provider no longer exists."],
    "provider-disabled": ["供应商已停用。", "The provider is disabled."],
    "endpoint-mismatch": ["供应商端点已经改变。", "The provider endpoint has changed."],
    "endpoint-not-authorized": ["没有向此端点发送凭据的授权。", "This endpoint is not authorized to receive credentials."],
    "candidate-mismatch": ["候选模型与保存的线路不一致。", "The selected model no longer matches the saved route."],
    "main-unavailable": ["主模型不可用，无法继承。", "The main model is unavailable."],
    "account-missing": ["未选择所需的账号授权。", "The required account authorization is missing."],
    "unverified-route": ["当前主子模型组合尚未验证。", "This main model and SubAgents combination has not been verified."],
    "incompatible-route": ["此模型与当前主模型或 Harness 不兼容。", "This model is incompatible with the main model or Harness."],
    "claude-context-too-small": [
      "Claude 子代理的主子模型与全局上下文上限都须至少为 100k tokens。",
      "Claude SubAgents need at least 100k context tokens on both models and in the global limit.",
    ],
    "account-unavailable": ["绑定账号不可用。", "The selected account is unavailable."],
    "login-account-mismatch": ["此角色必须使用当前 Codex Login 账号。", "This role must use the current Codex Login account."],
    "login-provider-mismatch": ["Codex Login 的 SubAgents 不能使用其他提供商。", "Codex Login SubAgents cannot use another provider."],
    "login-model-catalog-unavailable": ["主模型列表尚未加载，请从主模型选择器更新。", "The main model list is not loaded. Refresh it from the main model picker."],
    "login-reasoning-effort-required": ["请为此模型选择支持的推理档位。", "Choose a supported reasoning effort for this model."],
    "gateway-reasoning-effort-unavailable": ["已选档位无法核验，请改为模型默认或重选。", "This effort can't be verified. Choose Model default or another effort."],
    "api-main-account-role": ["主模型使用 API，SubAgents 不能使用登录账号。", "SubAgents cannot use signed-in accounts when the main model uses an API."],
  };
  const pair = singular[code] ?? ["此线路尚不可用，请重选或取消勾选。", "This route is unavailable. Choose another one or disable this role."];
  return pair[zh ? 0 : 1];
}
