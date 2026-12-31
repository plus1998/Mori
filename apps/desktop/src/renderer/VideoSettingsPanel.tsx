import { UserFacingErrorText } from "./UserFacingErrorText";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  GEMINI_OMNI,
  GEMINI_WEB_PREFIX,
  SEEDANCE_FLASH,
  type VideoSettings,
  type VideoSettingsSnapshot,
} from "../shared/video-generation";
import { SettingsSelect } from "./components/SettingsControls";
import { SettingsPage } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import { GeminiVideoAccount } from "./GeminiVideoAccount";
import { MediaBindingUnlink } from "./MediaBindingUnlink";
import { MediaCandidateSelect } from "./MediaCandidateSelect";
import "./capability-settings.css";

export function VideoSettingsPanel({ onChange }: { onChange: () => void }) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<VideoSettingsSnapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const web = !!settings?.candidateModelId.startsWith(GEMINI_WEB_PREFIX);
  const refresh = useCallback(async () => {
    if (!window.eco) throw new Error(t("settings.video.desktopOnly"));
    setSettings(await window.eco.getVideoSettings());
  }, [t]);
  useEffect(() => {
    void refresh().catch((error) => setError(String(error)));
  }, [refresh]);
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
            {settings.candidateModelId && (
              <SettingsRow
                label={
                  settings.model
                    ? t("video.activeSource", { model: settings.model })
                    : t("mediaCatalog.unavailable")
                }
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
          <GeminiVideoAccount
            disabled={busy}
            boundId={web ? settings.candidateModelId.slice(GEMINI_WEB_PREFIX.length) : ""}
            bind={(id) =>
              save({ candidateModelId: GEMINI_WEB_PREFIX + id, enabled: true, approvalMode: "always_ask" })
            }
            refresh={refresh}
          />
          <SettingsGroup>
            <SettingsRow
              label={t("video.apiModel")}
              description={t("settings.video.setup", { gemini: GEMINI_OMNI, seedance: SEEDANCE_FLASH })}
              stackControlOnNarrow
              control={(props) => (
                <MediaCandidateSelect
                  {...props}
                  capability="video_generation"
                  value={web ? "" : settings.candidateModelId}
                  inlineStatus={{ savedUnavailable: !web && Boolean(settings.unavailableReason) }}
                  disabled={busy}
                  onChange={(option) =>
                    void save({
                      candidateModelId: option.candidateModelId,
                      approvalMode: "always_ask",
                      ...(web && { enabled: false }),
                    })
                  }
                />
              )}
            />
          </SettingsGroup>
        </>
      )}
      {error && <p role="alert"><UserFacingErrorText error={error} /></p>}
    </SettingsPage>
  );
}
