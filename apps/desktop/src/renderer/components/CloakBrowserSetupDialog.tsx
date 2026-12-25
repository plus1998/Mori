import { CheckCircle2, Download, ExternalLink, KeyRound, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { AccountBrowserProvider } from "../../shared/ipc";
import {
  type CloakBrowserBuildSelection,
  type CloakBrowserProfileVersionInfo,
  getCloakBrowserFreeReleaseGuide,
  parseChromiumMajorVersion,
  resolveEffectiveCloakBuild,
} from "../../shared/cloakbrowser";
import {
  getAccountCloakPreference,
  isCloakBrowserReadyForAccount,
  refreshCloakBrowserState,
  updateAccountPreferenceInStore,
  useCloakBrowserState,
} from "../cloakbrowser-store";
import "./cloakbrowser-ui.css";

const buildTabs = ["local", "licensed"] as const;
type BuildTab = (typeof buildTabs)[number];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CloakBrowserSetupDialog({
  provider,
  account,
  onClose,
  onReadyToOpen,
}: {
  provider: AccountBrowserProvider;
  account: { id: string; name: string };
  onClose: () => void;
  onReadyToOpen?: (() => void | Promise<void>) | undefined;
}) {
  const { i18n } = useTranslation();
  const zh = i18n.language.toLowerCase().startsWith("zh");
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const tabsId = useId();
  const { status, preferences } = useCloakBrowserState();
  const accountPref = getAccountCloakPreference(preferences, provider, account.id);

  const [globalKeyInput, setGlobalKeyInput] = useState("");
  const [accountKeyInput, setAccountKeyInput] = useState("");
  const [customPathInput, setCustomPathInput] = useState("");
  const [selectedTab, setSelectedTab] = useState<BuildTab | null>(null);
  const [profileVersion, setProfileVersion] = useState<CloakBrowserProfileVersionInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    void refreshCloakBrowserState();
    let cancelled = false;
    void window.eco?.getAccountCloakBrowserProfileVersion?.(provider, account.id)
      .then((info) => {
        if (!cancelled) setProfileVersion(info);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      element.close();
    };
  }, [account.id, provider]);

  const installing = status?.phase === "downloading" || status?.phase === "extracting";
  const accountBuildSelection: CloakBrowserBuildSelection = accountPref.build ?? "default";
  const effectiveBuild = resolveEffectiveCloakBuild(accountBuildSelection, status);
  const localBuildStatus = status?.localBuild;
  const licensedBuildStatus = status?.licensedBuild;
  const usingLocalBuild = effectiveBuild === "local";
  const activeTab = selectedTab ?? (!installing && (usingLocalBuild || !status || status.phase === "not_installed")
    ? "local"
    : "licensed");
  const hasAnyKey = Boolean(status?.hasGlobalLicenseKey || accountPref.hasCustomLicenseKey);
  const targetBuildStatus = effectiveBuild === "local" ? localBuildStatus : licensedBuildStatus;
  const targetMajor = parseChromiumMajorVersion(
    targetBuildStatus?.version ?? (effectiveBuild === (status?.source === "custom" ? "local" : "licensed") ? status?.version : undefined),
  );
  const profileMajor = profileVersion?.chromeMajor;
  const versionMismatch =
    profileMajor !== undefined && targetMajor !== undefined && profileMajor !== targetMajor
      ? {
          profileMajor,
          targetMajor,
          direction: targetMajor < profileMajor ? ("downgrade" as const) : ("upgrade" as const),
        }
      : undefined;
  const ready = !versionMismatch && isCloakBrowserReadyForAccount(status, preferences, provider, account.id);
  const freeRelease = getCloakBrowserFreeReleaseGuide(status?.platformTag);

  async function handleSaveAccountBuild(build: CloakBrowserBuildSelection) {
    if (!window.eco || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await window.eco.setAccountCloakBrowserBuild(provider, account.id, build);
      updateAccountPreferenceInStore(provider, account.id, updated);
      const nextEffective = resolveEffectiveCloakBuild(build, status);
      setSelectedTab(nextEffective);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleBackupAndResetProfile() {
    if (!window.eco || busy || installing) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await window.eco.backupAndResetAccountCloakBrowserProfile(provider, account.id);
      const updatedInfo = await window.eco.getAccountCloakBrowserProfileVersion(provider, account.id);
      setProfileVersion(updatedInfo);
      setNotice(
        result.backupPath
          ? zh
            ? `已备份原会话至：${result.backupPath}，下次打开将创建干净的新会话。`
            : `Backed up previous profile to ${result.backupPath}. Next launch starts a fresh session.`
          : zh
            ? "该账号暂无旧会话目录，下次打开将创建新会话。"
            : "No previous profile directory found. Next launch starts a fresh session.",
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCustomPath(value: string) {
    if (!window.eco || busy || installing) return;
    setBusy(true);
    setError("");
    try {
      await window.eco.setCloakBrowserCustomBinaryPath(value);
      setCustomPathInput("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleInstall() {
    if (!window.eco || busy) return;
    if (!hasAnyKey) {
      setError(
        zh
          ? "下载 CloakBrowser 安装包需要先配置密钥，请先在上方保存密钥后再点一键安装。"
          : "A license key is required before downloading CloakBrowser. Save a key above first.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      await window.eco.installCloakBrowser({ provider, accountId: account.id });
      await refreshCloakBrowserState();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelInstall() {
    if (!window.eco) return;
    await window.eco.cancelCloakBrowserInstall();
    await refreshCloakBrowserState();
  }

  async function handleSaveGlobalKey(value: string) {
    if (!window.eco || busy) return;
    setBusy(true);
    setError("");
    try {
      await window.eco.setCloakBrowserGlobalLicenseKey(value);
      setGlobalKeyInput("");
      await refreshCloakBrowserState();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAccountKey(value: string) {
    if (!window.eco || busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await window.eco.setAccountCloakBrowserLicenseKey(provider, account.id, value);
      updateAccountPreferenceInStore(provider, account.id, updated);
      setAccountKeyInput("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenNow() {
    if (!onReadyToOpen || busy) return;
    setBusy(true);
    setError("");
    try {
      await onReadyToOpen();
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="codex-catalog-dialog cloakbrowser-setup-dialog"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.stopPropagation();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy && !installing) onClose();
      }}
    >
      <header className="settings-modal-header">
        <h2 className="settings-modal-title" id={titleId}>
          {zh ? `CloakBrowser 配置（${account.name}）` : `CloakBrowser Setup (${account.name})`}
        </h2>
      </header>
      <div className="settings-modal-body">
        <div className="cloakbrowser-setup-section">
          <div className="cloakbrowser-setup-section-head">
            <span>{zh ? `此账号使用的版本（${account.name}）` : `Build for ${account.name}`}</span>
            {profileVersion?.chromeVersion ? (
              <span className="cloakbrowser-status-pill">
                {zh
                  ? `会话目录 Chromium ${profileVersion.chromeVersion}`
                  : `Profile Chromium ${profileVersion.chromeVersion}`}
              </span>
            ) : null}
          </div>
          <div className="cloakbrowser-controls">
            {(
              [
                { value: "default", label: zh ? "跟随全局默认" : "Global default" },
                { value: "local", label: zh ? "本地版（免密钥）" : "Local (keyless)" },
                { value: "licensed", label: zh ? "授权版（需密钥）" : "Licensed (key required)" },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                className={accountBuildSelection === option.value ? "plan-button primary" : "settings-modal-cancel"}
                aria-pressed={accountBuildSelection === option.value}
                disabled={busy}
                onClick={() => void handleSaveAccountBuild(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <p className="cloakbrowser-meta-note">
            {zh
              ? `当前生效：${effectiveBuild === "local" ? "本地版" : "授权版"}${
                  accountBuildSelection === "default" ? "（跟随全局默认）" : "（已单独固定）"
                }。本地版不传密钥，也不与授权版争用并发窗口。`
              : `Active: ${effectiveBuild === "local" ? "Local build" : "Licensed build"}${
                  accountBuildSelection === "default" ? " (global default)" : " (pinned for this account)"
                }. Local builds do not send a license key or share the licensed concurrency queue.`}
          </p>
          {versionMismatch ? (
            <div className="codex-account-sync-error" role="alert">
              <p>
                {versionMismatch.direction === "downgrade"
                  ? zh
                    ? `版本不兼容：该账号的会话数据已由 Chromium ${versionMismatch.profileMajor} 写入，使用 Chromium ${versionMismatch.targetMajor} 打开可能闪退或损坏数据。`
                    : `Version mismatch: this account profile was written by Chromium ${versionMismatch.profileMajor}. Opening it with Chromium ${versionMismatch.targetMajor} may crash or corrupt data.`
                  : zh
                    ? `版本不兼容：该账号的会话数据由 Chromium ${versionMismatch.profileMajor} 创建，直接用 Chromium ${versionMismatch.targetMajor} 打开可能导致登录态失效且无法降级回 ${versionMismatch.profileMajor}。`
                    : `Version mismatch: this account profile was created with Chromium ${versionMismatch.profileMajor}. Opening it with Chromium ${versionMismatch.targetMajor} may drop the session and prevent downgrading back to ${versionMismatch.profileMajor}.`}
              </p>
              <div className="cloakbrowser-controls">
                <button
                  type="button"
                  className="settings-modal-cancel"
                  disabled={busy || installing}
                  onClick={() => void handleBackupAndResetProfile()}
                >
                  {zh ? "备份并重置该账号会话" : "Backup & reset profile"}
                </button>
              </div>
            </div>
          ) : null}
          {notice ? <p className="cloakbrowser-meta-note">{notice}</p> : null}
        </div>
        <div
          className="models-settings-tabs cloakbrowser-build-tabs"
          role="tablist"
          aria-label={zh ? "CloakBrowser 版本" : "CloakBrowser build"}
          onKeyDown={(event) => {
            let nextTab: BuildTab;
            switch (event.key) {
              case "Home":
                nextTab = "local";
                break;
              case "End":
                nextTab = "licensed";
                break;
              case "ArrowLeft":
              case "ArrowRight":
                nextTab = activeTab === "local" ? "licensed" : "local";
                break;
              default:
                return;
            }
            event.preventDefault();
            setSelectedTab(nextTab);
            event.currentTarget.querySelector<HTMLButtonElement>(`[data-build-tab="${nextTab}"]`)?.focus();
          }}
        >
          {buildTabs.map((tab) => (
            <button
              key={tab}
              id={`${tabsId}-${tab}`}
              data-build-tab={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              aria-controls={`${tabsId}-${tab}-panel`}
              tabIndex={activeTab === tab ? 0 : -1}
              className={activeTab === tab ? "models-settings-tab active" : "models-settings-tab"}
              onClick={() => setSelectedTab(tab)}
            >
              {tab === "local" ? (zh ? "本地版" : "Local Build") : (zh ? "授权版" : "Licensed Build")}
            </button>
          ))}
        </div>
        <div id={`${tabsId}-local-panel`} role="tabpanel" aria-labelledby={`${tabsId}-local`} hidden={activeTab !== "local"}>
          <div className="cloakbrowser-setup-section">
            <div className="cloakbrowser-setup-section-head">
              <span>{zh ? "使用本地 CloakBrowser" : "Use local CloakBrowser"}</span>
              {(localBuildStatus ? localBuildStatus.phase === "installed" : status?.source === "custom" && status.phase === "installed") ? (
                <span className="cloakbrowser-status-pill is-installed">
                  <CheckCircle2 size={14} />
                  {zh ? "已就绪" : "Ready"}
                  {(localBuildStatus?.version ?? status?.version) ? ` v${localBuildStatus?.version ?? status?.version}` : ""}
                </span>
              ) : localBuildStatus?.phase === "broken" ? (
                <span className="cloakbrowser-status-pill is-broken">
                  <ShieldAlert size={14} />
                  {zh ? "文件异常" : "Broken"}
                </span>
              ) : freeRelease ? (
                <a
                  href={freeRelease.releaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="cloakbrowser-inline-link"
                >
                  {zh ? `下载最后免密钥版（${freeRelease.tag}）` : `Download last keyless build (${freeRelease.tag})`}{" "}
                  <ExternalLink size={11} />
                </a>
              ) : null}
            </div>
            <p className="cloakbrowser-meta-note">
              {freeRelease ? (
                <>
                  {zh
                    ? `请前往 GitHub Releases 下载 ${freeRelease.assetName} 并解压，再填入解压后的应用或可执行文件路径。自定义路径适用于所有使用 CloakBrowser 的账号。`
                    : `Download and extract ${freeRelease.assetName} from GitHub Releases, then enter the app or executable path below. This path applies to all accounts using CloakBrowser.`}
                  {" "}
                  <a
                    href={freeRelease.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="cloakbrowser-inline-link"
                  >
                    {zh ? `GitHub Releases（${freeRelease.tag}）` : `GitHub Releases (${freeRelease.tag})`} <ExternalLink size={11} />
                  </a>
                </>
              ) : zh
                ? "已有免密钥版本时，填入应用或可执行文件路径即可。自定义路径适用于所有使用 CloakBrowser 的账号。"
                : "Enter the app or executable path for an existing keyless build. This path applies to all accounts using CloakBrowser."}
            </p>
            <div className="cloakbrowser-input-row">
              <input
                type="text"
                aria-label={zh ? "本地 CloakBrowser 路径" : "Local CloakBrowser path"}
                value={customPathInput}
                placeholder={status?.customBinaryPath ?? freeRelease?.examplePath ?? "/Applications/Chromium.app"}
                onChange={(event) => setCustomPathInput(event.target.value)}
              />
              <button
                type="button"
                className="settings-modal-cancel"
                disabled={busy || installing || !customPathInput.trim()}
                onClick={() => void handleSaveCustomPath(customPathInput)}
              >
                {zh ? "应用" : "Apply"}
              </button>
              {status?.customBinaryPath ? (
                <button
                  type="button"
                  className="settings-modal-cancel"
                  disabled={busy || installing}
                  onClick={() => void handleSaveCustomPath("")}
                >
                  {zh ? "清除" : "Clear"}
                </button>
              ) : null}
            </div>
            {usingLocalBuild ? (
              <div className="cloakbrowser-controls">
                <button
                  type="button"
                  className="settings-modal-cancel"
                  disabled={busy || installing}
                  onClick={() => void refreshCloakBrowserState(true)}
                >
                  <RefreshCw size={13} /> {zh ? "重新检测" : "Re-detect"}
                </button>
              </div>
            ) : null}
          </div>
        </div>
        <div id={`${tabsId}-licensed-panel`} role="tabpanel" aria-labelledby={`${tabsId}-licensed`} hidden={activeTab !== "licensed"}>
          <div className="cloakbrowser-setup-section">
            <div className="cloakbrowser-setup-section-head">
              <span>{zh ? "授权版密钥" : "Licensed Build Key"}</span>
              <a
                href="https://cloakbrowser.dev/free"
                target="_blank"
                rel="noreferrer"
                className="cloakbrowser-inline-link"
              >
                {zh ? "免费领取密钥" : "Get free key"} <ExternalLink size={11} />
              </a>
            </div>
            <p className="cloakbrowser-meta-note">
              {zh
                ? "在线安装和启动授权版需要密钥。免费密钥支持 1 个并发窗口，后台刷额度会自动排队。"
                : "Installing online and launching the licensed build require a key. Free keys allow one concurrent window and queue background quota checks."}
            </p>

            <div className="cloakbrowser-meta-note">
              <strong>{zh ? "全局默认密钥：" : "Global default key: "}</strong>
              {status?.hasGlobalLicenseKey
                ? status.licenseKeyPreview || (zh ? "已配置" : "Configured")
                : zh ? "未配置" : "Not set"}
            </div>
            <div className="cloakbrowser-input-row">
              <input
                type="password"
                value={globalKeyInput}
                placeholder={zh ? "输入全局 CloakBrowser 密钥（cb_...）" : "Enter global CloakBrowser key (cb_...)"}
                onChange={(event) => setGlobalKeyInput(event.target.value)}
              />
              <button
                type="button"
                className="settings-modal-cancel"
                disabled={busy || !globalKeyInput.trim()}
                onClick={() => void handleSaveGlobalKey(globalKeyInput)}
              >
                <KeyRound size={13} /> {zh ? "保存" : "Save"}
              </button>
              {status?.hasGlobalLicenseKey ? (
                <button
                  type="button"
                  className="settings-modal-cancel"
                  disabled={busy}
                  onClick={() => void handleSaveGlobalKey("")}
                >
                  {zh ? "清除" : "Clear"}
                </button>
              ) : null}
            </div>

            <div className="cloakbrowser-meta-note">
              <strong>{zh ? `当前账号专属密钥（${account.name}，可选）：` : `Account key (${account.name}, optional): `}</strong>
              {accountPref.hasCustomLicenseKey
                ? accountPref.customLicenseKeyPreview || (zh ? "已配置" : "Configured")
                : zh ? "留空则使用全局默认密钥" : "Inherits global key"}
            </div>
            <div className="cloakbrowser-input-row">
              <input
                type="password"
                value={accountKeyInput}
                placeholder={zh ? "留空则使用全局密钥" : "Leave empty to use global key"}
                onChange={(event) => setAccountKeyInput(event.target.value)}
              />
              <button
                type="button"
                className="settings-modal-cancel"
                disabled={busy || !accountKeyInput.trim()}
                onClick={() => void handleSaveAccountKey(accountKeyInput)}
              >
                {zh ? "保存" : "Save"}
              </button>
              {accountPref.hasCustomLicenseKey ? (
                <button
                  type="button"
                  className="settings-modal-cancel"
                  disabled={busy}
                  onClick={() => void handleSaveAccountKey("")}
                >
                  {zh ? "清除" : "Clear"}
                </button>
              ) : null}
            </div>
          </div>

          <div className="cloakbrowser-setup-section">
            <div className="cloakbrowser-setup-section-head">
              <span>{zh ? "在线安装授权版" : "Install Licensed Build Online"}</span>
              {licensedBuildStatus?.phase === "installed" ? (
                <span className="cloakbrowser-status-pill is-installed">
                  <CheckCircle2 size={14} />
                  {zh
                    ? `已安装${licensedBuildStatus.version ? ` v${licensedBuildStatus.version}` : ""}`
                    : `Installed${licensedBuildStatus.version ? ` v${licensedBuildStatus.version}` : ""}`}
                </span>
              ) : licensedBuildStatus?.phase === "broken" ? (
                <span className="cloakbrowser-status-pill is-broken">
                  <ShieldAlert size={14} />
                  {zh ? "文件异常" : "Broken"}
                </span>
              ) : (
                <span className="cloakbrowser-status-pill">
                  {installing ? (zh ? "安装中..." : "Installing...") : zh ? "未安装" : "Not installed"}
                </span>
              )}
            </div>
            {installing && status?.progress ? (
              <div className="cloakbrowser-progress">
                <div className="cloakbrowser-progress-bar">
                  <div className="cloakbrowser-progress-fill" style={{ width: `${status.progress.percent}%` }} />
                </div>
                <div className="cloakbrowser-progress-meta">
                  <span>
                    {status.progress.stage === "fetching-release"
                      ? zh ? "正在获取最新版本..." : "Fetching latest release..."
                      : status.progress.stage === "extracting"
                        ? zh ? "正在解压安装包..." : "Extracting..."
                        : status.progress.stage === "verifying"
                          ? zh ? "正在校验 Ed25519 签名与 SHA-256..." : "Verifying signature & SHA-256..."
                          : zh
                            ? `下载中 ${status.progress.percent}%`
                            : `Downloading ${status.progress.percent}%`}
                  </span>
                  <span>
                    {formatBytes(status.progress.downloadedBytes)}
                    {status.progress.totalBytes ? ` / ${formatBytes(status.progress.totalBytes)}` : ""}
                  </span>
                </div>
              </div>
            ) : null}
            {!hasAnyKey ? (
              <p className="cloakbrowser-meta-note">
                {zh ? "在线安装前请先保存授权密钥。" : "Save a license key before installing online."}
              </p>
            ) : null}
            {effectiveBuild === "licensed" && !licensedBuildStatus && status?.source === "custom" ? (
              <p className="cloakbrowser-meta-note">
                {zh ? "请先在线安装授权版。" : "Install the licensed build online first."}
              </p>
            ) : null}
            <div className="cloakbrowser-controls">
              {installing ? (
                <button type="button" className="settings-modal-cancel" onClick={() => void handleCancelInstall()}>
                  {zh ? "取消安装" : "Cancel install"}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="settings-modal-cancel"
                    disabled={busy}
                    onClick={() => void refreshCloakBrowserState(true)}
                  >
                    <RefreshCw size={13} /> {zh ? "重新检测" : "Re-detect"}
                  </button>
                  <button
                    type="button"
                    className="plan-button primary"
                    disabled={busy || !hasAnyKey}
                    onClick={() => void handleInstall()}
                  >
                    {busy ? <Loader2 size={13} className="mcp-spin" /> : <Download size={13} />}
                    {status?.source !== "custom" && status?.phase === "installed"
                      ? zh ? "更新/重装" : "Reinstall"
                      : zh ? "一键自动安装" : "Install automatically"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {error || status?.error ? (
          <div className="codex-account-sync-error" role="alert">
            {error || status?.error}
          </div>
        ) : null}
      </div>
      <footer className="settings-modal-footer">
        <button type="button" className="settings-modal-cancel" disabled={busy} onClick={onClose}>
          {zh ? "关闭" : "Close"}
        </button>
        {onReadyToOpen ? (
          <button
            type="button"
            className="plan-button primary"
            disabled={busy || installing || !ready}
            onClick={() => void handleOpenNow()}
          >
            {busy ? <Loader2 size={14} className="mcp-spin" /> : null}
            {zh ? "立即用 CloakBrowser 打开" : "Open with CloakBrowser"}
          </button>
        ) : null}
      </footer>
    </dialog>,
    document.body,
  );
}
