import { Check, Globe2, Settings2, Shield } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AccountWebBrowserEngine } from "../../shared/cloakbrowser";
import type { AccountBrowserProvider } from "../../shared/ipc";
import {
  getRememberedEngine,
  isCloakBrowserReadyForAccount,
  updateAccountPreferenceInStore,
  useCloakBrowserState,
} from "../cloakbrowser-store";
import "./cloakbrowser-ui.css";

export function AccountWebEngineMenuItems({
  provider,
  accountId,
  disabled,
  primaryOpen = true,
  allowBuiltin = true,
  engineLabels,
  onOpen,
  onConfigureCloak,
}: {
  provider: AccountBrowserProvider;
  accountId: string;
  openLabel?: string;
  disabled?: boolean;
  primaryOpen?: boolean;
  allowBuiltin?: boolean;
  engineLabels?: Record<AccountWebBrowserEngine, string>;
  onOpen: (engine: AccountWebBrowserEngine) => void;
  onConfigureCloak: (openAfterSetup: boolean) => void;
}) {
  const { i18n } = useTranslation();
  const zh = i18n.language.toLowerCase().startsWith("zh");
  const { status, preferences } = useCloakBrowserState();
  const remembered = allowBuiltin ? getRememberedEngine(preferences, provider, accountId) : "cloakbrowser";
  const cloakReady = isCloakBrowserReadyForAccount(status, preferences, provider, accountId);

  const launchWith = (engine: AccountWebBrowserEngine) => {
    if (engine === "cloakbrowser" && !cloakReady) {
      onConfigureCloak(true);
      return;
    }
    const prev = preferences[`${provider}:${accountId}`];
    updateAccountPreferenceInStore(provider, accountId, {
      engine,
      hasCustomLicenseKey: prev?.hasCustomLicenseKey ?? false,
      ...(prev?.customLicenseKeyPreview ? { customLicenseKeyPreview: prev.customLicenseKeyPreview } : {}),
    });
    onOpen(engine);
  };

  return (
    <>
      {allowBuiltin ? (
        <button
          type="button"
          role="menuitem"
          className={`codex-account-status-item${primaryOpen && remembered === "builtin" ? " is-primary" : ""}`}
          disabled={disabled}
          onClick={() => launchWith("builtin")}
        >
          <Globe2 size={14} />
          <span>{engineLabels?.builtin ?? (zh ? "内置浏览器打开" : "Open in Built-in")}</span>
          {remembered === "builtin" ? (
            <Check size={13} className="account-web-engine-check" aria-hidden="true" />
          ) : null}
        </button>
      ) : null}

      <div className="account-web-engine-row">
        <button
          type="button"
          role="menuitem"
          className={`codex-account-status-item account-web-engine-row-main${primaryOpen && remembered === "cloakbrowser" ? " is-primary" : ""}`}
          disabled={disabled}
          onClick={() => launchWith("cloakbrowser")}
        >
          <Shield size={14} />
          <span>{engineLabels?.cloakbrowser ?? (zh ? "CloakBrowser 打开" : "Open in CloakBrowser")}</span>
          {!cloakReady ? (
            <span className="account-web-engine-hint">{zh ? "未配置" : "Setup"}</span>
          ) : allowBuiltin && remembered === "cloakbrowser" ? (
            <Check size={13} className="account-web-engine-check" aria-hidden="true" />
          ) : null}
        </button>
        <button
          type="button"
          role="menuitem"
          className="account-web-engine-gear"
          title={zh ? "CloakBrowser 安装与密钥" : "CloakBrowser Setup & Key"}
          aria-label={zh ? "CloakBrowser 安装与密钥" : "CloakBrowser Setup & Key"}
          disabled={disabled}
          onClick={() => onConfigureCloak(false)}
        >
          <Settings2 size={13} />
        </button>
      </div>
    </>
  );
}
