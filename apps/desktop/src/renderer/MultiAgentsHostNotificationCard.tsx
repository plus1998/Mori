import { UserFacingErrorText } from "./UserFacingErrorText";
import { AlertCircle, CheckCircle2, ChevronDown, Play, UsersRound } from "lucide-react";
import { useId, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MultiAgentsHostNotificationDisplay } from "../shared/multi-agents-host-notification";
import { useActivityFeedLayoutChange } from "./activity-feed-layout-context";
import "./MultiAgentsHostNotificationCard.css";

type CardTone = "danger" | "success" | "neutral";

function resolveTone(notification: MultiAgentsHostNotificationDisplay): CardTone {
  if (notification.kind === "resumed") return "neutral";
  if (notification.tasks.some((task) => task.status === "failed" || task.status === "blocked")) {
    return "danger";
  }
  if (notification.tasks.every((task) => task.status === "succeeded")) {
    return "success";
  }
  return "neutral";
}

export function MultiAgentsHostNotificationCard({
  notification,
  prompt,
}: {
  notification: MultiAgentsHostNotificationDisplay;
  prompt: string;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const onLayoutChange = useActivityFeedLayoutChange();
  useLayoutEffect(() => {
    onLayoutChange?.({ immediate: !expanded });
  }, [expanded, onLayoutChange]);

  const tone = resolveTone(notification);
  const summaryBadges =
    notification.kind === "results"
      ? (() => {
          const succeeded = notification.tasks.filter((task) => task.status === "succeeded").length;
          const failed = notification.tasks.filter((task) => task.status === "failed").length;
          const blocked = notification.tasks.filter((task) => task.status === "blocked").length;
          const cancelled = notification.tasks.filter((task) => task.status === "cancelled").length;
          const badges: { key: string; label: string; tone: CardTone }[] = [];
          if (succeeded > 0) {
            badges.push({
              key: "succeeded",
              label: t("activity.multiAgentsNotification.countSucceeded", { count: succeeded }),
              tone: "success",
            });
          }
          if (failed > 0) {
            badges.push({
              key: "failed",
              label: t("activity.multiAgentsNotification.countFailed", { count: failed }),
              tone: "danger",
            });
          }
          if (blocked > 0) {
            badges.push({
              key: "blocked",
              label: t("activity.multiAgentsNotification.countBlocked", { count: blocked }),
              tone: "danger",
            });
          }
          if (cancelled > 0) {
            badges.push({
              key: "cancelled",
              label: t("activity.multiAgentsNotification.countCancelled", { count: cancelled }),
              tone: "neutral",
            });
          }
          return badges;
        })()
      : [];

  return (
    <section
      className="multi-agents-host-card"
      data-kind={notification.kind}
      data-tone={tone}
    >
      <button
        type="button"
        className="multi-agents-host-card-trigger"
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="multi-agents-host-card-icon" data-tone={tone}>
          {notification.kind === "resumed" ? (
            <Play size={15} aria-hidden />
          ) : tone === "danger" ? (
            <AlertCircle size={16} aria-hidden />
          ) : tone === "success" ? (
            <CheckCircle2 size={16} aria-hidden />
          ) : (
            <UsersRound size={16} aria-hidden />
          )}
        </span>
        <span className="multi-agents-host-card-heading">
          <span className="multi-agents-host-card-meta">
            <span>{t("activity.multiAgentsNotification.badge")}</span>
            {summaryBadges.map((badge) => (
              <span
                key={badge.key}
                className="multi-agents-host-card-count"
                data-tone={badge.tone}
              >
                {badge.label}
              </span>
            ))}
          </span>
          <span className="multi-agents-host-card-title">
            {t(
              notification.kind === "results"
                ? "activity.multiAgentsNotification.resultsTitle"
                : "activity.multiAgentsNotification.resumedTitle",
            )}
          </span>
          <span className="multi-agents-host-card-hint">
            {t(
              expanded
                ? "activity.multiAgentsNotification.hideRaw"
                : "activity.multiAgentsNotification.showRaw",
            )}
          </span>
        </span>
        <ChevronDown
          size={14}
          className={`multi-agents-host-card-chevron${expanded ? " is-expanded" : ""}`}
          aria-hidden
        />
      </button>

      {notification.kind === "results" ? (
        <ul className="multi-agents-host-card-tasks">
          {notification.tasks.map((task) => (
            <li
              key={`${task.id}:${task.threadId ?? ""}`}
              className="multi-agents-host-card-task"
              data-status={task.status}
            >
              <div className="multi-agents-host-card-task-head">
                <code className="multi-agents-host-card-task-id">{task.id}</code>
                <span className="multi-agents-host-card-task-status" data-status={task.status}>
                  <i aria-hidden />
                  {t(`multiAgents.status.${task.status}`)}
                </span>
              </div>
              {task.error ? (
                <p className="multi-agents-host-card-task-error"><UserFacingErrorText error={task.error} /></p>
              ) : task.result ? (
                <p className="multi-agents-host-card-task-result">{task.result}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {expanded ? (
        <div id={bodyId} className="multi-agents-host-card-details">
          <pre>{prompt}</pre>
        </div>
      ) : null}
    </section>
  );
}
