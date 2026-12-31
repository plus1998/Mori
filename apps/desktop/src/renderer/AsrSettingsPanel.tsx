import { UserFacingErrorText } from "./UserFacingErrorText";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MEDIA_PROTOCOLS } from "../shared/api-compat";
import { asrProtocol } from "../shared/asr";
import type { CenterServerSyncDomain, CenterServerSyncDomainResult } from "../shared/center-server";
import type { AsrApiMode, AsrProfileSaveInput, AsrProfileSnapshot, AsrProfilesSnapshot } from "../shared/ipc";
import type { MediaCandidateOption } from "../shared/media-candidates";
import {
  isAsrInputDeviceAvailable,
  SYSTEM_DEFAULT_ASR_INPUT_DEVICE_ID,
  useAsrInputDevices,
} from "./asr-input-devices";
import { SettingsButton, SettingsSelect, SettingsTextarea } from "./components/SettingsControls";
import { SettingsPage } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { SettingsSyncControl } from "./SettingsSyncControl";
import "./asr-settings.css";

export interface AsrSettingsPanelProps {
  snapshot: AsrProfilesSnapshot;
  busy?: boolean;
  embedded?: boolean;
  active?: boolean;
  loadError?: string;
  onSave: (input: AsrProfileSaveInput) => Promise<AsrProfileSnapshot>;
  onInputDeviceChange: (deviceId: string) => Promise<void>;
  centerServerSyncVisible?: boolean;
  onSyncDomain?: (
    domain: CenterServerSyncDomain,
    mode: "pull" | "push",
  ) => Promise<CenterServerSyncDomainResult>;
}

interface ProfileDraft {
  id: string;
  candidateModelId: string;
  disabled: boolean;
  systemPrompt: string;
}

type Catalog = { state: "loading" | "failed" } | { state: "ready"; options: MediaCandidateOption[] };
const DISABLED_MODEL = "off";
const candidateValue = (id: string) => `candidate:${id}`;

export function resolveAsrLoadErrorDetail(
  loadError: string | undefined,
  unknownError: string,
): string | undefined {
  return loadError === undefined ? undefined : loadError || unknownError;
}

export function profileToDraft(profile: AsrProfileSnapshot): ProfileDraft {
  return {
    id: profile.id,
    candidateModelId: profile.candidateModelId ?? "",
    disabled: profile.disconnected === true,
    systemPrompt: profile.systemPrompt,
  };
}

export function isAsrProfileDraftDirty(
  draft: ProfileDraft,
  selected: AsrProfileSnapshot | undefined,
): boolean {
  if (!selected) return Boolean(draft.candidateModelId || draft.disabled || draft.systemPrompt.trim());
  return (
    draft.candidateModelId !== (selected.candidateModelId ?? "") ||
    draft.disabled !== (selected.disconnected === true) ||
    draft.systemPrompt !== selected.systemPrompt
  );
}

export function profileStatusLine(
  profile: Pick<AsrProfileSnapshot, "apiMode" | "model" | "providerName" | "apiCompat" | "bindingState">,
  labels: { notSet: string; doubao?: string },
): string {
  if (profile.bindingState && profile.bindingState !== "ready") return labels.notSet;
  const modeLabel = profile.apiCompat
    ? MEDIA_PROTOCOLS[profile.apiCompat].label
    : profile.apiMode === "audio_transcriptions"
      ? "Audio Transcriptions"
      : profile.apiMode === "doubao"
        ? (labels.doubao ?? "Doubao")
        : "Chat Completions";
  return [profile.providerName, modeLabel, profile.model.trim() || labels.notSet].filter(Boolean).join(" · ");
}

function optionMode(option: MediaCandidateOption): AsrApiMode | undefined {
  if (!option.capabilities?.includes("asr")) return undefined;
  try {
    return asrProtocol(option.apiCompat).apiMode;
  } catch {
    return undefined;
  }
}

/** Keep normal choices short. Add the endpoint only when it disambiguates a supplier/model pair. */
export function asrCandidateMenuOptions(options: readonly MediaCandidateOption[]) {
  const byId = new Map<string, { option: MediaCandidateOption; base: string; mode: AsrApiMode }>();
  for (const option of options) {
    const mode = optionMode(option);
    if (!mode || !option.candidateModelId || byId.has(option.candidateModelId)) continue;
    const model =
      option.displayName && option.displayName !== option.modelId
        ? option.displayName + " (" + option.modelId + ")"
        : option.modelId;
    byId.set(option.candidateModelId, { option, mode, base: option.providerName + " · " + model });
  }
  const rows = Array.from(byId.values());
  const counts = new Map<string, number>();
  const routeCounts = new Map<string, number>();
  for (const { option, base } of rows) {
    counts.set(base, (counts.get(base) ?? 0) + 1);
    const route = base + " · " + option.endpointName;
    routeCounts.set(route, (routeCounts.get(route) ?? 0) + 1);
  }
  const withHints = rows.map(({ option, mode, base }) => {
    let label = base;
    if ((counts.get(base) ?? 0) > 1) {
      label += " · " + option.endpointName;
      if ((routeCounts.get(label) ?? 0) > 1) {
        let target = option.endpointId;
        try {
          const url = new URL(option.endpoint);
          target = url.host + (url.pathname === "/" ? "" : url.pathname);
        } catch {
          // Backend normally returns a verified root. Never show an unparseable raw address.
        }
        label += " · " + target;
      }
    }
    return { id: option.candidateModelId, label, mode };
  });
  const labelCounts = new Map<string, number>();
  for (const row of withHints) labelCounts.set(row.label, (labelCounts.get(row.label) ?? 0) + 1);
  return withHints.map((row) => ({
    ...row,
    label: (labelCounts.get(row.label) ?? 0) > 1 ? row.label + " · " + row.id : row.label,
  }));
}

function useAsrCatalog(active: boolean) {
  const [catalog, setCatalog] = useState<Catalog>({ state: "loading" });
  const retry = useRef<() => void>(() => {});
  useEffect(() => {
    if (!active) return;
    let mounted = true;
    let generation = 0;
    function refresh() {
      const request = ++generation;
      setCatalog({ state: "loading" });
      void Promise.resolve()
        .then(() => {
          if (!window.eco?.listMediaCandidates) throw new Error("ASR catalog unavailable");
          return window.eco.listMediaCandidates("asr");
        })
        .then(
          (options) => {
            if (mounted && request === generation) setCatalog({ state: "ready", options });
          },
          () => {
            if (mounted && request === generation) setCatalog({ state: "failed" });
          },
        );
    }
    retry.current = refresh;
    refresh();
    window.addEventListener("mori:catalog-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      mounted = false;
      retry.current = () => {};
      window.removeEventListener("mori:catalog-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [active]);
  return { catalog, refresh: () => retry.current() };
}

export function AsrSettingsPanel({
  snapshot,
  busy,
  embedded = false,
  active = true,
  loadError,
  onSave,
  onInputDeviceChange,
  centerServerSyncVisible = false,
  onSyncDomain,
}: AsrSettingsPanelProps) {
  const { t } = useTranslation();
  const modelNoticeId = useId();
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [error, setError] = useState<string>();
  const [confirmLeaving, setConfirmLeaving] = useState(false);
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const fallbackDeviceLabel = useCallback((index: number) => t("asr.inputDeviceNumber", { index }), [t]);
  const inputDevices = useAsrInputDevices(fallbackDeviceLabel, active);
  const { catalog, refresh } = useAsrCatalog(active);

  const profile = snapshot.profiles.find((profile) => profile.id === snapshot.activeProfileId);
  const currentDraft = profile && (draft?.id === profile.id ? draft : profileToDraft(profile));
  const dirty = currentDraft ? isAsrProfileDraftDirty(currentDraft, profile) : false;
  const locked = Boolean(busy || working);
  const currentDevice = snapshot.inputDeviceId ?? SYSTEM_DEFAULT_ASR_INPUT_DEVICE_ID;
  const selectedDeviceAvailable = isAsrInputDeviceAvailable(
    currentDevice,
    inputDevices.devices.map((device) => ({ ...device, kind: "audioinput" as const })),
  );
  const options = useMemo(
    () => (catalog.state === "ready" ? asrCandidateMenuOptions(catalog.options) : []),
    [catalog],
  );
  const selected = options.find((option) => option.id === currentDraft?.candidateModelId);
  // A saved target can be listed for other consumers while ASR rejects its own transport. Do not
  // turn that binding into an enabled preference on this page just because the ID is visible.
  const blockedId = profile?.bindingState === "unavailable" ? profile.candidateModelId : undefined;
  const usableOptions = blockedId ? options.filter((option) => option.id !== blockedId) : options;
  const choice = selected?.id === blockedId ? undefined : selected;
  const canChooseModel = Boolean(
    profile &&
      (usableOptions.length ||
        profile.candidateModelId ||
        profile.bindingState === "pending" ||
        currentDraft?.disabled),
  );
  const currentMode = currentDraft?.disabled
    ? undefined
    : (choice?.mode ?? (profile?.bindingState === "ready" ? profile.apiMode : undefined));
  const promptHint =
    currentMode === "audio_transcriptions"
      ? t("asr.contextPromptNoteTranscriptions")
      : currentMode === "doubao"
        ? t("asr.contextPromptNoteDoubao")
        : t("asr.contextPromptNote");
  const bindingHint = currentDraft?.disabled
    ? undefined
    : profile?.bindingState === "pending" && !choice
      ? t("asr.bindingPending")
      : currentDraft?.candidateModelId && !choice && catalog.state === "ready"
        ? t(
            dirty && currentDraft.candidateModelId !== profile?.candidateModelId
              ? "asr.draftModelUnavailable"
              : "asr.bindingUnavailable",
          )
        : undefined;
  const catalogHint =
    catalog.state === "loading"
      ? t("mediaCatalog.loading")
      : catalog.state === "failed"
        ? t("mediaCatalog.failed")
        : !usableOptions.length
          ? t("asr.noReadyModels")
          : undefined;
  const routeDirty = Boolean(
    profile &&
      currentDraft &&
      (currentDraft.candidateModelId !== (profile.candidateModelId ?? "") ||
        currentDraft.disabled !== (profile.disconnected === true)),
  );
  const allowSave = Boolean(
    profile && !locked && dirty && (!routeDirty || choice || currentDraft?.disabled) && !confirmLeaving,
  );

  function resetEditor() {
    setDraft(null);
    setError(undefined);
    setConfirmLeaving(false);
  }

  function changeDraft(
    patch: Pick<ProfileDraft, "candidateModelId" | "disabled"> | Pick<ProfileDraft, "systemPrompt">,
  ) {
    if (!currentDraft || locked) return;
    setConfirmLeaving(false);
    setError(undefined);
    setDraft({ ...currentDraft, ...patch });
  }

  async function withMutation(action: () => Promise<void>, fallback: string) {
    if (locked || inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    setError(undefined);
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : fallback);
    } finally {
      setWorking(false);
      inFlight.current = false;
    }
  }

  async function save() {
    if (!profile || !currentDraft || !allowSave) return;
    const change = !routeDirty
      ? { promptOnly: true as const }
      : currentDraft.disabled
        ? { disconnect: true }
        : choice && { candidateModelId: choice.id };
    if (!change) return;
    await withMutation(async () => {
      await onSave({ id: profile.id, name: profile.name, systemPrompt: currentDraft.systemPrompt, ...change });
      resetEditor();
    }, t("asr.saveError"));
  }

  function openProviders() {
    if (locked) return;
    if (dirty && !confirmLeaving) {
      setConfirmLeaving(true);
      return;
    }
    resetEditor();
    window.dispatchEvent(new Event("mori:configure-providers"));
  }

  const sync = onSyncDomain ? (
    <SettingsSyncControl
      domain="asr"
      visible={centerServerSyncVisible}
      disabled={locked || dirty}
      onSync={onSyncDomain}
    />
  ) : undefined;
  const description = [t("asr.pageSubtitle"), sync && centerServerSyncVisible && t("asr.promptSyncNote")]
    .filter(Boolean)
    .join(" ");
  const form = (
    <form
      className="asr-settings-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("asr.candidateModel")}
          description={t("asr.candidateSource")}
          className="asr-settings-model-row"
          stackControlOnNarrow
          control={(controlProps) => (
            <div className="asr-settings-candidate">
              {canChooseModel ? (
                <SettingsSelect
                  {...controlProps}
                  aria-describedby={[controlProps["aria-describedby"], bindingHint && modelNoticeId]
                    .filter(Boolean)
                    .join(" ")}
                  value={currentDraft?.disabled ? DISABLED_MODEL : choice ? candidateValue(choice.id) : ""}
                  title={
                    currentDraft?.disabled ? t("asr.disabledChoice") : (choice?.label ?? t("asr.chooseModel"))
                  }
                  menuClassName="asr-settings-candidate-menu"
                  disabled={locked}
                  onValueChange={(value) => {
                    if (value === DISABLED_MODEL) {
                      changeDraft({ candidateModelId: "", disabled: true });
                      return;
                    }
                    const option = usableOptions.find(({ id }) => candidateValue(id) === value);
                    if (option) changeDraft({ candidateModelId: option.id, disabled: false });
                  }}
                >
                  <option value="" disabled>
                    {t("asr.chooseModel")}
                  </option>
                  <option value={DISABLED_MODEL}>{t("asr.disabledChoice")}</option>
                  {usableOptions.map((option) => (
                    <option key={option.id} value={candidateValue(option.id)}>
                      {option.label}
                    </option>
                  ))}
                </SettingsSelect>
              ) : null}
              {catalogHint ? (
                <p className="asr-settings-field-note" role="status">
                  {catalogHint}
                </p>
              ) : null}
              {bindingHint ? (
                <p className="asr-settings-field-note" id={modelNoticeId} role="status">
                  {bindingHint}
                </p>
              ) : null}
              {catalog.state === "failed" ? (
                <SettingsButton disabled={locked} onClick={refresh}>
                  {t("common.retry")}
                </SettingsButton>
              ) : null}
            </div>
          )}
        />
        <SettingsRow
          label={t("asr.inputDevice")}
          description={t("asr.inputDeviceSubtitle")}
          stackControlOnNarrow
          control={(controlProps) => (
            <div className="asr-mic-control">
              <span className="asr-mic-select">
                <SettingsSelect
                  {...controlProps}
                  variant="inline"
                  value={currentDevice}
                  disabled={locked}
                  onValueChange={(id) =>
                    void withMutation(() => onInputDeviceChange(id), t("asr.inputDeviceSaveError"))
                  }
                >
                  <option value={SYSTEM_DEFAULT_ASR_INPUT_DEVICE_ID}>{t("asr.systemDefault")}</option>
                  {!selectedDeviceAvailable && currentDevice && (
                    <option value={currentDevice}>{t("asr.inputDeviceUnavailable")}</option>
                  )}
                  {inputDevices.devices.map((device) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label}
                    </option>
                  ))}
                </SettingsSelect>
              </span>
              <SettingsButton
                variant="ghost"
                className="asr-icon-button"
                onClick={() => void inputDevices.refresh()}
                disabled={locked || inputDevices.refreshing}
                title={t("asr.refreshInputDevices")}
                aria-label={t("asr.refreshInputDevices")}
              >
                <RefreshCw size={15} className={inputDevices.refreshing ? "asr-voice-spinner" : undefined} />
              </SettingsButton>
            </div>
          )}
        />
        <SettingsRow
          label={t("asr.contextPrompt")}
          description={promptHint}
          className="asr-settings-prompt-row"
          control={(controlProps) => (
            <SettingsTextarea
              {...controlProps}
              value={currentDraft?.systemPrompt ?? ""}
              onChange={(event) => changeDraft({ systemPrompt: event.currentTarget.value })}
              rows={3}
              disabled={locked || !profile}
            />
          )}
        />
      </SettingsGroup>

      {!profile && loadError === undefined ? (
        <p className="asr-settings-info" role="status">
          {t("asr.noCurrentSettings")}
        </p>
      ) : null}
      {!selectedDeviceAvailable && currentDevice ? (
        <p className="asr-settings-info" role="alert">
          {t("asr.inputDeviceUnavailableDetail")}
        </p>
      ) : null}
      {inputDevices.error !== undefined ? (
        <p className="asr-settings-info" role="alert">
          {t("asr.inputDeviceLoadError", {
            detail: inputDevices.error || t("asr.loadErrorUnknown"),
          })}
        </p>
      ) : null}
      {loadError !== undefined ? (
        <p className="asr-settings-info" role="alert">
          {t("asr.loadError", {
            detail: resolveAsrLoadErrorDetail(loadError, t("asr.loadErrorUnknown")),
          })}
        </p>
      ) : null}
      {error ? (
        <p className="asr-settings-info" role="alert">
          <UserFacingErrorText error={error} />
        </p>
      ) : null}

      <div className="asr-settings-footer">
        <SettingsButton variant="ghost" disabled={locked || confirmLeaving} onClick={openProviders}>
          {t("asr.manageProviders")}
        </SettingsButton>
        <div className="asr-settings-actions">
          {dirty ? (
            <SettingsButton disabled={locked} onClick={resetEditor}>
              {t("common.cancel")}
            </SettingsButton>
          ) : null}
          <SettingsButton variant="primary" type="submit" disabled={!allowSave}>
            {working ? t("asr.saving") : t("common.save")}
          </SettingsButton>
        </div>
      </div>
      {confirmLeaving ? (
        <fieldset className="asr-settings-confirm">
          <legend>{t("asr.leaveDraft")}</legend>
          <div className="asr-settings-actions">
            <SettingsButton disabled={locked} onClick={() => setConfirmLeaving(false)}>
              {t("common.cancel")}
            </SettingsButton>
            <SettingsButton variant="primary" disabled={locked} onClick={openProviders}>
              {t("asr.leaveDraftProceed")}
            </SettingsButton>
          </div>
        </fieldset>
      ) : null}
    </form>
  );
  if (embedded) {
    return (
      <div className="asr-settings-page">
        <div className="voice-settings-input-header">
          <p className="tts-settings-intro">{description}</p>
          {sync}
        </div>
        {form}
      </div>
    );
  }
  return (
    <SettingsPage
      className="asr-settings-page"
      title={t("asr.title")}
      description={description}
      actions={sync}
    >
      {form}
    </SettingsPage>
  );
}
