import { UserFacingErrorText } from "./UserFacingErrorText";
import { ArrowLeft, ChevronDown, Clock3, ExternalLink, Folder, History, Pause, Pencil, Play, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CoreKind } from "@eco/runtime/core-runtime";
import type {
  AntigravityAccountView,
  AntigravityModelCatalog,
  GrokModelOption,
  ModelRef,
  ModelSettingsSnapshot,
  WorkflowSettingsSnapshot,
} from "../shared/ipc";
import { replaceSchedulingMainModel } from "./scheduling-task-profile";
import { buildAcpThreadRuntimeConfig, buildThreadRuntimeConfigFromDefaults, resolveThreadOrchestrationSnapshot } from "../shared/thread-runtime-config";
import type { ScheduleDefinition, ScheduleExecutionProfile, ScheduleTrigger, SchedulingSnapshot } from "../shared/scheduling";
import { coreDisplayName, coreIconSrc } from "./SidebarCoreSelector";
import { CustomSelect } from "./components/CustomSelect";
import { ScheduleTimingFields } from "./ScheduleTimingFields";
import { ScheduleDurationField } from "./ScheduleDurationField";
import { SchedulingProjectField, projectDisplayName, type SchedulingProjectOption } from "./SchedulingProjectField";
import { ModelCascadeSelect, type ModelCascadeOption, type ModelCascadeSelection } from "./ModelCascadeSelect";
import { formatAcpModelLabel } from "./acp-model-display";
import { mapAcpModelOptions } from "./model-cascade-options";
import { ComposerMainModelPicker } from "./ComposerMainModelPicker";
import { schedulingMainModelIssue } from "../shared/scheduling-model";
import { formatIpcInvokeError } from "./AppMessage";
import { messageDurationFromSeconds } from "./scheduled-message-form";
import { scheduleCronLabel } from "./schedule-cron-label";
import { localScheduleDate as localDate, scheduleCatchUpSeconds, scheduleIntervalDuration, scheduleIntervalLabel, scheduleTriggerFor as triggerFor, type ScheduleTimingForm } from "./schedule-form";
import "./scheduling.css";
import { moriScheduledActionLabel } from "../shared/mori-scheduled-action";
import { BASH_REVIEW_UI, bashReviewUi, isBashReviewMode, normalizeBashReviewMode } from "../shared/bash-review-ui";

interface Props {
  settings: ModelSettingsSnapshot;
  workflow: WorkflowSettingsSnapshot;
  snapshot: SchedulingSnapshot;
  loading: boolean;
  loadError: string;
  onRefresh(): Promise<void>;
  workspacePath?: string | undefined;
  projects: readonly SchedulingProjectOption[];
  defaultProfile?: ScheduleExecutionProfile | undefined;
  onClose(): void;
  onOpenThread(id: string): void;
}
type Form = ScheduleTimingForm & {
  id?: string;
  revision?: number;
  requestId: string;
  name: string;
  prompt: string;
  workspacePath: string;
  profile?: ScheduleExecutionProfile;
  enabled: boolean;
  assistant?: boolean;
};
const CORE_ORDER = ["claude", "codex", "pi", "acp"] as const;
const isAntigravityProfile = (profile?: ScheduleExecutionProfile): boolean =>
  profile?.coreKind === "acp" && Boolean(profile.runtimeConfig.antigravityAccountId);

export function SchedulingPanel(props: Props) {
  const { t, i18n } = useTranslation();
  const api = window.eco!;
  const { snapshot, loading, loadError, onRefresh: refresh } = props;
  const [selectedId, setSelectedId] = useState<string>();
  const [form, setForm] = useState<Form>();
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string[]>([]);
  const [grokCatalog, setGrokCatalog] = useState<{
    requestId: string;
    accountId: string | undefined;
    models: GrokModelOption[];
    error?: string;
  }>();
  const [antigravityAccounts, setAntigravityAccounts] = useState<AntigravityAccountView[]>([]);
  const [antigravityCatalog, setAntigravityCatalog] = useState<{
    requestId: string;
    accountId: string;
    models: AntigravityModelCatalog["models"];
    error?: string;
  }>();
  const formIsAntigravity = isAntigravityProfile(form?.profile);
  const grokRequestId = form?.profile?.coreKind === "acp" && !formIsAntigravity ? form.requestId : undefined;
  const grokAccountId = form?.profile?.runtimeConfig.grokAccountId;
  const currentGrokCatalog = grokCatalog?.requestId === grokRequestId && grokCatalog?.accountId === grokAccountId
    ? grokCatalog
    : undefined;
  const antigravityRequestId = formIsAntigravity ? form?.requestId : undefined;
  const antigravityAccountId = formIsAntigravity ? form?.profile?.runtimeConfig.antigravityAccountId : undefined;
  const currentAntigravityCatalog =
    antigravityCatalog?.requestId === antigravityRequestId && antigravityCatalog?.accountId === antigravityAccountId
      ? antigravityCatalog
      : undefined;
  const dialogRef = useRef<HTMLDivElement>(null);
  const modelFieldRef = useRef<HTMLDivElement>(null);
  const initialFocus = useRef<HTMLButtonElement>(null);
  const formatTime = (at: string) => new Date(at).toLocaleString(i18n.language);
  const updateForm = (update: Partial<Form>) => { setForm(current => current ? { ...current, ...update } : current); setPreview([]); setError(""); };

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    initialFocus.current?.focus();
    return () => { previous?.focus(); };
  }, []);
  useEffect(() => {
    if (!form || form.assistant || !api.listAntigravityAccounts) return;
    let cancelled = false;
    void api.listAntigravityAccounts().then(accounts => {
      if (!cancelled) setAntigravityAccounts(accounts);
    }).catch(() => {
      if (!cancelled) setAntigravityAccounts([]);
    });
    return () => { cancelled = true; };
  }, [api, form?.requestId, form?.assistant]);
  useEffect(() => {
    if (!grokRequestId) return;
    let cancelled = false;
    void api.listGrokModels(grokAccountId).then(models => {
      if (!cancelled) setGrokCatalog({ requestId: grokRequestId, accountId: grokAccountId, models });
    }).catch(caught => {
      if (!cancelled) setGrokCatalog({ requestId: grokRequestId, accountId: grokAccountId, models: [], error: String(caught) });
    });
    return () => { cancelled = true; };
  }, [api, grokRequestId, grokAccountId]);
  useEffect(() => {
    if (!antigravityRequestId || !antigravityAccountId || !api.listAntigravityModels) return;
    let cancelled = false;
    void api.listAntigravityModels(antigravityAccountId, form?.profile?.runtimeConfig.antigravityModelId).then(catalog => {
      if (!cancelled) setAntigravityCatalog({ requestId: antigravityRequestId, accountId: antigravityAccountId, models: catalog.models });
    }).catch(caught => {
      if (!cancelled) setAntigravityCatalog({ requestId: antigravityRequestId, accountId: antigravityAccountId, models: [], error: String(caught) });
    });
    return () => { cancelled = true; };
  }, [api, antigravityRequestId, antigravityAccountId]);

  const create = () => {
    setError(""); setPreview([]); setAdvanced(false);
    setForm({ requestId: crypto.randomUUID(), name: "", prompt: "",
      workspacePath: props.workspacePath ?? "", ...(props.defaultProfile ? { profile: structuredClone(props.defaultProfile) } : {}),
      triggerType: "at", at: localDate(new Date(Date.now() + 3600_000).toISOString()),
      interval: { amount: "1", unit: "hours" }, cron: "0 9 * * *",
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, catchUp: messageDurationFromSeconds(86400), enabled: true,
    });
  };
  const edit = (definition: ScheduleDefinition) => {
    setError(""); setPreview([]); setAdvanced(false);
    const trigger = definition.trigger;
    setForm({ id: definition.id, revision: definition.revision, requestId: crypto.randomUUID(),
      assistant: definition.kind === "assistant_action",
      name: definition.name, prompt: definition.prompt, workspacePath: definition.workspacePath ?? "",
      ...(definition.executionProfile ? { profile: structuredClone(definition.executionProfile) } : {}), triggerType: trigger.type,
      at: localDate(trigger.type === "at" ? trigger.at : trigger.type === "interval" ? trigger.anchorAt : new Date(Date.now() + 3600_000).toISOString()),
      interval: scheduleIntervalDuration(trigger.type === "interval" ? trigger.everySeconds : 3600),
      cron: trigger.type === "cron" ? trigger.expression : "0 9 * * *",
      timezone: trigger.type === "cron" ? trigger.timezone : Intl.DateTimeFormat().resolvedOptions().timeZone,
      catchUp: messageDurationFromSeconds(definition.maxLatenessSeconds), enabled: definition.enabled,
    });
  };
  const runAction = async (action: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await action(); await refresh(); }
    catch (caught) { setError(formatIpcInvokeError(caught)); }
    finally { setBusy(false); }
  };
  const save = () => {
    if (!form) return;
    void runAction(async () => {
      const trigger = triggerFor(form);
      if (form.assistant) {
        if (trigger.type !== "at") throw new Error(t("desktopGlobal.schedule.singleTrigger"));
        const saved = await api.updateSchedule({ id: form.id!, expectedRevision: form.revision!, enabled: form.enabled, name: form.name, prompt: form.prompt, trigger, maxLatenessSeconds: scheduleCatchUpSeconds(form) });
        setSelectedId(saved.id); setForm(undefined); return;
      }
      if (!form.workspacePath.trim()) throw new Error(t("scheduling.projectRequired"));
      const common = { name: form.name, prompt: form.prompt, trigger, maxLatenessSeconds: scheduleCatchUpSeconds(form) };
      let saved: ScheduleDefinition;
      if (!form.profile) throw new Error(t("scheduling.configRequired"));
      const issue = schedulingMainModelIssue(form.profile.coreKind, mainModel);
      if (issue) throw new Error(t(issue));
      if (form.id) saved = await api.updateSchedule({ id: form.id, expectedRevision: form.revision!, enabled: form.enabled, ...common,
        workspacePath: form.workspacePath, executionProfile: form.profile,
      });
      else saved = await api.createSchedule({ kind: "scheduled_task", requestId: form.requestId, workspacePath: form.workspacePath, executionProfile: form.profile, ...common });
      setSelectedId(saved.id); setForm(undefined);
    });
  };
  const defaultAntigravityAccountId = useMemo(() => {
    const preferred =
      form?.profile?.runtimeConfig.antigravityAccountId ??
      props.defaultProfile?.runtimeConfig.antigravityAccountId ??
      props.workflow.defaultAntigravityAccountId;
    if (preferred) return preferred;
    return antigravityAccounts.find(account => account.connected)?.id ?? antigravityAccounts[0]?.id;
  }, [antigravityAccounts, form?.profile?.runtimeConfig.antigravityAccountId, props.defaultProfile?.runtimeConfig.antigravityAccountId, props.workflow.defaultAntigravityAccountId]);
  const selectCore = (coreKind: CoreKind, acpAgentId?: "grok" | "antigravity") => {
    if (!form) return;
    if (coreKind === "acp" && acpAgentId === "antigravity") {
      if (!defaultAntigravityAccountId) {
        setError(t("desktopGlobal.schedule.signInAntigravity"));
        return;
      }
      const { grokModelId: _cm, grokAccountId: _ca, ...baseConfig } = form.profile?.runtimeConfig ?? {};
      updateForm({
        profile: {
          coreKind: "acp",
          runtimeConfig: buildAcpThreadRuntimeConfig({
            ...baseConfig,
            sessionMode: "agent",
            antigravityAccountId: defaultAntigravityAccountId,
          }),
        },
      });
      return;
    }
    const base = form.profile ?? props.defaultProfile;
    if (base) {
      if (coreKind === "acp") {
        const {
          antigravityAccountId: _aa,
          antigravityModelId: _am,
          antigravityThinkingLevel: _at,
          antigravityLoginGeneration: _ag,
          ...restConfig
        } = base.runtimeConfig;
        updateForm({
          profile: {
            coreKind: "acp",
            runtimeConfig: {
              ...restConfig,
              ...(restConfig.grokModelId ? {} : props.workflow.acpGrokModelId ? { grokModelId: props.workflow.acpGrokModelId } : {}),
            },
          },
        });
        return;
      }
      updateForm({ profile: { ...base, coreKind } });
      return;
    }
    try {
      updateForm({ profile: { coreKind, runtimeConfig: coreKind === "acp"
        ? buildAcpThreadRuntimeConfig({ sessionMode: "agent", ...(props.workflow.acpGrokModelId ? { grokModelId: props.workflow.acpGrokModelId } : {}) })
        : buildThreadRuntimeConfigFromDefaults({ settings: props.settings, workflowDefaults: { ...props.workflow, sessionMode: "agent" } }) } });
    } catch (caught) { setError(formatIpcInvokeError(caught, t("scheduling.configRequired"))); }
  };
  const mainModel = useMemo<ModelRef | undefined>(() => {
    if (!form?.profile || form.profile.coreKind === "acp") return undefined;
    try {
      const config = form.profile.runtimeConfig;
      const model = resolveThreadOrchestrationSnapshot(props.settings, config)?.mainAgent.modelRef;
      return model && config.mainAgentModelOverride?.providerId === model.providerId ? { ...model, ...config.mainAgentModelOverride } : model;
    } catch { return undefined; }
  }, [form?.profile, props.settings]);
  const chooseAcpModel = (selection: ModelCascadeSelection | undefined) => {
    if (form?.profile?.coreKind !== "acp" || !selection) return;
    const modelId = selection.key ?? selection.modelId;
    if (formIsAntigravity) {
      updateForm({ profile: { ...form.profile, runtimeConfig: { ...form.profile.runtimeConfig, antigravityModelId: modelId } } });
      return;
    }
    updateForm({ profile: { ...form.profile, runtimeConfig: { ...form.profile.runtimeConfig, grokModelId: modelId } } });
  };
  const chooseMainModel = (model: ModelRef) => {
    if (!form?.profile) return;
    updateForm({ profile: replaceSchedulingMainModel(form.profile, props.settings, model) });
  };
  const modelOptions = useMemo<ModelCascadeOption[]>(() =>
    mapAcpModelOptions(
      formIsAntigravity ? (currentAntigravityCatalog?.models ?? []) : (currentGrokCatalog?.models ?? []),
      t,
    ), [currentAntigravityCatalog, currentGrokCatalog, formIsAntigravity, t]);
  const selectedAcpModelId = formIsAntigravity
    ? form?.profile?.runtimeConfig.antigravityModelId
    : form?.profile?.runtimeConfig.grokModelId;
  const modelValue = selectedAcpModelId
    ? { key: selectedAcpModelId, providerId: "", modelId: selectedAcpModelId }
    : undefined;
  const activeAcpCatalog = formIsAntigravity ? currentAntigravityCatalog : currentGrokCatalog;
  const mainModelIssue = form?.profile ? schedulingMainModelIssue(form.profile.coreKind, mainModel) : undefined;
  const selected = snapshot.schedules.find(item => item.kind !== "session_message" && item.id === selectedId);
  const items = snapshot.schedules.filter(item => item.kind !== "session_message");
  const history = snapshot.occurrences.filter(item => item.definition.kind !== "session_message" && (!selectedId || item.scheduleId === selectedId)).slice(0, 30);
  const labelInterval = (seconds: number) => { const interval = scheduleIntervalLabel(seconds); return t(interval.key, interval.options); };
  const labelTrigger = (trigger: ScheduleTrigger) => trigger.type === "at" ? formatTime(trigger.at)
    : trigger.type === "cron" ? scheduleCronLabel(trigger, i18n.language) : labelInterval(trigger.everySeconds);
  const labelModel = (profile: ScheduleExecutionProfile) => profile.coreKind === "acp"
    ? (isAntigravityProfile(profile)
      ? (profile.runtimeConfig.antigravityModelId ?? coreDisplayName("acp", "antigravity"))
      : (profile.runtimeConfig.grokModelId
        ? formatAcpModelLabel(profile.runtimeConfig.grokModelId, t)
        : coreDisplayName("acp")))
    : profile.runtimeConfig.resolvedOrchestrationSnapshot?.mainAgent.modelRef.modelId ?? coreDisplayName(profile.coreKind);

  return <div className="scheduling-backdrop" onClick={props.onClose}>
    <div className={`scheduling-panel scheduling-manager${form ? " scheduling-editor" : ""}${!form && !items.length && !history.length ? " scheduling-manager-empty" : ""}`} ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="scheduling-title" onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        if (event.target instanceof Element && event.target.closest(".composer-main-model-picker, .model-cascade-panel, .custom-select-menu, .custom-combobox-menu")) return;
        if (event.key === "Escape") props.onClose();
        if (event.key !== "Tab") return;
        const nodes = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]');
        const first = nodes?.[0], last = nodes?.[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
      <header className="scheduling-header"><div className="scheduling-heading">
        {form && <button type="button" className="scheduling-icon" disabled={busy} onClick={() => { setForm(undefined); setError(""); }} aria-label={t("composer.plus.back")}><ArrowLeft size={18}/></button>}
        <h2 id="scheduling-title">{!form && <Clock3 size={20} aria-hidden />}{t(form ? form.id ? "scheduling.editTask" : "scheduling.createTask" : "scheduling.title")}</h2>
      </div>
        <div className="scheduling-toolbar">
          {!form && <>
          <button type="button" className="scheduling-icon" onClick={() => void refresh()} aria-label={t("common.refresh")} title={t("common.refresh")}><RefreshCw size={16} /></button>
          <button type="button" className="scheduling-primary" onClick={create} disabled={busy}><Plus size={16} />{t("scheduling.create")}</button>
          <span className="scheduling-toolbar-divider" aria-hidden />
          </>}
          <button type="button" ref={initialFocus} className="scheduling-icon" onClick={props.onClose} aria-label={t("common.close")}><X size={18} /></button>
        </div>
      </header>
      {(error || loadError) && <div className="scheduling-error" role="alert"><UserFacingErrorText error={error || loadError} /></div>}
      <div className={`scheduling-content${form || !items.length ? " scheduling-content-single" : ""}`}>
        {!form && items.length > 0 && <aside className="scheduling-list" aria-label={t("scheduling.scheduled_task")}>
          <div className="scheduling-list-heading"><span>{t("scheduling.scheduled_task")}</span><span>{items.length}</span></div>
          {items.map(item => <button type="button" key={item.id} className={`scheduling-item ${selectedId === item.id ? "selected" : ""}`} onClick={() => { setSelectedId(item.id); setForm(undefined); setError(""); }}>
            <span className="scheduling-item-title">{item.name}<span className={`scheduling-badge ${item.error ? "error" : item.enabled ? "enabled" : ""}`}>{t(item.error ? "scheduling.needsAttention" : item.enabled ? "scheduling.enabled" : "scheduling.paused")}</span></span>
            <span title={item.trigger.type === "cron" ? `${item.trigger.expression} · ${item.trigger.timezone}` : undefined}>{labelTrigger(item.trigger)}</span>
            {item.executionProfile && <span className="scheduling-item-meta"><img className="scheduling-core-icon" src={coreIconSrc(item.executionProfile.coreKind, isAntigravityProfile(item.executionProfile) ? "antigravity" : undefined)} alt="" aria-hidden/>{labelModel(item.executionProfile)}</span>}
            {item.action && <span className="scheduling-item-meta">Mori · {moriScheduledActionLabel(item.action,i18n.language)} · {item.notification?.channel === "wechat" ? t("desktopGlobal.schedule.wechat") : item.notification?.channel==="feishu"?t("desktopGlobal.schedule.feishu"):t("desktopGlobal.schedule.desktopNotification")}</span>}
          </button>)}
        </aside>}
        <main className="scheduling-detail">
          {form ? <form id="scheduling-task-form" onSubmit={event => { event.preventDefault(); save(); }}>
            <fieldset disabled={busy}>
            <div className="scheduling-task-content">
            <label>{t("scheduling.name")}<input autoFocus required maxLength={200} value={form.name} onChange={event => updateForm({ name: event.target.value })} /></label>
            <label>{t("scheduling.instructions")}<textarea required rows={5} value={form.prompt} onChange={event => updateForm({ prompt: event.target.value })} placeholder={t("scheduling.taskPlaceholder")} /></label>
            </div>
            {!form.assistant && <SchedulingProjectField label={t("scheduling.workspace")} projects={props.projects} value={form.workspacePath} onChange={workspacePath => updateForm({ workspacePath })}/>}
            <ScheduleTimingFields form={form} onChange={updateForm} onceOnly={form.assistant === true} showCatchUp={false}/>
            <button type="button" className="scheduled-message-advanced-toggle scheduling-task-advanced-toggle" aria-expanded={advanced} aria-controls="scheduling-task-advanced" onClick={() => setAdvanced(value => !value)}>{t("scheduling.advanced")}<ChevronDown size={15} className={advanced ? "expanded" : undefined}/></button>
            {advanced && <div id="scheduling-task-advanced" className="scheduling-task-advanced">
            {form.id && <label className="scheduling-enabled-field"><span>{t("scheduling.enableSchedule")}</span><input type="checkbox" role="switch" checked={form.enabled} onChange={event => updateForm({ enabled: event.target.checked })}/></label>}
            {!form.assistant && <>
            <div className="scheduling-field">
              <span className="scheduling-field-label">{t("scheduling.agent")}</span>
              <div className="scheduling-core-options" role="group" aria-label={t("scheduling.agent")}>
                {CORE_ORDER.map(core => <button key={core} type="button" aria-pressed={(form.profile?.coreKind ?? "claude") === core && !(core === "acp" && formIsAntigravity)} onClick={() => selectCore(core, core === "acp" ? "grok" : undefined)}>
                  <img src={coreIconSrc(core)} alt="" aria-hidden/>{coreDisplayName(core)}
                </button>)}
                {(formIsAntigravity || Boolean(defaultAntigravityAccountId)) && (
                  <button key="antigravity" type="button" aria-pressed={formIsAntigravity} onClick={() => selectCore("acp", "antigravity")}>
                    <img src={coreIconSrc("acp", "antigravity")} alt="" aria-hidden/>{coreDisplayName("acp", "antigravity")}
                  </button>
                )}
              </div>
            </div>
              {formIsAntigravity && antigravityAccounts.length > 1 && (
                <label className="scheduling-permission-field">
                  Antigravity
                  <CustomSelect
                    disabled={!form.profile}
                    value={antigravityAccountId ?? ""}
                    onChange={event => {
                      const nextAccountId = event.target.value;
                      if (!form.profile || !nextAccountId) return;
                      updateForm({
                        profile: {
                          ...form.profile,
                          runtimeConfig: {
                            ...form.profile.runtimeConfig,
                            antigravityAccountId: nextAccountId,
                          },
                        },
                      });
                    }}
                  >
                    {antigravityAccounts.map(account => (
                      <option key={account.id} value={account.id}>
                        {account.name || account.id}
                      </option>
                    ))}
                  </CustomSelect>
                </label>
              )}
              <div ref={modelFieldRef} className="scheduling-field scheduling-task-model-field">
                <span className="scheduling-field-label">{t("scheduling.model")}</span>
                {form.profile?.coreKind === "acp" ? <ModelCascadeSelect panelZIndex={1200} options={modelOptions} value={modelValue}
                  loading={!activeAcpCatalog} {...(activeAcpCatalog?.error ? { error: activeAcpCatalog.error } : {})}
                  disabled={!form.profile} placeholder={t("scheduling.chooseModel")} hint={t("scheduling.model")} onChange={chooseAcpModel}/>
                  : <ComposerMainModelPicker key={form.profile?.coreKind ?? "unconfigured"} anchorRef={modelFieldRef}
                    model={mainModel} coreKind={form.profile?.coreKind ?? ""} panelZIndex={1200}
                    disabled={!form.profile} invalid={Boolean(mainModelIssue)} invalidLabel={mainModelIssue ? t(mainModelIssue) : undefined}
                    onSelect={chooseMainModel}/>}
              </div>
            <label className="scheduling-permission-field">{t("scheduling.accessPermission")}
              <CustomSelect disabled={!form.profile} value={normalizeBashReviewMode(form.profile?.runtimeConfig.bashReviewMode)} onChange={event => {
                const mode = event.target.value;
                if (!form.profile || !isBashReviewMode(mode)) return;
                if (mode === "allow_all" && form.profile.runtimeConfig.bashReviewMode !== "allow_all" && !window.confirm(t("scheduling.fullAccessConfirm"))) return;
                updateForm({ profile: { ...form.profile, runtimeConfig: { ...form.profile.runtimeConfig, bashReviewMode: mode } } });
              }}>
                {BASH_REVIEW_UI.map(option => <option key={option.value} value={option.value}>{t(option.title)}</option>)}
              </CustomSelect>
              <span className="scheduling-hint">{t(bashReviewUi(normalizeBashReviewMode(form.profile?.runtimeConfig.bashReviewMode)).description)}</span>
            </label>
            {mainModelIssue && <p className="scheduling-error" role="alert">{t(mainModelIssue)}</p>}
            {activeAcpCatalog?.error && <p className="scheduling-error"><UserFacingErrorText error={activeAcpCatalog.error} /></p>}</>}
            <ScheduleDurationField label={t("scheduling.taskCatchUp")} value={form.catchUp} minSeconds={0} maxSeconds={86400} onChange={catchUp => updateForm({ catchUp })}/>
            <button type="button" className="scheduling-preview-button" onClick={() => void runAction(async () => setPreview(await api.previewSchedule(triggerFor(form))))}><Clock3 size={14}/>{t("scheduling.preview")}</button>
            {preview.length > 0 && <ul className="scheduling-preview">{preview.map(time => <li key={time}>{formatTime(time)}</li>)}</ul>}
            </div>}
            </fieldset>
          </form> : selected ? <>
            <h3>{selected.name}</h3>
            <div className="scheduling-meta">
              <span>{t("scheduling.nextRun")}：{selected.enabled && selected.nextRunAt ? formatTime(selected.nextRunAt) : "—"}</span>
              {selected.executionProfile && <><span><img className="scheduling-core-icon" src={coreIconSrc(selected.executionProfile.coreKind, isAntigravityProfile(selected.executionProfile) ? "antigravity" : undefined)} alt="" aria-hidden/>{labelModel(selected.executionProfile)}</span><span>{t("scheduling.accessPermission")}：{t(bashReviewUi(normalizeBashReviewMode(selected.executionProfile.runtimeConfig.bashReviewMode)).title)}</span></>}
              {selected.workspacePath && <span><Folder size={13} aria-hidden/>{projectDisplayName(props.projects, selected.workspacePath)}</span>}
            </div>
            {selected.error && <p className="scheduling-error" role="alert"><UserFacingErrorText error={selected.error} /></p>}
            <pre className="scheduling-prompt">{selected.prompt}</pre>
            {selected.action && <p className="scheduling-hint">Mori · {moriScheduledActionLabel(selected.action,i18n.language)} {t("moriUi.schedulingPanel.notificationDestination")}{selected.notification?.channel === "wechat" ? t("desktopGlobal.schedule.wechat") : selected.notification?.channel==="feishu"?t("desktopGlobal.schedule.feishu"):t("desktopGlobal.schedule.desktop")}{t("moriUi.schedulingPanel.originalConversation")}</p>}
            <div className="scheduling-form-actions">
              <button type="button" disabled={busy} onClick={() => edit(selected)}><Pencil size={15}/>{t("scheduling.edit")}</button>
              <button type="button" disabled={busy} onClick={() => void runAction(() => api.updateSchedule({ id: selected.id, expectedRevision: selected.revision, enabled: !selected.enabled }))}>{selected.enabled ? <Pause size={15}/> : <Play size={15}/>} {t(selected.enabled ? "scheduling.pause" : "scheduling.resume")}</button>
              <button type="button" disabled={busy} onClick={() => void runAction(() => api.runScheduleNow({ id: selected.id, requestId: crypto.randomUUID() }))}><Play size={15}/>{t("scheduling.runNow")}</button>
              <button type="button" disabled={busy} className="scheduling-danger" onClick={() => void runAction(async () => { await api.deleteSchedule(selected.id); setSelectedId(undefined); })}><Trash2 size={15}/>{t("common.delete")}</button>
            </div>
          </> : loading ? <p className="scheduling-hint" role="status">{t("common.loading")}</p> : !items.length ? <div className="scheduling-empty-state"><span className="scheduling-empty-symbol"><Clock3 size={28} strokeWidth={1.4}/></span><h3>{t("scheduling.empty")}</h3><p>{t("scheduling.emptyDescription")}</p><button type="button" onClick={create} className="scheduling-primary"><Plus size={15}/>{t("scheduling.createTask")}</button></div> : <p className="scheduling-select-hint">{t("scheduling.selectHint")}</p>}
          {!form && !loading && (items.length > 0 || history.length > 0) && <section className={`scheduling-history${selected ? "" : " scheduling-history-overview"}`}><h3><History size={15} aria-hidden/>{t("scheduling.history")}</h3>{history.length === 0 ? <p className="scheduling-hint">{t("scheduling.noHistory")}</p> : history.map(item => <div className="scheduling-run" key={item.id}>
            <div><strong>{selectedId ? formatTime(item.scheduledAt) : item.definition.name}</strong><span className={`scheduling-badge ${item.status === "failed" || item.status === "unknown" ? "error" : ""}`}>{t(`scheduling.status.${item.status}`)}</span><small>{!selectedId && formatTime(item.scheduledAt)}</small>{item.error && <p><UserFacingErrorText error={item.error} /></p>}
              {item.assistant && <small>{t("moriUi.schedulingPanel.actualStart")}{formatTime(item.assistant.actualAt)} {t("moriUi.schedulingPanel.notification")}{item.assistant.notification ? ({ sending: t("desktopGlobal.schedule.sending"), sent: t("desktopGlobal.schedule.sent"), failed: t("desktopGlobal.schedule.failed"), unknown: t("desktopGlobal.schedule.unknown") }[item.assistant.notification.status]) : t("desktopGlobal.schedule.waitingResult")}</small>}
              {item.assistant?.notification?.error && <p><UserFacingErrorText error={item.assistant.notification.error} /></p>}
              {item.assistant?.notification && ["failed", "unknown"].includes(item.assistant.notification.status) && <button type="button" disabled={busy} onClick={() => void runAction(() => api.retryScheduleNotification(item.id))}>{t("moriUi.schedulingPanel.retryNotificationOnly")}</button>}
            </div>
            {item.threadId && <button type="button" className="scheduling-icon" aria-label={t("scheduling.openThread")} title={t("scheduling.openThread")} onClick={() => item.definition.kind === "assistant_action" ? void runAction(() => api.moriAssistantOpenTask(item.threadId!)) : props.onOpenThread(item.threadId!)}><ExternalLink size={16}/></button>}
          </div>)}</section>}
        </main>
      </div>
      {form && <footer className="scheduling-editor-footer"><button type="button" disabled={busy} onClick={() => { setForm(undefined); setError(""); }}>{t("common.cancel")}</button><button className="scheduling-primary" disabled={busy} type="submit" form="scheduling-task-form">{t(busy ? "scheduling.saving" : form.id ? "scheduling.save" : "scheduling.create")}</button></footer>}
    </div>
  </div>;
}
