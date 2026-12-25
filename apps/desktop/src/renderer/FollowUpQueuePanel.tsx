import { Activity, ChevronDown, ChevronUp, Clock3, CornerDownRight, GripVertical, ListTodo, LoaderCircle, MoreHorizontal, Pause, Pencil, Play, Trash2 } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ThreadPendingFollowUp } from "../shared/ipc";
import type { ScheduleDefinition } from "../shared/scheduling";
import { BrowserToolbarMenu } from "./BrowserToolbarMenu";
import { FollowUpPromptPreview } from "./FollowUpPromptPreview";
import { UserPromptBodyContent } from "./UserPromptBodyContent";
import { canEscalateThreadFollowUp, isThreadFollowUpGuidancePending } from "./thread-follow-up-ui";

const EXPANDABLE_ROW_THRESHOLD = 3;
const EXPAND_TRANSITION_MS = 220;

type ExpandPhase = "collapsed" | "expanding" | "expanded" | "collapsing";

function maxExpandedRowsHeight(variant: "default" | "floating"): number {
  const viewportHeight = typeof window === "undefined" ? 800 : window.innerHeight;
  if (variant === "floating") {
    return Math.max(160, Math.min(360, viewportHeight - 220));
  }
  return Math.max(180, Math.min(460, viewportHeight - 280));
}

export function FollowUpQueuePanel({
  variant = "default",
  followUps,
  scheduledMessages = [],
  editingFollowUpId,
  queuePaused,
  threadActive,
  pauseBusy,
  cancelBusyId,
  escalateBusyId,
  moveToTodoBusyId,
  onMoveToTodo,
  allowEscalate = true,
  onCancel,
  onEscalate,
  onEdit,
  onReorder,
  onTogglePause,
}: {
  variant?: "default" | "floating";
  followUps: ThreadPendingFollowUp[];
  scheduledMessages?: readonly ScheduleDefinition[];
  editingFollowUpId: string | undefined;
  queuePaused: boolean;
  threadActive: boolean;
  pauseBusy: boolean;
  cancelBusyId: string | undefined;
  escalateBusyId: string | undefined;
  moveToTodoBusyId?: string | undefined;
  onMoveToTodo?: ((followUp: ThreadPendingFollowUp) => void) | undefined;
  allowEscalate?: boolean;
  onCancel: (followUp: ThreadPendingFollowUp) => void;
  onEscalate: (followUp: ThreadPendingFollowUp) => void;
  onEdit: (followUp: ThreadPendingFollowUp) => void;
  onReorder: (followUpIds: string[]) => void;
  onTogglePause: (paused: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const slotRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const collapsedRowsHeightRef = useRef<number | undefined>(undefined);
  const transitionRafRef = useRef<[number?, number?]>([]);
  const transitionTimerRef = useRef<number | undefined>(undefined);
  const [draggedId, setDraggedId] = useState<string>();
  const [phase, setPhase] = useState<ExpandPhase>("collapsed");
  const [collapsedHeight, setCollapsedHeight] = useState<number>();
  const [animatedRowsHeight, setAnimatedRowsHeight] = useState<number>();
  const editingPaused = Boolean(editingFollowUpId);
  const showPauseHint = queuePaused || editingPaused;
  const hasFollowUps = followUps.length > 0;
  const canExpand = followUps.length > EXPANDABLE_ROW_THRESHOLD;
  const isElevated = canExpand && phase !== "collapsed";
  const isExpanded = canExpand && (phase === "expanding" || phase === "expanded");
  const showHeader = hasFollowUps && (variant !== "floating" || showPauseHint || canExpand);
  const queueThreadId = followUps[0]?.threadId;
  const pauseHint = editingPaused
    ? t("thread.followUpQueuePausedEditing")
    : queuePaused
      ? t("thread.followUpQueuePaused")
      : null;

  const clearPendingTransition = useCallback(() => {
    const [firstRaf, secondRaf] = transitionRafRef.current;
    if (firstRaf !== undefined) cancelAnimationFrame(firstRaf);
    if (secondRaf !== undefined) cancelAnimationFrame(secondRaf);
    transitionRafRef.current = [];
    if (transitionTimerRef.current !== undefined) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = undefined;
    }
  }, []);

  const resetExpandedState = useCallback(() => {
    clearPendingTransition();
    collapsedRowsHeightRef.current = undefined;
    setPhase("collapsed");
    setCollapsedHeight(undefined);
    setAnimatedRowsHeight(undefined);
  }, [clearPendingTransition]);

  useEffect(() => clearPendingTransition, [clearPendingTransition]);

  useEffect(() => {
    if (!canExpand && phase !== "collapsed") {
      resetExpandedState();
    }
  }, [canExpand, phase, resetExpandedState]);

  useEffect(() => {
    resetExpandedState();
  }, [queueThreadId, resetExpandedState]);

  const finishTransition = useCallback((targetPhase: "expanded" | "collapsed") => {
    clearPendingTransition();
    setAnimatedRowsHeight(undefined);
    if (targetPhase === "collapsed") {
      collapsedRowsHeightRef.current = undefined;
      setCollapsedHeight(undefined);
    }
    setPhase(targetPhase);
  }, [clearPendingTransition]);

  const startHeightTransition = useCallback((fromHeight: number, toHeight: number, targetPhase: "expanded" | "collapsed") => {
    clearPendingTransition();
    const prefersReducedMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion || Math.abs(toHeight - fromHeight) <= 1) {
      finishTransition(targetPhase);
      return;
    }
    setAnimatedRowsHeight(fromHeight);
    setPhase(targetPhase === "expanded" ? "expanding" : "collapsing");
    const firstRaf = requestAnimationFrame(() => {
      const secondRaf = requestAnimationFrame(() => {
        setAnimatedRowsHeight(toHeight);
        transitionTimerRef.current = window.setTimeout(() => {
          finishTransition(targetPhase);
        }, EXPAND_TRANSITION_MS + 60);
      });
      transitionRafRef.current[1] = secondRaf;
    });
    transitionRafRef.current[0] = firstRaf;
  }, [clearPendingTransition, finishTransition]);

  const collapseQueue = useCallback(() => {
    const rows = rowsRef.current;
    const targetHeight = collapsedRowsHeightRef.current;
    if (!rows || targetHeight === undefined) {
      resetExpandedState();
      return;
    }
    const currentHeight = Math.ceil(rows.getBoundingClientRect().height);
    startHeightTransition(currentHeight, targetHeight, "collapsed");
  }, [resetExpandedState, startHeightTransition]);

  const toggleExpanded = () => {
    if (isExpanded) {
      collapseQueue();
      return;
    }
    const slot = slotRef.current;
    const rows = rowsRef.current;
    if (!slot || !rows) {
      setPhase("expanded");
      return;
    }
    if (phase === "collapsed") {
      const measuredSlot = Math.ceil(slot.getBoundingClientRect().height);
      const measuredRows = Math.ceil(rows.getBoundingClientRect().height);
      if (measuredSlot > 0) setCollapsedHeight(measuredSlot);
      if (measuredRows > 0) collapsedRowsHeightRef.current = measuredRows;
    }
    const currentRowsHeight = Math.ceil(rows.getBoundingClientRect().height);
    const targetRowsHeight = Math.min(Math.ceil(rows.scrollHeight), maxExpandedRowsHeight(variant));
    startHeightTransition(currentRowsHeight, Math.max(currentRowsHeight, targetRowsHeight), "expanded");
  };

  const moveDraggedBefore = (targetId: string) => {
    if (!draggedId || draggedId === targetId || draggedId === editingFollowUpId) return;
    const next = followUps.map((followUp) => followUp.id);
    const from = next.indexOf(draggedId);
    const to = next.indexOf(targetId);
    if (from < 0 || to < 0) return;
    next.splice(to, 0, next.splice(from, 1)[0]!);
    onReorder(next);
  };
  const rowsStyle: CSSProperties | undefined =
    animatedRowsHeight !== undefined ? { height: `${animatedRowsHeight}px` } : undefined;
  return (
    <div
      ref={slotRef}
      className={`follow-up-queue-slot${variant === "floating" ? " is-floating" : ""}${isElevated ? " is-elevated" : ""}`}
      style={isElevated && collapsedHeight !== undefined ? { height: `${collapsedHeight}px` } : undefined}
    >
      <div
        className={`follow-up-queue${variant === "floating" ? " is-floating" : ""}${isElevated ? " is-elevated" : ""}${isExpanded ? " is-expanded" : ""}`}
        aria-label={t("app.queuedGuidance")}
        onKeyDown={(event) => {
          if (isExpanded && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            collapseQueue();
          }
        }}
      >
      {showHeader ? <div className={`follow-up-queue-header${canExpand ? " has-expand-toggle" : ""}`}>
        {showPauseHint && pauseHint ? (
          <div className="follow-up-queue-pause-hint" role="status" title={pauseHint}>
            {pauseHint}
          </div>
        ) : (
          <div className="follow-up-queue-pause-hint follow-up-queue-pause-hint-idle" aria-hidden>
            {t("thread.followUpQueueActive", { count: followUps.length })}
          </div>
        )}
        {canExpand ? (
          <button
            type="button"
            className={`follow-up-queue-expand-toggle${isExpanded ? " is-expanded" : ""}`}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? t("thread.followUpQueueCollapseAria") : t("thread.followUpQueueExpandAria")}
            title={isExpanded ? t("thread.followUpQueueCollapse") : t("thread.followUpQueueExpand")}
            onClick={toggleExpanded}
          >
            {isExpanded ? <ChevronDown size={12} aria-hidden /> : <ChevronUp size={12} aria-hidden />}
            <span>{isExpanded ? t("thread.followUpQueueCollapse") : t("thread.followUpQueueExpand")}</span>
          </button>
        ) : null}
        <button
          type="button"
          className="follow-up-queue-pause-toggle"
          disabled={pauseBusy}
          onClick={() => onTogglePause(!queuePaused)}
          title={queuePaused ? t("thread.followUpQueueResume") : t("thread.followUpQueuePause")}
          aria-label={queuePaused ? t("thread.followUpQueueResumeAria") : t("thread.followUpQueuePauseAria")}
        >
          {pauseBusy ? (
            <Activity size={12} aria-hidden />
          ) : queuePaused ? (
            <Play size={12} aria-hidden />
          ) : (
            <Pause size={12} aria-hidden />
          )}
          <span>{queuePaused ? t("thread.followUpQueueResume") : t("thread.followUpQueuePause")}</span>
        </button>
      </div> : null}
      <div
        ref={rowsRef}
        className={`follow-up-queue-rows${animatedRowsHeight !== undefined ? " is-animating" : ""}`}
        style={rowsStyle}
        onTransitionEnd={(event) => {
          if (event.target !== event.currentTarget || event.propertyName !== "height") return;
          if (phase === "expanding") finishTransition("expanded");
          else if (phase === "collapsing") finishTransition("collapsed");
        }}
      >
        {followUps.map((followUp) => {
          const isEditing = editingFollowUpId === followUp.id;
          const actionBusy = cancelBusyId === followUp.id || escalateBusyId === followUp.id || moveToTodoBusyId === followUp.id || isEditing;
          const isEscalating = escalateBusyId === followUp.id ||
            isThreadFollowUpGuidancePending(followUp, { queuePaused, threadActive });
          // Paused queues also let an already-escalated row be clicked: it is stuck
          // there, so the click means "send this one now".
          const canEscalate = canEscalateThreadFollowUp({
            priority: followUp.priority,
            coreSupportsEscalate: allowEscalate,
            queuePaused,
          });

          return (
            <div
              key={followUp.id}
              data-conversation-message-id={followUp.conversationMessageId}
              className={`follow-up-row${draggedId === followUp.id ? " is-dragging" : ""}${isEditing ? " is-editing" : ""}`}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                moveDraggedBefore(followUp.id);
                setDraggedId(undefined);
              }}
            >
              <div
                className="follow-up-card-main follow-up-card-main-editable"
                role="button"
                tabIndex={actionBusy ? -1 : 0}
                aria-label={isEditing ? t("thread.followUpEditing") : t("thread.editFollowUpAria")}
                title={isEditing ? t("thread.followUpEditing") : t("thread.editFollowUp")}
                onClick={() => {
                  if (!actionBusy) {
                    onEdit(followUp);
                  }
                }}
                onKeyDown={(event) => {
                  if (actionBusy || (event.key !== "Enter" && event.key !== " ")) {
                    return;
                  }
                  event.preventDefault();
                  onEdit(followUp);
                }}
              >
                <span
                  className="follow-up-card-drag-handle"
                  draggable={!actionBusy && !isEditing}
                  role="button"
                  tabIndex={actionBusy || isEditing ? -1 : 0}
                  aria-label={t("thread.reorderFollowUpAria")}
                  title={t("thread.reorderFollowUp")}
                  onClick={(event) => event.stopPropagation()}
                  onDragStart={(event) => {
                    if (isEditing) {
                      event.preventDefault();
                      return;
                    }
                    event.stopPropagation();
                    setDraggedId(followUp.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => setDraggedId(undefined)}
                >
                  {variant === "floating" ? <CornerDownRight size={14} aria-hidden /> : <GripVertical size={14} aria-hidden />}
                </span>
                <FollowUpPromptPreview followUp={followUp} />
              </div>
              <div className="follow-up-card-actions">
                {isEditing ? (
                  <span className="follow-up-card-editing-badge">{t("thread.followUpEditing")}</span>
                ) : (
                  <>
                    {allowEscalate ? (
                      isEscalating ? (
                        <span className="follow-up-card-type" role="status" aria-live="polite" aria-busy="true">
                          <LoaderCircle size={11} className="spinning" aria-hidden />
                          {t("thread.followUpSending")}
                        </span>
                      ) : canEscalate ? (
                        <span
                          className="follow-up-card-type follow-up-card-type-action"
                          role="button"
                          tabIndex={actionBusy ? -1 : 0}
                          aria-disabled={actionBusy}
                          aria-label={t("thread.followUpNowAria")}
                          title={t("thread.followUpNow")}
                          onClick={() => {
                            if (!actionBusy) {
                              onEscalate(followUp);
                            }
                          }}
                          onKeyDown={(event) => {
                            if (actionBusy || (event.key !== "Enter" && event.key !== " ")) {
                              return;
                            }
                            event.preventDefault();
                            onEscalate(followUp);
                          }}
                        >
                          <CornerDownRight size={11} aria-hidden />
                          {t("thread.guide")}
                        </span>
                      ) : (
                        <span className="follow-up-card-type">
                          <CornerDownRight size={11} aria-hidden />
                          {t("thread.guide")}
                        </span>
                      )
                    ) : null}
                    {variant === "floating" ? (
                      <button type="button" className="follow-up-card-action" disabled={actionBusy}
                        aria-label={t("thread.deleteFollowUpAria")} title={t("common.delete")}
                        onClick={() => onCancel(followUp)}>
                        <Trash2 size={14} aria-hidden />
                      </button>
                    ) : null}
                    <FollowUpActionsMenu
                      busy={actionBusy}
                      label={t("thread.followUpActions")}
                      items={[
                        {
                          id: "edit", label: t("thread.editFollowUp"),
                          icon: <Pencil size={14} />, onSelect: () => onEdit(followUp),
                        },
                        ...(canEscalate ? [{
                          id: "guide", label: t("thread.guide"),
                          icon: <CornerDownRight size={14} />, onSelect: () => onEscalate(followUp),
                        }] : []),
                        ...(onMoveToTodo ? [{
                          id: "todo", label: t("thread.followUpToTodo"),
                          icon: <ListTodo size={14} />, onSelect: () => onMoveToTodo(followUp),
                        }] : []),
                        ...(variant === "floating" ? [{
                          id: "pause", label: queuePaused ? t("thread.followUpQueueResume") : t("thread.followUpQueuePause"),
                          icon: queuePaused ? <Play size={14} /> : <Pause size={14} />,
                          disabled: pauseBusy,
                          onSelect: () => onTogglePause(!queuePaused),
                        }] : []),
                        ...(variant !== "floating" ? [{
                          id: "delete", label: t("common.delete"),
                          icon: <Trash2 size={14} />, onSelect: () => onCancel(followUp),
                        }] : []),
                      ]}
                    />
                  </>
                )}
              </div>
            </div>
          );
        })}
        {scheduledMessages.map((message) => {
          const executionAt = message.nextRunAt ?? (message.trigger.type === "at" ? message.trigger.at : undefined);
          const executionTitle = executionAt
            ? new Date(executionAt).toLocaleString(i18n.language)
            : t("scheduling.paused");
          return (
            <div
              key={`scheduled:${message.id}`}
              className="follow-up-row follow-up-row--scheduled"
              title={executionTitle}
            >
              <div className="follow-up-card-main">
                <Clock3 className="follow-up-card-leading-icon" size={14} aria-hidden />
                <span className="follow-up-card-text">
                  <UserPromptBodyContent text={message.name || message.prompt} interactive={false} />
                </span>
                <time className="follow-up-scheduled-time" dateTime={executionAt}>{executionTitle}</time>
              </div>
            </div>
          );
        })}
      </div>
      </div>
    </div>
  );
}

function FollowUpActionsMenu({
  busy,
  label,
  items,
}: {
  busy: boolean;
  label: string;
  items: Parameters<typeof BrowserToolbarMenu>[0]["items"];
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement>();
  return (
    <>
      <button
        type="button"
        className="follow-up-card-action"
        disabled={busy}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={Boolean(trigger) && !busy}
        onClick={(event) => setTrigger(trigger ? undefined : event.currentTarget)}
      >
        {busy ? <Activity size={12} aria-hidden /> : <MoreHorizontal size={14} aria-hidden />}
      </button>
      {trigger && !busy ? (
        <BrowserToolbarMenu
          trigger={trigger}
          label={label}
          items={items}
          focusOnOpen
          onClose={() => setTrigger(undefined)}
        />
      ) : null}
    </>
  );
}
