import { formatUserFacingError } from "../user-facing-error";
import { UserFacingErrorText } from "../UserFacingErrorText";
import { useState } from "react";
import { ArrowLeftRight, Globe2, Settings2, Shield } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AccountWebBrowserEngine } from "../../shared/cloakbrowser";
import type { AccountBrowserProvider } from "../../shared/ipc";
import {
  getRememberedEngine,
  refreshCloakBrowserState,
  isCloakBrowserReadyForAccount,
  updateAccountPreferenceInStore,
  useCloakBrowserState,
} from "../cloakbrowser-store";
import "./cloakbrowser-ui.css";

export function AccountWebEngineMenuItems({
  provider,
  accountId,
  sessionEngine,
  disabled,
  primaryOpen = true,
  allowBuiltin = true,
  engineLabels,
  onCleared,
  onOpen,
  onConfigureCloak,
}: {
  provider: AccountBrowserProvider;
  accountId: string;
  sessionEngine?: AccountWebBrowserEngine | undefined;
  openLabel?: string;
  disabled?: boolean;
  primaryOpen?: boolean;
  allowBuiltin?: boolean;
  engineLabels?: Record<AccountWebBrowserEngine, string>;
  onCleared?: (accountId: string) => void;
  onOpen: (engine: AccountWebBrowserEngine) => void;
  onConfigureCloak: (openAfterSetup: boolean) => void;
}) {
  const { i18n } = useTranslation();
  const zh = i18n.language.toLowerCase().startsWith("zh");
  const { status, preferences, loaded, loadError } = useCloakBrowserState();
  const [target, setTarget] = useState<AccountWebBrowserEngine>();
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState("");
  const engine = allowBuiltin ? sessionEngine ?? getRememberedEngine(preferences, provider, accountId) : "cloakbrowser";
  const cloakReady = isCloakBrowserReadyForAccount(status, preferences, provider, accountId);
  const busy = disabled || switching;
  const other = engine === "builtin" ? "cloakbrowser" : "builtin";

  if (allowBuiltin && !sessionEngine && !loaded) {
    return (
      <button type="button" role="menuitem" className="codex-account-status-item" disabled={!loadError}
        title={loadError ? formatUserFacingError(loadError) : undefined} onClick={event => {
          event.stopPropagation();
          void refreshCloakBrowserState();
        }}>
        {loadError ? (zh ? "浏览器读取失败，重试" : "Browser unavailable. Retry") : (zh ? "正在读取浏览器…" : "Loading browser…")}
      </button>
    );
  }

  const confirmSwitch = async (next: AccountWebBrowserEngine) => {
    setSwitching(true);
    setError("");
    try {
      if (!window.eco) throw new Error(zh ? "桌面服务不可用" : "Desktop service unavailable");
      const preference = await window.eco.setAccountWebBrowserPreference(provider, accountId, next);
      updateAccountPreferenceInStore(provider, accountId, preference);
      setTarget(undefined);
      onCleared?.(accountId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSwitching(false);
    }
  };

  if (target && target !== engine) {
    const setup = target === "cloakbrowser" && !cloakReady;
    const name = target === "cloakbrowser" ? "CloakBrowser" : (zh ? "内置浏览器" : "Built-in");
    return (
      <>
        <div className="account-web-engine-notice">
          {setup
            ? (zh ? "请先配置 CloakBrowser，完成后再切换。" : "Set up CloakBrowser before switching.")
            : (zh ? "切换会清空此账号原浏览器的会话，需要重新登录。" : "Switching clears this account’s previous browser session. Sign in again afterwards.")}
        </div>
        {error && <div className="account-web-engine-notice" role="alert"><UserFacingErrorText error={error} /></div>}
        <button type="button" role="menuitem" className="codex-account-status-item is-primary" disabled={busy}
          onClick={event => {
            if (setup) return onConfigureCloak(false);
            event.stopPropagation();
            void confirmSwitch(target);
          }}>
          {setup ? (zh ? "配置 CloakBrowser" : "Set up CloakBrowser")
            : switching ? (zh ? "正在切换…" : "Switching…") : (zh ? `确认切换至${name}` : `Switch to ${name}`)}
        </button>
        <button type="button" role="menuitem" className="codex-account-status-item" disabled={busy}
          onClick={event => {
            event.stopPropagation();
            setTarget(undefined);
            setError("");
          }}>
          {zh ? "取消" : "Cancel"}
        </button>
      </>
    );
  }

  const cloak = engine === "cloakbrowser";
  const Icon = cloak ? Shield : Globe2;
  return (
    <>
      <div className="account-web-engine-row">
        <button type="button" role="menuitem"
          className={`codex-account-status-item account-web-engine-row-main${primaryOpen ? " is-primary" : ""}`}
          disabled={busy}
          onClick={() => cloak && !cloakReady ? onConfigureCloak(true) : onOpen(engine)}>
          <Icon size={14} />
          <span>{engineLabels?.[engine] ?? (cloak
            ? (zh ? "CloakBrowser 打开" : "Open in CloakBrowser")
            : (zh ? "内置浏览器打开" : "Open in Built-in"))}</span>
        </button>
        {cloak && (
          <button type="button" role="menuitem" className="account-web-engine-gear"
            title={zh ? "CloakBrowser 安装与密钥" : "CloakBrowser Setup & Key"}
            aria-label={zh ? "CloakBrowser 安装与密钥" : "CloakBrowser Setup & Key"}
            disabled={busy} onClick={() => onConfigureCloak(false)}>
            <Settings2 size={13} />
          </button>
        )}
      </div>
      {allowBuiltin && (
        <button type="button" role="menuitem" className="codex-account-status-item" disabled={busy}
          onClick={event => {
            // Account panels dismiss the menu on bubbling menuitem clicks.
            event.stopPropagation();
            setTarget(other);
          }}>
          <ArrowLeftRight size={14} />
          <span>{zh ? "修改浏览器" : "Change browser"}</span>
        </button>
      )}
    </>
  );
}
