import { UserFacingErrorText } from "./UserFacingErrorText";
import { moriOperatorUiText } from "./mori-ui-copy";
import {
  cloneRecommendedAccountPolicy,
  DEFAULT_RECOMMENDED_ACCOUNT_POLICY,
} from "../shared/recommended-accounts";
import { RecommendedAccountsEditor } from "./RecommendedAccountsEditor";
import { useTranslation } from "react-i18next";
import { Bot } from "lucide-react";
import { useEffect, useState } from "react";
import { assistantAgents } from "../shared/assistant-subtask";
import type { MoriAssistantSettings } from "../shared/mori-assistant";
import { SettingsSelect } from "./components/SettingsControls";
import "./assistant-topic-activity.css";

function desktopApi() {
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

export function useAssistantAgentSettings(settings?: MoriAssistantSettings) {
  const [agyAccounts, setAgyAccounts] = useState<import("../shared/ipc").AntigravityAccountView[]>([]);
  const [agyModels, setAgyModels] = useState<import("../shared/acp-model-vendor").AcpModelOption[]>([]);
  const [agyError, setAgyError] = useState("");

  const [grokAccounts, setGrokAccounts] = useState<import("../shared/ipc").GrokApiKeyView[]>([]);
  const [grokModels, setGrokModels] = useState<import("../shared/ipc").GrokModelOption[]>([]);
  const [grokError, setGrokError] = useState("");
  const isRecommended = settings?.accountMode === "recommended";
  const needsGrok = !isRecommended && settings?.agent === "grok";
  useEffect(() => {
    if (!needsGrok) return;
    let live = true;
    setGrokError("");
    setGrokModels([]);
    void (async () => {
      const accounts = await desktopApi().listGrokApiKeys();
      if (!live) return;
      setGrokAccounts(accounts.filter((a) => a.enabled));
      if (!settings?.grokAccountId) return;
      if (
        !accounts.some(
          (a) => a.id === settings.grokAccountId && a.enabled && a.updatedAt === settings.grokVersion,
        )
      )
        throw new Error(moriOperatorUiText("Grok 账号已变更，请重新选择。"));
      const models = await desktopApi().listGrokModels(settings.grokAccountId);
      if (live) setGrokModels(models);
    })().catch((error) => {
      if (live) setGrokError(String(error));
    });
    return () => {
      live = false;
    };
  }, [needsGrok, settings?.grokAccountId, settings?.grokVersion]);
  const needsAgy = !isRecommended && settings?.agent === "antigravity";
  const needsSdk = !isRecommended && (settings?.agent === "pi" || settings?.agent === "claude");
  const needsModelSettings = !isRecommended && (needsSdk || settings?.agent === "codex");
  useEffect(() => {
    if (!needsAgy) return;
    let live = true;
    setAgyError("");
    setAgyModels([]);
    void (async () => {
      const accounts = await desktopApi().listAntigravityAccounts();
      if (!live) return;
      const connected = accounts.filter((a) => a.connected && a.loginGeneration);
      setAgyAccounts(connected);
      if (!connected.length) throw new Error(moriOperatorUiText("请先在账号设置中登录 Antigravity。"));
      if (!settings?.agyAccountId) return;
      if (
        !accounts.some(
          (a) =>
            a.id === settings.agyAccountId && a.connected && a.loginGeneration === settings.agyGeneration,
        )
      )
        throw new Error(moriOperatorUiText("账号已退出或重新登录，请重新选择。"));
      const catalog = await desktopApi().listAntigravityModels(settings.agyAccountId);
      if (!catalog.models.length) throw new Error(moriOperatorUiText("该 Antigravity 账号没有可用模型。"));
      if (live) setAgyModels(catalog.models);
    })().catch((error) => {
      if (live) setAgyError(String(error));
    });
    return () => {
      live = false;
    };
  }, [needsAgy, settings?.agyAccountId, settings?.agyGeneration]);

  return {
    isRecommended,
    needsAgy,
    agyAccounts,
    agyModels,
    agyError,
    needsGrok,
    grokAccounts,
    grokModels,
    grokError,
    needsSdk,
    needsModelSettings,
    invalid:
      (isRecommended && !settings?.recommendedAccounts?.providers.length) ||
      (needsGrok &&
        (!settings?.grokAccountId || !grokModels.some((m) => m.id === settings.grokModel))) ||
      (needsSdk && settings?.modelSource !== "custom") ||
      (needsAgy && (!settings?.agyAccountId || !agyModels.some((m) => m.id === settings.agyModel))),
  };
}

export function AssistantAgentSettings({
  settings,
  patch,
  options,
  conversationOwnsRoute = false,
}: {
  settings: MoriAssistantSettings;
  patch: <K extends keyof MoriAssistantSettings>(key: K, value: MoriAssistantSettings[K]) => void;
  options: ReturnType<typeof useAssistantAgentSettings>;
  conversationOwnsRoute?: boolean;
}) {
  const { t } = useTranslation();
  const {
    needsAgy,
    agyAccounts,
    agyModels,
    agyError,
    needsGrok,
    grokAccounts,
    grokModels,
    grokError,
    needsSdk,
  } = options;
  return (
    <div className="ma-config">
      <section className="ma-config-section" aria-label={t("moriUi.assistant.mainLabel")}>
        <div className="ma-config-heading">
          <Bot size={17} aria-hidden />
          <h3>{conversationOwnsRoute?moriOperatorUiText("推荐账号与自动轮换策略"):t("moriUi.assistant.main")}</h3>
          {!conversationOwnsRoute?<SettingsSelect
            aria-label={t("moriUi.assistant.mainAccountMode")}
            value={settings.accountMode}
            onChange={(event) => {
              const mode = event.target.value as MoriAssistantSettings["accountMode"];
              patch("accountMode", mode);
              if (mode === "recommended" && !settings.recommendedAccounts?.providers.length) {
                patch("recommendedAccounts", cloneRecommendedAccountPolicy(DEFAULT_RECOMMENDED_ACCOUNT_POLICY));
              }
            }}
          >
            <option value="recommended">{t("moriUi.assistant.accountModeRecommended")}</option>
            <option value="manual">{t("moriUi.assistant.accountModeManual")}</option>
          </SettingsSelect>:null}
          {settings.accountMode === "manual" && !conversationOwnsRoute && (
            <SettingsSelect
              aria-label={t("moriUi.assistant.mainAgent")}
              value={settings.agent}
              onChange={(event) => patch("agent", event.target.value as MoriAssistantSettings["agent"])}
            >
              {agentChoices()}
            </SettingsSelect>
          )}
        </div>
        {conversationOwnsRoute && <div className="ma-hint">{t("moriUi.assistant.chooseRouteInChat")}{moriOperatorUiText("推荐策略仅在对话中选择“推荐”时生效。")}</div>}
        {(conversationOwnsRoute || settings.accountMode === "recommended") && (
          <RecommendedAccountsEditor
            value={settings.recommendedAccounts ?? DEFAULT_RECOMMENDED_ACCOUNT_POLICY}
            onChange={(next) => patch("recommendedAccounts", next)}
          />
        )}
        {settings.accountMode === "manual" && !conversationOwnsRoute && (needsAgy || needsGrok) && (
          <div className="ma-fields">
            <div className="ma-hint">{t("moriUi.assistant.acpHint")}</div>
            {needsGrok && (
              <>
                <label>
                  {t("moriUi.assistant.grokAccount")}
                  <SettingsSelect
                    value={
                      grokAccounts.find(
                        (a) => a.id === settings.grokAccountId && a.updatedAt === settings.grokVersion,
                      )?.id ?? ""
                    }
                    onChange={(event) => {
                      const account = grokAccounts.find((a) => a.id === event.target.value);
                      patch("grokAccountId", account?.id ?? "");
                      patch("grokVersion", account?.updatedAt ?? "");
                      patch("grokModel", "");
                    }}
                  >
                    <option value="">{t("moriUi.assistant.availableAccount")}</option>
                    {grokAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                <label>
                  {t("moriUi.assistant.grokModel")}
                  <SettingsSelect
                    value={settings.grokModel}
                    onChange={(event) => patch("grokModel", event.target.value)}
                  >
                    <option value="">{t("moriUi.assistant.selectModel")}</option>
                    {grokModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                {grokError && <p role="alert"><UserFacingErrorText error={grokError} /></p>}
              </>
            )}
            {needsAgy && (
              <>
                <label>
                  {t("moriUi.assistant.agyAccount")}
                  <SettingsSelect
                    value={
                      agyAccounts.find(
                        (a) => a.id === settings.agyAccountId && a.loginGeneration === settings.agyGeneration,
                      )?.id ?? ""
                    }
                    onChange={(event) => {
                      const account = agyAccounts.find((a) => a.id === event.target.value);
                      patch("agyAccountId", account?.id ?? "");
                      patch("agyGeneration", account?.loginGeneration ?? "");
                      patch("agyModel", "");
                    }}
                  >
                    <option value="">{t("moriUi.assistant.signedInAccount")}</option>
                    {agyAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                <label>
                  {t("moriUi.assistant.agyModel")}
                  <SettingsSelect
                    value={settings.agyModel}
                    onChange={(event) => patch("agyModel", event.target.value)}
                  >
                    <option value="">{t("moriUi.assistant.selectModel")}</option>
                    {agyModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
                {agyError && <p role="alert"><UserFacingErrorText error={agyError} /></p>}
              </>
            )}
          </div>
        )}
        {needsSdk && !conversationOwnsRoute && (
          <div className="ma-hint" role={settings.modelSource !== "custom" ? "alert" : undefined}>
            {settings.modelSource !== "custom"
              ? moriOperatorUiText("请将下方模型来源改为自定义供应商。")
              : moriOperatorUiText("Pi 和 Claude Code 仅支持文字，使用下方的自定义供应商。")}
          </div>
        )}
      </section>
    </div>
  );
}

const agentNames = {
  codex: "Codex",
  pi: "Pi",
  claude: "Claude Code",
  grok: "Grok",
  antigravity: "Antigravity",
};
function agentChoices() {
  return assistantAgents.map((agent) => (
    <option key={agent} value={agent}>
      {agentNames[agent]}
    </option>
  ));
}
