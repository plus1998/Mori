import { UserFacingErrorText } from "./UserFacingErrorText";
import { useTranslation } from "react-i18next";
import { QRCodeSVG } from "qrcode.react";
import { MessageCircle } from "lucide-react";
import type { MoriAssistantSnapshot } from "../shared/mori-assistant";
import { moriOperatorUiText } from "./mori-ui-copy";
import { SettingsButton } from "./components/SettingsControls";
import { SettingsGroup,SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";

export function MoriWechatConnectionSettings({snapshot,enabled,dirty,disabled,bindDisabled,onEnabledChange,onBind,onDisconnect}:{snapshot:MoriAssistantSnapshot;enabled:boolean;dirty:boolean;disabled?:boolean;bindDisabled?:boolean;onEnabledChange:(value:boolean)=>void;onBind:()=>void;onDisconnect:()=>void}){
  const {t}=useTranslation();return (
<section className="mori-settings-section mori-wechat">
                  <SettingsGroup>
                    <SettingsRow
                      label={<>{t("moriUi.moriAssistant.wechatInvoke")}</>}
                      description={<>{t("moriUi.moriAssistant.wechatHint")}</>}
                      control={(controlProps) => (
                        <Switch
                          {...controlProps} disabled={disabled}
                          checked={enabled}
                          onCheckedChange={onEnabledChange}
                          aria-label={t("moriUi.moriAssistant.wechatInvoke")}
                        />
                      )}
                    />
                  </SettingsGroup>
                  <div className="mori-wechat-connection">
                    <span
                      className={`mori-status-pill ${snapshot.wechat.status === "connected" ? "is-ready" : ""}`}
                    >
                      {
                        moriOperatorUiText({
                          connected: "微信已连接",
                          waiting: "等待扫码",
                          disconnected: "尚未连接",
                          error: "连接异常",
                        }[snapshot.wechat.status])
                      }
                    </span>
                    {snapshot.wechat.qrContent ? (
                      <div className="mori-qr">
                        <QRCodeSVG value={snapshot.wechat.qrContent} size={172} />
                      </div>
                    ) : (
                      <MessageCircle size={32} className="mori-muted" />
                    )}
                    <strong>
                      {snapshot.wechat.status === "connected"
                        ? moriOperatorUiText("可以从微信发消息了")
                        : snapshot.wechat.status === "waiting"
                          ? moriOperatorUiText("用微信扫一扫，确认连接")
                          : moriOperatorUiText("把 Mori 带到微信")}
                    </strong>
                    <p>
                      {snapshot.wechat.status === "connected"
                        ? moriOperatorUiText("保持桌面端运行、电脑唤醒并联网。")
                        : moriOperatorUiText("启用后生成二维码，使用微信扫码连接。")}
                    </p>
                    <div className="mori-settings-actions">
                      <SettingsButton
                        variant="primary"
                        type="button"
                        disabled={disabled || bindDisabled || !snapshot.settings.enabled || !enabled}
                        onClick={onBind}
                      >
                        {snapshot.wechat.status === "connected"
                          ? moriOperatorUiText("重新连接")
                          : snapshot.wechat.status === "waiting"
                            ? moriOperatorUiText("刷新二维码")
                            : dirty
                              ? moriOperatorUiText("保存并生成二维码")
                              : moriOperatorUiText("生成登录二维码")}
                      </SettingsButton>
                      {snapshot.wechat.status !== "disconnected" ? (
                        <SettingsButton
                          variant="secondary"
                          type="button" disabled={disabled}
                          onClick={onDisconnect}
                        >
                          {t("moriUi.moriAssistant.disconnect")}
                        </SettingsButton>
                      ) : null}
                    </div>
                    {!snapshot.settings.enabled || !enabled ? (
                      <small>{t("moriUi.moriAssistant.qrPrerequisite")}</small>
                    ) : null}
                  </div>
                  {snapshot.wechat.error ? (
                    <p role="alert" className="mori-error">
                      <UserFacingErrorText error={snapshot.wechat.error} />
                    </p>
                  ) : null}
                  {snapshot.wechat.feedbackError ? (
                    <p role="status" className="mori-muted">
                      <UserFacingErrorText error={snapshot.wechat.feedbackError} />
                    </p>
                  ) : null}
                  <p className="mori-muted">{t("moriUi.moriAssistant.typingHint")}</p>
                  <p className="mori-muted">{t("moriUi.moriAssistant.wechatFormats")}</p>
                </section>
  );
}
