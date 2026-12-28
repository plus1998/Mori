import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock3,
  CornerDownRight,
  GitMerge,
  GripVertical,
  Layers,
  ListTodo,
  LoaderCircle,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Split,
  Trash2,
  X,
} from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ThreadPendingFollowUp } from "../shared/ipc";
import type { ScheduleDefinition } from "../shared/scheduling";
import {
  formatMergedFollowUpSummary,
  parseMergedFollowUpEnvelope,
  sliceMergedFollowUpAttachments,
} from "../shared/thread-follow-up-merge";
import { BrowserToolbarMenu } from "./BrowserToolbarMenu";
import { FollowUpPromptPreview, FollowUpThumbnailStrip } from "./FollowUpPromptPreview";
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
  mergeBusy = false,
  splitBusyId,
  onMoveToTodo,
  onMerge,
  onSplit,
  onMergeSelectingChange,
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
  mergeBusy?: boolean;
  splitBusyId?: string | undefined;
  onMoveToTodo?: ((followUp: ThreadPendingFollowUp) => void) | undefined;
  onMerge?: ((input: { followUpIds: string[]; note?: string; escalate: boolean }) => Promise<boolean> | boolean | void) | undefined;
  onSplit?: ((followUp: ThreadPendingFollowUp, removeItemId?: string) => void) | undefined;
  onMergeSelectingChange?: ((selecting: boolean) => void) | undefined;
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
  const selectingRef = useRef(false);
  const onMergeSelectingChangeRef = useRef(onMergeSelectingChange);
  onMergeSelectingChangeRef.current = onMergeSelectingChange;

  const [draggedId, setDraggedId] = useState<string>();
  const [phase, setPhase] = useState<ExpandPhase>("collapsed");
  const [collapsedHeight, setCollapsedHeight] = useState<number>();
  const [animatedRowsHeight, setAnimatedRowsHeight] = useState<number>();
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mergeNote, setMergeNote] = useState("");
  const [expandedBundleIds, setExpandedBundleIds] = useState<Record<string, boolean>>({});

  const editingPaused = Boolean(editingFollowUpId);
  const showPauseHint = queuePaused || editingPaused;
  const hasFollowUps = followUps.length > 0;
  const canMerge = Boolean(onMerge) && followUps.length >= 2 && !editingPaused;
  const canExpand = followUps.length > EXPANDABLE_ROW_THRESHOLD;
  const isElevated = canExpand && phase !== "collapsed";
  const isExpanded = canExpand && (phase === "expanding" || phase === "expanded");
  const showHeader = hasFollowUps && (variant !== "floating" || showPauseHint || canExpand || selecting || canMerge);
  const queueThreadId = followUps[0]?.threadId;
  const pauseHint = editingPaused
    ? t("thread.followUpQueuePausedEditing")
    : queuePaused
      ? t("thread.followUpQueuePaused")
      : null;

  const setSelectingMode = useCallback((next: boolean) => {
    setSelecting(next);
    if (selectingRef.current !== next) {
      selectingRef.current = next;
      onMergeSelectingChangeRef.current?.(next);
    }
    if (!next) {
      setSelectedIds([]);
      setMergeNote("");
    }
  }, []);

  useEffect(() => {
    return () => {
      if (selectingRef.current) {
        selectingRef.current = false;
        onMergeSelectingChangeRef.current?.(false);
      }
    };
  }, []);

  // Keep selectedIds synced with live queue mutations (e.g. another client deleted/delivered an item).
  useEffect(() => {
    if (!selecting) return;
    if (followUps.length < 2 || editingPaused) {
      setSelectingMode(false);
      return;
    }
    const validIds = new Set(followUps.map((item) => item.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [editingPaused, followUps, selecting, setSelectingMode]);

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
    setExpandedBundleIds({});
    setSelectingMode(false);
  }, [queueThreadId, resetExpandedState, setSelectingMode]);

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
    if (!draggedId || draggedId === targetId || draggedId === editingFollowUpId || selecting) return;
    const next = followUps.map((followUp) => followUp.id);
    const from = next.indexOf(draggedId);
    const to = next.indexOf(targetId);
    if (from < 0 || to < 0) return;
    next.splice(to, 0, next.splice(from, 1)[0]!);
    onReorder(next);
  };

  const enterMergeSelecting = () => {
    if (!canMerge || mergeBusy) return;
    setSelectedIds(followUps.map((item) => item.id));
    setMergeNote("");
    setSelectingMode(true);
  };

  const toggleSelected = (id: string) => {
    if (mergeBusy) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedOrderedFollowUps = useMemo(
    () => followUps.filter((item) => selectedSet.has(item.id)),
    [followUps, selectedSet],
  );
  const selectedImageCount = useMemo(
    () => selectedOrderedFollowUps.reduce((sum, item) => sum + (item.attachments?.length ?? 0), 0),
    [selectedOrderedFollowUps],
  );

  const submitMerge = async (escalate: boolean) => {
    if (!onMerge || mergeBusy || selectedOrderedFollowUps.length < 2) return;
    const orderedIds = selectedOrderedFollowUps.map((item) => item.id);
    const note = mergeNote.trim();
    const ok = await onMerge({
      followUpIds: orderedIds,
      ...(note ? { note } : {}),
      escalate,
    });
    if (ok !== false) {
      selectingRef.current = false;
      setSelecting(false);
      setSelectedIds([]);
      setMergeNote("");
    }
  };

  const toggleBundleExpanded = (followUpId: string) => {
    setExpandedBundleIds((prev) => ({ ...prev, [followUpId]: !prev[followUpId] }));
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
        className={`follow-up-queue${variant === "floating" ? " is-floating" : ""}${isElevated ? " is-elevated" : ""}${isExpanded ? " is-expanded" : ""}${selecting ? " is-selecting" : ""}`}
        aria-label={t("app.queuedGuidance")}
        onKeyDown={(event) => {
          if (selecting && event.key === "Escape" && event.currentTarget.contains(event.target as Node)) {
            event.preventDefault();
            event.stopPropagation();
            if (!mergeBusy) setSelectingMode(false);
            return;
          }
          // A portaled image viewer handles Escape independently of the expanded queue.
          if (isExpanded && event.key === "Escape" && event.currentTarget.contains(event.target as Node)) {
            event.preventDefault();
            event.stopPropagation();
            collapseQueue();
          }
        }}
      >
        {showHeader ? (
          selecting ? (
            <div className="follow-up-queue-header follow-up-queue-header--selecting">
              <div className="follow-up-queue-pause-hint follow-up-queue-selecting-hint" role="status">
                <Layers size={12} aria-hidden />
                <span>
                  {selectedImageCount > 0
                    ? t("thread.followUpMergeSelectedWithImages", {
                        selected: selectedOrderedFollowUps.length,
                        total: followUps.length,
                        images: selectedImageCount,
                      })
                    : t("thread.followUpMergeSelected", {
                        selected: selectedOrderedFollowUps.length,
                        total: followUps.length,
                      })}
                </span>
              </div>
              <div className="follow-up-queue-header-actions">
                <button
                  type="button"
                  className="follow-up-queue-pause-toggle"
                  disabled={mergeBusy}
                  onClick={() => setSelectingMode(false)}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  className="follow-up-queue-merge-toggle"
                  disabled={mergeBusy || selectedOrderedFollowUps.length < 2}
                  onClick={() => void submitMerge(false)}
                >
                  {mergeBusy ? <LoaderCircle size={11} className="spinning" aria-hidden /> : <Layers size={11} aria-hidden />}
                  <span>{t("thread.followUpMergeQueue")}</span>
                </button>
                {allowEscalate ? (
                  <button
                    type="button"
                    className="follow-up-queue-merge-solid"
                    disabled={mergeBusy || selectedOrderedFollowUps.length < 2}
                    onClick={() => void submitMerge(true)}
                  >
                    {mergeBusy ? <LoaderCircle size={11} className="spinning" aria-hidden /> : <CornerDownRight size={11} aria-hidden />}
                    <span>{t("thread.guide")}</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className={`follow-up-queue-header${canExpand ? " has-expand-toggle" : ""}`}>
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
              <div className="follow-up-queue-header-actions">
                {canMerge ? (
                  <button
                    type="button"
                    className="follow-up-queue-merge-toggle"
                    disabled={mergeBusy}
                    onClick={enterMergeSelecting}
                    title={t("thread.followUpMerge")}
                    aria-label={t("thread.followUpMerge")}
                  >
                    <GitMerge size={11} aria-hidden />
                    <span>{t("thread.followUpMerge")}</span>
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
              </div>
            </div>
          )
        ) : null}

        <div
          ref={rowsRef}
          className={`follow-up-queue-rows${animatedRowsHeight !== undefined ? " is-animating" : ""}${selecting ? " is-selecting" : ""}`}
          style={rowsStyle}
          onTransitionEnd={(event) => {
            if (event.target !== event.currentTarget || event.propertyName !== "height") return;
            if (phase === "expanding") finishTransition("expanded");
            else if (phase === "collapsing") finishTransition("collapsed");
          }}
        >
          {followUps.map((followUp) => {
            const isEditing = editingFollowUpId === followUp.id;
            const actionBusy =
              cancelBusyId === followUp.id ||
              escalateBusyId === followUp.id ||
              moveToTodoBusyId === followUp.id ||
              splitBusyId === followUp.id ||
              mergeBusy ||
              isEditing;
            const isEscalating =
              escalateBusyId === followUp.id ||
              isThreadFollowUpGuidancePending(followUp, { queuePaused, threadActive });
            const canEscalate = canEscalateThreadFollowUp({
              priority: followUp.priority,
              coreSupportsEscalate: allowEscalate,
              queuePaused,
            });
            const isSelected = selectedSet.has(followUp.id);
            const mergedEnvelope = parseMergedFollowUpEnvelope(followUp.prompt);

            if (mergedEnvelope) {
              const bundleExpanded = Boolean(expandedBundleIds[followUp.id]);
              const imageSlices = sliceMergedFollowUpAttachments(mergedEnvelope.items, followUp.attachments);
              const totalImages = followUp.attachments?.length ?? 0;
              const summary = formatMergedFollowUpSummary(mergedEnvelope);

              return (
                <div
                  key={followUp.id}
                  data-conversation-message-id={followUp.conversationMessageId}
                  className={`follow-up-bundle${draggedId === followUp.id ? " is-dragging" : ""}${selecting ? (isSelected ? " is-selected" : " is-unselected") : ""}`}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    moveDraggedBefore(followUp.id);
                    setDraggedId(undefined);
                  }}
                >
                  <div className="follow-up-bundle-head">
                    <div
                      className="follow-up-card-main"
                      onClick={selecting ? () => toggleSelected(followUp.id) : undefined}
                    >
                      {selecting ? (
                        <button
                          type="button"
                          className={`follow-up-select-box${isSelected ? " is-checked" : ""}`}
                          role="checkbox"
                          aria-checked={isSelected}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleSelected(followUp.id);
                          }}
                        >
                          {isSelected ? <Check size={10} strokeWidth={3} aria-hidden /> : null}
                        </button>
                      ) : (
                        <span
                          className="follow-up-card-drag-handle"
                          draggable={!actionBusy}
                          role="button"
                          tabIndex={actionBusy ? -1 : 0}
                          aria-label={t("thread.reorderFollowUpAria")}
                          title={t("thread.reorderFollowUp")}
                          onDragStart={(event) => {
                            event.stopPropagation();
                            setDraggedId(followUp.id);
                            event.dataTransfer.effectAllowed = "move";
                          }}
                          onDragEnd={() => setDraggedId(undefined)}
                        >
                          <GripVertical size={14} aria-hidden />
                        </span>
                      )}
                      <button
                        type="button"
                        className="follow-up-bundle-expand-btn"
                        aria-expanded={bundleExpanded}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleBundleExpanded(followUp.id);
                        }}
                      >
                        {bundleExpanded ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
                      </button>
                      <button
                        type="button"
                        className="follow-up-bundle-badge"
                        onClick={(event) => {
                          if (selecting) return;
                          event.stopPropagation();
                          toggleBundleExpanded(followUp.id);
                        }}
                      >
                        <Layers size={11} aria-hidden />
                        <span>
                          {totalImages > 0
                            ? t("thread.followUpMergeBadgeWithImages", {
                                count: mergedEnvelope.items.length,
                                images: totalImages,
                              })
                            : t("thread.followUpMergeBadge", { count: mergedEnvelope.items.length })}
                        </span>
                      </button>
                      {summary ? (
                        <button
                          type="button"
                          className="follow-up-bundle-summary"
                          title={summary}
                          onClick={(event) => {
                            if (selecting) return;
                            event.stopPropagation();
                            toggleBundleExpanded(followUp.id);
                          }}
                        >
                          <UserPromptBodyContent text={summary} interactive={false} />
                        </button>
                      ) : null}
                    </div>
                    {!selecting ? (
                      <div className="follow-up-card-actions">
                        {onSplit ? (
                          <button
                            type="button"
                            className="follow-up-card-type follow-up-card-type-action"
                            disabled={actionBusy}
                            title={t("thread.followUpMergeSplitFull")}
                            onClick={() => onSplit(followUp)}
                          >
                            <Split size={11} aria-hidden />
                            {t("thread.followUpMergeSplit")}
                          </button>
                        ) : null}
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
                                if (!actionBusy) onEscalate(followUp);
                              }}
                              onKeyDown={(event) => {
                                if (actionBusy || (event.key !== "Enter" && event.key !== " ")) return;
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
                        <FollowUpActionsMenu
                          busy={actionBusy}
                          label={t("thread.followUpActions")}
                          items={[
                            ...(onSplit
                              ? [
                                  {
                                    id: "split",
                                    label: t("thread.followUpMergeSplitFull"),
                                    icon: <Split size={14} />,
                                    onSelect: () => onSplit(followUp),
                                  },
                                ]
                              : []),
                            ...(canEscalate
                              ? [
                                  {
                                    id: "guide",
                                    label: t("thread.guide"),
                                    icon: <CornerDownRight size={14} />,
                                    onSelect: () => onEscalate(followUp),
                                  },
                                ]
                              : []),
                            {
                              id: "delete",
                              label: t("common.delete"),
                              icon: <Trash2 size={14} />,
                              onSelect: () => onCancel(followUp),
                            },
                          ]}
                        />
                      </div>
                    ) : null}
                  </div>
                  {bundleExpanded ? (
                    <div className="follow-up-bundle-children">
                      {mergedEnvelope.items.map((child, idx) => (
                        <div key={child.id} className="follow-up-bundle-child">
                          <span className="follow-up-bundle-child-index">{idx + 1}</span>
                          <span className="follow-up-bundle-child-text" title={child.prompt}>
                            {child.prompt.trim() ? (
                              <UserPromptBodyContent text={child.prompt} interactive={false} />
                            ) : (
                              t("thread.followUpImages", { count: child.imageCount })
                            )}
                          </span>
                          <FollowUpThumbnailStrip
                            images={imageSlices[idx] ?? []}
                            threadId={followUp.threadId}
                            scopeId={`${followUp.id}:${child.id}`}
                          />
                          {onSplit && !selecting ? (
                            <button
                              type="button"
                              className="follow-up-card-action"
                              disabled={actionBusy}
                              title={t("thread.followUpMergeRemoveItem")}
                              aria-label={t("thread.followUpMergeRemoveItem")}
                              onClick={() => onSplit(followUp, child.id)}
                            >
                              <X size={12} aria-hidden />
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            }

            return (
              <div
                key={followUp.id}
                data-conversation-message-id={followUp.conversationMessageId}
                className={`follow-up-row${draggedId === followUp.id ? " is-dragging" : ""}${isEditing ? " is-editing" : ""}${selecting ? (isSelected ? " is-selected" : " is-unselected") : ""}`}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  moveDraggedBefore(followUp.id);
                  setDraggedId(undefined);
                }}
              >
                <div
                  className="follow-up-card-main"
                  onClick={selecting ? () => toggleSelected(followUp.id) : undefined}
                >
                  {selecting ? (
                    <button
                      type="button"
                      className={`follow-up-select-box${isSelected ? " is-checked" : ""}`}
                      role="checkbox"
                      aria-checked={isSelected}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleSelected(followUp.id);
                      }}
                    >
                      {isSelected ? <Check size={10} strokeWidth={3} aria-hidden /> : null}
                    </button>
                  ) : (
                    <span
                      className="follow-up-card-drag-handle"
                      draggable={!actionBusy && !isEditing}
                      role="button"
                      tabIndex={actionBusy || isEditing ? -1 : 0}
                      aria-label={t("thread.reorderFollowUpAria")}
                      title={t("thread.reorderFollowUp")}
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
                  )}
                  <FollowUpPromptPreview
                    followUp={followUp}
                    isEditing={isEditing}
                    editDisabled={selecting ? mergeBusy : actionBusy}
                    onEdit={selecting ? () => toggleSelected(followUp.id) : onEdit}
                  />
                </div>
                {!selecting ? (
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
                ) : null}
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

        {selecting ? (
          <div className="follow-up-merge-note-bar">
            <input
              type="text"
              className="follow-up-merge-note-input"
              placeholder={t("thread.followUpMergeNotePlaceholder")}
              value={mergeNote}
              disabled={mergeBusy}
              onChange={(event) => setMergeNote(event.target.value)}
            />
          </div>
        ) : null}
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
