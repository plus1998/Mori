import { UserFacingErrorText } from "./UserFacingErrorText";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCloakBrowserFreeReleaseGuide } from "../shared/cloakbrowser";
import { refreshCloakBrowserState, useCloakBrowserState } from "./cloakbrowser-store";
import { SettingsSection } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import "./components/cloakbrowser-ui.css";
import "./components/cloakbrowser-settings.css";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface CloakBrowserSettingsSectionProps {
  focusNonce?: number | undefined;
}

export function CloakBrowserSettingsSection({ focusNonce = 0 }: CloakBrowserSettingsSectionProps) {
  const { t, i18n } = useTranslation();
  const zh = i18n.language.toLowerCase().startsWith("zh");
  const { status, loadError } = useCloakBrowserState();
  const sectionRef = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [licenseKeyInput, setLicenseKeyInput] = useState("");
  const [customPathInput, setCustomPathInput] = useState("");

  useEffect(() => {
    if (!focusNonce) return;
    sectionRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [focusNonce]);

  const licensedBuild = status?.licensedBuild;
  const localBuild = status?.localBuild;
  const installing = status?.phase === "downloading" || status?.phase === "extracting";
  const progress = installing ? status?.progress : undefined;
  const licensedPhase = installing
    ? status?.phase
    : licensedBuild?.phase ?? (status?.source !== "custom" ? status?.phase : undefined);
  const licensedInstalled = licensedPhase === "installed";
  const licensedBroken = licensedPhase === "broken";
  const licensedVersion = licensedBuild?.version ?? (status?.source !== "custom" ? status?.version : undefined);
  const licensedPath = licensedBuild?.binaryPath ?? (status?.source !== "custom" ? status?.binaryPath : undefined);
  const licensedSource = licensedBuild?.source ?? (status?.source !== "custom" ? status?.source : undefined);

  const localPhase = localBuild?.phase ?? (status?.source === "custom" ? status?.phase : undefined);
  const localInstalled = localPhase === "installed";
  const localBroken = localPhase === "broken";
  const localVersion = localBuild?.version ?? (status?.source === "custom" ? status?.version : undefined);
  const localPath = localBuild?.binaryPath ?? status?.customBinaryPath;

  const hasKey = Boolean(status?.hasGlobalLicenseKey);
  const release = getCloakBrowserFreeReleaseGuide(status?.platformTag);
  const error = actionError || status?.error || loadError || "";

  const licensedStatusLabel = licensedInstalled
    ? t("settings.browser.cloak.installed")
    : licensedBroken
      ? t("settings.browser.cloak.broken")
      : installing
        ? t("settings.browser.cloak.installing")
        : status
          ? t("settings.browser.cloak.notInstalled")
          : loadError
            ? t("settings.browser.cloak.unknown")
            : t("common.loading");

  const localStatusLabel = localInstalled
    ? zh ? "已就绪" : "Ready"
    : localBroken
      ? t("settings.browser.cloak.broken")
      : status?.customBinaryPath
        ? zh ? "路径不可用" : "Unavailable"
        : zh ? "未配置" : "Not configured";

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
    <SettingsSection
      id="browser-settings-cloakbrowser"
      sectionRef={sectionRef}
      className="cloakbrowser-settings-section"
      title="CloakBrowser"
      description={zh ? "管理授权版与本地版 CloakBrowser。" : "Manage licensed and local CloakBrowser builds."}
    >
      <div className="cloakbrowser-subsections">
        <div className="cloakbrowser-subsection">
          <h3 className="cloakbrowser-subsection-title">{zh ? "授权版" : "Licensed"}</h3>
          <SettingsGroup className="cloakbrowser-settings-card">
            <SettingsRow
              label={zh ? "状态" : "Status"}
              description={
                <div className="cloakbrowser-status-summary" role="status">
                  <span
                    className={`cloakbrowser-status-pill${licensedInstalled ? " is-installed" : licensedBroken ? " is-broken" : ""}`}
                  >
                    {licensedInstalled ? (
                      <CheckCircle2 size={14} aria-hidden />
                    ) : licensedBroken ? (
                      <ShieldAlert size={14} aria-hidden />
                    ) : null}
                    {licensedStatusLabel}
                  </span>
                  {licensedInstalled && licensedVersion ? (
                    <span className="cloakbrowser-version">
                      {t("settings.browser.cloak.version", { version: licensedVersion })}
                    </span>
                  ) : null}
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
                        {licensedInstalled
                          ? zh ? "更新" : "Update"
                          : zh ? "安装" : "Install"}
                      </button>
                      {licensedSource === "managed" ? (
                        <button
                          type="button"
                          className="settings-modal-cancel"
                          disabled={busy}
                          onClick={() => void runAction((eco) => eco.uninstallCloakBrowser())}
                        >
                          <Trash2 size={13} aria-hidden /> {t("settings.browser.cloak.uninstall")}
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              )}
            />

            {progress ? (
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
                      {formatBytes(progress.downloadedBytes)}
                      {progress.totalBytes ? ` / ${formatBytes(progress.totalBytes)}` : ""}
                    </span>
                  </div>
                </div>
              </li>
            ) : null}

            <SettingsRow
              label={zh ? "全局密钥" : "License key"}
              description={
                <div className="cloakbrowser-key-summary">
                  <span>
                    {hasKey
                      ? status?.licenseKeyPreview
                        ? status.licenseKeyPreview
                        : t("settings.browser.cloak.keySaved")
                      : t("settings.browser.cloak.keyMissing")}
                  </span>
                  <a
                    href="https://cloakbrowser.dev/free"
                    target="_blank"
                    rel="noreferrer"
                    className="cloakbrowser-inline-link"
                  >
                    {zh ? "免费领取" : "Get key"} <ExternalLink size={11} aria-hidden />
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
                    placeholder="cb_…"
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
                  {hasKey ? (
                    <button
                      type="button"
                      className="settings-modal-cancel"
                      aria-label={t("settings.browser.cloak.clearKey")}
                      disabled={busy}
                      onClick={() => void runAction((eco) => eco.setCloakBrowserGlobalLicenseKey(""))}
                    >
                      {t("common.clear")}
                    </button>
                  ) : null}
                </div>
              )}
            />

            {licensedPath ? (
              <SettingsRow
                label={zh ? "路径" : "Path"}
                description={<code className="cloakbrowser-path-code">{licensedPath}</code>}
                control={() => null}
              />
            ) : null}
          </SettingsGroup>
        </div>

        <div className="cloakbrowser-subsection">
          <h3 className="cloakbrowser-subsection-title">{zh ? "本地版" : "Local"}</h3>
          <SettingsGroup className="cloakbrowser-settings-card">
            <SettingsRow
              label={zh ? "状态" : "Status"}
              description={
                <div className="cloakbrowser-status-summary" role="status">
                  <span
                    className={`cloakbrowser-status-pill${localInstalled ? " is-installed" : localBroken ? " is-broken" : ""}`}
                  >
                    {localInstalled ? (
                      <CheckCircle2 size={14} aria-hidden />
                    ) : localBroken ? (
                      <ShieldAlert size={14} aria-hidden />
                    ) : null}
                    {localStatusLabel}
                  </span>
                  {localInstalled && localVersion ? (
                    <span className="cloakbrowser-version">
                      {t("settings.browser.cloak.version", { version: localVersion })}
                    </span>
                  ) : null}
                </div>
              }
              className="cloakbrowser-status-row"
              stackControlOnNarrow
              control={() => (
                <div className="cloakbrowser-controls">
                  <button
                    type="button"
                    className="settings-modal-cancel"
                    disabled={busy || installing}
                    onClick={() => void runAction(() => refreshCloakBrowserState(true))}
                  >
                    <RefreshCw size={13} aria-hidden /> {t("settings.browser.cloak.detect")}
                  </button>
                </div>
              )}
            />

            <SettingsRow
              label={zh ? "本地路径" : "Binary path"}
              description={zh ? "免密钥" : "Keyless"}
              className="cloakbrowser-field-row"
              stackControlOnNarrow
              control={(controlProps) => (
                <div className="cloakbrowser-input-row">
                  <input
                    {...controlProps}
                    type="text"
                    value={customPathInput}
                    placeholder={status?.customBinaryPath ?? release?.examplePath ?? "/Applications/Chromium.app"}
                    onChange={(event) => setCustomPathInput(event.target.value)}
                  />
                  <button
                    type="button"
                    className="settings-modal-cancel"
                    disabled={busy || installing || !customPathInput.trim()}
                    onClick={() =>
                      void runAction(async (eco) => {
                        await eco.setCloakBrowserCustomBinaryPath(customPathInput);
                        setCustomPathInput("");
                      })
                    }
                  >
                    {t("settings.browser.cloak.apply")}
                  </button>
                  {status?.customBinaryPath ? (
                    <button
                      type="button"
                      className="settings-modal-cancel"
                      aria-label={t("settings.browser.cloak.clearPath")}
                      disabled={busy || installing}
                      onClick={() => void runAction((eco) => eco.setCloakBrowserCustomBinaryPath(""))}
                    >
                      {t("common.clear")}
                    </button>
                  ) : null}
                </div>
              )}
            />

            {localPath ? (
              <SettingsRow
                label={zh ? "路径" : "Path"}
                description={<code className="cloakbrowser-path-code">{localPath}</code>}
                control={() => null}
              />
            ) : null}

            {release ? (
              <SettingsRow
                label={zh ? "免密钥版" : "Keyless build"}
                description={release.tag}
                control={() => (
                  <a
                    href={release.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="cloakbrowser-inline-link"
                  >
                    {zh ? "下载" : "Download"} <ExternalLink size={11} aria-hidden />
                  </a>
                )}
              />
            ) : null}
          </SettingsGroup>
        </div>
      </div>

      {error ? (
        <p className="browser-settings-error cloakbrowser-action-error" role="alert">
          <UserFacingErrorText error={error} />
        </p>
      ) : null}

      {status && status.activeWindows.length > 0 ? (
        <p className="cloakbrowser-meta-note">
          {t("settings.browser.cloak.activeWindows", {
            accounts: status.activeWindows
              .map((item) => item.accountName)
              .join(t("settings.browser.cloak.listSeparator")),
          })}
        </p>
      ) : null}
    </SettingsSection>
  );
}
