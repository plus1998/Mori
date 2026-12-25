import type { PlanDelegationAgentOption } from "@eco/runtime/forced-plan-delegation";
import {
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Check,
  ChevronRight,
  CircleCheck,
  Copy,
  FolderGit2,
  LoaderCircle,
  Maximize2,
  Pause,
  Pencil,
  Play,
  Plus,
  Settings2,
  Square,
  Trash2,
  UsersRound,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { ModelRef } from "../shared/agent-orchestration";
import type { AntigravityAccountView, AntigravityModelCatalog, ModelSettingsSnapshot, ThreadRuntimeConfig } from "../shared/ipc";
import type { ProjectSubagentSettingsView } from "../shared/project-subagent-settings";
import {
  MULTI_AGENTS_CHANGED,
  resolveMultiAgentsTaskDisplayStatus,
  summarizeMultiAgentsTasks,
  type MultiAgentsConfig,
  type MultiAgentsMember,
  type MultiAgentsRun,
  type MultiAgentsSnapshot,
  type MultiAgentsTask,
  type MultiAgentsTaskDisplayStatus,
} from "../shared/multi-agents";
import { ComposerMainModelPicker } from "./ComposerMainModelPicker";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
  SettingsTextarea,
} from "./components/SettingsControls";
import { AccountScopePicker } from "./components/AccountScopePicker";
import { SettingsPage, SettingsSection } from "./components/SettingsPage";
import { SettingsResourceList, SettingsResourceRow } from "./components/SettingsResourceList";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import "./multi-agents.css";

export function useMultiAgentsSnapshot() {
  const [snapshot, setSnapshot] = useState<MultiAgentsSnapshot>({ configs: [], runs: [] });
  const [error, setError] = useState("");
  const request = useRef(0);
  const refresh = useCallback(async () => {
    if (!window.eco) return;
    const revision = ++request.current;
    try {
      const next = await window.eco.getMultiAgentsSnapshot();
      if (request.current === revision) {
        setSnapshot(next);
        setError("");
      }
    } catch (error) {
      if (request.current === revision) setError(String(error));
    }
  }, []);
  useEffect(() => {
    void refresh();
    const dispose = window.eco?.onThreadEvent((event) => {
      if (
        event &&
        typeof event === "object" &&
        "type" in event &&
        (event.type === MULTI_AGENTS_CHANGED || event.type === "thread.plan_execution_updated")
      )
        void refresh();
    });
    const changed = () => {
      void refresh();
    };
    window.addEventListener("multi-agents-configs-changed", changed);
    return () => {
      request.current++;
      dispose?.();
      window.removeEventListener("multi-agents-configs-changed", changed);
    };
  }, [refresh]);
  return { snapshot, error, refresh };
}

function memberConfig(base: ThreadRuntimeConfig, model?: ModelRef): ThreadRuntimeConfig {
  const next = structuredClone(base);
  delete next.resolvedOrchestrationSnapshot;
  delete next.mainAgentModelOverride;
  delete next.grokAccountId;
  delete next.grokModelId;
  delete next.antigravityAccountId;
  delete next.antigravityLoginGeneration;
  delete next.antigravityModelId;
  delete next.antigravityThinkingLevel;
  next.sessionMode = "agent";
  next.subagentEnabled = { explore: false, architect: false, coder: false, reviewer: false, tester: false };
  next.orchestrationSelection = {
    mainPrompt: { mode: "builtin" },
    subagents: { mode: "none" },
    ...(model ? { mainModel: model } : {}),
  };
  return next;
}

const harnessLabels = { codex: "Codex", claude: "Claude Code", pi: "π", acp: "Grok · ACP", antigravity: "Antigravity · ACP" };
const harnessIcons = { codex: "codex.ico", claude: "claude-code.ico", pi: "pi.svg", acp: "grok.ico", antigravity: "gemini.png" };

function memberHarness(member: MultiAgentsMember) {
  return member.coreKind === "acp" && (member.autoSelectAntigravityAccount || member.runtimeConfig.antigravityAccountId !== undefined)
    ? "antigravity"
    : member.coreKind;
}

function AntigravityMemberPicker({ member, accounts, accountsError, onChange }: {
  member: MultiAgentsMember;
  accounts: AntigravityAccountView[] | undefined;
  accountsError: string;
  onChange: (member: MultiAgentsMember) => void;
}) {
  const { t } = useTranslation();
  const [models, setModels] = useState<AntigravityModelCatalog["models"]>();
  const [error, setError] = useState("");
  const config = member.runtimeConfig;
  const auto = member.autoSelectAntigravityAccount;
  const accountId = config.antigravityAccountId ?? "";
  const scopeIds = member.antigravityAccountIds;
  const scopeKey = scopeIds?.join(",") ?? "";
  const connected = accounts?.some(account => account.id === accountId);
  const readyAccounts = accounts?.filter(account => Boolean(account.loginGeneration)) ?? [];
  const scopedReadyAccounts = scopeIds?.length
    ? readyAccounts.filter(account => scopeIds.includes(account.id))
    : readyAccounts;
  useEffect(() => {
    if (!accounts || (!auto && !accountId)) return;
    const scope = scopeIds?.length ? new Set(scopeIds) : undefined;
    const candidates = accounts.filter(account =>
      auto ? Boolean(account.loginGeneration) && (!scope || scope.has(account.id)) : account.id === accountId,
    );
    if (!candidates.length) {
      setModels([]);
      setError("");
      return;
    }
    let disposed = false;
    // Catalogs can differ by subscription. Keep each selectable model once, in account order.
    void Promise.allSettled(candidates.map(account => window.eco!.listAntigravityModels(account.id))).then(results => {
      if (disposed) return;
      const choices = new Map<string, AntigravityModelCatalog["models"][number]>();
      const errors: string[] = [];
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          errors.push(`${candidates[index]!.name} · ${String(result.reason)}`);
          return;
        }
        for (const model of result.value.models) if (!choices.has(model.id)) choices.set(model.id, model);
      });
      setModels([...choices.values()]);
      setError(errors.join(" · "));
    });
    return () => { disposed = true; };
  }, [accounts, accountId, auto, scopeKey]);
  const displayError = accountsError || error;
  return (
    <div className="multi-agents-antigravity">
      <SettingsSelect aria-label={t("moriUi.assistant.selectAccount")} value={auto ? "auto" : accountId}
        onChange={event => {
          setError("");
          setModels(undefined);
          const autoSelectAntigravityAccount = event.target.value === "auto";
          const runtimeConfig = memberConfig(config);
          if (!autoSelectAntigravityAccount) runtimeConfig.antigravityAccountId = event.target.value;
          else if (config.antigravityModelId) runtimeConfig.antigravityModelId = config.antigravityModelId;
          const { antigravityAccountIds: _dropped, ...rest } = member;
          onChange({
            ...rest,
            autoSelectAntigravityAccount,
            ...(autoSelectAntigravityAccount && member.antigravityAccountIds?.length
              ? { antigravityAccountIds: member.antigravityAccountIds }
              : {}),
            runtimeConfig,
          });
        }}>
        <option value="" disabled>{t("moriUi.assistant.selectAccount")}</option>
        <option value="auto">{t("multiAgents.autoSelectAccount")}</option>
        {accountId && accounts && !connected && <option disabled value={accountId}>{accountId} · {t("multiAgents.unavailable")}</option>}
        {accounts?.map(account => (
          <option key={account.id} value={account.id}>{account.name || account.id}</option>
        ))}
      </SettingsSelect>
      {accounts && !accounts.some(account => !auto || account.loginGeneration) && <span>{t("multiAgents.signInAntigravity")}</span>}
      {accounts && auto && Boolean(scopeIds?.length) && readyAccounts.length > 0 && scopedReadyAccounts.length === 0 && (
        <span role="alert">{t("multiAgents.noAccountsInScope")}</span>
      )}
      <SettingsSelect aria-label={t("moriUi.assistant.selectModel")} value={config.antigravityModelId ?? ""}
        disabled={!models?.length}
        onChange={event => onChange({
          ...member, runtimeConfig: { ...config, antigravityModelId: event.target.value },
        })}>
        <option value="" disabled>{t("moriUi.assistant.selectModel")}</option>
        {config.antigravityModelId && !models?.some(model => model.id === config.antigravityModelId) && (
          <option disabled value={config.antigravityModelId}>{config.antigravityModelId}{models && ' · ' + t("multiAgents.unavailable")}</option>
        )}
        {models?.map(model => <option key={model.id} value={model.id}>{model.displayName}</option>)}
      </SettingsSelect>
      {models?.length === 0 && !displayError && !(auto && Boolean(scopeIds?.length) && scopedReadyAccounts.length === 0) && (
        <span>{t("multiAgents.noModels")}</span>
      )}
      {displayError && <span role="alert">{displayError}</span>}
    </div>
  );
}

export function AntigravityAccountScopeControl({
  member,
  accounts,
  onChange,
}: {
  member: MultiAgentsMember;
  accounts: AntigravityAccountView[] | undefined;
  onChange: (member: MultiAgentsMember) => void;
}) {
  const { t } = useTranslation();
  const selectedIds = member.antigravityAccountIds ?? [];
  const options = accounts?.map((account) => ({
    id: account.id,
    label: account.name || account.email || account.id,
    available: Boolean(account.loginGeneration),
  }));

  return (
    <AccountScopePicker
      accounts={options}
      selectedIds={selectedIds}
      ariaLabel={t("multiAgents.accountScope")}
      clearLabel={t("multiAgents.clearAccountScope")}
      emptyText={t("multiAgents.signInAntigravity")}
      loadingText={t("common.loading")}
      unavailableLabel={t("multiAgents.unavailable")}
      onChange={(nextIds) => {
        const { antigravityAccountIds: _dropped, ...rest } = member;
        onChange(nextIds.length > 0 ? { ...rest, antigravityAccountIds: nextIds } : rest);
      }}
    />
  );
}

function providerLabel(id: string, settings?: ModelSettingsSnapshot) {
  if (id === "openai") return "ChatGPT Login";
  if (id === "eco-coding-chatgpt") return "ChatGPT OAuth";
  return settings?.providers.find((provider) => provider.id === id)?.name ?? id;
}

function MemberEditor({
  member,
  onChange,
  onRemove,
  onDuplicate,
  duplicateDisabled,
  accountNames,
  settings,
}: {
  member: MultiAgentsMember;
  onChange: (member: MultiAgentsMember) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  duplicateDisabled: boolean;
  accountNames: Record<string, string>;
  settings: ModelSettingsSnapshot;
}) {
  const { t } = useTranslation();
  const anchor = useRef<HTMLDivElement>(null);
  const model = member.runtimeConfig.orchestrationSelection?.mainModel;
  const isAntigravity = memberHarness(member) === "antigravity";
  const [antigravityAccounts, setAntigravityAccounts] = useState<AntigravityAccountView[]>();
  const [antigravityAccountsError, setAntigravityAccountsError] = useState("");
  useEffect(() => {
    if (!isAntigravity) {
      setAntigravityAccounts(undefined);
      setAntigravityAccountsError("");
      return;
    }
    let disposed = false;
    void window.eco!.listAntigravityAccounts().then(
      (result) => {
        if (!disposed) {
          setAntigravityAccounts(result.filter((account) => account.connected));
          setAntigravityAccountsError("");
        }
      },
      (reason) => {
        if (!disposed) setAntigravityAccountsError(String(reason));
      },
    );
    return () => {
      disposed = true;
    };
  }, [isAntigravity]);
  return (
    <section className="multi-agents-member" aria-label={t("multiAgents.memberConfiguration", { name: member.name || t("multiAgents.unnamedMember") })}>
      <header className="multi-agents-member-header">
        <img src={`./agent-icons/${harnessIcons[memberHarness(member)]}`} alt="" aria-hidden />
        <h3>{member.name || t("multiAgents.unnamedMember")}</h3>
        <SettingsButton variant="ghost" onClick={onDuplicate} disabled={duplicateDisabled}
          aria-label={t("multiAgents.duplicateMemberName", { name: member.name })}
          title={t("multiAgents.duplicateMember")}>
          <Copy size={14} aria-hidden />
        </SettingsButton>
        <SettingsButton
          variant="ghost"
          onClick={onRemove}
          aria-label={t("multiAgents.removeMemberName", { name: member.name })}
          title={t("multiAgents.removeMember")}
        >
          <Trash2 size={14} aria-hidden />
        </SettingsButton>
      </header>
      <SettingsGroup>
        <SettingsRow
          label={t("multiAgents.memberName")}
          stackControlOnNarrow
          control={(controlProps) => (
            <SettingsInput
              {...controlProps}
              aria-label={t("multiAgents.memberName")}
              value={member.name}
              onChange={(event) => onChange({ ...member, name: event.target.value })}
            />
          )}
        />
        <SettingsRow
          label="Harness"
          stackControlOnNarrow
          control={(controlProps) => (
            <span className="multi-agents-inline-select">
              <SettingsSelect
                {...controlProps}
                variant="inline"
                aria-label={t("multiAgents.memberHarness")}
                value={memberHarness(member)}
                onChange={(event) => {
                  const runtimeConfig = memberConfig(member.runtimeConfig);
                  const kind = event.target.value as keyof typeof harnessLabels;
                  if (kind === "antigravity") runtimeConfig.antigravityAccountId = "";
                  if (kind === "acp") runtimeConfig.grokModelId = "auto";
                  const { antigravityAccountIds: _dropped, ...rest } = member;
                  onChange({
                    ...rest,
                    coreKind: kind === "antigravity" ? "acp" : kind,
                    autoSelectAntigravityAccount: false,
                    runtimeConfig,
                  });
                }}
              >
                {(["codex", "claude", "pi", "acp", "antigravity"] as const).map((kind) => (
                  <option key={kind} value={kind}>
                    {harnessLabels[kind]}
                  </option>
                ))}
              </SettingsSelect>
            </span>
          )}
        />
        <SettingsRow
          label={t("multiAgents.modelAndAccount")}
          description={
            member.autoSelectAntigravityAccount ? t("multiAgents.autoSelectAccountHint") : model
              ? `${providerLabel(model.providerId, settings)}${model.accountId ? ` · ${accountNames[model.accountId] ?? model.accountId}` : ""}`
              : t("multiAgents.modelAccountHint")
          }
          stackControlOnNarrow
          control={(controlProps) => (
            <div ref={anchor} className="multi-agents-model-field" {...controlProps}>
              {isAntigravity ? (
                <AntigravityMemberPicker
                  member={member}
                  accounts={antigravityAccounts}
                  accountsError={antigravityAccountsError}
                  onChange={onChange}
                />
              ) : member.coreKind === "acp" ? (
                <SettingsInput
                  aria-label={t("multiAgents.grokModel")}
                  value={member.runtimeConfig.grokModelId ?? "auto"}
                  onChange={(event) =>
                    onChange({
                      ...member,
                      runtimeConfig: { ...member.runtimeConfig, grokModelId: event.target.value },
                    })
                  }
                />
              ) : (
                <ComposerMainModelPicker
                  anchorRef={anchor}
                  coreKind={member.coreKind}
                  panelZIndex={1600}
                  model={model}
                  onSelect={(model) =>
                    onChange({ ...member, runtimeConfig: memberConfig(member.runtimeConfig, model) })
                  }
                />
              )}
            </div>
          )}
        />
        {isAntigravity && member.autoSelectAntigravityAccount && (
          <SettingsRow
            label={t("multiAgents.accountScope")}
            description={
              member.antigravityAccountIds?.length
                ? t("multiAgents.accountScopeSelectedHint", { count: member.antigravityAccountIds.length })
                : t("multiAgents.accountScopeHint")
            }
            className="multi-agents-account-scope-row"
            control={(controlProps) => (
              <div {...controlProps}>
                <AntigravityAccountScopeControl
                  member={member}
                  accounts={antigravityAccounts}
                  onChange={onChange}
                />
              </div>
            )}
          />
        )}
        <SettingsRow
          label={t("multiAgents.responsibility")}
          description={t("multiAgents.responsibilityHint")}
          className="multi-agents-responsibility-row"
          control={(controlProps) => (
            <SettingsTextarea
              {...controlProps}
              aria-label={t("multiAgents.memberResponsibility")}
              rows={2}
              placeholder={t("multiAgents.responsibilityPlaceholder")}
              value={member.responsibility}
              onChange={(event) => onChange({ ...member, responsibility: event.target.value })}
            />
          )}
        />
      </SettingsGroup>
    </section>
  );
}

/** The host passes the selected project's or conversation's own roster. Never
 * offer a member merely because a stored Multi-Agents recipe mentions its key. */
export function multiAgentsNativeChoices(view: ProjectSubagentSettingsView | undefined): Map<string, string> {
  const choices = new Map<string, string>();
  if (!view?.capability.canDispatch || !["codex", "claude", "pi"].includes(view.coreKind)) return choices;
  const enabled = new Set(view.roles.filter(role => role.enabled).map(role => role.roleId));
  const invalid = new Set(view.issues.map(issue => issue.roleId));
  const ambiguous = new Set<string>();
  for (const def of view.definitions) {
    if (!enabled.has(def.roleId) || invalid.has(def.roleId) ||
        (def.source !== "mori" && def.source !== "codex-native" && !def.template?.builtIn) ||
        !def.agentKey || def.agentKey === "main") continue;
    if (choices.has(def.agentKey)) ambiguous.add(def.agentKey);
    choices.set(def.agentKey, def.name || def.agentKey);
  }
  for (const key of ambiguous) choices.delete(key);
  return choices;
}

export function MultiAgentsSettingsPanel({
  baseConfig,
  settings,
  nativeRoster,
  nativeRosterLoading = false,
}: {
  baseConfig: ThreadRuntimeConfig | null;
  settings: ModelSettingsSnapshot;
  nativeRoster?: ProjectSubagentSettingsView | undefined;
  nativeRosterLoading?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const { snapshot, error, refresh } = useMultiAgentsSnapshot();
  const [draft, setDraft] = useState<MultiAgentsConfig>();
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  useEffect(() => {
    let disposed = false;
    void Promise.all([window.eco!.openAIAccountsList(), window.eco!.chatGptSubscriptionAccountsList()])
      .then(([login, oauth]) => {
        if (!disposed)
          setAccountNames(
            Object.fromEntries([
              ...login.map((account) => [account.id, account.name]),
              ...oauth.map((account) => [account.accountId, account.displayName]),
            ]),
          );
      })
      .catch((error) => {
        if (!disposed) setFailure(t("multiAgents.accountNamesFailed", { message: String(error) }));
      });
    return () => {
      disposed = true;
    };
  }, []);
  const agentOptions = multiAgentsNativeChoices(nativeRosterLoading ? undefined : nativeRoster);
  const missingKeys = draft?.mode === "subagents" ? draft.agentKeys.filter(key => !agentOptions.has(key)) : [];
  const canSave = draft?.mode === "sessions"
    ? draft.members.every(member => memberHarness(member) !== "antigravity" ||
        Boolean((member.autoSelectAntigravityAccount || member.runtimeConfig.antigravityAccountId) && member.runtimeConfig.antigravityModelId))
    : Boolean(draft && !nativeRosterLoading && nativeRoster && draft.agentKeys.length > 0 && !missingKeys.length);
  const addMember = () => {
    if (!draft || !baseConfig) return;
    const member: MultiAgentsMember = {
      id: crypto.randomUUID(),
      name: `Coder${draft.members.length + 1}`,
      responsibility: "",
      coreKind: "codex",
      runtimeConfig: memberConfig(baseConfig),
    };
    setDraft({ ...draft, members: [...draft.members, member] });
  };
  const mutate = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailure("");
    try {
      await action();
      await refresh();
      window.dispatchEvent(new Event("multi-agents-configs-changed"));
      setDraft(undefined);
    } catch (error) {
      setFailure(String(error));
    } finally {
      setBusy(false);
    }
  };
  const newConfig = () =>
    setDraft({
      id: crypto.randomUUID(),
      name: "",
      mode: "sessions",
      members: [],
      agentKeys: [],
      maxConcurrency: 2,
    });
  return (
    <SettingsPage
      className="multi-agents-settings"
      title="Multi-Agents"
      description={t("multiAgents.intro")}
      actions={
        draft ? (
          <SettingsButton variant="ghost" disabled={busy} onClick={() => setDraft(undefined)}>
            <ArrowLeft size={14} aria-hidden />
            {t("multiAgents.configurations")}
          </SettingsButton>
        ) : undefined
      }
    >
      {(failure || error) && (
        <p role="alert" className="multi-agents-notice is-error">
          {failure || error}
        </p>
      )}
      {!draft ? (
        <SettingsSection
          title={t("multiAgents.executionConfiguration")}
          description={t("multiAgents.configurationsHint")}
          actions={
            <SettingsButton variant="primary" disabled={busy} onClick={newConfig}>
              <Plus size={15} aria-hidden />
              {t("multiAgents.newConfiguration")}
            </SettingsButton>
          }
        >
          {snapshot.configs.length > 0 ? (
            <SettingsResourceList>
              {snapshot.configs.map((config) => (
                <SettingsResourceRow
                  key={config.id}
                  name={config.name}
                  icon={<UsersRound size={20} />}
                  description={
                    config.mode === "sessions"
                      ? t("multiAgents.sessionSummary", { members: config.members.length, limit: config.maxConcurrency })
                      : t("multiAgents.nativeSummary", { members: config.agentKeys.length, limit: config.maxConcurrency })
                  }
                  metadata={
                    config.mode === "sessions"
                      ? config.members.map((member) => member.name).join("、")
                      : config.agentKeys
                          .map((key) => agentOptions.get(key) ?? key)
                          .join("、")
                  }
                  actions={
                    <>
                      <SettingsButton disabled={busy} onClick={() => setDraft(structuredClone(config))}>
                        <Pencil size={13} aria-hidden />
                        {t("multiAgents.edit")}
                      </SettingsButton>
                      <SettingsButton
                        variant="ghost"
                        disabled={busy}
                        aria-label={t("multiAgents.deleteConfigurationName", { name: config.name })}
                        title={t("multiAgents.deleteConfiguration")}
                        onClick={() => void mutate(() => window.eco!.deleteMultiAgentsConfig(config.id))}
                      >
                        <Trash2 size={14} aria-hidden />
                      </SettingsButton>
                    </>
                  }
                />
              ))}
            </SettingsResourceList>
          ) : !error ? (
            <div className="multi-agents-empty">
              <UsersRound size={24} aria-hidden />
              <strong>{t("multiAgents.noConfigurations")}</strong>
              <p>{t("multiAgents.addMembersHint")}</p>
              <SettingsButton disabled={busy} onClick={newConfig}>
                <Plus size={14} aria-hidden />
                {t("multiAgents.newConfiguration")}
              </SettingsButton>
            </div>
          ) : null}
        </SettingsSection>
      ) : (
        <form
          className="multi-agents-editor"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave) return;
            void mutate(() => window.eco!.saveMultiAgentsConfig(draft));
          }}
        >
          <fieldset disabled={busy} className="multi-agents-form-fields">
            <SettingsSection
              title={snapshot.configs.some((config) => config.id === draft.id) ? t("multiAgents.editConfiguration") : t("multiAgents.newConfiguration")}
            >
              <SettingsGroup>
                <SettingsRow
                  label={t("multiAgents.configurationName")}
                  stackControlOnNarrow
                  control={(controlProps) => (
                    <SettingsInput
                      {...controlProps}
                      autoFocus
                      required
                      aria-label={t("multiAgents.multiAgentsConfigurationName")}
                      placeholder={t("multiAgents.configurationNamePlaceholder")}
                      value={draft.name}
                      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    />
                  )}
                />
                <SettingsRow
                  label={t("multiAgents.executionMode")}
                  description={
                    draft.mode === "sessions"
                      ? t("multiAgents.sessionsHint")
                      : t("multiAgents.nativeModeHint")
                  }
                  stackControlOnNarrow
                  control={(controlProps) => (
                    <span className="multi-agents-inline-select">
                      <SettingsSelect
                        {...controlProps}
                        variant="inline"
                        aria-label={t("multiAgents.multiAgentsExecutionMode")}
                        value={draft.mode}
                        onChange={(event) =>
                          setDraft({ ...draft, mode: event.target.value as MultiAgentsConfig["mode"] })
                        }
                      >
                        <option value="sessions">{t("multiAgents.separateSessions")}</option>
                        <option value="subagents">{t("multiAgents.nativeSubagents")}</option>
                      </SettingsSelect>
                    </span>
                  )}
                />
                <SettingsRow
                  label={t("multiAgents.concurrencyLimit")}
                  description={t("multiAgents.concurrencyHint")}
                  control={(controlProps) => (
                    <SettingsInput
                      {...controlProps}
                      className="multi-agents-concurrency"
                      aria-label={t("multiAgents.concurrencyLimit")}
                      type="number"
                      min={1}
                      max={16}
                      value={draft.maxConcurrency}
                      onChange={(event) => setDraft({ ...draft, maxConcurrency: Number(event.target.value) })}
                    />
                  )}
                />
              </SettingsGroup>
            </SettingsSection>
            {draft.mode === "sessions" ? (
              <SettingsSection
                title={t("multiAgents.executionMembers")}
                description={t("multiAgents.membersHint")}
                actions={
                  <SettingsButton disabled={!baseConfig || draft.members.length >= 16} onClick={addMember}>
                    <Plus size={14} aria-hidden />
                    {t("multiAgents.addMember")}
                  </SettingsButton>
                }
              >
                {draft.members.length > 0 ? (
                  <div className="multi-agents-member-list">
                    {draft.members.map((member) => (
                      <MemberEditor
                        key={member.id}
                        member={member}
                        accountNames={accountNames}
                        settings={settings}
                        duplicateDisabled={draft.members.length >= 16}
                        onDuplicate={() => {
                          const names = new Set(draft.members.map((value) => value.name));
                          let index = 2;
                          let name = `${member.name} ${index}`;
                          while (names.has(name)) name = `${member.name} ${++index}`;
                          const copy = { ...structuredClone(member), id: crypto.randomUUID(), name };
                          const members = [...draft.members];
                          members.splice(members.findIndex((value) => value.id === member.id) + 1, 0, copy);
                          setDraft({ ...draft, members });
                        }}
                        onChange={(next) =>
                          setDraft({
                            ...draft,
                            members: draft.members.map((value) => (value.id === member.id ? next : value)),
                          })
                        }
                        onRemove={() =>
                          setDraft({
                            ...draft,
                            members: draft.members.filter((value) => value.id !== member.id),
                          })
                        }
                      />
                    ))}
                  </div>
                ) : (
                  <div className="multi-agents-empty is-compact">
                    <Bot size={22} aria-hidden />
                    <strong>{t("multiAgents.addTheFirstMember")}</strong>
                    <p>{t("multiAgents.firstMemberHint")}</p>
                  </div>
                )}
                {!baseConfig && (
                  <p role="status" className="multi-agents-hint">
                    {t("multiAgents.runtimeRequired")}
                  </p>
                )}
                <p className="multi-agents-hint">
                  {t("multiAgents.memberRuntimeHint")}
                </p>
                <p className="multi-agents-hint">
                  <FolderGit2 size={13} aria-hidden />
                  {t("multiAgents.worktreeHint")}
                </p>
              </SettingsSection>
            ) : (
              <SettingsSection
                title={t("multiAgents.nativeSubagents")}
                description={t("multiAgents.nativeMembersHint")}
              >
                {nativeRosterLoading ? <p role="status">{t("common.loading")}</p> : agentOptions.size > 0 ? (
                  <SettingsResourceList>
                    {[...agentOptions].map(([key, name]) => (
                      <SettingsResourceRow
                        key={key}
                        name={name}
                        description={key !== name ? key : undefined}
                        icon={<Bot size={18} />}
                        status={
                          <Switch
                            aria-label={t("multiAgents.enableSubagent", { name })}
                            checked={draft.agentKeys.includes(key)}
                            onCheckedChange={(checked) =>
                              setDraft({
                                ...draft,
                                agentKeys: checked
                                  ? [...draft.agentKeys, key]
                                  : draft.agentKeys.filter((value) => value !== key),
                              })
                            }
                          />
                        }
                      />
                    ))}
                  </SettingsResourceList>
                ) : (
                  <div className="multi-agents-empty is-compact">
                    <Bot size={22} aria-hidden />
                    <strong>{t(nativeRoster ? "multiAgents.noNativeSubagentsYet" : "settings.defaultAgent.unavailable")}</strong>
                  </div>
                )}
                {!nativeRosterLoading && nativeRoster && missingKeys.length > 0 && (
                  <SettingsResourceList aria-label={t("multiAgents.membersUnavailableInThisSession")}>
                    {missingKeys.map(key => (
                      <SettingsResourceRow
                        key={key} name={key} description={t("multiAgents.membersUnavailableInThisSession")}
                        actions={<SettingsButton variant="ghost"
                          aria-label={t("multiAgents.removeMemberName", { name: key })}
                          onClick={() => setDraft({ ...draft, agentKeys: draft.agentKeys.filter(value => value !== key) })}>
                          <Trash2 size={14} aria-hidden />
                        </SettingsButton>}
                      />
                    ))}
                  </SettingsResourceList>
                )}
              </SettingsSection>
            )}
            <footer className="multi-agents-editor-footer">
              <SettingsButton onClick={() => setDraft(undefined)}>{t("multiAgents.cancel")}</SettingsButton>
              <SettingsButton type="submit" variant="primary" disabled={!canSave}>
                {busy ? (
                  <LoaderCircle size={14} className="spinning" aria-hidden />
                ) : (
                  <Check size={14} aria-hidden />
                )}
                {t("multiAgents.saveConfiguration")}
              </SettingsButton>
            </footer>
          </fieldset>
        </form>
      )}
    </SettingsPage>
  );
}

export function MultiAgentsChoices({
  configs,
  agents,
  onSelect,
  onConfigure,
  disabled,
  loadError,
}: {
  configs: MultiAgentsConfig[];
  agents: readonly PlanDelegationAgentOption[];
  onSelect: (id: string) => void;
  onConfigure: () => void;
  disabled: boolean;
  loadError?: string | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div className="multi-agents-choices">
      <p>{t("multiAgents.choicesHint")}</p>
      {loadError && (
        <p role="alert" className="multi-agents-error">
          {t("multiAgents.unableToLoadConfigurations")}{loadError}
        </p>
      )}
      {configs.map((config) => {
        const unavailable =
          config.mode === "subagents" &&
          config.agentKeys.some((key) => !agents.some((agent) => agent.agentKey === key));
        return (
          <button
            key={config.id}
            type="button"
            className="plan-approval-menu-option multi-agents-choice"
            disabled={disabled || unavailable}
            title={unavailable ? t("multiAgents.missingNativeMembers") : undefined}
            onClick={() => onSelect(config.id)}
          >
            <UsersRound size={16} className="multi-agents-choice-icon" aria-hidden />
            <span>
              <strong>{config.name}</strong>
              <small>
                {config.mode === "sessions"
                  ? t("multiAgents.sessionSummary", { members: config.members.length, limit: config.maxConcurrency })
                  : t("multiAgents.nativeMembers", { members: config.agentKeys.length })}
              </small>
              {unavailable && <small>{t("multiAgents.membersUnavailableInThisSession")}</small>}
            </span>
            <ChevronRight size={14} aria-hidden />
          </button>
        );
      })}
      {!configs.length && !loadError && <p>{t("multiAgents.noMultiAgentsConfigurationsYet")}</p>}
      <button type="button" className="plan-approval-menu-option multi-agents-manage" onClick={onConfigure}>
        <Settings2 size={15} aria-hidden />
        {t("multiAgents.manageMultiAgentsConfigurations")}
      </button>
    </div>
  );
}

function StatusBadge({ status }: { status: MultiAgentsTaskDisplayStatus }) {
  const { t } = useTranslation();
  return (
    <span className="multi-agents-status" data-status={status}>
      <i aria-hidden />
      {t(`multiAgents.status.${status}`)}
    </span>
  );
}

type CanvasVisualTone = "running" | "success" | "warning" | "danger" | "muted";
type PopoverTarget = {
  key: string;
  runId: string;
  kind: "head" | "hub" | "task" | "gate";
  taskId?: string;
  rect: { left: number; top: number; right: number; bottom: number };
};

function statusTone(status: MultiAgentsTaskDisplayStatus): CanvasVisualTone {
  if (status === "running") return "running";
  if (status === "succeeded" || status === "completed") return "success";
  if (status === "awaiting_review" || status === "awaiting_plan" || status === "paused") return "warning";
  if (status === "failed" || status === "blocked" || status === "stopping" || status === "interrupted") return "danger";
  return "muted";
}

function statusDotColor(tone: CanvasVisualTone): string {
  if (tone === "running") return "var(--accent)";
  if (tone === "success") return "var(--success)";
  if (tone === "warning") return "var(--warning, #d97706)";
  if (tone === "danger") return "var(--danger)";
  return "var(--text-muted)";
}

function truncateText(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

function useMultiAgentsAccountNames(enabled: boolean): Record<string, string> {
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !window.eco) return;
    let disposed = false;
    const eco = window.eco;
    void Promise.allSettled([
      eco.openAIAccountsList(),
      eco.chatGptSubscriptionAccountsList(),
      eco.listAntigravityAccounts(),
    ]).then(([login, oauth, antigravity]) => {
      if (disposed) return;
      const next: Record<string, string> = {};
      if (login.status === "fulfilled") {
        for (const account of login.value) {
          if (account.name?.trim()) next[account.id] = account.name.trim();
        }
      }
      if (oauth.status === "fulfilled") {
        for (const account of oauth.value) {
          if (account.displayName?.trim()) next[account.accountId] = account.displayName.trim();
        }
      }
      if (antigravity.status === "fulfilled") {
        for (const account of antigravity.value) {
          const label = account.name?.trim() || account.email?.trim();
          if (label) next[account.id] = label;
        }
      }
      setAccountNames(next);
    });
    return () => {
      disposed = true;
    };
  }, [enabled]);
  return accountNames;
}

function MultiAgentsWorkflowCanvas({
  run,
  currentThreadId,
  sourceTitle,
  showCancelled,
  pinnedKey,
  wide = false,
  onNavigate,
  onHover,
  onLeave,
  onPin,
}: {
  run: MultiAgentsRun;
  currentThreadId?: string | undefined;
  sourceTitle?: string | undefined;
  showCancelled: boolean;
  pinnedKey?: string | null | undefined;
  wide?: boolean;
  onNavigate?: ((id: string) => void) | undefined;
  onHover: (target: PopoverTarget) => void;
  onLeave: () => void;
  onPin: (target: PopoverTarget) => void;
}) {
  const { t } = useTranslation();
  const isMemberView = Boolean(currentThreadId && currentThreadId !== run.sourceThreadId);
  const activeTasks = run.tasks.filter((task) => task.status !== "cancelled");
  const visibleTasks =
    wide || showCancelled ? run.tasks : activeTasks.length > 0 ? activeTasks : run.tasks;

  type CanvasItem =
    | {
        kind: "static";
        label: string;
        sub: string;
        tone: CanvasVisualTone;
        key?: undefined;
        task?: undefined;
        isCur?: false;
        ariaLabel: string;
      }
    | {
        kind: "task";
        task: MultiAgentsTask;
        member?: MultiAgentsMember | undefined;
        label: string;
        sub: string;
        tone: CanvasVisualTone;
        displayStatus: MultiAgentsTaskDisplayStatus;
        isCur: boolean;
        key: string;
        ariaLabel: string;
      };

  const items: CanvasItem[] =
    run.config.mode === "subagents"
      ? run.config.agentKeys.map((key) => ({
          kind: "static",
          label: key,
          sub: t("multiAgents.nativeSubagentShort"),
          tone: "running",
          ariaLabel: `${key} · ${t("multiAgents.nativeSubagentShort")}`,
        }))
      : visibleTasks.length === 0
        ? run.config.members.length > 0
          ? run.config.members.map((member) => ({
              kind: "static",
              label: member.name,
              sub: t("multiAgents.awaitingDispatch"),
              tone: "muted",
              ariaLabel: `${member.name} · ${t("multiAgents.awaitingDispatch")}`,
            }))
          : [
              {
                kind: "static",
                label: t("multiAgents.status.planning"),
                sub: t("multiAgents.awaitingDispatch"),
                tone: "muted",
                ariaLabel: t("multiAgents.waitingForTasks"),
              },
            ]
        : visibleTasks.map((task) => {
            const member = run.config.members.find((item) => item.id === task.memberId);
            const displayStatus = resolveMultiAgentsTaskDisplayStatus(
              run.status,
              task.status,
              task.busyState,
            );
            const tone = statusTone(displayStatus);
            const isCur = Boolean(currentThreadId && task.threadId === currentThreadId);
            const memberName = member?.name ?? task.memberId;
            return {
              kind: "task",
              task,
              member,
              label: memberName,
              sub: task.title || t(`multiAgents.status.${displayStatus}`),
              tone,
              displayStatus,
              isCur,
              key: `${run.id}:task:${task.id}`,
              ariaLabel: `${memberName}: ${task.title} · ${t(`multiAgents.status.${displayStatus}`)}`,
            };
          });

  const W = wide ? 820 : 260;
  const lx = wide ? 24 : 10;
  const lw = wide ? 160 : 34;
  const mx = wide ? 276 : 76;
  const mw = wide ? 268 : 114;
  const rx = wide ? 636 : 220;
  const rw = wide ? 160 : 30;
  const nodeH = wide ? 66 : 34;
  const gap = wide ? 16 : 9;
  const padY = wide ? 30 : 12;
  const n = Math.max(items.length, 1);
  const totalH = Math.max(wide ? 240 : 88, n * nodeH + (n - 1) * gap + padY * 2);
  const cy = totalH / 2;
  const hubH = wide ? 68 : 34;
  const gateH = wide ? 68 : 30;
  const startY = (totalH - (n * nodeH + (n - 1) * gap)) / 2;

  const gateTone: CanvasVisualTone =
    run.status === "completed"
      ? "success"
      : run.status === "awaiting_review"
        ? "warning"
        : run.status === "stopping" || run.status === "interrupted"
          ? "danger"
          : "muted";
  const gateStroke =
    gateTone === "success"
      ? "var(--success)"
      : gateTone === "warning"
        ? "var(--warning, #d97706)"
        : gateTone === "danger"
          ? "var(--danger)"
          : "var(--text-muted)";

  const hubKey = `${run.id}:hub`;
  const gateKey = `${run.id}:gate`;
  const mainSessionLabel = sourceTitle
    ? t("multiAgents.openMainSessionNamed", { title: sourceTitle })
    : t("multiAgents.openMainSession");

  const makeTarget = (
    el: EventTarget & Element,
    key: string,
    kind: PopoverTarget["kind"],
    taskId?: string,
  ): PopoverTarget => {
    const rect = el.getBoundingClientRect();
    return {
      key,
      runId: run.id,
      kind,
      ...(taskId ? { taskId } : {}),
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    };
  };

  return (
    <svg
      className={wide ? "multi-agents-canvas-svg is-wide" : "multi-agents-canvas-svg"}
      viewBox={`0 0 ${W} ${totalH}`}
      role="group"
      aria-label={`${run.config.name} ${t("multiAgents.workflowCanvas")}`}
    >
      {/* Edges */}
      {items.map((item, index) => {
        const y = startY + index * (nodeH + gap);
        const my = y + nodeH / 2;
        const leftMid = (lx + lw + mx) / 2;
        const rightMid = (mx + mw + rx) / 2;
        const mergeTone: CanvasVisualTone =
          item.tone === "success" ? "success" : item.tone === "danger" ? "danger" : "muted";
        return (
          <g key={`edges-${item.key ?? index}`}>
            <path
              className="multi-agents-canvas-edge"
              data-tone={item.tone}
              d={`M ${lx + lw} ${cy} C ${leftMid} ${cy}, ${leftMid} ${my}, ${mx} ${my}`}
            />
            <path
              className="multi-agents-canvas-edge"
              data-tone={mergeTone}
              d={`M ${mx + mw} ${my} C ${rightMid} ${my}, ${rightMid} ${cy}, ${rx} ${cy}`}
            />
          </g>
        );
      })}

      {/* Hub (Home) node */}
      <g
        className={`multi-agents-canvas-node${!isMemberView ? " is-current" : ""}${pinnedKey === hubKey ? " is-hot" : ""}`}
        role="button"
        tabIndex={0}
        aria-label={isMemberView ? mainSessionLabel : t("multiAgents.mainCoordinator")}
        onPointerEnter={(event) => onHover(makeTarget(event.currentTarget, hubKey, "hub"))}
        onPointerLeave={onLeave}
        onClick={(event) => {
          event.stopPropagation();
          if (isMemberView && onNavigate) onNavigate(run.sourceThreadId);
          else onPin(makeTarget(event.currentTarget, hubKey, "hub"));
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          if (isMemberView && onNavigate) onNavigate(run.sourceThreadId);
          else onPin(makeTarget(event.currentTarget, hubKey, "hub"));
        }}
      >
        <rect
          className="multi-agents-canvas-node-rect"
          x={lx}
          y={cy - hubH / 2}
          width={lw}
          height={hubH}
          rx={wide ? 13 : 9}
        />
        {wide ? (
          <>
            <svg
              x={lx + 14}
              y={cy - hubH / 2 + 15}
              width={14}
              height={14}
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--accent-text, var(--accent))"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 10.5 12 3l9 7.5" />
              <path d="M5.5 9.5V20a1 1 0 0 0 1 1H10v-5.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1V21h3.5a1 1 0 0 0 1-1V9.5" />
            </svg>
            <text
              x={lx + 33}
              y={cy - hubH / 2 + 26}
              fontSize={10.5}
              fontWeight={600}
              fill="var(--accent-text, var(--accent))"
            >
              {isMemberView ? t("multiAgents.openMainSession") : t("multiAgents.mainCoordinator")}
            </text>
            <text
              className="multi-agents-canvas-node-title"
              x={lx + 14}
              y={cy - hubH / 2 + 47}
              fontSize={12}
              fontWeight={600}
            >
              {truncateText(sourceTitle || run.config.name, 11)}
            </text>
          </>
        ) : (
          <svg
            x={lx + lw / 2 - 7}
            y={cy - 7}
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke={isMemberView ? "var(--text-primary)" : "var(--accent-text, var(--accent))"}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 10.5 12 3l9 7.5" />
            <path d="M5.5 9.5V20a1 1 0 0 0 1 1H10v-5.5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1V21h3.5a1 1 0 0 0 1-1V9.5" />
          </svg>
        )}
      </g>

      {/* Center parallel task / pool nodes */}
      {items.map((item, index) => {
        const y = startY + index * (nodeH + gap);
        const dotColor = statusDotColor(item.tone);
        const interactive = item.kind === "task";
        return (
          <g
            key={item.key ?? `static-${index}`}
            className={`multi-agents-canvas-node${item.isCur ? " is-current" : ""}${item.key && pinnedKey === item.key ? " is-hot" : ""}`}
            data-tone={item.tone}
            role={interactive ? "button" : undefined}
            tabIndex={interactive ? 0 : undefined}
            aria-label={item.ariaLabel}
            transform={`translate(${mx}, ${y})`}
            onPointerEnter={
              interactive ? (event) => onHover(makeTarget(event.currentTarget, item.key, "task", item.task.id)) : undefined
            }
            onPointerLeave={interactive ? onLeave : undefined}
            onClick={
              interactive
                ? (event) => {
                    event.stopPropagation();
                    onPin(makeTarget(event.currentTarget, item.key, "task", item.task.id));
                  }
                : undefined
            }
            onKeyDown={
              interactive
                ? (event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onPin(makeTarget(event.currentTarget, item.key, "task", item.task.id));
                  }
                : undefined
            }
          >
            <rect className="multi-agents-canvas-node-rect" width={mw} height={nodeH} rx={wide ? 12 : 8} />
            {wide ? (
              <>
                <circle cx={16} cy={24} r={4} fill={dotColor} />
                <text className="multi-agents-canvas-node-title" x={27} y={28} fontSize={12} fontWeight={600}>
                  {truncateText(
                    item.kind === "task" ? `${item.label} · ${item.sub}` : item.label,
                    20,
                  )}
                </text>
                <text className="multi-agents-canvas-node-sub" x={14} y={48} fontSize={10.5}>
                  {truncateText(
                    item.kind === "task"
                      ? [
                          t(`multiAgents.status.${item.displayStatus}`),
                          ...(item.isCur ? [t("multiAgents.currentSession")] : []),
                          ...(item.task.resultCommit ? [item.task.resultCommit] : []),
                          ...(item.task.branchName ? [item.task.branchName] : []),
                        ].join(" · ")
                      : item.sub,
                    34,
                  )}
                </text>
              </>
            ) : (
              <>
                <circle cx={11} cy={nodeH / 2} r={3.2} fill={dotColor} />
                <text className="multi-agents-canvas-node-title" x={20} y={nodeH / 2 - 2} fontSize={9.5} fontWeight={600}>
                  {truncateText(item.label, 9)}
                </text>
                <text className="multi-agents-canvas-node-sub" x={20} y={nodeH / 2 + 9} fontSize={8}>
                  {truncateText(item.sub, 10)}
                </text>
              </>
            )}
          </g>
        );
      })}

      {/* Convergence gate node */}
      <g
        className={`multi-agents-canvas-node multi-agents-canvas-gate${pinnedKey === gateKey ? " is-hot" : ""}`}
        data-tone={gateTone}
        role="button"
        tabIndex={0}
        aria-label={`${t("multiAgents.convergenceGate")} · ${t(`multiAgents.status.${run.status}`)}`}
        onPointerEnter={(event) => onHover(makeTarget(event.currentTarget, gateKey, "gate"))}
        onPointerLeave={onLeave}
        onClick={(event) => {
          event.stopPropagation();
          onPin(makeTarget(event.currentTarget, gateKey, "gate"));
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onPin(makeTarget(event.currentTarget, gateKey, "gate"));
        }}
      >
        <rect
          className="multi-agents-canvas-gate-rect"
          x={rx}
          y={cy - gateH / 2}
          width={rw}
          height={gateH}
          rx={wide ? 13 : 9}
        />
        {wide ? (
          <>
            <text x={rx + 16} y={cy - gateH / 2 + 26} fontSize={10.5} fontWeight={600} fill={gateStroke}>
              {t("multiAgents.convergenceGate")}
            </text>
            <text className="multi-agents-canvas-node-title" x={rx + 16} y={cy - gateH / 2 + 47} fontSize={12} fontWeight={600}>
              {t(`multiAgents.status.${run.status}`)}
            </text>
          </>
        ) : run.status === "stopping" || run.status === "interrupted" ? (
          <>
            <path d={`M${rx + rw / 2} ${cy - 4.5}v5`} stroke={gateStroke} strokeWidth={1.9} strokeLinecap="round" />
            <circle cx={rx + rw / 2} cy={cy + 3.8} r={1.1} fill={gateStroke} />
          </>
        ) : run.status === "cancelled" ? (
          <path d={`M${rx + rw / 2 - 4} ${cy}h8`} stroke={gateStroke} strokeWidth={1.9} strokeLinecap="round" />
        ) : (
          <path
            d={`M${rx + rw / 2 - 4.2} ${cy + 0.3}l2.9 2.9 5.5-5.8`}
            fill="none"
            stroke={gateStroke}
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </g>
    </svg>
  );
}

function MultiAgentsPopover({
  target,
  run,
  currentThreadId,
  sourceTitle,
  accountNames,
  onNavigate,
  onMouseEnter,
  onMouseLeave,
  onClose,
}: {
  target: PopoverTarget;
  run: MultiAgentsRun;
  currentThreadId?: string | undefined;
  sourceTitle?: string | undefined;
  accountNames: Record<string, string>;
  onNavigate?: ((id: string) => void) | undefined;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: target.rect.right + 10,
    top: target.rect.top - 8,
  });

  useLayoutEffect(() => {
    const el = popRef.current;
    if (!el || typeof window === "undefined") return;
    const width = el.offsetWidth || 284;
    const height = el.offsetHeight || 180;
    let left = target.rect.right + 10;
    if (left + width > window.innerWidth - 12) left = Math.max(12, target.rect.left - width - 10);
    let top = target.rect.top - 8;
    if (top + height > window.innerHeight - 12) top = Math.max(12, window.innerHeight - height - 12);
    setPos({ left, top });
  }, [target]);

  const sum = summarizeMultiAgentsTasks(run);
  const isMemberView = Boolean(currentThreadId && currentThreadId !== run.sourceThreadId);
  const mainSessionLabel = sourceTitle
    ? t("multiAgents.openMainSessionNamed", { title: sourceTitle })
    : t("multiAgents.openMainSession");

  const task = target.kind === "task" ? run.tasks.find((item) => item.id === target.taskId) : undefined;
  const member = task ? run.config.members.find((item) => item.id === task.memberId) : undefined;
  const model = task ? (task.model ?? member?.runtimeConfig.orchestrationSelection?.mainModel) : undefined;
  const displayStatus = task
    ? resolveMultiAgentsTaskDisplayStatus(run.status, task.status, task.busyState)
    : undefined;
  const isCurrentTask = Boolean(task && currentThreadId && task.threadId === currentThreadId);
  const integrated = Boolean(task?.integratedCommit && task.integratedCommit === task.resultCommit);
  const modelId = model?.modelId ?? member?.runtimeConfig.antigravityModelId ?? member?.runtimeConfig.grokModelId;
  const accountId = model?.accountId;
  const accountDisplay = accountId ? accountNames[accountId] : undefined;

  return createPortal(
    <div
      ref={popRef}
      className="multi-agents-popover"
      role="dialog"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onPointerEnter={onMouseEnter}
      onPointerLeave={onMouseLeave}
      onClick={(event) => event.stopPropagation()}
    >
      {target.kind === "head" || target.kind === "hub" ? (
        <>
          <div className="multi-agents-pop-head">
            <div className="multi-agents-pop-title">
              {run.config.name}
              {sourceTitle ? ` · ${sourceTitle}` : ""}
            </div>
            <StatusBadge status={run.status} />
          </div>
          <dl className="multi-agents-pop-kv">
            <dt>{t("multiAgents.executionMode")}</dt>
            <dd>
              {run.config.mode === "sessions"
                ? t("multiAgents.sessionSummary", {
                    members: run.config.members.length,
                    limit: run.config.maxConcurrency,
                  })
                : t("multiAgents.nativeSummary", {
                    members: run.config.agentKeys.length,
                    limit: run.config.maxConcurrency,
                  })}
            </dd>
            <dt>{t("multiAgents.memberTaskProgress")}</dt>
            <dd>
              {t("multiAgents.taskProgress", { completed: sum.completed, total: sum.total })}
              {sum.cancelled > 0 ? ` (${t("multiAgents.reassignedCount", { count: sum.cancelled })})` : ""}
            </dd>
          </dl>
          {run.message && <p className="multi-agents-pop-note">{run.message}</p>}
          {run.status === "planning" && (
            <p className="multi-agents-pop-note">{t("multiAgents.waitingForTasks")}</p>
          )}
          {run.config.mode === "subagents" && (
            <p className="multi-agents-pop-note">
              {t("multiAgents.nativeProgress", { members: run.config.agentKeys.join(", ") })}
            </p>
          )}
          {isMemberView && onNavigate && (
            <div className="multi-agents-pop-foot">
              <button
                type="button"
                className="multi-agents-pop-action"
                onClick={() => {
                  onClose();
                  onNavigate(run.sourceThreadId);
                }}
              >
                <ArrowLeft size={11} aria-hidden />
                {mainSessionLabel}
              </button>
            </div>
          )}
        </>
      ) : target.kind === "gate" ? (
        <>
          <div className="multi-agents-pop-head">
            <div className="multi-agents-pop-title">{t("multiAgents.convergenceGate")}</div>
            <StatusBadge status={run.status} />
          </div>
          {run.review && (
            <p className="multi-agents-pop-note is-success">
              {t("multiAgents.review")}
              {run.review}
            </p>
          )}
          {Boolean(run.stop?.failures.length) && (
            <p className="multi-agents-pop-note is-danger">
              {run.stop!.failures.map((item) => `${item.threadId}: ${item.message}`).join("\n")}
            </p>
          )}
          {!run.review && !run.stop?.failures.length && (
            <p className="multi-agents-pop-note">
              {t("multiAgents.taskProgress", { completed: sum.completed, total: sum.total })}
            </p>
          )}
        </>
      ) : task && displayStatus ? (
        <>
          <div className="multi-agents-pop-head">
            <div className="multi-agents-pop-title">{task.title}</div>
            <StatusBadge status={displayStatus} />
          </div>
          <dl className="multi-agents-pop-kv">
            <dt>{t("multiAgents.member")}</dt>
            <dd>
              {member?.name ?? task.memberId}
              {member ? ` · ${harnessLabels[memberHarness(member)]}` : ""}
              {` · ${t("multiAgents.attempt", { attempt: task.attempt })}`}
            </dd>
            {modelId && (
              <>
                <dt>{t("multiAgents.modelLabel")}</dt>
                <dd>
                  {member?.coreKind !== "acp" && model?.providerId ? `${providerLabel(model.providerId)} · ` : ""}
                  {modelId}
                </dd>
              </>
            )}
            {accountId && (
              <>
                <dt>{t("multiAgents.accountLabel")}</dt>
                <dd title={accountId}>
                  {accountDisplay ? (
                    <>
                      <span>{accountDisplay}</span>
                      <code className="multi-agents-pop-id">{accountId}</code>
                    </>
                  ) : (
                    <code>{accountId}</code>
                  )}
                </dd>
              </>
            )}
            {task.branchName && (
              <>
                <dt>{t("multiAgents.branch")}</dt>
                <dd>
                  <code>{task.branchName}</code>
                </dd>
              </>
            )}
            {task.resultCommit && (
              <>
                <dt>{t("multiAgents.commitLabel")}</dt>
                <dd>
                  <code>{task.resultCommit}</code>{" "}
                  {integrated ? (
                    <span className="multi-agents-integrated">
                      <CircleCheck size={11} aria-hidden />
                      {task.integrationResolution
                        ? t("multiAgents.manuallyIntegrated")
                        : t("multiAgents.integrated")}
                    </span>
                  ) : (
                    <span className="multi-agents-pop-muted">{t("multiAgents.awaitingMerge")}</span>
                  )}
                </dd>
              </>
            )}
          </dl>
          {task.dependsOn.length > 0 && (
            <p className="multi-agents-pop-note">
              {t("multiAgents.dependencies")}
              {task.dependsOn.join("、")}
            </p>
          )}
          {task.error && (
            <p className={displayStatus === "awaiting_plan" ? "multi-agents-pop-note is-warning" : "multi-agents-pop-note is-danger"}>
              {task.error}
            </p>
          )}
          {task.integrationError && (
            <p className="multi-agents-pop-note is-danger">
              {t("multiAgents.integrationConflict")}
              {task.integrationError}
            </p>
          )}
          {task.integrationResolution && (
            <p className="multi-agents-pop-note">
              {t("multiAgents.manualIntegration")}
              {task.integrationResolution.review}
            </p>
          )}
          {task.result && <p className="multi-agents-pop-note is-success">{task.result}</p>}
          {(task.instructions || task.scope.length > 0 || task.acceptance) && (
            <details className="multi-agents-pop-details">
              <summary>
                <ChevronRight size={11} aria-hidden />
                {t("multiAgents.taskAndAcceptanceCriteria")}
              </summary>
              <div>
                {task.instructions && <p>{task.instructions}</p>}
                {task.scope.length > 0 && (
                  <p>
                    {t("multiAgents.scope")}
                    {task.scope.join("、")}
                  </p>
                )}
                {task.acceptance && (
                  <p>
                    {t("multiAgents.review")}
                    {task.acceptance}
                  </p>
                )}
              </div>
            </details>
          )}
          {Boolean(task.history?.length) && (
            <details className="multi-agents-pop-details">
              <summary>
                <ChevronRight size={11} aria-hidden />
                {t("multiAgents.previousAttempts", { total: task.history!.length })}
              </summary>
              <div>
                {task.history!.map((attempt, index) => (
                  <p key={index}>
                    {t("multiAgents.attempt", { attempt: attempt.attempt })} · {t(`multiAgents.status.${attempt.status}`)}
                    {(attempt.error || attempt.result) && (
                      <>
                        <br />
                        {attempt.error || attempt.result}
                      </>
                    )}
                  </p>
                ))}
              </div>
            </details>
          )}
          <div className="multi-agents-pop-foot">
            <span>{isCurrentTask ? t("multiAgents.currentSession") : task.id}</span>
            {task.threadId && onNavigate && !isCurrentTask && (
              <button
                type="button"
                className="multi-agents-pop-action"
                aria-label={t("multiAgents.openNamedSession", { name: member?.name ?? t("multiAgents.member") })}
                onClick={() => {
                  onClose();
                  onNavigate(task.threadId!);
                }}
              >
                {t("multiAgents.openMemberSession")}
                <ArrowUpRight size={11} aria-hidden />
              </button>
            )}
          </div>
        </>
      ) : null}
    </div>,
    document.body,
  );
}

export function MultiAgentsRunPanel({
  runs,
  currentThreadId,
  sourceThreadTitles,
  onNavigate,
  loadError,
}: {
  runs: MultiAgentsRun[];
  currentThreadId?: string | undefined;
  sourceThreadTitles?: Readonly<Record<string, string>> | undefined;
  onNavigate?: (id: string) => void;
  loadError?: string | undefined;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showCancelledByRun, setShowCancelledByRun] = useState<Record<string, boolean>>({});
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [hoveredTarget, setHoveredTarget] = useState<PopoverTarget | null>(null);
  const [pinnedTarget, setPinnedTarget] = useState<PopoverTarget | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const accountNames = useMultiAgentsAccountNames(runs.length > 0);

  useEffect(() => {
    if (!pinnedTarget && !expandedRunId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPinnedTarget(null);
        setHoveredTarget(null);
        setExpandedRunId(null);
      }
    };
    const onDocClick = () => {
      setPinnedTarget(null);
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onDocClick);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onDocClick);
    };
  }, [pinnedTarget, expandedRunId]);

  useEffect(() => () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
  }, []);

  if (!runs.length && !loadError) return null;

  const scheduleHide = () => {
    if (pinnedTarget) return;
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => setHoveredTarget(null), 130);
  };
  const cancelHide = () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
  };
  const handleHover = (target: PopoverTarget) => {
    if (pinnedTarget) return;
    cancelHide();
    setHoveredTarget(target);
  };
  const handlePin = (target: PopoverTarget) => {
    cancelHide();
    setPinnedTarget((prev) => (prev?.key === target.key ? null : target));
    setHoveredTarget(null);
  };

  const control = async (id: string, action: "pause" | "resume" | "stop") => {
    setBusy(true);
    setError("");
    try {
      await window.eco!.controlMultiAgentsRun(id, action);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  };

  const activeTarget = pinnedTarget ?? hoveredTarget;
  const activeRun = activeTarget ? runs.find((run) => run.id === activeTarget.runId) : undefined;
  const expandedRun = expandedRunId ? runs.find((run) => run.id === expandedRunId) : undefined;

  return (
    <div className="multi-agents-runs">
      {loadError && (
        <p role="alert" className="multi-agents-notice is-error">
          {t("multiAgents.unableToLoadMultiAgentsStatus")}
          {loadError}
        </p>
      )}
      {error && (
        <p role="alert" className="multi-agents-notice is-error">
          {error}
        </p>
      )}
      {runs.map((run) => {
        const taskSummary = summarizeMultiAgentsTasks(run);
        const isMemberView = Boolean(currentThreadId && currentThreadId !== run.sourceThreadId);
        const sourceTitle = sourceThreadTitles?.[run.sourceThreadId]?.trim();
        const showCancelled = Boolean(showCancelledByRun[run.id]);
        const activeCount = run.tasks.length - taskSummary.cancelled;
        const headTone: CanvasVisualTone =
          taskSummary.needsAttention && run.status === "running" ? "danger" : statusTone(run.status);
        const headKey = `${run.id}:head`;

        return (
          <details
            key={run.id}
            className="multi-agents-run"
            open={isMemberView || (run.status !== "completed" && run.status !== "cancelled")}
          >
            <summary
              className="multi-agents-run-summary"
              onPointerEnter={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                handleHover({
                  key: headKey,
                  runId: run.id,
                  kind: "head",
                  rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
                });
              }}
              onPointerLeave={scheduleHide}
            >
              <div className="multi-agents-run-summary-top">
                <span className="multi-agents-head-dot" data-tone={headTone} aria-hidden />
                <strong className="multi-agents-run-title" title={run.config.name}>
                  {run.config.name}
                </strong>
                {taskSummary.total > 0 && (
                  <span
                    className="multi-agents-head-ratio"
                    aria-label={t("multiAgents.taskProgress", {
                      completed: taskSummary.completed,
                      total: taskSummary.total,
                    })}
                  >
                    {taskSummary.completed}/{taskSummary.total}
                  </span>
                )}
                <button
                  type="button"
                  className="multi-agents-head-icon-btn"
                  title={t("multiAgents.expandCanvas")}
                  aria-label={t("multiAgents.expandCanvas")}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setExpandedRunId(run.id);
                    setPinnedTarget(null);
                    setHoveredTarget(null);
                  }}
                >
                  <Maximize2 size={11} aria-hidden />
                </button>
                <ChevronRight size={13} className="multi-agents-run-chevron" aria-hidden />
              </div>
            </summary>

            {Boolean(run.stop?.failures.length) && (
              <p
                role="alert"
                className="multi-agents-canvas-alert"
                onPointerEnter={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  handleHover({
                    key: `${run.id}:gate`,
                    runId: run.id,
                    kind: "gate",
                    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
                  });
                }}
                onPointerLeave={scheduleHide}
              >
                {run.stop!.failures.map((item) => item.message).join("；")}
              </p>
            )}

            <div className="multi-agents-canvas-stage">
              <MultiAgentsWorkflowCanvas
                run={run}
                currentThreadId={currentThreadId}
                sourceTitle={sourceTitle}
                showCancelled={showCancelled}
                pinnedKey={pinnedTarget?.key}
                onNavigate={onNavigate}
                onHover={handleHover}
                onLeave={scheduleHide}
                onPin={handlePin}
              />
            </div>

            {((taskSummary.cancelled > 0 && activeCount > 0) ||
              !["completed", "cancelled"].includes(run.status)) && (
              <footer className="multi-agents-run-footer">
                {taskSummary.cancelled > 0 && activeCount > 0 && (
                  <button
                    type="button"
                    className="multi-agents-reassigned-toggle"
                    onClick={() =>
                      setShowCancelledByRun((prev) => ({ ...prev, [run.id]: !prev[run.id] }))
                    }
                  >
                    {showCancelled
                      ? t("multiAgents.hideReassigned")
                      : t("multiAgents.reassignedCount", { count: taskSummary.cancelled })}
                  </button>
                )}
                {!["completed", "cancelled"].includes(run.status) && (
                  <div className="multi-agents-run-actions">
                    {run.status === "stopping" ? null : ["paused", "interrupted"].includes(run.status) ? (
                      <SettingsButton
                        variant="ghost"
                        disabled={busy}
                        title={t("multiAgents.resumeScheduling")}
                        onClick={() => void control(run.id, "resume")}
                      >
                        <Play size={11} aria-hidden />
                        {t("multiAgents.resumeShort")}
                      </SettingsButton>
                    ) : (
                      <SettingsButton
                        variant="ghost"
                        disabled={busy}
                        title={t("multiAgents.pauseDispatch")}
                        onClick={() => void control(run.id, "pause")}
                      >
                        <Pause size={11} aria-hidden />
                        {t("multiAgents.pauseShort")}
                      </SettingsButton>
                    )}
                    <SettingsButton
                      variant="ghost"
                      className="multi-agents-stop"
                      disabled={busy}
                      title={t(run.status === "stopping" ? "multiAgents.retryStop" : "multiAgents.stopAll")}
                      onClick={() => void control(run.id, "stop")}
                    >
                      <Square size={10} aria-hidden />
                      {t(run.status === "stopping" ? "multiAgents.retryStopShort" : "multiAgents.stopShort")}
                    </SettingsButton>
                  </div>
                )}
              </footer>
            )}
          </details>
        );
      })}

      {typeof document !== "undefined" && activeTarget && activeRun && (
        <MultiAgentsPopover
          target={activeTarget}
          run={activeRun}
          currentThreadId={currentThreadId}
          sourceTitle={sourceThreadTitles?.[activeRun.sourceThreadId]?.trim()}
          accountNames={accountNames}
          onNavigate={onNavigate}
          onMouseEnter={cancelHide}
          onMouseLeave={scheduleHide}
          onClose={() => {
            setPinnedTarget(null);
            setHoveredTarget(null);
          }}
        />
      )}

      {typeof document !== "undefined" &&
        expandedRun &&
        createPortal(
          <div
            className="multi-agents-canvas-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`${expandedRun.config.name} ${t("multiAgents.workflowCanvas")}`}
            onClick={() => {
              setExpandedRunId(null);
              setPinnedTarget(null);
              setHoveredTarget(null);
            }}
          >
            <div
              className="multi-agents-canvas-modal"
              onClick={(event) => event.stopPropagation()}
            >
              <header className="multi-agents-canvas-modal-head">
                <h3>
                  <UsersRound size={15} aria-hidden />
                  <span>{expandedRun.config.name}</span>
                  <StatusBadge status={expandedRun.status} />
                </h3>
                <SettingsButton
                  variant="ghost"
                  aria-label={t("multiAgents.closeCanvas")}
                  onClick={() => {
                    setExpandedRunId(null);
                    setPinnedTarget(null);
                    setHoveredTarget(null);
                  }}
                >
                  <X size={14} aria-hidden />
                  {t("multiAgents.closeCanvas")}
                </SettingsButton>
              </header>
              <div className="multi-agents-canvas-modal-body">
                <MultiAgentsWorkflowCanvas
                  run={expandedRun}
                  currentThreadId={currentThreadId}
                  sourceTitle={sourceThreadTitles?.[expandedRun.sourceThreadId]?.trim()}
                  showCancelled
                  wide
                  pinnedKey={pinnedTarget?.key}
                  onNavigate={onNavigate}
                  onHover={handleHover}
                  onLeave={scheduleHide}
                  onPin={handlePin}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
