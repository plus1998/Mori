import { formatUserFacingError } from "../user-facing-error";
import { useTranslation } from "react-i18next";
import { canUseOpenAIAccountCredentials } from "../../shared/openai-account";
interface CodexOAuthLoginProps {
  status: { isLoggedIn: boolean; message: string; authState?: import("../../shared/openai-account").OpenAIAccountAuthState };
  loggingIn?: boolean;
  onLoginClick?: () => void;
  onLogoutClick?: () => void;
}

export function CodexOAuthLogin({ status, loggingIn, onLoginClick, onLogoutClick }: CodexOAuthLoginProps) {
  const { t } = useTranslation();
  return (
    <div className="codex-oauth-login">
      <div className="status">
        <span className={canUseOpenAIAccountCredentials(status) ? "logged-in" : "logged-out"}>
          {canUseOpenAIAccountCredentials(status) ? status.message : formatUserFacingError(status.message, { translate: t })}
        </span>
      </div>

      {!canUseOpenAIAccountCredentials(status) ? (
        <button
          onClick={onLoginClick}
          disabled={loggingIn}
          className="login-button"
        >
          {loggingIn ? t("desktopGlobal.oauth.signingIn") : t("desktopGlobal.oauth.login")}
        </button>
      ) : (
        <button
          onClick={onLogoutClick}
          className="logout-button"
        >
          {t("desktopGlobal.oauth.logout")}
        </button>
      )}
    </div>
  );
}
