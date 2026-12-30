import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  GEMINI_OMNI,
  SEEDANCE_FLASH,
  type VideoSettings,
  type VideoSettingsSnapshot,
} from "../shared/video-generation";
import { SettingsSelect } from "./components/SettingsControls";
import { SettingsPage } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import { MediaBindingUnlink } from "./MediaBindingUnlink";
import { MediaCandidateSelect } from "./MediaCandidateSelect";
import "./capability-settings.css";

export function VideoSettingsPanel({ onChange }: { onChange: () => void }) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<VideoSettingsSnapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!window.eco) {
      setError(t("settings.video.desktopOnly"));
      return;
    }
    void window.eco
      .getVideoSettings()
      .then(setSettings)
      .catch((error) => setError(String(error)));
  }, [t]);
  async function save(patch: Partial<VideoSettings>) {
    if (!settings || !window.eco || busy) return;
    const { candidateModelId, enabled, approvalMode } = settings;
    setBusy(true);
    setError("");
    try {
      setSettings(await window.eco.saveVideoSettings({ candidateModelId, enabled, approvalMode, ...patch }));
      onChange();
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsPage
      className="capability-settings-page"
      title={t("settings.video.title")}
      description={t("settings.video.description")}
    >
      {settings && (
        <>
          <SettingsGroup>
            <SettingsRow
              label={t("settings.video.enable")}
              description={t("settings.video.enableHint")}
              control={(props) => (
                <Switch
                  {...props}
                  checked={settings.enabled}
                  disabled={busy || (!settings.enabled && !settings.model)}
                  onCheckedChange={(enabled) => void save({ enabled })}
                />
              )}
            />
            <SettingsRow
              label={t("settings.imageGeneration.approvalMode")}
              description={t("settings.video.cost")}
              control={(props) => (
                <SettingsSelect
                  {...props}
                  variant="inline"
                  value={settings.approvalMode}
                  disabled={busy}
                  onValueChange={(value) => {
                    if (value === "always_allow" || value === "always_ask")
                      void save({ approvalMode: value });
                  }}
                >
                  {["always_ask", "always_allow"].map((mode) => (
                    <option value={mode} key={mode}>
                      {t("settings.imageGeneration.approvalMode." + mode)}
                    </option>
                  ))}
                </SettingsSelect>
              )}
            />
          </SettingsGroup>
          <SettingsGroup>
            <SettingsRow
              label={t("settings.imageGeneration.model")}
              description={t("settings.video.setup", { gemini: GEMINI_OMNI, seedance: SEEDANCE_FLASH })}
              stackControlOnNarrow
              control={(props) => (
                <MediaCandidateSelect
                  {...props}
                  capability="video_generation"
                  value={settings.candidateModelId}
                  inlineStatus={{ savedUnavailable: Boolean(settings.unavailableReason) }}
                  disabled={busy}
                  onChange={(option) =>
                    void save({ candidateModelId: option.candidateModelId, approvalMode: "always_ask" })
                  }
                />
              )}
            />
            {settings.candidateModelId && (
              <SettingsRow
                label={settings.model ?? t("mediaCatalog.unavailable")}
                description={settings.unavailableReason ?? settings.providerName}
                control={() => (
                  <MediaBindingUnlink
                    busy={busy}
                    description={t("settings.video.unlink")}
                    onConfirm={() =>
                      void save({ candidateModelId: "", enabled: false, approvalMode: "always_ask" })
                    }
                  />
                )}
              />
            )}
          </SettingsGroup>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </SettingsPage>
  );
}
