import { UserFacingErrorText } from "./UserFacingErrorText";
import { CustomSelect } from "./components/CustomSelect";
import { ComposerMainModelPicker } from "./ComposerMainModelPicker";
import type { ModelRef } from "../shared/ipc";
import { Switch } from "./components/Switch";
import { ArrowLeft, AtSign, ChevronRight, CircleAlert, Info, Users, X } from "lucide-react";
import { canMentionSubagentName } from "../shared/mori-subagent-mention";
import type { CodexSubagentReasoningEffort } from "../shared/project-subagent-config";
import { isCodexGatewayReasoningEffort, type CodexGatewayReasoningEffort } from "../shared/codex-gateway-reasoning";
import type { CodexGatewaySubagentChoice, CodexLoginSubagentChoices, CodexSubagentApplication } from "../shared/project-subagent-settings";
import "./subagents-settings.css";
import { moveRoleFocus, ROLE_SEARCH_THRESHOLD, roleHints, RoleSearch } from "./composer-subagent-list";
import {
  Fragment,
  type ReactNode,
  type RefObject,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { SubagentEnabledSettings, SubagentRole } from "../shared/ipc";
import { formatModelDisplayName } from "../shared/model-id";
import { ComposerHoverTooltip } from "./ComposerHoverTooltip";
import type { ComposerAgentModelLabel } from "./composer-agent-model-labels";
import { ComposerAbovePanel } from "./ComposerAbovePanel";
import { COMPOSER_TOOLBAR_ICON_PX, COMPOSER_TOOLBAR_ICON_STROKE } from "./composer-icon-metrics";

function rowClassName(options: { subagent: boolean; enabled: boolean; main: boolean }): string {
  const parts = ["composer-agent-row"];
  if (options.main) {
    parts.push("is-main", "is-active");
    return parts.join(" ");
  }
  if (options.subagent) {
    parts.push(options.enabled ? "is-active" : "is-disabled");
  }
  return parts.join(" ");
}

interface ComposerAgentModelsProps {
  labels: ComposerAgentModelLabel[];
  modelControls?: AgentModelControls | undefined;
  subagentSettings: SubagentEnabledSettings | null;
  canEditSubagents: boolean;
  subagentSaving?: boolean | undefined;
  codexLogin?: boolean | undefined;
  showCodexProjectScope?: boolean | undefined;
  embedded?: boolean | undefined;
  onToggleSubagent?: (role: SubagentRole, enabled: boolean) => void;
  onMentionSubagent?: ((name: string, roleId: string) => void) | undefined;
  onOpenMultiAgents?: (() => void) | undefined;
  error?: string | undefined;
  loading?: boolean | undefined;
  onReload?: (() => void) | undefined;
}

export type AgentModelChoiceRef = ModelRef & {
  codexReasoningEffort?: CodexSubagentReasoningEffort;
  codexGatewayReasoningEffort?: CodexGatewayReasoningEffort;
  endpointId?: string;
  endpointFingerprint?: string;
};

export interface AgentModelControls {
  coreKind: string;
  codexRosterReadOnly?: boolean;
  canMention?: boolean;
  canResetCodexModel?: boolean;
  codexLoginChoices?: CodexLoginSubagentChoices;
  codexGatewayChoices?: readonly CodexGatewaySubagentChoice[];
  codexGatewayOAuthPending?: readonly { id: string; name: string }[];
  loadCodexGatewayOAuthModels?: (accountId: string) => Promise<void>;
  codexApplication?: CodexSubagentApplication;
  restoreAppliedCodex?: () => void;
  mainAccountId?: string | undefined;
  includeOAuth?: boolean | undefined;
  allowLogin?: boolean | undefined;
  enabled?: Readonly<Record<string, boolean>> | undefined;
  onToggle?: ((role: string, enabled: boolean) => void) | undefined;
  onlyDisableRoleIds?: ReadonlySet<string> | undefined;
  shellDisabledByRole?: Readonly<Record<string, boolean>> | undefined;
  onToggleShellRestriction?: ((role: string, disabled: boolean) => void) | undefined;
  allowedCustomProviderIds?: ReadonlySet<string> | undefined;
  eligibleCandidateIds?: ReadonlySet<string> | undefined;
  models: Readonly<Record<string, AgentModelChoiceRef | undefined>>;
  issues?: Readonly<Record<string, string>> | undefined;
  onSelect: (roleId: string, model: AgentModelChoiceRef | undefined) => void | Promise<void>;
}

function AgentModelChoice({ role, controls, disabled }: {
  role: string;
  controls: AgentModelControls;
  disabled: boolean;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const { i18n } = useTranslation();
  const model = controls.models[role];
  return <div ref={anchor} className="composer-agent-row-model composer-agent-model-edit"
    data-has-effort={Boolean(model?.thinkingEffort || model?.persistentMode)}>
    <ComposerMainModelPicker
      anchorRef={anchor}
      purpose="subagent"
      compactLabel
      coreKind={controls.coreKind}
      model={model}
      mainAccountId={controls.mainAccountId}
      includeOAuth={controls.includeOAuth ?? false}
      allowedCustomProviderIds={controls.allowedCustomProviderIds}
      eligibleCandidateIds={controls.eligibleCandidateIds}
      allowModelRefresh={false}
      localCatalogOnly
      allowLogin={controls.allowLogin ?? false}
      clearLabel={i18n.language === "zh-CN" ? "恢复跟随主模型" : "Follow main model"}
      emptyLabel={i18n.language === "zh-CN" ? "跟随主模型" : "Follow main model"}
      panelZIndex={11500}
      disabled={disabled}
      invalid={Boolean(controls.issues?.[role])}
      invalidLabel={controls.issues?.[role]}
      onSelect={(model) => controls.onSelect(role, model)}
      onClear={() => controls.onSelect(role, undefined)}
    />
    {controls.issues?.[role] ? <small role="status">{controls.issues[role]}</small> : null}
  </div>;
}

function CodexLoginSubagentModelChoice({ role, name, controls, disabled }: {
  role: string;
  name: string;
  controls: AgentModelControls;
  disabled: boolean;
}) {
  const { t, i18n } = useTranslation();
  const zh = i18n.language === "zh-CN";
  const current = controls.models[role];
  const choices = controls.codexLoginChoices;
  const [draftModelId, setDraftModelId] = useState<string>();
  const saved = current?.accountId === choices?.accountId
    ? choices?.models.find(entry => entry.id === current?.candidateModelId && entry.modelId === current?.modelId) : undefined;
  const active = (draftModelId && choices?.models.find(entry => entry.modelId === draftModelId)) || saved;
  const effort = draftModelId ? undefined : current?.codexReasoningEffort;
  const labelEffort = (value: CodexSubagentReasoningEffort) => {
    const names: Record<CodexSubagentReasoningEffort, [string, string]> = {
      none: ["关闭", "Off"], minimal: ["最少", "Minimal"], low: ["低", "Low"],
      medium: ["中", "Medium"], high: ["高", "High"], xhigh: ["极高", "Extra high"],
      max: ["Max", "Max"], ultra: ["Ultra", "Ultra"], persistent: ["Persistent", "Persistent"],
    };
    return names[value][zh ? 0 : 1];
  };
  function saveChoice(candidate: NonNullable<typeof active>, reasoning?: CodexSubagentReasoningEffort) {
    if (!choices) return;
    void Promise.resolve(controls.onSelect(role, {
      providerId: "openai", accountId: choices.accountId, modelId: candidate.modelId,
      candidateModelId: candidate.id, ...(reasoning ? { codexReasoningEffort: reasoning } : {}),
    })).then(() => setDraftModelId(undefined)).catch(() => {});
  }
  const error = controls.issues?.[role];
  const unavailable = "unavailable";
  return <div className="composer-agent-row-model composer-agent-model-edit">
    <CustomSelect
      className="composer-model-trigger composer-subagent-login-model"
      value={active ? `model:${active.modelId}` : current ? unavailable : ""}
      aria-label={`${name} · ${t("composer.route.subagentModel")}`}
      aria-invalid={Boolean(error)}
      disabled={disabled}
      onChange={event => {
        const picked = choices?.models.find(candidate => `model:${candidate.modelId}` === event.currentTarget.value);
        if (!picked) {
          setDraftModelId(undefined);
          void Promise.resolve(controls.onSelect(role, undefined)).catch(() => {});
        } else if (picked.defaultReasoningEffort) {
          saveChoice(picked, picked.defaultReasoningEffort);
        } else if (picked.supportedReasoningEfforts?.length) {
          setDraftModelId(picked.modelId);
        } else {
          saveChoice(picked);
        }
      }}>
      <option value="">{t("composer.subagentsFollowMain")}</option>
      {current && !active && <option value={unavailable} disabled>
        {formatModelDisplayName(current.modelId)}{zh ? "（不可用）" : " (unavailable)"}
      </option>}
      {choices?.models.map(entry => <option key={entry.modelId} value={`model:${entry.modelId}`}>
        {entry.displayName}{!entry.supportedReasoningEfforts?.length ? (zh ? "（继承主推理档位）" : " (inherits main effort)") : ""}
      </option>)}
    </CustomSelect>
    {!!active?.supportedReasoningEfforts?.length && <CustomSelect
      className="composer-model-trigger composer-subagent-login-model composer-subagent-login-effort"
      aria-label={`${name} · ${zh ? "推理档位" : "Reasoning effort"}`}
      value={effort && active.supportedReasoningEfforts.includes(effort) ? effort : ""}
      disabled={disabled}
      onChange={event => {
        const next = active.supportedReasoningEfforts?.find(value => value === event.currentTarget.value);
        if (next) saveChoice(active, next);
      }}>
      <option value="" disabled>{zh ? "选择推理档位" : "Choose reasoning effort"}</option>
      {active.supportedReasoningEfforts.map(value => <option key={value} value={value}>
        {labelEffort(value)}{value === active.defaultReasoningEffort ? (zh ? "（模型默认）" : " (model default)") : ""}
      </option>)}
    </CustomSelect>}
    {error && <small role="status"><UserFacingErrorText error={error} /></small>}
  </div>;
}

function CodexGatewaySubagentModelChoice({ role, name, controls, disabled }: {
  role: string;
  name: string;
  controls: AgentModelControls;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const current = controls.models[role];
  const choices = controls.codexGatewayChoices ?? [];
  const identity = (model: AgentModelChoiceRef) =>
    JSON.stringify([model.providerId, model.modelId, model.candidateModelId, model.accountId, model.endpointFingerprint]);
  const groups = new Map<string, { label: string; options: CodexGatewaySubagentChoice[] }>();
  for (const choice of choices) {
    const key = JSON.stringify([choice.source, choice.groupId]);
    const existing = groups.get(key);
    if (existing) existing.options.push(choice);
    else groups.set(key, { label: choice.source === "oauth" ? "ChatGPT OAuth · " + choice.group : choice.group,
      options: [choice] });
  }
  const groupNames = new Map<string, number>();
  const active = current && choices.find(choice => identity(choice.model) === identity(current));
  const selected = active ? identity(active.model) : undefined;
  const effort = current?.codexGatewayReasoningEffort;
  const efforts = active ? active.reasoningEfforts ?? [] : [];
  const invalidEffort = Boolean(effort && !efforts.includes(effort));
  const error = controls.issues?.[role];
  return <div className="composer-agent-row-model composer-agent-model-edit">
    <CustomSelect className="composer-model-trigger composer-subagent-login-model" value={selected ?? (current ? "unavailable" : "")}
      aria-label={name + " · " + t("composer.route.subagentModel")} aria-invalid={Boolean(error)}
      disabled={disabled} onChange={event => {
        const next = choices.find(choice => identity(choice.model) === event.currentTarget.value);
        void Promise.resolve(controls.onSelect(role, next?.model)).catch(() => {});
      }}>
      <option value="">{t("composer.subagentsFollowMain")}</option>
      {current && !selected && <option value="unavailable" disabled>{formatModelDisplayName(current.modelId)}</option>}
      {Array.from(groups, ([key, { label, options }]) => {
        const occurrence = (groupNames.get(label) ?? 0) + 1;
        groupNames.set(label, occurrence);
        return <optgroup key={key} label={occurrence === 1 ? label : `${label} · ${occurrence}`}>
          {options.map(choice => <option key={identity(choice.model)} value={identity(choice.model)}>{choice.label}</option>)}
        </optgroup>;
      })}
    </CustomSelect>
    {active && (efforts.length || effort ? <CustomSelect
      className="composer-model-trigger composer-subagent-login-model"
      aria-label={name + " · " + t("gatewayReasoning.label")} aria-invalid={invalidEffort}
      value={invalidEffort ? "unavailable" : effort ?? ""} disabled={disabled}
      onChange={event => {
        const value = event.currentTarget.value;
        if (value !== "" && (!isCodexGatewayReasoningEffort(value) || !efforts.includes(value))) return;
        void Promise.resolve(controls.onSelect(role, { ...active.model,
          ...(isCodexGatewayReasoningEffort(value) ? { codexGatewayReasoningEffort: value } : {}),
        })).catch(() => {});
      }}>
      <option value="">{t("gatewayReasoning.modelDefault")}</option>
      {invalidEffort && <option value="unavailable" disabled>{t("gatewayReasoning.unavailable")}</option>}
      {efforts.map(level => <option key={level} value={level}>{t("gatewayReasoning.effort." + level)}</option>)}
    </CustomSelect> : <small className="composer-agent-row-hint">{t("gatewayReasoning.unknown")}</small>)}
    {error && <small role="status"><UserFacingErrorText error={error} /></small>}
  </div>;
}

function CodexGatewayOAuthCatalog({ controls }: { controls: AgentModelControls }) {
  const { i18n } = useTranslation();
  const zh = i18n.resolvedLanguage?.startsWith("zh") ?? false;
  const [loading, setLoading] = useState<string>();
  const [error, setError] = useState(false);
  if (!controls.codexGatewayOAuthPending?.length || !controls.loadCodexGatewayOAuthModels) return null;
  return <details className="composer-role-note">
    <summary>{zh ? "载入已授权账号的模型" : "Load models for a connected account"}</summary>
    {controls.codexGatewayOAuthPending.map(account => <button type="button" key={account.id}
      className="composer-role-retry" disabled={Boolean(loading)}
      onClick={async () => {
        setLoading(account.id); setError(false);
        try { await controls.loadCodexGatewayOAuthModels?.(account.id); }
        catch { setError(true); }
        finally { setLoading(undefined); }
      }}>{account.name}{loading === account.id ? (zh ? " · 载入中…" : " · Loading…") : ""}</button>)}
    {error && <span role="status">{zh ? "未能载入账号模型，请在账号设置中检查授权。" :
      "Could not load models. Check authorization in account settings."}</span>}
  </details>;
}

function AgentRowContent({
  displayName,
  modelShort,
  nameAction,
  hint,
  status,
  switchControl,
  editor,
  inlineModel = false,
}: {
  displayName: string;
  modelShort: string;
  nameAction?: ReactNode;
  hint?: string | undefined;
  status?: string | undefined;
  switchControl?: ReactNode;
  editor?: ReactNode;
  inlineModel?: boolean;
}) {
  return (
    <>
      <span className="composer-agent-row-main">
        {nameAction ?? <span className="composer-agent-row-role">{displayName}</span>}
        {hint && <small className="composer-agent-row-hint" title={hint}>{hint}</small>}
        {editor || inlineModel ? null : <span className="composer-agent-row-model">{modelShort}</span>}
      </span>
      {editor ?? (inlineModel && <span className="composer-agent-row-model composer-subagents-row-model" title={modelShort}>{modelShort}</span>)}
      <span className="composer-agent-row-meta">
        {status ? <span className="composer-agent-row-status">{status}</span> : null}
        {switchControl}
      </span>
    </>
  );
}

function SubagentSwitchRows({
  labels,
  subagentSettings,
  canEditSubagents,
  subagentSaving,
  onToggleSubagent,
}: ComposerAgentModelsProps) {
  const { t } = useTranslation();
  const subagentLabels = labels.filter((label) => !label.main);

  return (
    <>
      {subagentLabels.map(({ role, displayName, modelId, subagentRole }) => {
        const enabled = subagentRole && subagentSettings ? subagentSettings[subagentRole] : true;
        const clickable = Boolean(canEditSubagents && subagentRole && subagentSettings && onToggleSubagent);
        const hasSwitch = Boolean(subagentRole);
        const modelShort = modelId?.trim() ? formatModelDisplayName(modelId) : t("common.notConfigured");

        return (
          <div key={role} className="composer-mcp-row">
            <div className="composer-mcp-row-main">
              <span className="composer-mcp-row-name">{displayName}</span>
              <span className="composer-mcp-row-transport">{modelShort}</span>
            </div>
            {hasSwitch && subagentRole ? (
              <Switch
                size="sm"
                title={t(enabled ? "composer.enabledNamed" : "composer.disabledNamed", {
                  name: displayName,
                })}
                checked={enabled}
                disabled={subagentSaving || !clickable}
                aria-label={t(enabled ? "composer.enabledAria" : "composer.disabledAria", {
                  name: displayName,
                })}
                onCheckedChange={() => onToggleSubagent?.(subagentRole, !enabled)}
              />
            ) : (
              <span className="composer-mcp-row-status">
                {enabled ? t("composer.enabled") : t("composer.disabled")}
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}

export function CodexSubagentApplicationStatus({ status, busy, onRestore }: {
  status: CodexSubagentApplication;
  busy: boolean;
  onRestore?: (() => void) | undefined;
}) {
  const { i18n } = useTranslation();
  const zh = i18n.language === "zh-CN";
  const labels = {
    pending: ["已保存，下一轮应用", "Saved. Applies on the next turn."],
    applied: ["已在原会话应用", "Applied to this conversation."],
    failed: ["应用未成功，原会话未更换。可重试本轮或恢复上一次配置。", "Could not apply settings. The original conversation is unchanged. Retry the turn or restore the last applied setup."],
  };
  return <div className="composer-role-note composer-subagent-application" data-phase={status.phase}>
    <span role={status.phase === "failed" ? "alert" : "status"}>{labels[status.phase][zh ? 0 : 1]}</span>
    {status.canRestorePrevious && onRestore && <button type="button" disabled={busy}
      className="composer-role-retry" onClick={onRestore}>{zh ? "恢复上一次配置" : "Restore last applied settings"}</button>}
  </div>;
}

export function AgentModelRows({
  labels,
  modelControls,
  subagentSettings,
  canEditSubagents,
  subagentSaving,
  onToggleSubagent,
  onMentionSubagent,
  query = "",
  rosterPanel = false,
}: ComposerAgentModelsProps & { query?: string; rosterPanel?: boolean }) {
  const { t } = useTranslation();
  const hints = roleHints(labels.filter(item => !item.main).map(item =>
    ({ id: item.role, name: item.displayName, description: item.title })));
  const filter = query.trim().toLowerCase();
  const claude = labels.some(item => item.nativeClaude);
  const nativeHeading = t(claude ? "composer.subagentsClaudeNative" : "composer.subagentsCodexNative");
  const matching = filter ? labels.filter(item => !item.main &&
    [item.displayName, item.title, hints.get(item.role), item.nativeCodex || item.nativeClaude ? nativeHeading : undefined]
      .some(value => value?.toLowerCase().includes(filter))) : labels;
  const native = matching.filter(item => item.nativeCodex || item.nativeClaude);
  const visible = native.length ? [...native, ...matching.filter(item => !item.nativeCodex && !item.nativeClaude)] : matching;
  if (filter && !visible.length) return <div className="composer-role-empty" role="status">{t("subagentSettings.noResults")}</div>;
  // Count all enabled names, not just the filtered results: searching cannot disambiguate a draft.
  const nameCounts = new Map<string, number>();
  for (const label of labels) {
    if (label.main || !modelControls?.enabled?.[label.role]) continue;
    const key = label.displayName.trim().toLowerCase();
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  return (
    <>
      {!rosterPanel && modelControls?.codexApplication && <CodexSubagentApplicationStatus
        status={modelControls.codexApplication} busy={Boolean(subagentSaving)}
        {...(modelControls.restoreAppliedCodex ? { onRestore: modelControls.restoreAppliedCodex } : {})}
      />}
      {!rosterPanel && modelControls?.codexRosterReadOnly && <p className="composer-role-note">{t("composer.subagentsCodexReadonly")}</p>}
      {!rosterPanel && modelControls?.coreKind === "codex" && !modelControls.codexRosterReadOnly && visible.some(label => !label.main) && (
        <p className="composer-role-note">{t(modelControls.codexGatewayChoices?.length
          ? "composer.subagentsCodexRoutedTaskFormat" : "composer.subagentsCodexTaskFormat")}</p>
      )}
      {!rosterPanel && modelControls?.coreKind === "codex" && !filter && <CodexGatewayOAuthCatalog controls={modelControls} />}
      {visible.map(({ role, displayName, modelId, title, main, subagentRole, nativeCodex, nativeClaude }, index) => {
        const subagent = !main;
        const enabled = (subagent && modelControls?.enabled?.[role]) ?? (subagentRole && subagentSettings ? subagentSettings[subagentRole] : true);
        const toggleModel = subagent && modelControls?.onToggle &&
          (!modelControls.onlyDisableRoleIds || (enabled && modelControls.onlyDisableRoleIds.has(role)));
        const clickable = Boolean(canEditSubagents && (toggleModel || subagentRole && subagentSettings && onToggleSubagent));
        const provenModels = modelControls?.eligibleCandidateIds?.size ?? 0;
        const gatewayChoice = subagent && modelControls?.coreKind === "codex" && modelControls.codexGatewayChoices &&
          (modelControls.codexGatewayChoices.length > 0 || Boolean(modelControls.models[role]));
        const codexChoice = !gatewayChoice && subagent && modelControls?.coreKind === "codex" &&
          (Boolean(modelControls.codexLoginChoices?.models.length) ||
            (modelControls.canResetCodexModel && Boolean(modelControls.models[role])));
        const showPicker = !nativeClaude && subagent && modelControls && modelControls.coreKind !== "codex" &&
          (provenModels > 0 || Boolean(modelControls.models[role]));
        const savedModel = modelControls?.models[role]?.modelId;
        const modelShort = subagent && modelControls
          ? savedModel ? formatModelDisplayName(savedModel) : t("composer.subagentsFollowMain")
          : modelId?.trim() ? formatModelDisplayName(modelId) : t("common.notConfigured");
        const ambiguousName = (nameCounts.get(displayName.trim().toLowerCase()) ?? 0) > 1;
        const canMention = onMentionSubagent && subagent && enabled &&
          (provenModels > 0 || modelControls?.canMention === true) &&
          (!ambiguousName || modelControls?.canMention === true) &&
          canEditSubagents && !subagentSaving && !modelControls?.issues?.[role] && canMentionSubagentName(displayName);
        const issue = subagent && modelControls?.issues?.[role];
        const className = rowClassName({ subagent, enabled, main: main });
        const hint = hints.get(role);
        const accessibleName = hint ? `${displayName} · ${hint}` : displayName;
        const shellRestricted = modelControls?.shellDisabledByRole?.[role] === true;
        const shellRestriction = subagent && modelControls?.onToggleShellRestriction
          ? <button type="button" className="composer-role-shell-limit" aria-pressed={shellRestricted}
              aria-label={t("composer.subagentsDisableShellNamed", { name: accessibleName })}
              title={t(shellRestricted ? "composer.subagentsShellInherit" : "composer.subagentsShellDisable")}
              disabled={!canEditSubagents || Boolean(subagentSaving)}
              onClick={() => modelControls.onToggleShellRestriction?.(role, !shellRestricted)}>
              {t("composer.subagentsShellLabel")}
            </button> : null;
        const switchControl = subagentRole || toggleModel ? (
          <Switch
            size="sm"
            title={t(enabled ? "composer.enabledNamed" : "composer.disabledNamed", {
              name: accessibleName,
            })}
            checked={enabled}
            disabled={subagentSaving || !clickable}
            aria-label={t(enabled ? "composer.enabledAria" : "composer.disabledAria", {
              name: accessibleName,
            })}
            onCheckedChange={() => {
              if (modelControls?.onToggle) modelControls.onToggle(role, !enabled);
              else if (subagentRole) onToggleSubagent?.(subagentRole, !enabled);
            }}
          />
        ) : undefined;

        return (
          <Fragment key={role}>
            {native.length > 0 && (index === 0 || index === native.length) && (
              <div className="composer-role-group-title">{index === 0 ? nativeHeading : t(claude ? "composer.subagentsCustom" : "composer.subagentsMoriRoles")}</div>
            )}
            <div className={className} tabIndex={rosterPanel ? -1 : undefined} title={nativeCodex
              ? t("composer.subagentsCodexNative." + displayName, { defaultValue: title }) : title}>
              <AgentRowContent
                displayName={displayName}
                hint={hint}
                modelShort={modelShort}
                inlineModel={rosterPanel}
                nameAction={canMention ? <button type="button" className="composer-agent-row-role composer-subagent-mention"
                  aria-label={t("composer.subagentsUseNamed", { name: accessibleName })}
                  title={t("composer.subagentsUseNamed", { name: accessibleName })}
                  onClick={() => onMentionSubagent(displayName, role)}>
                  <span>{displayName}</span><AtSign size={12} aria-hidden />
                </button> : ambiguousName && enabled && onMentionSubagent ?
                  <span className="composer-agent-row-role is-ambiguous" title={t("composer.subagentsAmbiguous")}>
                    <span>{displayName}</span><CircleAlert size={13} aria-label={t("composer.subagentsAmbiguous")} />
                  </span> : undefined}
                editor={gatewayChoice && modelControls ? <CodexGatewaySubagentModelChoice role={role} name={accessibleName}
                  controls={modelControls} disabled={!canEditSubagents || Boolean(subagentSaving)} /> :
                  codexChoice && modelControls ? <CodexLoginSubagentModelChoice role={role} name={accessibleName}
                  controls={modelControls} disabled={!canEditSubagents || Boolean(subagentSaving)} /> :
                  showPicker && modelControls ? <AgentModelChoice role={role} controls={modelControls}
                    disabled={!canEditSubagents || Boolean(subagentSaving)} /> :
                    issue ? <small className="composer-agent-row-model" role="status">{issue}</small> : undefined}
                status={main ? t("settings.models.mainAgent") : undefined}
                switchControl={shellRestriction
                  ? <span className="composer-role-switch-group">{shellRestriction}{switchControl}</span>
                  : switchControl}
              />
            </div>
          </Fragment>
        );
      })}
      {rosterPanel && modelControls?.coreKind === "codex" && !filter && <CodexGatewayOAuthCatalog controls={modelControls} />}
    </>
  );
}

export function ComposerAgentModelsCardBody(props: ComposerAgentModelsProps) {
  const { t } = useTranslation();
  if (props.embedded) {
    return (
      <div className="composer-agent-models-card-body is-embedded">
        <div className="composer-agents-list">
          <SubagentSwitchRows {...props} />
        </div>
      </div>
    );
  }

  const subagentLabels = props.labels.filter((label) => !label.main);
  const enabledSubagents = subagentLabels.filter(
    ({ role, subagentRole }) => props.modelControls?.enabled?.[role] ?? (!subagentRole || !props.subagentSettings || props.subagentSettings[subagentRole]),
  ).length;
  const totalSubagents = subagentLabels.length;
  const summary = totalSubagents > 0 ? `${enabledSubagents}/${totalSubagents}` : String(props.labels.length);

  return (
    <div className="composer-agent-models-card-body">
      <div className="composer-agents-popover-header">
        <span>{t("composer.subagents")}</span>
        <span>{summary}</span>
      </div>
      <div className="composer-agents-list">
        <AgentModelRows {...props} />
      </div>
    </div>
  );
}

export function SubagentRosterFeedback({ loading, error, empty, onReload }: {
  loading?: boolean | undefined; error?: string | undefined; empty?: boolean | undefined;
  onReload?: (() => void) | undefined;
}) {
  const { i18n } = useTranslation();
  const zh = i18n.language === "zh-CN";
  if (error) return <div className="composer-role-empty" role="alert"><UserFacingErrorText error={error} />{" "}
    {onReload && <button type="button" className="composer-role-retry" onClick={onReload}>{zh ? "重新读取" : "Reload"}</button>}
  </div>;
  if (loading) return <p className="composer-role-empty" role="status">{zh ? "正在读取 SubAgents…" : "Loading SubAgents…"}</p>;
  if (empty) return <p className="composer-role-empty" role="status">{zh ? "没有可用的 SubAgents。" : "No SubAgents available."}</p>;
  return null;
}

export function ComposerSubagentsTrigger({ buttonRef, compact, open, status, onOpen }: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  compact?: boolean | undefined;
  open: boolean;
  status: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  return <span className="composer-agents-control">
    <ComposerHoverTooltip content={t("composer.subagents")} disabled={open}>
      <button
        ref={buttonRef}
        type="button"
        className={`composer-context-trigger composer-agents-trigger${compact ? " is-compact" : ""}${open ? " is-active" : ""}`}
        aria-label={t("composer.subagentsMenuSummary", { status })}
        aria-haspopup="dialog"
        aria-controls={open ? "composer-subagents-menu" : undefined}
        aria-expanded={open}
        onClick={onOpen}
      >
        <Users size={COMPOSER_TOOLBAR_ICON_PX} strokeWidth={COMPOSER_TOOLBAR_ICON_STROKE}
          aria-hidden className="composer-context-trigger-icon" />
        <span className="composer-context-trigger-label">{t("composer.subagents")}</span>
      </button>
    </ComposerHoverTooltip>
  </span>;
}

export function useSubagentRosterStatus({ enabledCount, loading, error }: {
  enabledCount?: number | undefined; loading?: boolean | undefined; error?: string | undefined;
}): string {
  const { t } = useTranslation();
  if (enabledCount === undefined) return t(error ? "composer.subagentsMenuUnavailable" :
    loading ? "composer.subagentsMenuLoading" : "composer.subagentsMenuUnconfigured");
  return enabledCount ? t("composer.subagentsMenuEnabled", { count: enabledCount })
    : t("composer.subagentsMenuOff");
}

export function ComposerSubagentsPanel({
  anchorRef, triggerRef, onBack, onClose, ...body
}: ComposerAgentModelsProps & {
  anchorRef: RefObject<HTMLElement | null>;
  triggerRef: RefObject<HTMLElement | null>;
  onBack?: (() => void) | undefined;
  onClose: () => void;
  enabledCount?: number | undefined;
  readOnly?: boolean | undefined;
  sessionScope?: boolean | undefined;
  canContinueWithoutUnavailable?: boolean | undefined;
}) {
  const { t } = useTranslation();
  return <ComposerAbovePanel
    id="composer-subagents-menu"
    anchorRef={anchorRef}
    triggerRef={triggerRef}
    width={380}
    minHeight={180}
    fitWindow
    className="composer-agents-popover composer-role-picker composer-subagents-menu"
    label={t("composer.subagents")}
    onClose={onClose}
  >
    <ComposerSubagentRosterBody {...body} onClose={onClose} onBack={onBack} />
  </ComposerAbovePanel>;
}

export function ComposerSubagentRosterBody({
  labels, enabledCount, loading, error, onReload, readOnly, sessionScope, canContinueWithoutUnavailable,
  onBack, onClose, onOpenMultiAgents, modelControls, codexLogin, showCodexProjectScope, ...rows
}: ComposerAgentModelsProps & {
  enabledCount?: number | undefined;
  readOnly?: boolean | undefined;
  sessionScope?: boolean | undefined;
  canContinueWithoutUnavailable?: boolean | undefined;
  onBack?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [info, setInfo] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const subagentLabels = labels.filter(label => !label.main);
  const rosterStatus = useSubagentRosterStatus({ enabledCount, loading, error });
  const updateQuery = (value: string) => {
    if (listRef.current) listRef.current.scrollTop = 0;
    setQuery(value);
  };
  const canSearch = subagentLabels.length > ROLE_SEARCH_THRESHOLD;
  const hasUnverifiedLoginModels = !loading && !error && modelControls?.codexLoginChoices?.models.length === 0;
  const phase = modelControls?.codexApplication?.phase;
  const codex = modelControls?.coreKind === "codex";
  const help = [
    codex && t(rows.onMentionSubagent && modelControls.canMention
      ? "composer.subagentsCodexDispatchWithMention" : "composer.subagentsCodexDispatch"),
    readOnly && t("composer.subagentsCodexReadonly"),
    sessionScope && t("composer.subagentsCodexSessionScope"),
    showCodexProjectScope && t("composer.subagentsCodexProjectScope"),
    codexLogin && t("composer.subagentsCodexLoginOnly"),
    hasUnverifiedLoginModels && t("composer.codexSubagentCatalogUnavailable"),
    codex && modelControls.canMention && t(modelControls.codexGatewayChoices?.length
      ? "composer.subagentsCodexRoutedTaskFormat" : "composer.subagentsCodexTaskFormat"),
  ].filter((line): line is string => typeof line === "string" && Boolean(line));
  return <div className="composer-subagents-pane" onKeyDown={event => {
    if (event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
    if (event.key === "Escape" && (query || info)) {
      event.preventDefault();
      event.stopPropagation();
      if (query) updateQuery("");
      else setInfo(false);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "f" && canSearch) {
      event.preventDefault();
      searchRef.current?.querySelector("input")?.select();
      return;
    }
    if (listRef.current) moveRoleFocus(event, listRef.current, ".composer-agent-row:not(.is-main)");
  }}>
    <header className="composer-subagents-pane-header">
      {onBack && <button type="button" className="composer-subagents-icon-button" data-panel-autofocus
        aria-label={t("composer.plus.back")} onClick={onBack}><ArrowLeft size={17} aria-hidden /></button>}
      <h2 tabIndex={onBack ? undefined : -1} data-panel-autofocus={onBack ? undefined : true}>{t("composer.subagents")}</h2>
      <div className="composer-subagents-pane-state">
        <span data-roster-status={enabledCount === undefined ? "unresolved" : enabledCount ? "enabled" : "off"}
          role="status">{rosterStatus}</span>
        {readOnly && <span className="composer-subagents-state-label">{t("composer.subagentsMenuReadOnly")}</span>}
        {phase === "pending" && <span className="composer-subagents-state-label" role="status"
          title={t("composer.subagentsMenuPendingHint")}>{t("composer.subagentsMenuPending")}</span>}
      </div>
      {help.length > 0 && <button type="button" className="composer-subagents-icon-button"
        aria-label={t("composer.subagentsMenuHelp")} aria-expanded={info} aria-controls={info ? "composer-subagents-help" : undefined}
        title={t("composer.subagentsMenuHelp")} onClick={() => setInfo(open => !open)}><Info size={16} aria-hidden /></button>}
      {onClose && <button type="button" className="composer-subagents-icon-button"
        aria-label={t("common.close")} onClick={onClose}><X size={17} aria-hidden /></button>}
    </header>
    {canSearch && <div className="composer-subagents-pane-search" ref={searchRef}>
      <RoleSearch value={query} onChange={updateQuery} />
    </div>}
    <div className="composer-agents-list" ref={listRef}>
      {info && <div id="composer-subagents-help" className="composer-subagents-pane-note">
        {help.map(line => <p key={line}>{line}</p>)}
      </div>}
      {phase === "failed" && modelControls?.codexApplication && <CodexSubagentApplicationStatus
        status={modelControls.codexApplication} busy={Boolean(rows.subagentSaving)}
        onRestore={modelControls.restoreAppliedCodex}
      />}
      {canContinueWithoutUnavailable && Object.keys(modelControls?.issues ?? {}).length > 0 &&
        <div className="composer-subagents-pane-note">
          {t("composer.subagentsContinueWithoutUnavailable")}{" "}
          {onReload && <button type="button" className="composer-role-retry" onClick={onReload}>
            {t("composer.antigravityRolesRetry")}
          </button>}
        </div>}
      <AgentModelRows {...rows} labels={subagentLabels} modelControls={modelControls} query={query} rosterPanel />
      {loading && subagentLabels.length === 0
        ? <div className="composer-subagents-loading" aria-hidden><i /><i /><i /></div>
        : <SubagentRosterFeedback error={error} empty={subagentLabels.length === 0 && enabledCount !== 0} onReload={onReload} />}
    </div>
    {onOpenMultiAgents && <button type="button" className="composer-subagents-multiagents"
      title={t("composer.subagentsCrossHarness")} onClick={onOpenMultiAgents}>
      MultiAgents <ChevronRight size={13} aria-hidden />
    </button>}
  </div>;
}
