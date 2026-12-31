import { formatUserFacingError } from "./user-facing-error";
import { UserFacingErrorText } from "./UserFacingErrorText";
import { type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { Bot } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModelRef } from "../shared/ipc";
import type { MoriAssistantSettings, MoriAssistantSnapshot } from "../shared/mori-assistant";
import { coreDisplayName, coreIconSrc } from "./SidebarCoreSelector";
import { formatComposerModelName, formatComposerThinkingEffortLabel } from "./ComposerModelLabel";
import { ComposerMainModelPicker } from "./ComposerMainModelPicker";
import { ComposerFieldSelect } from "./ComposerFieldSelect";
import { SettingsInput, SettingsSelect } from "./components/SettingsControls";
import { assistantConversationModelPatch, assistantModelPatch, assistantModelRef } from "./mori-assistant-model";
import { ComposerAcpModelTrigger } from "./ComposerAcpModelTrigger";
import { useAssistantAgentSettings } from "./AssistantAgentSettings";
import type { AssistantAgent } from "../shared/assistant-subtask";

import { recommendedPolicySummary } from "../shared/recommended-accounts";

export function AssistantHarnessModel({ settings, providers }: { settings: MoriAssistantSettings; providers?: MoriAssistantSnapshot["customProviders"] | undefined }) {
  const { t } = useTranslation();
  if (settings.accountMode === "recommended") {
    const firstRule = settings.recommendedAccounts.providers[0];
    const first = firstRule?.provider ?? "codex";
    const core = first === "grok" || first === "antigravity" ? "acp" : first;
    const acp = first === "antigravity" ? first : undefined;
    const harness = coreDisplayName(core, acp);
    const summary = recommendedPolicySummary(settings.recommendedAccounts);
    const recommendedLabel = t("moriUi.assistant.recommendedLabel");
    const modelName = firstRule?.modelId
      ? formatComposerModelName(firstRule.modelId)
      : t("common.default");
    const rawEffort =
      first === "codex"
        ? firstRule?.reasoningEffort
        : first === "antigravity"
          ? firstRule?.thinkingLevel
          : undefined;
    const effortLabel = rawEffort ? formatComposerThinkingEffortLabel(rawEffort) : "";
    return (
      <span className="mori-harness-model" title={`${recommendedLabel} · ${summary}`}>
        <img src={coreIconSrc(core, acp)} alt={harness} width={16} height={16} />
        <span className="mori-harness-model-name">{modelName}</span>
        {effortLabel ? <span className="mori-harness-model-effort">{effortLabel}</span> : null}
      </span>
    );
  }
  const { agent } = settings;
  const core = agent === "grok" || agent === "antigravity" ? "acp" : agent;
  const acp = agent === "antigravity" ? agent : undefined;
  const model = agent === "grok" ? settings.grokModel
    : agent === "antigravity" ? settings.agyModel : assistantModelRef(settings, undefined, providers).modelId;
  const harness = coreDisplayName(core, acp);
  const modelName = model ? formatComposerModelName(model) : t("common.default");
  const effortLabel =
    (agent === "codex" || agent === "pi" || agent === "claude") && settings.reasoningEffort
      ? formatComposerThinkingEffortLabel(settings.reasoningEffort)
      : "";
  return (
    <span className="mori-harness-model" title={[harness, model || t("common.default"), effortLabel].filter(Boolean).join(" · ")}>
      <img src={coreIconSrc(core, acp)} alt={harness} width={16} height={16} />
      <span className="mori-harness-model-name">{modelName}</span>
      {effortLabel ? <span className="mori-harness-model-effort">{effortLabel}</span> : null}
    </span>
  );
}

export function AssistantModelPicker({
  anchorRef,
  settings,
  providers,
  accountId,
  disabled,
  floating = false,
  agent = settings?.agent ?? "codex",
  initialOpen = false,
  openRequest = 0,
  initialProviderId,
  onSelect,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  settings: MoriAssistantSettings | undefined;
  providers: MoriAssistantSnapshot["customProviders"] | undefined;
  accountId: string | undefined;
  disabled: boolean;
  floating?: boolean;
  agent?: AssistantAgent;
  initialOpen?: boolean;
  openRequest?: number;
  initialProviderId?: string | undefined;
  onSelect: (choice: ModelRef) => void | Promise<void>;
}) {
  const allowedCustomProviderIds = useMemo(() => new Set(providers?.map((provider) => provider.id)), [providers]);
  const assistantCandidateIds = useMemo(() => new Set(providers?.flatMap(provider => provider.models.flatMap(model => model.candidateModelId ? [model.candidateModelId] : []))), [providers]);
  const assistantCandidateLabels = useMemo(() => new Map(providers?.flatMap(provider => provider.models.flatMap(model => model.candidateModelId ? [[model.candidateModelId, model.label] as const] : []))), [providers]);
  return (
    <ComposerMainModelPicker
      anchorRef={anchorRef}
      purpose="assistant"
      compactLabel
      includeOAuth={false}
      allowedCustomProviderIds={allowedCustomProviderIds}
      assistantCandidateIds={assistantCandidateIds}
      assistantCandidateLabels={assistantCandidateLabels}
      initialOpen={initialOpen}
      openRequest={openRequest}
      initialCustomProviderId={initialProviderId}
      coreKind={agent}
      panelZIndex={floating ? 10001 : undefined}
      showTooltip={!floating}
      model={settings && assistantModelRef(settings, accountId, providers)}
      invalid={Boolean(settings && !settings.model.trim())}
      disabled={disabled}
      readOnly={disabled}
      onSelect={onSelect}
    />
  );
}

export function AssistantModelField({
  settings,
  snapshot,
  disabled,
  onPatch,
}: {
  settings: MoriAssistantSettings;
  snapshot: MoriAssistantSnapshot;
  disabled: boolean;
  onPatch: (changes: Partial<MoriAssistantSettings>) => void;
}) {
  const { t } = useTranslation();
  const anchorRef = useRef<HTMLDivElement>(null);
  const accountId = settings.accountIds.find((id) => snapshot.accounts.some((item) => item.id === id));
  return (
    <div className="mori-model-field">
      <span>{t("moriUi.moriAssistant.model")}</span>
      <div ref={anchorRef}>
        <AssistantModelPicker
          anchorRef={anchorRef}
          settings={settings}
          providers={snapshot.customProviders}
          accountId={accountId}
          disabled={disabled}
          onSelect={(choice) => onPatch(assistantModelPatch(choice, settings.accountIds, snapshot.customProviders))}
        />
      </div>
      {settings.modelSource === "chatgpt" ? (
        <small className="mori-muted">{t("moriUi.moriAssistant.accountModelHint")}</small>
      ) : null}
      <details className="mori-model-manual">
        <summary>{t("modelSpec.manual")} · {t("codexModels.modelId")}</summary>
        <div className="mori-settings-grid">
          <label>
            {t("codexModels.modelId")}
            <SettingsInput
              disabled={disabled}
              value={settings.model}
              aria-invalid={!settings.model.trim()}
              onChange={(event) => onPatch({ model: event.target.value })}
              spellCheck={false}
            />
          </label>
          <label>
            {t("moriUi.moriAssistant.reasoning")}
            <SettingsSelect
              disabled={disabled}
              value={settings.reasoningEffort}
              onChange={(event) =>
                onPatch({ reasoningEffort: event.target.value as MoriAssistantSettings["reasoningEffort"] })
              }
            >
              <option value="off">{t("settings.models.effort.off")}</option>
              <option value="low">{t("moriUi.moriAssistant.reasoningLow")}</option>
              <option value="medium">{t("moriUi.moriAssistant.reasoningMedium")}</option>
              <option value="high">{t("moriUi.moriAssistant.reasoningHigh")}</option>
              <option value="xhigh">{t("settings.models.effort.xhigh")}</option>
              <option value="max">{t("settings.models.effort.max")}</option>
            </SettingsSelect>
          </label>
        </div>
      </details>
    </div>
  );
}

const ASSISTANT_HARNESSES: readonly { id: AssistantAgent; label: string }[] = [
  { id: "codex", label: "Codex" }, { id: "pi", label: "Pi" },
  { id: "claude", label: "Claude Code" }, { id: "grok", label: "Grok" },
  { id: "antigravity", label: "Antigravity" },
];
type ConversationHarness = AssistantAgent | "recommended";

/** One route for the entire assistant. Browsing a new Harness never saves an
 * incomplete, incompatible model/account combination or changes an active run. */
export function AssistantConversationModelPicker({
  anchorRef, settings, snapshot, accountId, disabled, floating, onPatch, onPendingChange,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  settings: MoriAssistantSettings;
  snapshot: MoriAssistantSnapshot;
  accountId?: string | undefined;
  disabled: boolean;
  floating: boolean;
  onPatch: (patch: Partial<MoriAssistantSettings>) => Promise<void>;
  onPendingChange: (pending: boolean) => void;
}) {
  const { t } = useTranslation();
  const actual: ConversationHarness = settings.accountMode === "recommended" ? "recommended" : settings.agent;
  const [draftHarness, setDraftHarness] = useState<AssistantAgent>();
  const [draftAcp, setDraftAcp] = useState<Partial<MoriAssistantSettings>>();
  const [failure, setFailure] = useState("");
  const [openRequest, setOpenRequest] = useState(0);
  const picked = draftHarness ?? actual;
  const selectedHarnessDescription = useId();
  const harnessLabel = picked === "recommended" ? t("moriUi.assistant.recommendedLabel")
    : ASSISTANT_HARNESSES.find(harness => harness.id === picked)?.label ?? picked;
  const pending = Boolean(draftHarness || draftAcp);
  const draftSettings: MoriAssistantSettings = {
    ...settings, ...draftAcp,
    ...(picked === "recommended" ? { accountMode: "recommended" as const } : { accountMode: "manual" as const, agent: picked }),
  };
  const options = useAssistantAgentSettings(draftSettings);
  useEffect(() => {
    onPendingChange(pending);
    return () => onPendingChange(false);
  }, [pending, onPendingChange]);
  const commit = async (patch: Partial<MoriAssistantSettings>) => {
    if (disabled) throw new Error(t("moriUi.moriAssistant.busySettings"));
    setFailure("");
    try {
      await onPatch(patch);
      setDraftHarness(undefined);
      setDraftAcp(undefined);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
      throw cause;
    }
  };
  const selectHarness = (value: string) => {
    if (disabled || (value !== "recommended" && !ASSISTANT_HARNESSES.some(harness => harness.id === value))) return;
    setFailure("");
    setDraftAcp(undefined);
    if (value === actual) {
      setDraftHarness(undefined);
      return;
    }
    if (value === "recommended") {
      if (settings.recommendedAccounts.providers.length)
        void commit({ accountMode: "recommended" }).catch(() => {});
      return;
    }
    setDraftHarness(value as AssistantAgent);
    setOpenRequest(id => id + 1);
  };
  const isAcp = picked === "grok" || picked === "antigravity";
  const acpAccounts = picked === "grok" ? options.grokAccounts : options.agyAccounts;
  const selectedAcpAccount = picked === "grok" ? draftSettings.grokAccountId : draftSettings.agyAccountId;
  const acpModels = picked === "grok" ? options.grokModels : options.agyModels;
  const acpModel = picked === "grok" ? draftSettings.grokModel : draftSettings.agyModel;
  return (
    <div className="mori-conversation-route" data-route-pending={pending || undefined}>
      <div className="mori-conversation-harness">
        <span className="sr-only" id={selectedHarnessDescription}>{harnessLabel}</span>
        <ComposerFieldSelect aria-label="Harness" aria-describedby={selectedHarnessDescription}
          title={harnessLabel} value={picked} disabled={disabled} onChange={selectHarness}
          menuWidth={188} showSelectedIcon
          restoreFocusOnSelect={value => value === actual || value === "recommended"}
          renderOptionIcon={({ value }) => {
            if (value === "recommended") return <Bot size={16} strokeWidth={1.75} aria-hidden />;
            const agent = ASSISTANT_HARNESSES.find(harness => harness.id === value)?.id;
            if (!agent) return null;
            return <img src={coreIconSrc(agent === "grok" || agent === "antigravity" ? "acp" : agent,
              agent === "antigravity" ? "antigravity" : undefined)} alt="" aria-hidden />;
          }}>
          {settings.recommendedAccounts.providers.length > 0 || actual === "recommended" ? (
            <option value="recommended">{t("moriUi.assistant.recommendedLabel")}</option>
          ) : null}
          {ASSISTANT_HARNESSES.map(harness => <option key={harness.id} value={harness.id}>{harness.label}</option>)}
        </ComposerFieldSelect>
      </div>
      {picked === "recommended" ? <AssistantHarnessModel settings={settings} providers={snapshot.customProviders} /> : isAcp ? (
        <ComposerAcpModelTrigger anchorRef={anchorRef} models={acpModels}
          initialOpen={Boolean(draftHarness)} openRequest={openRequest}
          selectedModelId={acpModel || undefined}
          accounts={acpAccounts.map(account => ({ id: account.id, name: account.name, enabled: true }))}
          selectedAccountId={selectedAcpAccount || undefined} antigravity={picked === "antigravity"}
          disabled={disabled} readOnly={disabled}
          error={picked === "grok" ? options.grokError : options.agyError}
          panelZIndex={floating ? 10001 : undefined} showTooltip={!floating}
          onAccountChange={id => {
            if (disabled) return;
            if (picked === "grok") {
              const account = options.grokAccounts.find(a => a.id === id);
              setDraftAcp({ grokAccountId: account?.id ?? "", grokVersion: account?.updatedAt ?? "", grokModel: "" });
            } else {
              const account = options.agyAccounts.find(a => a.id === id);
              setDraftAcp({ agyAccountId: account?.id ?? "", agyGeneration: account?.loginGeneration ?? "", agyModel: "" });
            }
          }}
          onChange={id => {
            if (!selectedAcpAccount || !id || !acpModels.some(model => model.id === id)) {
              setFailure(t("moriUi.assistant.selectModel"));
              return;
            }
            void commit(picked === "grok"
              ? { accountMode: "manual", agent: picked, grokAccountId: draftSettings.grokAccountId, grokVersion: draftSettings.grokVersion, grokModel: id }
              : { accountMode: "manual", agent: picked, agyAccountId: draftSettings.agyAccountId, agyGeneration: draftSettings.agyGeneration, agyModel: id }).catch(() => {});
          }} />
      ) : (
        <AssistantModelPicker
          anchorRef={anchorRef}
          agent={picked}
          initialOpen={Boolean(draftHarness)}
          openRequest={openRequest}
          initialProviderId={settings.modelSource === "custom" ? settings.providerId : undefined}
          settings={picked === actual ? settings : undefined}
          providers={snapshot.customProviders}
          accountId={accountId}
          floating={floating}
          disabled={disabled}
          onSelect={choice => commit(assistantConversationModelPatch(picked, choice, settings, snapshot.customProviders))}
        />
      )}
      {pending && <button type="button" className="mori-route-cancel" title={t("common.cancel")}
        aria-label={t("common.cancel")} onClick={() => { setDraftHarness(undefined); setDraftAcp(undefined); setFailure(""); }}>×</button>}
      {failure && <span className="mori-route-error" role="alert" title={failure ? formatUserFacingError(failure) : undefined}><UserFacingErrorText error={failure} /></span>}
    </div>
  );
}
