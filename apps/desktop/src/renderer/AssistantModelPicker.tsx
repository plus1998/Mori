import { type RefObject, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ModelRef } from "../shared/ipc";
import type { MoriAssistantSettings, MoriAssistantSnapshot } from "../shared/mori-assistant";
import { coreDisplayName, coreIconSrc } from "./SidebarCoreSelector";
import { formatComposerModelName, formatComposerThinkingEffortLabel } from "./ComposerModelLabel";
import { ComposerMainModelPicker } from "./ComposerMainModelPicker";
import { SettingsInput, SettingsSelect } from "./components/SettingsControls";
import { assistantModelPatch, assistantModelRef } from "./mori-assistant-model";

import { recommendedPolicySummary } from "../shared/recommended-accounts";

export function AssistantHarnessModel({ settings }: { settings: MoriAssistantSettings }) {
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
    : agent === "antigravity" ? settings.agyModel : settings.model;
  const harness = coreDisplayName(core, acp);
  const modelName = model ? formatComposerModelName(model) : t("common.default");
  const effortLabel =
    agent === "codex" && settings.reasoningEffort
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
  onSelect,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  settings: MoriAssistantSettings | undefined;
  providers: MoriAssistantSnapshot["customProviders"] | undefined;
  accountId: string | undefined;
  disabled: boolean;
  floating?: boolean;
  onSelect: (choice: ModelRef) => void | Promise<void>;
}) {
  const allowedCustomProviderIds = useMemo(() => new Set(providers?.map((provider) => provider.id)), [providers]);
  return (
    <ComposerMainModelPicker
      anchorRef={anchorRef}
      purpose="assistant"
      compactLabel
      includeOAuth={false}
      allowedCustomProviderIds={allowedCustomProviderIds}
      coreKind="codex"
      panelZIndex={floating ? 10001 : undefined}
      showTooltip={!floating}
      model={settings && assistantModelRef(settings, accountId)}
      invalid={Boolean(settings && !settings.model.trim())}
      disabled={disabled}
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
          onSelect={(choice) => onPatch(assistantModelPatch(choice, settings.accountIds))}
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
