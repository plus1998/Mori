import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { BrowserOpenApprovalMode, BrowserSettingsSnapshot } from "../shared/browser";
import { useBrowserIntegrationStatus } from "./browser-state-store";
import { SettingsSelect } from "./components/SettingsControls";
import { SettingsPage, SettingsSection } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";
import "./capability-settings.css";

interface BrowserSettingsPanelProps {
  settings: BrowserSettingsSnapshot;
  onSave: (settings: BrowserSettingsSnapshot) => Promise<void>;
  onOpenCloakBrowserSettings?: () => void;
}

const OPEN_APPROVAL_OPTIONS: BrowserOpenApprovalMode[] = ["always_allow", "always_ask"];

export function BrowserSettingsPanel({
  settings,
  onSave,
  onOpenCloakBrowserSettings,
}: BrowserSettingsPanelProps) {
  const { t, i18n } = useTranslation();
  const zh = i18n.language.toLowerCase().startsWith("zh");
  const browserIntegration = useBrowserIntegrationStatus();
  const [busy, setBusy] = useState(false);
  const unavailable = settings.agentIntegrationEnabled && browserIntegration.available === false;
  const unavailableReason = browserIntegration.unavailableReason ?? t("settings.browser.agentUnknownReason");

  async function save(next: BrowserSettingsSnapshot) {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      await onSave(next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsPage
      className="browser-settings capability-settings-page"
      title={t("settings.browser")}
      description={t("settings.browser.pageDesc")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("settings.browser.masterTitle")}
          description={t("settings.browser.masterHint")}
          control={(controlProps) => (
            <Switch
              {...controlProps}
              title={t(
                settings.agentIntegrationEnabled ? "composer.enabledNamed" : "composer.disabledNamed",
                {
                  name: t("settings.browser.masterTitle"),
                },
              )}
              checked={settings.agentIntegrationEnabled}
              disabled={busy}
              onCheckedChange={(checked) =>
                void save({
                  ...settings,
                  agentIntegrationEnabled: checked,
                })
              }
            />
          )}
        />
      </SettingsGroup>

      {unavailable ? (
        <p className="browser-settings-error" role="status">
          {t("settings.browser.statusUnavailable", { reason: unavailableReason })}
        </p>
      ) : null}

      {settings.agentIntegrationEnabled ? (
        <SettingsSection title={t("settings.browser.permissions")}>
          <SettingsGroup>
            <SettingsRow
              label={t("settings.browser.openApproval")}
              description={t("settings.browser.openApprovalHint")}
              stackControlOnNarrow
              control={(controlProps) => (
                <label className="browser-settings-select">
                  <span className="sr-only">{t("settings.browser.openApproval")}</span>
                  <SettingsSelect
                    {...controlProps}
                    variant="inline"
                    value={settings.openApprovalMode}
                    disabled={busy}
                    onChange={(event) =>
                      void save({
                        ...settings,
                        openApprovalMode: event.target.value as BrowserOpenApprovalMode,
                      })
                    }
                  >
                    {OPEN_APPROVAL_OPTIONS.map((mode) => (
                      <option key={mode} value={mode}>
                        {t(`settings.browser.openApproval.${mode}`)}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
              )}
            />
          </SettingsGroup>
        </SettingsSection>
      ) : null}

      {onOpenCloakBrowserSettings ? (
        <SettingsSection title="CloakBrowser">
          <SettingsGroup>
            <SettingsRow
              label={zh ? "账号独立指纹浏览器" : "Account stealth browser"}
              control={() => (
                <button
                  type="button"
                  className="settings-modal-cancel"
                  onClick={onOpenCloakBrowserSettings}
                >
                  {zh ? "前往设置" : "Open settings"}
                </button>
              )}
            />
          </SettingsGroup>
        </SettingsSection>
      ) : null}
    </SettingsPage>
  );
}
