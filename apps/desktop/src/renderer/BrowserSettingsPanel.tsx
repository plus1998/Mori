import { CheckCircle2, Download, ExternalLink, KeyRound, Loader2, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import "./capability-settings.css";
import "./components/cloakbrowser-ui.css";
import { SettingsSelect } from "./components/SettingsControls";
import { SettingsPage, SettingsSection } from "./components/SettingsPage";
import { Switch } from "./components/Switch";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { BrowserOpenApprovalMode, BrowserSettingsSnapshot } from "../shared/browser";
import { useBrowserIntegrationStatus } from "./browser-state-store";
import { refreshCloakBrowserState, useCloakBrowserState } from "./cloakbrowser-store";

interface BrowserSettingsPanelProps {
  settings: BrowserSettingsSnapshot;
  onSave: (settings: BrowserSettingsSnapshot) => Promise<void>;
}

const OPEN_APPROVAL_OPTIONS: BrowserOpenApprovalMode[] = ["always_allow", "always_ask"];

export function BrowserSettingsPanel({ settings, onSave }: BrowserSettingsPanelProps) {
  const { t, i18n } = useTranslation();
  const zh = i18n.language.toLowerCase().startsWith("zh");
  const browserIntegration = useBrowserIntegrationStatus();
  const { status: cloakStatus } = useCloakBrowserState();
  const [busy, setBusy] = useState(false);
  const [cloakBusy, setCloakBusy] = useState(false);
  const [cloakError, setCloakError] = useState("");
  const [licenseKeyInput, setLicenseKeyInput] = useState("");
  const [customPathInput, setCustomPathInput] = useState("");

  const unavailable = settings.agentIntegrationEnabled && browserIntegration.available === false;
  const unavailableReason = browserIntegration.unavailableReason ?? t("settings.browser.agentUnknownReason");
  const cloakInstalling = cloakStatus?.phase === "downloading" || cloakStatus?.phase === "extracting";

  async function runCloakAction(action: () => Promise<unknown>) {
    if (cloakBusy) return;
    setCloakBusy(true);
    setCloakError("");
    try {
      await action();
      await refreshCloakBrowserState();
    } catch (error) {
      setCloakError(error instanceof Error ? error.message : String(error));
    } finally {
      setCloakBusy(false);
    }
  }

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

      <SettingsSection title={zh ? "账号独立指纹浏览器（CloakBrowser）" : "Account Stealth Browser (CloakBrowser)"}>
        <SettingsGroup>
          <SettingsRow
            label={zh ? "安装状态" : "Installation Status"}
            description={
              cloakStatus?.phase === "installed"
                ? zh
                  ? `已就绪${cloakStatus.version ? `（v${cloakStatus.version}）` : ""} · 路径：${cloakStatus.binaryPath ?? ""}`
                  : `Ready${cloakStatus.version ? ` (v${cloakStatus.version})` : ""} · Path: ${cloakStatus.binaryPath ?? ""}`
                : cloakStatus?.phase === "broken"
                  ? cloakStatus.error ?? (zh ? "安装文件异常，请重新安装。" : "Installation appears broken. Please reinstall.")
                  : zh
                    ? "为 Codex、Claude、Antigravity、Cursor 账号提供独立指纹与代理隔离环境。点开账号 Web 菜单可随时在内置浏览器与 CloakBrowser 间切换并自动记住。"
                    : "Provides isolated fingerprint & proxy profiles for Codex, Claude, Antigravity and Cursor accounts."
            }
            stackControlOnNarrow
            control={() => (
              <div className="cloakbrowser-controls">
                {cloakStatus?.phase === "installed" ? (
                  <span className="cloakbrowser-status-pill is-installed">
                    <CheckCircle2 size={14} />
                    {zh ? "已安装" : "Installed"}
                  </span>
                ) : cloakStatus?.phase === "broken" ? (
                  <span className="cloakbrowser-status-pill is-broken">
                    <ShieldAlert size={14} />
                    {zh ? "异常" : "Broken"}
                  </span>
                ) : null}
                {cloakInstalling ? (
                  <button
                    type="button"
                    className="settings-modal-cancel"
                    onClick={() => void window.eco?.cancelCloakBrowserInstall()}
                  >
                    {zh ? "取消安装" : "Cancel"}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="settings-modal-cancel"
                      disabled={cloakBusy}
                      onClick={() => void runCloakAction(() => refreshCloakBrowserState(true))}
                    >
                      <RefreshCw size={13} /> {zh ? "检测" : "Detect"}
                    </button>
                    <button
                      type="button"
                      className="plan-button primary"
                      disabled={cloakBusy || (!cloakStatus?.hasGlobalLicenseKey && cloakStatus?.phase !== "installed")}
                      title={
                        !cloakStatus?.hasGlobalLicenseKey && cloakStatus?.phase !== "installed"
                          ? zh ? "请先在下方保存全局密钥" : "Save a global license key below first"
                          : undefined
                      }
                      onClick={() => void runCloakAction(() => window.eco!.installCloakBrowser())}
                    >
                      {cloakBusy ? <Loader2 size={13} className="mcp-spin" /> : <Download size={13} />}
                      {cloakStatus?.phase === "installed"
                        ? zh ? "重装/更新" : "Update"
                        : zh ? "一键安装" : "Install"}
                    </button>
                    {cloakStatus?.source === "managed" ? (
                      <button
                        type="button"
                        className="settings-modal-cancel"
                        disabled={cloakBusy}
                        onClick={() => void runCloakAction(() => window.eco!.uninstallCloakBrowser())}
                      >
                        <Trash2 size={13} /> {zh ? "卸载" : "Uninstall"}
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            )}
          />

          {cloakInstalling && cloakStatus?.progress ? (
            <div style={{ padding: "0 16px 14px" }}>
              <div className="cloakbrowser-progress">
                <div className="cloakbrowser-progress-bar">
                  <div className="cloakbrowser-progress-fill" style={{ width: `${cloakStatus.progress.percent}%` }} />
                </div>
                <div className="cloakbrowser-progress-meta">
                  <span>
                    {cloakStatus.progress.stage === "fetching-release"
                      ? zh ? "正在获取官方 Release 信息..." : "Fetching latest release..."
                      : cloakStatus.progress.stage === "extracting"
                        ? zh ? "正在解压..." : "Extracting..."
                        : cloakStatus.progress.stage === "verifying"
                          ? zh ? "正在校验可执行文件..." : "Verifying..."
                          : zh ? `下载中 ${cloakStatus.progress.percent}%` : `Downloading ${cloakStatus.progress.percent}%`}
                  </span>
                  <span>
                    {(cloakStatus.progress.downloadedBytes / (1024 * 1024)).toFixed(1)} MB
                    {cloakStatus.progress.totalBytes
                      ? ` / ${(cloakStatus.progress.totalBytes / (1024 * 1024)).toFixed(1)} MB`
                      : ""}
                  </span>
                </div>
              </div>
            </div>
          ) : null}

          <SettingsRow
            label={zh ? "全局默认 License Key" : "Global License Key"}
            description={
              <>
                {cloakStatus?.hasGlobalLicenseKey
                  ? zh
                    ? `已配置（${cloakStatus.licenseKeyPreview ?? "已保存"}）。`
                    : `Configured (${cloakStatus.licenseKeyPreview ?? "saved"}). `
                  : zh
                    ? "未配置。免费 Key 支持 1 个并发窗口，后台刷额度自动串行排队；也可给单个账号单独配置专属 Key。"
                    : "Not set. Free keys allow 1 concurrent window; background quota checks queue serially."}
                {" "}
                <a
                  href="https://cloakbrowser.dev/free"
                  target="_blank"
                  rel="noreferrer"
                  className="cloakbrowser-inline-link"
                >
                  {zh ? "前往官网免费领取" : "Get free key"} <ExternalLink size={11} />
                </a>
              </>
            }
            stackControlOnNarrow
            control={() => (
              <div className="cloakbrowser-input-row">
                <input
                  type="password"
                  value={licenseKeyInput}
                  placeholder={zh ? "输入 CloakBrowser 密钥（cb_...）" : "Enter CloakBrowser key (cb_...)"}
                  onChange={(event) => setLicenseKeyInput(event.target.value)}
                />
                <button
                  type="button"
                  className="settings-modal-cancel"
                  disabled={cloakBusy || !licenseKeyInput.trim()}
                  onClick={() =>
                    void runCloakAction(async () => {
                      await window.eco!.setCloakBrowserGlobalLicenseKey(licenseKeyInput);
                      setLicenseKeyInput("");
                    })
                  }
                >
                  <KeyRound size={13} /> {zh ? "保存" : "Save"}
                </button>
                {cloakStatus?.hasGlobalLicenseKey ? (
                  <button
                    type="button"
                    className="settings-modal-cancel"
                    disabled={cloakBusy}
                    onClick={() => void runCloakAction(() => window.eco!.setCloakBrowserGlobalLicenseKey(""))}
                  >
                    {zh ? "清除" : "Clear"}
                  </button>
                ) : null}
              </div>
            )}
          />

          <SettingsRow
            label={zh ? "自定义二进制路径（可选）" : "Custom Binary Path (Optional)"}
            description={
              cloakStatus?.customBinaryPath
                ? zh
                  ? `当前使用自定义路径：${cloakStatus.customBinaryPath}`
                  : `Using custom path: ${cloakStatus.customBinaryPath}`
                : zh
                  ? "留空时自动识别 Mori 托管目录及本机 ~/.cloakbrowser 缓存目录。"
                  : "Leave empty to auto-detect Mori managed install or ~/.cloakbrowser cache."
            }
            stackControlOnNarrow
            control={() => (
              <div className="cloakbrowser-input-row">
                <input
                  type="text"
                  value={customPathInput}
                  placeholder={cloakStatus?.customBinaryPath ?? (zh ? "例如 C:\\...\\chrome.exe" : "e.g. /path/to/Chromium")}
                  onChange={(event) => setCustomPathInput(event.target.value)}
                />
                <button
                  type="button"
                  className="settings-modal-cancel"
                  disabled={cloakBusy || !customPathInput.trim()}
                  onClick={() =>
                    void runCloakAction(async () => {
                      await window.eco!.setCloakBrowserCustomBinaryPath(customPathInput);
                      setCustomPathInput("");
                    })
                  }
                >
                  {zh ? "应用" : "Apply"}
                </button>
                {cloakStatus?.customBinaryPath ? (
                  <button
                    type="button"
                    className="settings-modal-cancel"
                    disabled={cloakBusy}
                    onClick={() => void runCloakAction(() => window.eco!.setCloakBrowserCustomBinaryPath(""))}
                  >
                    {zh ? "清除" : "Clear"}
                  </button>
                ) : null}
              </div>
            )}
          />
        </SettingsGroup>
        {cloakError || cloakStatus?.error ? (
          <p className="browser-settings-error" role="alert">
            {cloakError || cloakStatus?.error}
          </p>
        ) : null}
        {cloakStatus && cloakStatus.activeWindows.length > 0 ? (
          <p className="cloakbrowser-meta-note">
            {zh
              ? `当前运行中的 CloakBrowser 窗口：${cloakStatus.activeWindows.map((item) => item.accountName).join("、")}`
              : `Running CloakBrowser windows: ${cloakStatus.activeWindows.map((item) => item.accountName).join(", ")}`}
          </p>
        ) : null}
      </SettingsSection>
    </SettingsPage>
  );
}
