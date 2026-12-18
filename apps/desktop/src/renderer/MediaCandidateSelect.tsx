import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MediaCandidateOption, MediaCapability } from "../shared/media-candidates";
import { SettingsButton, SettingsSelect } from "./components/SettingsControls";

export type { MediaCandidateOption } from "../shared/media-candidates";

export function mediaCandidateLabel(option: MediaCandidateOption): string {
  const model =
    option.displayName && option.displayName !== option.modelId
      ? `${option.displayName} (${option.modelId})`
      : option.modelId;
  return [option.providerName, model, option.endpointName, option.endpoint].join(" · ");
}

type MediaCandidateSelectProps = {
  capability: MediaCapability;
  value: string;
  onChange: (option: MediaCandidateOption) => void;
  disabled?: boolean;
  active?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  /** Feature settings can show an explanation instead of an inert empty dropdown. */
  inlineStatus?: { savedModelName?: string | undefined; savedUnavailable?: boolean; valueIsDraft?: boolean };
};

/** Selection is always explicit. Updating the catalog must not select its first row or enable a feature. */
export function MediaCandidateSelect({
  capability,
  value,
  onChange,
  disabled,
  active = true,
  id,
  inlineStatus,
  ...props
}: MediaCandidateSelectProps) {
  const { t } = useTranslation();
  const [options, setOptions] = useState<MediaCandidateOption[]>();
  const [failed, setFailed] = useState(false);
  const retry = useRef<() => void>(undefined);
  const statusId = useId();
  useEffect(() => {
    if (!active) return;
    let generation = 0;
    const refresh = () => {
      const request = ++generation;
      const pending = window.eco?.listMediaCandidates?.(capability) ?? Promise.resolve([]);
      void pending.then(
        (list) => {
          if (request !== generation) return;
          setOptions(list);
          setFailed(false);
        },
        () => {
          if (request !== generation) return;
          setOptions([]);
          setFailed(true);
        },
      );
    };
    retry.current = () => {
      setOptions(undefined);
      setFailed(false);
      refresh();
    };
    retry.current();
    window.addEventListener("mori:catalog-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      generation++;
      retry.current = undefined;
      window.removeEventListener("mori:catalog-updated", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [active, capability]);
  const choices =
    inlineStatus?.savedUnavailable && value
      ? options?.filter((option) => option.candidateModelId !== value)
      : options;
  const selected = choices?.find((model) => model.candidateModelId === value);
  const missing = Boolean(value && !selected);
  const label = !choices
    ? t("mediaCatalog.loading")
    : failed
      ? t("mediaCatalog.failed")
      : inlineStatus
        ? t("mediaCatalog.select")
        : missing
          ? t("mediaCatalog.unavailable")
          : !choices.length
            ? t("mediaCatalog.empty")
            : t("mediaCatalog.select");
  const status = !inlineStatus
    ? undefined
    : !choices || failed
      ? label
      : missing
        ? inlineStatus.valueIsDraft
          ? t("settings.tts.draftModelUnavailable")
          : inlineStatus.savedModelName
            ? t("settings.tts.savedModelUnavailableNamed", { name: inlineStatus.savedModelName })
            : t("settings.tts.savedModelUnavailable")
        : !choices.length
          ? t("mediaCatalog.empty")
          : undefined;
  const description = [props["aria-describedby"], status && statusId].filter(Boolean).join(" ");

  return (
    <div className="media-candidate-field">
      {status ? (
        <p className="tts-settings-field-status" id={statusId} role="status">
          {status}
        </p>
      ) : null}
      {!inlineStatus || choices?.length ? (
        <SettingsSelect
          id={id}
          aria-label={
            props["aria-label"] ?? (props["aria-labelledby"] ? undefined : t("mediaCatalog.select"))
          }
          aria-labelledby={props["aria-labelledby"]}
          aria-describedby={description || undefined}
          title={selected ? mediaCandidateLabel(selected) : label}
          value={selected?.candidateModelId ?? ""}
          disabled={disabled || !choices?.length}
          onValueChange={(candidateId) => {
            const option = choices?.find((row) => row.candidateModelId === candidateId);
            if (option) onChange(option);
          }}
        >
          <option disabled value="">
            {label}
          </option>
          {choices?.map((option) => (
            <option key={option.candidateModelId} value={option.candidateModelId}>
              {mediaCandidateLabel(option)}
            </option>
          ))}
        </SettingsSelect>
      ) : null}
      {inlineStatus && failed ? (
        <SettingsButton disabled={disabled} onClick={() => retry.current?.()}>
          {t("common.retry")}
        </SettingsButton>
      ) : choices && (!choices.length || (!inlineStatus && missing)) ? (
        <SettingsButton
          disabled={Boolean(inlineStatus && disabled)}
          onClick={() => window.dispatchEvent(new Event("mori:configure-providers"))}
        >
          {t(inlineStatus && missing ? "settings.tts.manageProviders" : "mediaCatalog.manage")}
        </SettingsButton>
      ) : null}
    </div>
  );
}
