import { UserFacingErrorText } from "./UserFacingErrorText";
import { Switch } from "./components/Switch";
import { ArrowLeftRight, AudioLines, Bell, MessageCircle, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

export interface ThreadSessionMessageMuteControl {
  muted: boolean;
  busy?: boolean;
  onChange(muted: boolean): Promise<void>;
}

type ThreadNotificationTab = "wechat" | "wakeups" | "read";

export function ThreadNotificationPanel({
  wechatFollowEnabled,
  onWechatFollowChange,
  sessionMessageMute,
  readAloudContent,
  readAloudHasError,
  onClose,
}: {
  wechatFollowEnabled: boolean;
  onWechatFollowChange(enabled: boolean): Promise<void>;
  sessionMessageMute?: ThreadSessionMessageMuteControl | undefined;
  readAloudContent: ReactNode;
  readAloudHasError: boolean;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const tabs: ThreadNotificationTab[] = sessionMessageMute
    ? ["wechat", "wakeups", "read"]
    : ["wechat", "read"];
  const [tab, setTab] = useState<ThreadNotificationTab>(readAloudHasError ? "read" : "wechat");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [wakeupsBusy, setWakeupsBusy] = useState(false);
  const [wakeupsError, setWakeupsError] = useState<string>();
  const activeTab: ThreadNotificationTab =
    tab === "wakeups" && !sessionMessageMute ? "wechat" : tab;
  useEffect(() => {
    if (readAloudHasError) setTab("read");
  }, [readAloudHasError]);
  return (
    <>
      <header className="read-aloud-popover-heading">
        <span>
          <Bell size={17} aria-hidden />
          <strong>{t("settings.notifications")}</strong>
        </span>
        <button
          type="button"
          className="read-aloud-icon-button"
          aria-label={t("thread.closeNotifications")}
          onClick={onClose}
        >
          <X size={15} aria-hidden />
        </button>
      </header>
      <div className="thread-notification-tabs" role="tablist" aria-label={t("settings.notifications")}>
        {tabs.map((value, index) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={`${id}-${value}-tab`}
            aria-selected={activeTab === value}
            aria-controls={`${id}-${value}-panel`}
            tabIndex={activeTab === value ? 0 : -1}
            onClick={() => setTab(value)}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const nextIndex =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : event.key === "ArrowLeft"
                      ? (index - 1 + tabs.length) % tabs.length
                      : (index + 1) % tabs.length;
              const next = tabs[nextIndex]!;
              setTab(next);
              document.getElementById(`${id}-${next}-tab`)?.focus();
            }}
          >
            {value === "wechat" ? (
              <MessageCircle size={15} aria-hidden />
            ) : value === "wakeups" ? (
              <ArrowLeftRight size={15} aria-hidden />
            ) : (
              <AudioLines size={15} aria-hidden />
            )}
            {t(
              value === "wechat"
                ? "thread.wechatNotifications"
                : value === "wakeups"
                  ? "sessionMessaging.control.tabLabel"
                  : "readAloud.title",
            )}
            {value === "wechat" && wechatFollowEnabled ? (
              <i className="thread-notification-tab-dot" aria-hidden />
            ) : null}
            {value === "wakeups" && sessionMessageMute?.muted ? (
              <i className="thread-notification-tab-dot is-warning" aria-hidden />
            ) : null}
          </button>
        ))}
      </div>
      <div
        className="read-aloud-popover-body"
        role="tabpanel"
        id={`${id}-wechat-panel`}
        aria-labelledby={`${id}-wechat-tab`}
        hidden={activeTab !== "wechat"}
        tabIndex={0}
      >
        <div className="thread-notification-wechat-row">
          <div>
            <strong>{t("thread.wechatCompletion")}</strong>
            <small>{t("thread.wechatFollowHint")}</small>
          </div>
          <Switch
            checked={wechatFollowEnabled}
            disabled={busy}
            aria-label={t("thread.wechatCompletion")}
            onCheckedChange={async (checked) => {
              const enabled = checked;
              setBusy(true);
              setError(undefined);
              try {
                await onWechatFollowChange(enabled);
              } catch (reason) {
                setError(reason instanceof Error ? reason.message : String(reason));
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
        <p className="read-aloud-help thread-notification-scope">{t("thread.wechatScopeHint")}</p>
        {error ? (
          <div className="read-aloud-error" role="alert">
            <p><UserFacingErrorText error={error} /></p>
          </div>
        ) : null}
      </div>
      {sessionMessageMute ? (
        <div
          className="read-aloud-popover-body"
          role="tabpanel"
          id={`${id}-wakeups-panel`}
          aria-labelledby={`${id}-wakeups-tab`}
          hidden={activeTab !== "wakeups"}
          tabIndex={0}
        >
          <div className="thread-notification-wechat-row">
            <div>
              <strong>{t("sessionMessaging.control.muteLabel")}</strong>
              <small>{t("sessionMessaging.control.panelHint")}</small>
            </div>
            <Switch
              checked={sessionMessageMute.muted}
              disabled={Boolean(sessionMessageMute.busy) || wakeupsBusy}
              aria-label={t("sessionMessaging.control.muteLabel")}
              onCheckedChange={async (checked) => {
                setWakeupsBusy(true);
                setWakeupsError(undefined);
                try {
                  await sessionMessageMute.onChange(checked);
                } catch (reason) {
                  setWakeupsError(
                    reason instanceof Error
                      ? reason.message
                      : t("sessionMessaging.control.saveFailed"),
                  );
                } finally {
                  setWakeupsBusy(false);
                }
              }}
            />
          </div>
          <p className="read-aloud-help thread-notification-scope">
            {t("sessionMessaging.control.panelScopeHint")}
          </p>
          {wakeupsError ? (
            <div className="read-aloud-error" role="alert">
              <p><UserFacingErrorText error={wakeupsError} /></p>
            </div>
          ) : null}
        </div>
      ) : null}
      <div
        className="read-aloud-popover-body"
        role="tabpanel"
        id={`${id}-read-panel`}
        aria-labelledby={`${id}-read-tab`}
        hidden={activeTab !== "read"}
        tabIndex={0}
      >
        {readAloudContent}
      </div>
    </>
  );
}
