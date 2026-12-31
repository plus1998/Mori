import { UserFacingErrorText } from "../UserFacingErrorText";
import { CheckCircle2, KeyRound, Loader2, Settings2, ShieldAlert } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  type CloakBrowserBuildSelection,
  type CloakBrowserProfileVersionInfo,
  parseChromiumMajorVersion,
  resolveEffectiveCloakBuild,
} from "../../shared/cloakbrowser";
import type { AccountBrowserProvider } from "../../shared/ipc";
import {
  getAccountCloakPreference,
  isCloakBrowserReadyForAccount,
  refreshCloakBrowserState,
  updateAccountPreferenceInStore,
  useCloakBrowserState,
} from "../cloakbrowser-store";
import "./cloakbrowser-ui.css";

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
  const { status, preferences } = useCloakBrowserState();
  const accountPref = getAccountCloakPreference(preferences, provider, account.id);

  const [accountKeyInput, setAccountKeyInput] = useState("");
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
  const targetBuildStatus = effectiveBuild === "local" ? status?.localBuild : status?.licensedBuild;
  const targetInstalled = targetBuildStatus
    ? targetBuildStatus.phase === "installed"
    : status?.phase === "installed";
  const targetVersion = targetBuildStatus?.version ?? (
    effectiveBuild === (status?.source === "custom" ? "local" : "licensed") ? status?.version : undefined
  );
  const targetMajor = parseChromiumMajorVersion(targetVersion);
  const profileMajor = profileVersion?.chromeMajor;
  const versionMismatch =
    profileMajor !== undefined && targetMajor !== undefined && profileMajor !== targetMajor
      ? {
          profileMajor,
          targetMajor,
          direction: targetMajor < profileMajor ? ("downgrade" as const) : ("upgrade" as const),
        }
      : undefined;
  const hasLicensedKey = Boolean(status?.hasGlobalLicenseKey || accountPref.hasCustomLicenseKey);
  const ready = !versionMismatch && isCloakBrowserReadyForAccount(status, preferences, provider, account.id);

  const missingReason = !targetInstalled
    ? effectiveBuild === "local"
      ? zh ? "未配置本地路径" : "Local path not set"
      : installing
        ? zh ? "授权版安装中" : "Installing…"
        : zh ? "未安装授权版" : "Licensed build not installed"
    : effectiveBuild === "licensed" && !hasLicensedKey
      ? zh ? "未配置密钥" : "License key required"
      : "";

  async function handleSaveAccountBuild(build: CloakBrowserBuildSelection) {
    if (!window.eco || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await window.eco.setAccountCloakBrowserBuild(provider, account.id, build);
      updateAccountPreferenceInStore(provider, account.id, updated);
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
            ? `已备份原会话至 ${result.backupPath}，下次打开将创建新会话。`
            : `Backed up previous profile to ${result.backupPath}. Next launch creates a fresh session.`
          : zh
            ? "该账号暂无旧会话目录，下次打开将创建新会话。"
            : "No previous profile found. Next launch creates a fresh session.",
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  function handleOpenGlobalSettings() {
    window.dispatchEvent(
      new CustomEvent("mori:open-settings-section", { detail: { section: "browser", anchor: "cloakbrowser" } }),
    );
    onClose();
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
        if (!busy) onClose();
      }}
    >
      <header className="settings-modal-header">
        <h2 className="settings-modal-title" id={titleId}>
          {zh ? `CloakBrowser（${account.name}）` : `CloakBrowser (${account.name})`}
        </h2>
      </header>
      <div className="settings-modal-body">
        <div className="cloakbrowser-setup-section">
          <div className="cloakbrowser-setup-section-head">
            <span>{zh ? "账号版本" : "Account build"}</span>
            {profileVersion?.chromeVersion ? (
              <span className="cloakbrowser-status-pill is-badge">
                {zh ? `会话 v${profileVersion.chromeVersion}` : `Profile v${profileVersion.chromeVersion}`}
              </span>
            ) : null}
          </div>
          <div
            className="models-settings-tabs cloakbrowser-account-build-tabs"
            role="group"
            aria-label={zh ? "账号版本" : "Account build"}
          >
            {(
              [
                { value: "local", label: zh ? "本地版" : "Local" },
                { value: "licensed", label: zh ? "授权版" : "Licensed" },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                className={effectiveBuild === option.value ? "models-settings-tab active" : "models-settings-tab"}
                aria-pressed={effectiveBuild === option.value}
                disabled={busy}
                onClick={() => void handleSaveAccountBuild(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="cloakbrowser-effective-row">
            <span className={`cloakbrowser-status-pill${targetInstalled ? " is-installed" : " is-broken"}`}>
              {targetInstalled ? <CheckCircle2 size={13} /> : <ShieldAlert size={13} />}
              {targetInstalled
                ? `${zh ? "已就绪" : "Ready"}${targetVersion ? ` v${targetVersion}` : ""}`
                : missingReason || (zh ? "未就绪" : "Not ready")}
            </span>
          </div>
          {versionMismatch ? (
            <div className="cloakbrowser-version-alert" role="alert">
              <p className="cloakbrowser-version-alert-message">
                <ShieldAlert size={14} aria-hidden />
                <span>
                  {zh
                    ? `会话为 v${versionMismatch.profileMajor}，当前 v${versionMismatch.targetMajor} 不兼容。`
                    : `Profile is v${versionMismatch.profileMajor}; incompatible with v${versionMismatch.targetMajor}.`}
                </span>
              </p>
              <button
                type="button"
                className="cloakbrowser-danger-button"
                disabled={busy || installing}
                onClick={() => void handleBackupAndResetProfile()}
              >
                {zh ? "备份并重置" : "Backup & reset"}
              </button>
            </div>
          ) : null}
          {targetInstalled && missingReason ? <p className="cloakbrowser-meta-note">{missingReason}</p> : null}
          {notice ? <p className="cloakbrowser-meta-note">{notice}</p> : null}
        </div>

        {effectiveBuild === "licensed" ? (
          <div className="cloakbrowser-setup-section">
            <div className="cloakbrowser-setup-section-head">
              <span>{zh ? "专属密钥" : "Account key"}</span>
              <span className="cloakbrowser-status-pill is-badge">
                {accountPref.hasCustomLicenseKey
                  ? accountPref.customLicenseKeyPreview || (zh ? "已配置" : "Set")
                  : status?.hasGlobalLicenseKey
                    ? zh ? "继承全局" : "Global"
                    : zh ? "未配置" : "Unset"}
              </span>
            </div>
            <div className="cloakbrowser-input-row">
              <input
                type="password"
                aria-label={zh ? "账号专属密钥" : "Account license key"}
                value={accountKeyInput}
                placeholder="cb_…"
                onChange={(event) => setAccountKeyInput(event.target.value)}
              />
              <button
                type="button"
                className="settings-modal-cancel"
                disabled={busy || !accountKeyInput.trim()}
                onClick={() => void handleSaveAccountKey(accountKeyInput)}
              >
                <KeyRound size={13} /> {zh ? "保存" : "Save"}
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
        ) : null}

        {error ? (
          <div className="codex-account-sync-error" role="alert">
            <UserFacingErrorText error={error} />
          </div>
        ) : null}
      </div>
      <footer className="settings-modal-footer cloakbrowser-dialog-footer">
        <button
          type="button"
          className="settings-modal-cancel cloakbrowser-footer-settings"
          disabled={busy}
          onClick={handleOpenGlobalSettings}
        >
          <Settings2 size={13} /> {zh ? "全局设置" : "Settings"}
        </button>
        <div className="cloakbrowser-controls">
          <button type="button" className="settings-modal-cancel" disabled={busy} onClick={onClose}>
            {zh ? "关闭" : "Close"}
          </button>
          {onReadyToOpen ? (
            <button
              type="button"
              className="plan-button primary"
              disabled={busy || !ready}
              onClick={() => void handleOpenNow()}
            >
              {busy ? <Loader2 size={14} className="mcp-spin" /> : null}
              {zh ? "打开" : "Open"}
            </button>
          ) : null}
        </div>
      </footer>
    </dialog>,
    document.body,
  );
}
