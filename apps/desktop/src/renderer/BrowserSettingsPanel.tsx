import {
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import "./capability-settings.css";
import "./components/cloakbrowser-ui.css";
import "./components/cloakbrowser-settings.css";
import { SettingsSelect } from "./components/SettingsControls";
import { SettingsPage, SettingsSection } from "./components/SettingsPage";
import { Switch } from "./components/Switch";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { BrowserOpenApprovalMode, BrowserSettingsSnapshot } from "../shared/browser";
import { getCloakBrowserFreeReleaseGuide } from "../shared/cloakbrowser";
import { useBrowserIntegrationStatus } from "./browser-state-store";
import { refreshCloakBrowserState, useCloakBrowserState } from "./cloakbrowser-store";

interface BrowserSettingsPanelProps {
  settings: BrowserSettingsSnapshot;
  onSave: (settings: BrowserSettingsSnapshot) => Promise<void>;
}

const OPEN_APPROVAL_OPTIONS: BrowserOpenApprovalMode[] = ["always_allow", "always_ask"];

export function BrowserSettingsPanel({ settings, onSave }: BrowserSettingsPanelProps) {
  const { t } = useTranslation();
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

      <CloakBrowserSettingsSection />
    </SettingsPage>
  );
}

function CloakBrowserSettingsSection() {
  const { t } = useTranslation();
  const { status, loadError } = useCloakBrowserState();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [licenseKeyInput, setLicenseKeyInput] = useState("");
  const [customPathInput, setCustomPathInput] = useState("");

  const phase = status?.phase;
  const installed = phase === "installed";
  const broken = phase === "broken";
  const installing = phase === "downloading" || phase === "extracting";
  const hasKey = Boolean(status?.hasGlobalLicenseKey);
  const release = getCloakBrowserFreeReleaseGuide(status?.platformTag);
  const error =
    actionError || status?.error || loadError || (broken ? t("settings.browser.cloak.brokenHint") : "");
  const progress = installing ? status?.progress : undefined;
  const statusLabel = installed
    ? t("settings.browser.cloak.installed")
    : broken
      ? t("settings.browser.cloak.broken")
      : installing
        ? t("settings.browser.cloak.installing")
        : phase
          ? t("settings.browser.cloak.notInstalled")
          : loadError
            ? t("settings.browser.cloak.unknown")
            : t("common.loading");
  const progressLabel =
    progress?.stage === "fetching-release"
      ? t("settings.browser.cloak.fetchingRelease")
      : progress?.stage === "extracting"
        ? t("settings.browser.cloak.extracting")
        : progress?.stage === "verifying"
          ? t("settings.browser.cloak.verifying")
          : t("settings.browser.cloak.downloading", { percent: progress?.percent });

  async function runAction(action: (eco: NonNullable<typeof window.eco>) => Promise<unknown>) {
    if (busy) return;
    const eco = window.eco;
    if (!eco) {
      setActionError(t("settings.browser.cloak.unknown"));
      return;
    }
    setBusy(true);
    setActionError("");
    try {
      await action(eco);
      await refreshCloakBrowserState();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsSection title={t("settings.browser.cloak.title")}>
      <SettingsGroup className="cloakbrowser-settings-card">
        <SettingsRow
          label={t("settings.browser.cloak.status")}
          description={
            <div className="cloakbrowser-status-summary" role="status">
              <span
                className={`cloakbrowser-status-pill${installed ? " is-installed" : broken ? " is-broken" : ""}`}
              >
                {installed ? (
                  <CheckCircle2 size={14} aria-hidden />
                ) : broken ? (
                  <ShieldAlert size={14} aria-hidden />
                ) : null}
                {statusLabel}
              </span>
              {installed && status?.version && (
                <span className="cloakbrowser-version">
                  {t("settings.browser.cloak.version", { version: status.version })}
                </span>
              )}
            </div>
          }
          className="cloakbrowser-status-row"
          stackControlOnNarrow
          control={() => (
            <div className="cloakbrowser-controls">
              {installing ? (
                <button
                  type="button"
                  className="settings-modal-cancel"
                  onClick={() => void window.eco?.cancelCloakBrowserInstall()}
                >
                  {t("settings.browser.cloak.cancelInstall")}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="settings-modal-cancel"
                    disabled={busy}
                    onClick={() => void runAction(() => refreshCloakBrowserState(true))}
                  >
                    <RefreshCw size={13} aria-hidden /> {t("settings.browser.cloak.detect")}
                  </button>
                  <button
                    type="button"
                    className="plan-button primary"
                    disabled={busy || !hasKey}
                    title={hasKey ? undefined : t("settings.browser.cloak.installKeyRequired")}
                    onClick={() => void runAction((eco) => eco.installCloakBrowser())}
                  >
                    {busy ? (
                      <Loader2 size={13} className="mcp-spin" aria-hidden />
                    ) : (
                      <Download size={13} aria-hidden />
                    )}
                    {installed && status?.source !== "custom"
                      ? t("settings.browser.cloak.update")
                      : t("settings.browser.cloak.install")}
                  </button>
                  {status?.source === "managed" && (
                    <button
                      type="button"
                      className="settings-modal-cancel"
                      disabled={busy}
                      onClick={() => void runAction((eco) => eco.uninstallCloakBrowser())}
                    >
                      <Trash2 size={13} aria-hidden /> {t("settings.browser.cloak.uninstall")}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        />

        {progress && (
          <li className="cloakbrowser-progress-row">
            <div className="cloakbrowser-progress">
              <div
                className="cloakbrowser-progress-bar"
                role="progressbar"
                aria-label={progressLabel}
                aria-valuenow={progress.percent}
              >
                <div className="cloakbrowser-progress-fill" style={{ width: `${progress.percent}%` }} />
              </div>
              <div className="cloakbrowser-progress-meta">
                <span>{progressLabel}</span>
                <span>
                  {(progress.downloadedBytes / (1024 * 1024)).toFixed(1)} MB
                  {progress.totalBytes ? ` / ${(progress.totalBytes / (1024 * 1024)).toFixed(1)} MB` : ""}
                </span>
              </div>
            </div>
          </li>
        )}

        <SettingsRow
          label={t("settings.browser.cloak.globalKey")}
          description={
            <div className="cloakbrowser-key-summary">
              <span>
                {hasKey
                  ? status?.licenseKeyPreview
                    ? t("settings.browser.cloak.keyPreview", { preview: status.licenseKeyPreview })
                    : t("settings.browser.cloak.keySaved")
                  : t("settings.browser.cloak.keyMissing")}
              </span>
              <a
                href="https://cloakbrowser.dev/free"
                target="_blank"
                rel="noreferrer"
                className="cloakbrowser-inline-link"
              >
                {t("settings.browser.cloak.getFreeKey")} <ExternalLink size={11} aria-hidden />
              </a>
            </div>
          }
          className="cloakbrowser-field-row"
          stackControlOnNarrow
          control={(controlProps) => (
            <div className="cloakbrowser-input-row">
              <input
                {...controlProps}
                type="password"
                value={licenseKeyInput}
                placeholder={t("settings.browser.cloak.keyPlaceholder")}
                onChange={(event) => setLicenseKeyInput(event.target.value)}
              />
              <button
                type="button"
                className="settings-modal-cancel"
                disabled={busy || !licenseKeyInput.trim()}
                onClick={() =>
                  void runAction(async (eco) => {
                    await eco.setCloakBrowserGlobalLicenseKey(licenseKeyInput);
                    setLicenseKeyInput("");
                  })
                }
              >
                <KeyRound size={13} aria-hidden /> {t("common.save")}
              </button>
              {hasKey && (
                <button
                  type="button"
                  className="settings-modal-cancel"
                  aria-label={t("settings.browser.cloak.clearKey")}
                  disabled={busy}
                  onClick={() => void runAction((eco) => eco.setCloakBrowserGlobalLicenseKey(""))}
                >
                  {t("common.clear")}
                </button>
              )}
            </div>
          )}
        />

        <li>
          <details className="cloakbrowser-settings-details">
            <summary>
              {t("settings.browser.cloak.details")}
              <ChevronDown size={15} aria-hidden />
            </summary>
            <div className="cloakbrowser-details-body">
              <p>{t("settings.browser.cloak.scopeHint")}</p>
              {(status?.binaryPath || status?.customBinaryPath) && (
                <dl className="cloakbrowser-paths">
                  {status.binaryPath && (
                    <>
                      <dt>
                        {status.binaryPath === status.customBinaryPath
                          ? t("settings.browser.cloak.savedPath")
                          : t("settings.browser.cloak.installedPath")}
                      </dt>
                      <dd>
                        <code>{status.binaryPath}</code>
                      </dd>
                    </>
                  )}
                  {status.customBinaryPath && status.customBinaryPath !== status.binaryPath && (
                    <>
                      <dt>{t("settings.browser.cloak.savedPath")}</dt>
                      <dd>
                        <code>{status.customBinaryPath}</code>
                      </dd>
                    </>
                  )}
                </dl>
              )}
              <ul className="cloakbrowser-advanced-fields">
                <SettingsRow
                  label={t("settings.browser.cloak.customPath")}
                  description={t("settings.browser.cloak.customPathHint")}
                  className="cloakbrowser-field-row"
                  stackControlOnNarrow
                  control={(controlProps) => (
                    <div className="cloakbrowser-input-row">
                      <input
                        {...controlProps}
                        type="text"
                        value={customPathInput}
                        placeholder={release?.examplePath ?? "/Applications/Chromium.app"}
                        onChange={(event) => setCustomPathInput(event.target.value)}
                      />
                      <button
                        type="button"
                        className="settings-modal-cancel"
                        disabled={busy || !customPathInput.trim()}
                        onClick={() =>
                          void runAction(async (eco) => {
                            await eco.setCloakBrowserCustomBinaryPath(customPathInput);
                            setCustomPathInput("");
                          })
                        }
                      >
                        {t("settings.browser.cloak.apply")}
                      </button>
                      {status?.customBinaryPath && (
                        <button
                          type="button"
                          className="settings-modal-cancel"
                          aria-label={t("settings.browser.cloak.clearPath")}
                          disabled={busy}
                          onClick={() => void runAction((eco) => eco.setCloakBrowserCustomBinaryPath(""))}
                        >
                          {t("common.clear")}
                        </button>
                      )}
                    </div>
                  )}
                />
              </ul>
              {release && (
                <div className="cloakbrowser-release">
                  <a
                    href={release.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="cloakbrowser-inline-link"
                  >
                    {t("settings.browser.cloak.downloadKeyless")} <ExternalLink size={11} aria-hidden />
                  </a>
                  <span>
                    {release.tag} · {release.assetName}
                  </span>
                </div>
              )}
              <p>{t("settings.browser.cloak.freeKeyHint")}</p>
            </div>
          </details>
        </li>
      </SettingsGroup>
      {error && (
        <p className="browser-settings-error cloakbrowser-action-error" role="alert">
          {error}
        </p>
      )}
      {status && status.activeWindows.length > 0 && (
        <p className="cloakbrowser-meta-note">
          {t("settings.browser.cloak.activeWindows", {
            accounts: status.activeWindows
              .map((item) => item.accountName)
              .join(t("settings.browser.cloak.listSeparator")),
          })}
        </p>
      )}
    </SettingsSection>
  );
}
