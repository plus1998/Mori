import { UserFacingErrorText } from "./UserFacingErrorText";
import { VideoGenerationToolPanel } from "./VideoGenerationToolPanel";
import { readSubagentModelBadge } from "./subagent-observed-model";
import { ImageGenerationArtifactDetail } from "./ImageGenerationArtifactDetail";
import { ImageGenerationToolPanel, SpeechGenerationToolPanel } from "./GenerationToolPanel";
import { parseTtsTaskTabId, ttsTaskTabId, type TtsArtifact } from "../shared/tts";
import { TtsArtifactPlayer } from "./TtsArtifactPlayer";
import { shortenModelId } from "@eco/runtime/usage";
import {
  AudioLines, Video,
  Palette,
  Play,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  KeyRound,
  ListChecks,
  LoaderCircle,
  Plus,
  Server,
  Square,
  SquareTerminal,
  Terminal,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  browserTaskTabId,
  isBrowserPlaceholderUrl,
  isBrowserTaskTabId,
  parseBrowserTaskTabId,
} from "../shared/browser";
import type { CenterServerSyncDomain, CenterServerSyncDomainResult } from "../shared/center-server";
import { imageGenerationTaskTabId, parseImageGenerationTaskTabId } from "../shared/image-generation";
import { imageDisplayTaskTabId, parseImageDisplayTaskTabId } from "../shared/image-display";
import type {
  BackgroundTerminalTask,
  ImageDisplayArtifact,
  ImageGenerationArtifact,
  ThreadPendingPlan,
  ThreadRunProjectionSnapshot,
  ThreadStatus,
  WorkspaceDiffResult,
} from "../shared/ipc";
import type { SshBookmarkView } from "../shared/ssh-bookmarks";
import { ProjectionSubagentDetailFeed, conversationV2SubagentPageTimeline } from "./ActivityLogView";
import type {
  ConversationSubagentOversizedEntry, ConversationSubagentPage, ConversationSubagentTextChunk,
} from "../shared/conversation-feed-window";
import { resolveSubagentRunDisplayTitle } from "./activity-log";
import { BrowserTaskWorkspace } from "./BrowserTaskWorkspace";
import type { BrowserSplitLayout } from "./browser-split-layout";
import { TaskPanelTabOrder } from "./TaskPanelTabOrder";
import { TaskPanelNewTab } from "./TaskPanelNewTab";
import { useBrowserTaskInstances } from "./browser-state-store";
import { copyTextToClipboard } from "./clipboard";
import { i18n } from "./i18n";
import { ImageLightbox } from "./image-lightbox";
import { MediaArtifactPreview } from "./MediaArtifactPreview";
import { ImageDisplayDeleteButton } from "./ImageDisplayDeleteButton";
import {
  createImageObjectUrlFromBase64,
  revokeImageObjectUrl,
} from "./image-object-url";
import { MarkdownContent } from "./MarkdownContent";
import { type RuntimeAgentDisplayNames, resolveRuntimeAgentName } from "./runtime-agent-display";
import { type RuntimeAgentThemes, resolveSubagentRowThemeStyle } from "./runtime-agent-theme";
import { SshBookmarksPanel } from "./SshBookmarksPanel";
import { StartupScriptsPanel } from "./StartupScriptsPanel";
import type { ThreadRunProjectionSubagentCard } from "./conversation-v2-projection-view";
import type { WorkspaceDiffSelection } from "./workspace-diff-paths";
import { useEcoWorkspaceFileDiffLoader, WorkspaceDiffPanel } from "./WorkspaceDiffDrawer";
import { WorkspaceFileBrowser } from "./WorkspaceFileBrowser";
import { WorkspaceFileViewer } from "./WorkspaceFileViewer";
import { basename } from "./workspace-file-browser-logic";
import type { WorkspaceFileReference } from "./workspace-file-reference";
import {
  TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID,
  TASK_PANEL_BROWSER_TAB_ID,
  TASK_PANEL_FILES_TAB_ID,
  TASK_PANEL_FILE_VIEWER_TAB_ID,
  TASK_PANEL_HOME_TAB_ID,
  TASK_PANEL_IMAGE_GENERATION_TAB_ID,
  TASK_PANEL_SPEECH_GENERATION_TAB_ID,
  TASK_PANEL_VIDEO_GENERATION_TAB_ID,
  TASK_PANEL_PLAN_TAB_ID,
  TASK_PANEL_REVIEW_TAB_ID,
  TASK_PANEL_SSH_BOOKMARKS_TAB_ID,
  TASK_PANEL_STARTUP_SCRIPTS_TAB_ID,
  type TaskPanelActiveTab,
  type TaskPanelHomeTool,
  isNewTaskPanelTabId,
  parseTerminalTaskTabId,
  terminalTaskTabId,
} from "./task-panel-tabs";
import type { TerminalTabRecord } from "./terminal-panel-storage";
import "./subagent-task-drawer-home.css";

export {
  TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID,
  TASK_PANEL_BROWSER_TAB_ID,
  TASK_PANEL_FILES_TAB_ID,
  TASK_PANEL_FILE_VIEWER_TAB_ID,
  TASK_PANEL_HOME_TAB_ID,
  TASK_PANEL_PLAN_TAB_ID,
  TASK_PANEL_REVIEW_TAB_ID,
  TASK_PANEL_SSH_BOOKMARKS_TAB_ID,
  type TaskPanelActiveTab,
} from "./task-panel-tabs";

export type TaskPanelBrowserInstance = {
  id: string;
  title: string;
  url: string;
  faviconUrl?: string;
  isLoading?: boolean;
};

function TaskBrowserTabIcon({ faviconUrl, label }: { faviconUrl?: string; label: string }) {
  const [failed, setFailed] = useState(false);
  if (!faviconUrl || failed) {
    return <Globe size={15} aria-hidden />;
  }
  return (
    <img
      className="subagent-task-panel-tab-favicon"
      src={faviconUrl}
      alt=""
      title={label}
      draggable={false}
      onError={() => setFailed(true)}
      aria-hidden
    />
  );
}

type ProjectionRequestSpan = ThreadRunProjectionSnapshot["requestSpans"][number];

const emptyRequestSpansById = new Map<string, ProjectionRequestSpan>();

type StableSubagentCardSnapshot = {
  active: boolean;
  card: ThreadRunProjectionSubagentCard;
  signature: string;
};

type StableSubagentRequestSpansSnapshot = {
  active: boolean;
  signature: string;
  spansById: Map<string, ProjectionRequestSpan>;
};

function isThreadActive(status?: ThreadStatus | string): boolean {
  return status === "running" || status === "queued" || status === "awaiting_plan";
}

function isSubagentActive(card: ThreadRunProjectionSubagentCard): boolean {
  return card.agent.status === "active" || card.agent.status === "launching" || card.running;
}

function subagentRoleLabel(role: string, displayNames?: RuntimeAgentDisplayNames): string {
  return resolveRuntimeAgentName(role, displayNames) ?? resolveSubagentRunDisplayTitle(role);
}

function subagentTimelineItemSignature(
  item: ThreadRunProjectionSubagentCard["agent"]["timeline"][number],
): string {
  return (
    JSON.stringify([
      item.id,
      item.sequence,
      item.eventType,
      item.scope,
      item.role ?? "",
      item.agentId ?? "",
      item.requestId ?? "",
      item.streamKey ?? "",
      item.at,
      item.text,
      item.metadata ?? null,
    ]) ?? ""
  );
}

function subagentCardSignature(card: ThreadRunProjectionSubagentCard): string {
  const timeline = card.agent.timeline;
  const usage = card.agent.usage;
  return [
    card.agent.agentId,
    card.agent.agentInstanceId ?? "",
    card.agent.status,
    card.agent.endedAt ?? "",
    card.missionText,
    card.promptImages?.map((image) => `${image.id}:${image.mediaType}:${image.data}`).join("|") ?? "",
    card.agent.mission ?? "",
    card.agent.delegationPrompt ?? "",
    card.agent.delegationSummary ?? "",
    JSON.stringify(card.agent.codexNativeLaunch) ?? "",
    card.statusText ?? "",
    card.agent.latestActivity ?? "",
    timeline.map(subagentTimelineItemSignature).join("|"),
    usage
      ? [
          usage.inputTokens,
          usage.outputTokens,
          usage.cacheReadTokens,
          usage.cacheCreationTokens,
          usage.ecoCostUsd,
          usage.modelId ?? "",
          usage.observedModelId ?? "",
        ].join("/")
      : "",
    card.agent.context?.occupancyPct ?? "",
  ].join(":");
}

function requestSpanSignature(span: ProjectionRequestSpan): string {
  return [
    span.requestId,
    span.ownerAgentId ?? "",
    span.status,
    span.startedAt,
    span.firstTokenAt ?? "",
    span.endedAt ?? "",
    span.error ?? "",
  ].join(":");
}

function subagentRequestSpanKeys(card: ThreadRunProjectionSubagentCard): string[] {
  const keys = new Set<string>();
  for (const item of card.agent.timeline) {
    const key = item.requestId?.trim();
    if (key) {
      keys.add(key);
    }
  }
  return [...keys];
}

function useStableSubagentCard(
  card: ThreadRunProjectionSubagentCard | undefined,
): ThreadRunProjectionSubagentCard | undefined {
  const snapshotsRef = useRef(new Map<string, StableSubagentCardSnapshot>());

  if (!card) {
    return undefined;
  }
  const active = isSubagentActive(card);
  const snapshot = snapshotsRef.current.get(card.key);
  if (!active && snapshot && !snapshot.active) {
    return snapshot.card;
  }

  const signature = subagentCardSignature(card);
  if (active) {
    if (!snapshot?.active || snapshot.signature !== signature) {
      snapshotsRef.current.set(card.key, { active, card, signature });
      return card;
    }
    return snapshot.card;
  }

  if (!snapshot || snapshot.active) {
    snapshotsRef.current.set(card.key, { active, card, signature });
    return card;
  }
  return snapshot.card;
}

function useStableSubagentRequestSpansById(
  card: ThreadRunProjectionSubagentCard | undefined,
  requestSpans: readonly ProjectionRequestSpan[],
): Map<string, ProjectionRequestSpan> {
  const snapshotsRef = useRef(new Map<string, StableSubagentRequestSpansSnapshot>());

  if (!card) {
    return emptyRequestSpansById;
  }

  const active = isSubagentActive(card);
  const snapshot = snapshotsRef.current.get(card.key);
  if (!active && snapshot && !snapshot.active) {
    return snapshot.spansById;
  }

  const requestSpanKeys = subagentRequestSpanKeys(card);
  const spanById = new Map(requestSpans.map((span) => [span.requestId, span]));
  const spans = requestSpanKeys
    .map((key) => spanById.get(key))
    .filter((span): span is ProjectionRequestSpan => Boolean(span));
  const signature = spans.map(requestSpanSignature).join("|");
  if (active) {
    if (!snapshot?.active || snapshot.signature !== signature) {
      const spansById = new Map(spans.map((span) => [span.requestId, span]));
      snapshotsRef.current.set(card.key, { active, signature, spansById });
      return spansById;
    }
    return snapshot.spansById;
  }

  if (!snapshot || snapshot.active) {
    const spansById = new Map(spans.map((span) => [span.requestId, span]));
    snapshotsRef.current.set(card.key, { active, signature, spansById });
    return spansById;
  }
  return snapshot.spansById;
}

export function ObservedAcpSubagentCancellation({
  live, threadId, agentId,
}: { live: boolean; threadId: string | undefined; agentId: string }) {
  if (!live || !threadId) return null;
  return <CancelObservedAcpSubagent
    key={JSON.stringify([threadId, agentId])}
    threadId={threadId} agentId={agentId}
  />;
}

function CancelObservedAcpSubagent({ threadId, agentId }: { threadId: string; agentId: string }) {
  const { t } = useTranslation();
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  useEffect(() => {
    if (state !== "idle") return;
    let current = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const ids = await window.eco?.listCancellableAcpSubagents?.(threadId);
        if (current) setAvailable(Boolean(ids?.includes(agentId)));
      } catch {
        if (current) setAvailable(false);
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1200);
    return () => { current = false; clearInterval(timer); };
  }, [agentId, state, threadId]);
  if (state === "sent") return <p role="status" className="subagent-task-detail-empty">
    {t("activity.subagentCancelRequested")}
  </p>;
  if (!available) return null;
  return <button type="button" className="mcp-action-button" disabled={state === "sending"}
    onClick={async () => {
      setState("sending");
      try {
        const sent = await window.eco?.cancelAcpObservedSubagent?.(threadId, agentId);
        if (sent) setState("sent");
        else { setAvailable(false); setState("idle"); }
      } catch {
        setAvailable(false);
        setState("idle");
      }
    }}>
    {t("activity.subagentCancel")}
  </button>;
}

export function SubagentProjectionDetail({
  card,
  projection,
  requestSpansById,
  threadActive,
  v2Only,
}: {
  card: ThreadRunProjectionSubagentCard;
  projection?: ThreadRunProjectionSnapshot;
  requestSpansById: Map<string, ProjectionRequestSpan>;
  threadActive: boolean;
  v2Only?: boolean;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<{ page?: ConversationSubagentPage; busy: boolean; failed: boolean }>({
    busy: false, failed: false,
  });
  const [before, setBefore] = useState<string>();
  const [retry, setRetry] = useState(0);
  const conversationId = projection?.thread.threadId;
  const historyRevision = projection?.historyRevision;
  const { agentId, agentInstanceId, status } = card.agent;
  const detailAvailable = Boolean(v2Only && conversationId && agentInstanceId &&
    window.eco?.conversationV2SubagentPage);
  // Read the latest again on terminal transitions. While active, the selected
  // child also receives live V2 rows; paging uses the committed snapshot only.
  const livePhase = before ? "" : `${status}:${threadActive}`;
  useEffect(() => {
    const api = window.eco;
    if (!detailAvailable || !conversationId || !agentInstanceId || !api?.conversationV2SubagentPage) return;
    let current = true;
    setState(previous => ({ ...previous, busy: true, failed: false }));
    void api.conversationV2SubagentPage(conversationId, agentInstanceId, before)
      .then(page => {
        if (!current) return;
        if (page.conversationId !== conversationId || page.agentInstanceId !== agentInstanceId ||
            page.agentId !== agentId || (historyRevision !== undefined && page.historyRevision !== historyRevision)) {
          setState({ busy: false, failed: true });
          return;
        }
        setState({ page, busy: false, failed: false });
      })
      .catch(() => { if (current) setState({ busy: false, failed: true }); });
    return () => { current = false; };
  }, [agentId, agentInstanceId, before, conversationId, detailAvailable, historyRevision, livePhase, retry]);
  const page = state.page?.conversationId === conversationId && state.page?.agentInstanceId === agentInstanceId &&
    state.page?.agentId === agentId && (historyRevision === undefined || state.page?.historyRevision === historyRevision)
    ? state.page : undefined;
  const agent = useMemo(() => {
    if (!detailAvailable) return card.agent;
    const persisted = page ? conversationV2SubagentPageTimeline(page, card.agent.startedAt) : [];
    const timeline = new Map(persisted.map(item => [item.id, item]));
    if (!before) {
      for (const item of card.agent.timeline) {
        if (item.metadata?.conversationV2AgentInstanceId !== agentInstanceId) continue;
        const existing = timeline.get(item.id);
        const version = (row: typeof item) => Number(row.metadata?.conversationV2VersionSeq ?? row.sequence);
        if (!existing || version(item) > version(existing)) timeline.set(item.id, item);
      }
    }
    return { ...card.agent, timeline: [...timeline.values()].sort((a, b) =>
      a.at.localeCompare(b.at) || a.sequence - b.sequence || a.id.localeCompare(b.id)) };
  }, [agentInstanceId, before, card.agent, detailAvailable, page]);
  const oversizedEntries = useMemo(() => page?.oversized?.map(entry => (
    <SubagentLongEntry key={entry.key + ":" + (entry.textCursor ?? "")} page={page} entry={entry} />
  )), [page]);
  return (
    <>
      {detailAvailable && (before || page?.olderCursor || state.failed) ? (
        <div className="subagent-task-detail-pagination">
          {before ? <button type="button" className="mcp-action-button" disabled={state.busy}
            onClick={() => setBefore(undefined)}>{t("activity.subagentLatest")}</button> : null}
          {page?.olderCursor ? <button type="button" className="mcp-action-button" disabled={state.busy}
            onClick={() => setBefore(page.olderCursor)}>{t("activity.subagentEarlier")}</button> : null}
          {state.failed ? <button type="button" className="mcp-action-button"
            onClick={() => setRetry(value => value + 1)}>
            {t("activity.subagentRetry")}</button> : null}
        </div>
      ) : null}
      <ProjectionSubagentDetailFeed
        agent={agent}
        missionText={card.missionText}
        requestSpansById={requestSpansById}
        threadActive={threadActive}
        detailState={detailAvailable ? state.failed ? "error" : !page || state.busy ? "loading" : undefined : undefined}
        extraPageEntries={oversizedEntries}
        {...(card.promptImages && { images: card.promptImages })}
      />
    </>
  );
}

function SubagentLongEntry({ page, entry }: { page: ConversationSubagentPage; entry: ConversationSubagentOversizedEntry }) {
  const { t } = useTranslation();
  const [cursor, setCursor] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [read, setRead] = useState<{ chunk?: ConversationSubagentTextChunk; error?: boolean }>({});
  const { conversationId, agentInstanceId, historyRevision } = page;
  const readChunk = Boolean(window.eco?.conversationV2SubagentTextChunk);
  const firstCursor = readChunk ? entry.textCursor : undefined;
  useEffect(() => {
    if (!cursor) return;
    const api = window.eco;
    if (!api?.conversationV2SubagentTextChunk) return;
    let current = true;
    setRead({});
    void api.conversationV2SubagentTextChunk(conversationId, agentInstanceId, cursor)
      .then(chunk => {
        if (current) setRead(chunk.conversationId === conversationId && chunk.agentInstanceId === agentInstanceId &&
          chunk.historyRevision === historyRevision ? { chunk } : { error: true });
      })
      .catch(() => { if (current) setRead({ error: true }); });
    return () => { current = false; };
  }, [agentInstanceId, conversationId, cursor, historyRevision, retry]);
  const label = t(entry.kind === "message" ? "activity.subagentLongMessage" :
    entry.kind === "detail" ? "activity.subagentLongDetail" : "activity.subagentLongTool");
  if (!firstCursor) {
    return <p className="subagent-task-detail-empty">{label} · {t("activity.subagentLongTextUnavailable")}</p>;
  }
  const chunk = read.chunk;
  return (
    <details className="subagent-task-long-entry" onToggle={event => {
      if (event.currentTarget.open && !cursor) setCursor(firstCursor);
    }}>
      <summary>{label}</summary>
      {cursor && !chunk && !read.error ? <p role="status">{t("activity.subagentLoading")}</p> : null}
      {read.error ? <button type="button" className="mcp-action-button"
        onClick={() => setRetry(previous => previous + 1)}>{t("activity.subagentRetry")}</button> : null}
      {chunk ? (
        <>
          <pre tabIndex={0}>{chunk.text}</pre>
          {cursor !== firstCursor ? <button type="button" className="mcp-action-button"
            onClick={() => setCursor(firstCursor)}>{t("activity.subagentLongTextBeginning")}</button> : null}
          {chunk.nextCursor ? <button type="button" className="mcp-action-button"
            onClick={() => setCursor(chunk.nextCursor)}>{t("activity.subagentLongTextNext")}</button> : null}
        </>
      ) : null}
    </details>
  );
}

function taskStatusLabel(status: BackgroundTerminalTask["status"]): string {
  switch (status) {
    case "running":
      return i18n.t("task.status.running");
    case "starting":
      return i18n.t("task.status.starting");
    case "exited":
      return i18n.t("task.status.exited");
    case "failed":
      return i18n.t("task.status.failed");
    case "stopped":
      return i18n.t("task.status.stopped");
  }
}

function taskStatusTone(status: BackgroundTerminalTask["status"]): string {
  if (status === "running" || status === "starting") {
    return "running";
  }
  if (status === "failed") {
    return "failed";
  }
  return "done";
}

function formatCommand(command: readonly string[]): string {
  return command.join(" ");
}

export function BackgroundTerminalTasksPanel({
  tasks,
  onOpenTask,
  onStopTask,
}: {
  tasks: readonly BackgroundTerminalTask[];
  onOpenTask: (task: BackgroundTerminalTask) => void;
  onStopTask: (task: BackgroundTerminalTask) => void;
}) {
  const { t } = useTranslation();
  if (tasks.length === 0) {
    return null;
  }

  return (
    <section className="background-terminal-tasks" aria-label={t("task.background")}>
      <div className="subagent-task-section-head">
        <span className="subagent-task-section-title">
          <Terminal size={14} aria-hidden />
          {t("task.backgroundLabel")}
        </span>
        <span className="subagent-task-section-count">{tasks.length}</span>
      </div>
      <div className="background-terminal-task-list">
        {tasks.map((task) => {
          const running = task.status === "running" || task.status === "starting";
          return (
            <div key={task.taskId} className="background-terminal-task-row">
              <button
                type="button"
                className="background-terminal-task-open"
                onClick={() => onOpenTask(task)}
                title={formatCommand(task.command)}
              >
                <span className={`background-terminal-task-dot tone-${taskStatusTone(task.status)}`}>
                  <Circle size={8} aria-hidden />
                </span>
                <span className="background-terminal-task-main">
                  <span className="background-terminal-task-label">{task.label}</span>
                  <span className="background-terminal-task-command">{formatCommand(task.command)}</span>
                </span>
                <span className="background-terminal-task-status">{taskStatusLabel(task.status)}</span>
                <ExternalLink size={13} aria-hidden />
              </button>
              <button
                type="button"
                className="background-terminal-task-stop"
                onClick={() => onStopTask(task)}
                disabled={!running}
                title={running ? t("task.stopBackground") : t("task.ended")}
                aria-label={t("task.stopNamed", { name: task.label })}
              >
                <Square size={12} aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function PlanDetailPanel({ plan }: { plan: ThreadPendingPlan }) {
  const { t } = useTranslation();
  const analysis = plan.analysis.trim();
  const [copied, setCopied] = useState(false);
  const planText = plan.plan.trim();

  function copyPlan() {
    if (!planText) {
      return;
    }
    void copyTextToClipboard(plan.plan).then((ok) => {
      if (!ok) {
        return;
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  }

  const copyLabel = copied ? t("task.planCopied") : t("task.copyPlan");

  return (
    <section className="task-plan-detail" aria-label={t("task.fullPlan")}>
      <header className="task-plan-detail-header">
        <span className="task-plan-detail-title">{t("task.fullPlan")}</span>
        <button
          type="button"
          className={`task-plan-detail-copy${copied ? " is-copied" : ""}`}
          onClick={copyPlan}
          disabled={!planText}
          title={copyLabel}
          aria-label={copyLabel}
        >
          {copied ? (
            <Check size={15} strokeWidth={2} aria-hidden />
          ) : (
            <Copy size={15} strokeWidth={1.75} aria-hidden />
          )}
        </button>
      </header>
      <div className="task-plan-detail-body">
        <section className="task-plan-detail-section">
          <div className="task-plan-detail-markdown">
            <MarkdownContent text={plan.plan} />
          </div>
        </section>
        {analysis ? (
          <section className="task-plan-detail-section task-plan-detail-section--analysis">
            <h3>{t("task.analysis")}</h3>
            <pre>{analysis}</pre>
          </section>
        ) : null}
      </div>
    </section>
  );
}

const IMAGE_DISPLAY_AUTO_FOCUS_GUARD_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"], [role="alertdialog"], [role="menu"]';

export function shouldAutoFocusImageDisplayDetail({
  canNavigate,
  surfaceActive,
  lightboxOpen,
  detail,
  activeElement,
}: {
  canNavigate: boolean;
  surfaceActive: boolean;
  lightboxOpen: boolean;
  detail: HTMLElement | null;
  activeElement: Element | null;
}): boolean {
  if (!canNavigate || !surfaceActive || lightboxOpen || !detail) return false;
  if (activeElement && detail.contains(activeElement)) return false;
  if (activeElement?.closest(IMAGE_DISPLAY_AUTO_FOCUS_GUARD_SELECTOR)) return false;
  return true;
}

function isImageDisplayLightboxItem(artifact: ImageDisplayArtifact): boolean {
  return !artifact.mimeType.startsWith("video/") && !artifact.mimeType.startsWith("audio/");
}

export function ImageDisplayArtifactDetail({
  artifact,
  artifacts = [artifact],
  onNavigate,
  onDelete,
  surfaceActive = true,
  focusRequestId,
}: {
  artifact: ImageDisplayArtifact;
  artifacts?: readonly ImageDisplayArtifact[];
  onNavigate?: (toArtifactId: string) => void;
  onDelete?: (artifactId: string) => Promise<void>;
  surfaceActive?: boolean;
  focusRequestId?: number;
}) {
  const { t } = useTranslation();
  const detailRef = useRef<HTMLElement>(null);
  const [src, setSrc] = useState<string>();
  const [fileName, setFileName] = useState<string>();
  const [filePath, setFilePath] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const closeLightbox = useCallback(() => setLightboxOpen(false), []);
  const isLightboxable = isImageDisplayLightboxItem(artifact);
  const activeIndex = artifacts.findIndex((item) => item.id === artifact.id);
  const canNavigate = Boolean(onNavigate) && activeIndex >= 0 && artifacts.length > 1;
  const previousArtifact = canNavigate ? artifacts[activeIndex - 1] : undefined;
  const nextArtifact = canNavigate ? artifacts[activeIndex + 1] : undefined;
  const lightboxArtifacts = useMemo(() => artifacts.filter(isImageDisplayLightboxItem), [artifacts]);
  const lightboxIndex = lightboxArtifacts.findIndex((item) => item.id === artifact.id);
  const lightboxNavigation =
    onNavigate && lightboxIndex >= 0 && lightboxArtifacts.length > 1
      ? {
          index: lightboxIndex,
          count: lightboxArtifacts.length,
          onPrevious: () => {
            const prev = lightboxArtifacts[lightboxIndex - 1];
            if (prev) onNavigate(prev.id);
          },
          onNext: () => {
            const next = lightboxArtifacts[lightboxIndex + 1];
            if (next) onNavigate(next.id);
          },
        }
      : undefined;

  useEffect(() => {
    if (!isLightboxable) setLightboxOpen(false);
  }, [isLightboxable]);

  const focusKey = `${artifact.id}:${focusRequestId ?? 0}`;
  const lastFocusedKeyRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!canNavigate || !surfaceActive || lightboxOpen) {
      lastFocusedKeyRef.current = undefined;
      return;
    }
    if (lastFocusedKeyRef.current === focusKey) return;
    lastFocusedKeyRef.current = focusKey;
    const detail = detailRef.current;
    if (
      !shouldAutoFocusImageDisplayDetail({
        canNavigate,
        surfaceActive,
        lightboxOpen,
        detail,
        activeElement: typeof document === "undefined" ? null : document.activeElement,
      })
    ) {
      return;
    }
    detail?.focus({ preventScroll: true });
  }, [canNavigate, surfaceActive, lightboxOpen, focusKey]);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | undefined;
    setSrc(undefined);
    setFileName(undefined);
    setFilePath(undefined);
    setLoadError(undefined);
    if (!window.eco?.readImageDisplay) {
      setLoadError(t("activity.imageDisplay.error.bridgeUnavailable"));
      return;
    }
    void window.eco
      .readImageDisplay({ artifactId: artifact.id })
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          const codeKey =
            result.code === "invalid_artifact"
              ? "invalidArtifact"
              : result.code === "not_found"
                ? "notFound"
                : result.code === "too_large"
                  ? "tooLarge"
                  : result.code === "unsupported_type"
                    ? "unsupportedType"
                    : "readFailed";
          setLoadError(t(`activity.imageDisplay.error.${codeKey}`));
          return;
        }
        objectUrl = createImageObjectUrlFromBase64(result.mimeType, result.dataBase64);
        if (cancelled) {
          revokeImageObjectUrl(objectUrl);
          objectUrl = undefined;
          return;
        }
        setSrc(objectUrl);
        setFileName(result.fileName);
        setFilePath(result.path);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
      revokeImageObjectUrl(objectUrl);
    };
  }, [artifact.id, t]);

  const title = artifact.title?.trim() || fileName || artifact.sourceRef || t("task.imageDisplay.emptyTitle");
  const metaParts = [
    t(`task.imageDisplay.source.${artifact.sourceKind}`),
    artifact.width && artifact.height
      ? t("task.imageDisplay.dimensions", { width: artifact.width, height: artifact.height })
      : undefined,
    artifact.bytes > 0 ? t("task.imageDisplay.bytes", { bytes: artifact.bytes }) : undefined,
  ].filter(Boolean);
  const previewAlt = t("activity.imageDisplay.previewAlt", { name: title });
  const revealInFolder = useCallback(() => {
    if (!filePath) return;
    const bridge = window.eco;
    if (!bridge?.revealImageInFolder) return;
    void bridge.revealImageInFolder({ path: filePath }).catch((error) => {
      console.warn("Failed to open the folder containing the image.", error);
    });
  }, [filePath]);

  const navigateTo = useCallback(
    (target: ImageDisplayArtifact | undefined, keepContainerFocus = false) => {
      if (!target || !onNavigate) return;
      if (keepContainerFocus) {
        detailRef.current?.focus({ preventScroll: true });
      }
      onNavigate(target.id);
    },
    [onNavigate],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (
        !canNavigate ||
        lightboxOpen ||
        event.defaultPrevented ||
        event.nativeEvent.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest(
          'input, textarea, select, video, audio, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], [role="menu"]',
        )
      ) {
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const target = event.key === "ArrowLeft" ? previousArtifact : nextArtifact;
      const inMediaStage =
        event.target instanceof Element && Boolean(event.target.closest(".image-artifact-gallery--display"));
      navigateTo(target, inMediaStage);
    },
    [canNavigate, lightboxOpen, previousArtifact, nextArtifact, navigateTo],
  );

  return (
    <section
      ref={detailRef}
      className="image-artifact-detail image-artifact-detail--display"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      <header>
        <div className="image-artifact-detail-heading">
          <p className="image-artifact-detail-title" title={title}>
            {title}
          </p>
          {metaParts.length > 0 ? (
            <span className="image-artifact-detail-meta">{metaParts.join(" · ")}</span>
          ) : null}
        </div>
        <span className={`image-artifact-status is-${artifact.status}`}>
          {t(`task.imageDisplay.status.${artifact.status}`)}
        </span>
        {onDelete ? <ImageDisplayDeleteButton artifactId={artifact.id} title={title} onDelete={onDelete} /> : null}
      </header>
      {loadError ? <p className="image-artifact-error" role="alert"><UserFacingErrorText error={loadError} /></p> : null}
      {!src && !loadError ? (
        <div className="media-workspace-state" role="status">
          <LoaderCircle size={24} className="media-workspace-spinner" />
          {t("activity.imageDisplay.loading")}
        </div>
      ) : null}
      {src ? (
        <div className="image-artifact-gallery--display">
          <MediaArtifactPreview
            src={src}
            mimeType={artifact.mimeType}
            title={title}
            layout="workspace"
            onOpenImage={() => setLightboxOpen(true)}
          />
        </div>
      ) : null}
      {canNavigate ? (
        <nav className="image-artifact-nav" aria-label={t("imageGallery.keyboardHint")}>
          <button
            type="button"
            onClick={() => navigateTo(previousArtifact, activeIndex === 1)}
            disabled={!previousArtifact}
            aria-label={t("imageGallery.previous")}
            title={`${t("imageGallery.previous")} (←)`}
            aria-keyshortcuts="ArrowLeft"
          >
            <ChevronLeft size={15} aria-hidden />
          </button>
          <span
            className="image-artifact-nav-position"
            role="status"
            aria-label={t("imageGallery.position", {
              current: activeIndex + 1,
              total: artifacts.length,
            })}
          >
            {activeIndex + 1}
            <span aria-hidden> / </span>
            {artifacts.length}
          </span>
          <button
            type="button"
            onClick={() => navigateTo(nextArtifact, activeIndex === artifacts.length - 2)}
            disabled={!nextArtifact}
            aria-label={t("imageGallery.next")}
            title={`${t("imageGallery.next")} (→)`}
            aria-keyshortcuts="ArrowRight"
          >
            <ChevronRight size={15} aria-hidden />
          </button>
          <span className="image-artifact-nav-hint">{t("imageGallery.keyboardHint")}</span>
        </nav>
      ) : null}
      {lightboxOpen && isLightboxable ? (
        <ImageLightbox
          src={src ?? ""}
          loading={!src && !loadError}
          error={loadError}
          alt={previewAlt}
          title={title}
          dialogLabel={t("activity.imageDisplay.open", { name: title })}
          {...(filePath ? { onOpenFolder: revealInFolder } : {})}
          {...(lightboxNavigation ? { navigation: lightboxNavigation } : {})}
          onClose={closeLightbox}
        />
      ) : null}
    </section>
  );
}

export function SubagentTaskDrawer({
  open,
  surfaceActive = open,
  liveAcpSubagents = false,
  fullscreen,
  cards,
  projection,
  v2Only = false,
  plan,
  activeTab,
  openTabIds,
  onReorderTabs,
  onDetachTab,
  threadStatus,
  agentDisplayNames,
  agentThemes,
  backgroundTasks,
  ttsArtifacts = [],
  onSelectTtsArtifact,
  imageArtifacts = [],
  imageDisplayArtifacts = [],
  onDeleteImageDisplayArtifact,
  reviewDiff,
  reviewLoading,
  reviewError,
  reviewSelection,
  reviewRevision,
  onRefreshReview,
  reviewDiscardBusy,
  onDiscardReviewPath,
  onDeleteReviewPath,
  onOpenReviewFile,
  onOpenReviewContainingFolder,
  onSelectAgent,
  onSelectPlan,
  onCloseTab,
  onCloseTabs,
  onSelectBackgroundTasks,
  onSelectReview,
  workspacePath,
  threadId,
  fileTarget,
  fileBrowserTarget,
  onSelectFiles,
  onSelectFileViewer,
  onSelectBrowser,
  browserInstances,
  browserSplit,
  browserSplitBusy,
  onChangeBrowserSplit,
  onToggleBrowserSplit,
  onViewedFileChange,
  generationToolsActive = true,
  onOpenGenerationSettings,
  onSelectGenerationTool,
  onOpenHomeTool,
  browserOnly = false,
  onNavigateNewTab,
  onSelectNewTab,
  onNewBrowserTab,
  onSelectReviewItem,
  onOpenTerminalTask,
  onStopTerminalTask,
  onSelectImageArtifact,
  onNavigateImageArtifact,
  imageArtifactFocusNonce,
  onSelectImageDisplayArtifact,
  onNavigateImageDisplayArtifact,
  imageDisplayArtifactFocusNonce,
  sshBookmarks = [],
  onSelectSshBookmarks,
  onSelectStartupScripts,
  onConnectSshBookmark,
  onSshBookmarksChange,
  centerServerSyncVisible,
  onSyncDomain,
  terminalTabs,
  terminalPanel,
  onSelectTerminalTab,
}: {
  open: boolean;
  /**
   * False while the panel is exit-animating (or fully closed).
   * Keeps drawer chrome mounted for exit motion; browser webviews remain in the DOM.
   */
  surfaceActive?: boolean;
  fullscreen: boolean;
  cards: readonly ThreadRunProjectionSubagentCard[];
  projection?: ThreadRunProjectionSnapshot;
  /** When true, agent detail is already complete in the V2 renderer state. */
  v2Only?: boolean;
  plan?: ThreadPendingPlan;
  activeTab: TaskPanelActiveTab;
  openTabIds: readonly TaskPanelActiveTab[];
  onReorderTabs?: (source: string, target: string, position: "before" | "after") => void;
  onDetachTab?: (tabId: string) => void;
  threadStatus?: ThreadStatus;
  agentDisplayNames?: RuntimeAgentDisplayNames;
  agentThemes?: RuntimeAgentThemes;
  backgroundTasks: readonly BackgroundTerminalTask[];
  ttsArtifacts?: readonly TtsArtifact[];
  onSelectTtsArtifact?: (id: string) => void;
  imageArtifacts?: readonly ImageGenerationArtifact[];
  imageDisplayArtifacts?: readonly ImageDisplayArtifact[];
  onDeleteImageDisplayArtifact?: (artifactId: string) => Promise<void>;
  reviewDiff?: WorkspaceDiffResult;
  reviewLoading?: boolean;
  reviewError?: string;
  reviewSelection?: WorkspaceDiffSelection;
  /** Bumped when the reviewer refreshes manually, to drop cached per-file diffs. */
  reviewRevision?: number;
  onRefreshReview?: () => void;
  reviewDiscardBusy?: boolean;
  onDiscardReviewPath?: (path: string) => void | Promise<void>;
  onDeleteReviewPath?: (path: string) => void | Promise<void>;
  onOpenReviewFile?: (absolutePath: string) => void;
  onOpenReviewContainingFolder?: (absolutePath: string) => void | Promise<void>;
  onSelectAgent: (agentId: string) => void;
  onSelectPlan: () => void;
  onCloseTab: (tabId: TaskPanelActiveTab) => void;
  onCloseTabs: (tabIds: readonly TaskPanelActiveTab[]) => void;
  onSelectBackgroundTasks: () => void;
  onSelectReview: () => void;
  workspacePath: string;
  threadId?: string;
  liveAcpSubagents?: boolean;
  fileTarget?: WorkspaceFileReference & { requestId: number };
  fileBrowserTarget?: { workspacePath: string; path: string; requestId: number };
  onSelectFiles: () => void;
  onSelectFileViewer: () => void;
  onSelectBrowser: (browserId?: string) => void;
  browserInstances?: readonly TaskPanelBrowserInstance[];
  browserSplit?: BrowserSplitLayout | undefined;
  browserSplitBusy?: boolean;
  onChangeBrowserSplit: (split: BrowserSplitLayout | undefined) => void;
  onToggleBrowserSplit: (browserId: string) => void;
  onViewedFileChange: (target: WorkspaceFileReference & { requestId: number }) => void;
  generationToolsActive?: boolean;
  onOpenGenerationSettings: (kind: "image" | "speech" | "video") => void;
  onSelectGenerationTool: (tabId: string) => void;
  browserOnly?: boolean;
  onOpenHomeTool: (sourceTabId: string, tool: TaskPanelHomeTool) => void;
  onNavigateNewTab: (tabId: string, url: string) => Promise<void>;
  onSelectNewTab: (tabId: string) => void;
  onNewBrowserTab?: () => void;
  onSelectReviewItem: (selection: WorkspaceDiffSelection) => void;
  onOpenTerminalTask: (task: BackgroundTerminalTask) => void;
  onStopTerminalTask: (task: BackgroundTerminalTask) => void;
  onSelectImageArtifact: (artifactId: string) => void;
  onNavigateImageArtifact?: (fromArtifactId: string, toArtifactId: string) => void;
  imageArtifactFocusNonce?: number;
  onSelectImageDisplayArtifact: (artifactId: string) => void;
  onNavigateImageDisplayArtifact?: (fromArtifactId: string, toArtifactId: string) => void;
  imageDisplayArtifactFocusNonce?: number;
  sshBookmarks?: readonly SshBookmarkView[];
  onSelectSshBookmarks: () => void;
  onSelectStartupScripts: () => void;
  onConnectSshBookmark: (bookmark: SshBookmarkView) => void | Promise<void>;
  onSshBookmarksChange: (bookmarks: SshBookmarkView[]) => void;
  centerServerSyncVisible?: boolean;
  onSyncDomain?: (
    domain: CenterServerSyncDomain,
    mode: "pull" | "push",
  ) => Promise<CenterServerSyncDomainResult>;
  /**
   * Individual interactive terminal tabs for the side-panel placement. Each
   * terminal session renders as its own top-level task-panel tab rather than a
   * nested tab strip inside a single terminal tab.
   */
  terminalTabs?: readonly TerminalTabRecord[] | undefined;
  terminalPanel?: ReactNode;
  onSelectTerminalTab?: (tabId: string) => void;
}) {
  const { t } = useTranslation();
  const storedBrowserInstances = useBrowserTaskInstances();
  const resolvedBrowserInstances = browserInstances ?? storedBrowserInstances;
  const loadFileDiff = useEcoWorkspaceFileDiffLoader();
  const filesSelected = activeTab === TASK_PANEL_FILES_TAB_ID;
  const fileViewerSelected = activeTab === TASK_PANEL_FILE_VIEWER_TAB_ID;
  const reviewSelected = activeTab === TASK_PANEL_REVIEW_TAB_ID;
  const planSelected = activeTab === TASK_PANEL_PLAN_TAB_ID;
  const terminalTasksSelected = activeTab === TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID;
  const sshBookmarksSelected = activeTab === TASK_PANEL_SSH_BOOKMARKS_TAB_ID;
  const startupScriptsSelected = activeTab === TASK_PANEL_STARTUP_SCRIPTS_TAB_ID;
  const activeTerminalTabId = parseTerminalTaskTabId(String(activeTab));
  const openTerminalTabs =
    browserOnly || !terminalTabs
      ? []
      : openTabIds
          .map((tabId) => parseTerminalTaskTabId(String(tabId)))
          .filter((id): id is string => Boolean(id))
          .map((id) => terminalTabs.find((tab) => tab.id === id))
          .filter((tab): tab is TerminalTabRecord => Boolean(tab));
  const terminalTabSelected = Boolean(
    activeTerminalTabId && openTerminalTabs.some((tab) => tab.id === activeTerminalTabId),
  );
  const hasOpenTerminalTabs = openTerminalTabs.length > 0;
  const activeBrowserId = parseBrowserTaskTabId(String(activeTab));
  const browserSelected = Boolean(activeBrowserId);
  const newTabIds = openTabIds.filter(isNewTaskPanelTabId);
  const newTabSelected = isNewTaskPanelTabId(activeTab);
  const activeTtsArtifactId = parseTtsTaskTabId(String(activeTab));
  const activeTtsArtifact = ttsArtifacts.find(artifact => artifact.id === activeTtsArtifactId);
  const openTtsArtifacts = ttsArtifacts.filter(artifact => openTabIds.includes(ttsTaskTabId(artifact.id)));
  const activeImageArtifactId = parseImageGenerationTaskTabId(String(activeTab));
  const imageSelected = Boolean(activeImageArtifactId);
  const activeImageArtifact = imageArtifacts.find((artifact) => artifact.id === activeImageArtifactId);
  const openImageArtifacts = openTabIds
    .map((tabId) => parseImageGenerationTaskTabId(String(tabId)))
    .filter((id): id is string => Boolean(id))
    .map((id) => imageArtifacts.find((artifact) => artifact.id === id))
    .filter((artifact): artifact is ImageGenerationArtifact => Boolean(artifact));
  const activeImageDisplayArtifactId = parseImageDisplayTaskTabId(String(activeTab));
  const imageDisplaySelected = Boolean(activeImageDisplayArtifactId);
  const activeImageDisplayArtifact = imageDisplayArtifacts.find(
    (artifact) => artifact.id === activeImageDisplayArtifactId,
  );
  const openImageDisplayArtifacts = openTabIds
    .map((tabId) => parseImageDisplayTaskTabId(String(tabId)))
    .filter((id): id is string => Boolean(id))
    .map((id) => imageDisplayArtifacts.find((artifact) => artifact.id === id))
    .filter((artifact): artifact is ImageDisplayArtifact => Boolean(artifact));
  const browserTabIds = openTabIds.filter((tabId) => isBrowserTaskTabId(String(tabId)));
  const openBrowserInstances = resolvedBrowserInstances.filter((instance) =>
    browserTabIds.includes(browserTaskTabId(instance.id)),
  );
  // Also show tabs for openTabIds that mention browser ids even if state lag.
  const browserTabsFromOpenIds = browserTabIds
    .map((tabId) => {
      const id = parseBrowserTaskTabId(String(tabId));
      if (!id) return undefined;
      const known = resolvedBrowserInstances.find((item) => item.id === id);
      return known ?? { id, title: t("browser.newTab"), url: "about:blank" };
    })
    .filter((item): item is TaskPanelBrowserInstance => Boolean(item));
  // An explicit scoped list is authoritative, including [] while switching chats.
  // Restored ids alone must never mount a guest from the previous scope.
  const browserTabs = browserInstances !== undefined || openBrowserInstances.length > 0
    ? openBrowserInstances
    : browserTabsFromOpenIds;
  const filesOpen = openTabIds.includes(TASK_PANEL_FILES_TAB_ID);
  const fileViewerOpen = openTabIds.includes(TASK_PANEL_FILE_VIEWER_TAB_ID);
  const reviewOpen = openTabIds.includes(TASK_PANEL_REVIEW_TAB_ID);
  const planOpen = openTabIds.includes(TASK_PANEL_PLAN_TAB_ID);
  const terminalTasksOpen = openTabIds.includes(TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID);
  const sshBookmarksOpen = openTabIds.includes(TASK_PANEL_SSH_BOOKMARKS_TAB_ID);
  const startupScriptsOpen = openTabIds.includes(TASK_PANEL_STARTUP_SCRIPTS_TAB_ID);
  const browserOpen = browserTabs.length > 0;
  const openSubagentCards = useMemo(
    () =>
      openTabIds
        .map((tabId) => cards.find((card) => card.key === tabId))
        .filter((card): card is ThreadRunProjectionSubagentCard => card !== undefined),
    [cards, openTabIds],
  );
  const liveActiveSubagentCard =
    !filesSelected &&
    !fileViewerSelected &&
    !reviewSelected &&
    !planSelected &&
    !terminalTasksSelected &&
    !sshBookmarksSelected &&
    !startupScriptsSelected &&
    !terminalTabSelected &&
    activeTab !== TASK_PANEL_IMAGE_GENERATION_TAB_ID &&
    activeTab !== TASK_PANEL_VIDEO_GENERATION_TAB_ID &&
    activeTab !== TASK_PANEL_SPEECH_GENERATION_TAB_ID &&
    !browserSelected &&
    !newTabSelected &&
    !activeTtsArtifactId &&
    !imageSelected &&
    !imageDisplaySelected
      ? cards.find((card) => card.key === activeTab)
      : undefined;
  const activeSubagentCard = useStableSubagentCard(liveActiveSubagentCard);
  const requestSpansById = useStableSubagentRequestSpansById(
    activeSubagentCard,
    projection?.requestSpans ?? [],
  );

  if (!open) {
    return null;
  }

  return (
    <section
      id="task-panel"
      className={["subagent-task-side-panel", "is-open", fullscreen ? "is-fullscreen" : ""]
        .filter(Boolean)
        .join(" ")}
      aria-label={fullscreen ? t("app.taskPanelFullscreen") : t("app.taskPanel")}
    >
      <header className="subagent-task-panel-topbar">
        <TaskPanelTabOrder
          openTabIds={openTabIds}
          activeTab={activeTab}
          label={t("task.tabs")}
          dragEnabled={surfaceActive}
          onReorder={onReorderTabs}
          onDetach={onDetachTab}
          onCloseTabs={onCloseTabs}
        >
          {newTabIds.map((tabId) => (
            <span
              key={tabId}
              data-task-panel-tab-id={tabId}
              className={`subagent-task-panel-tab-shell${activeTab === tabId ? " is-active" : ""}`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === tabId}
                aria-controls={`subagent-task-tab-${tabId}`}
                className={`subagent-task-panel-tab subagent-task-panel-tab--new${activeTab === tabId ? " is-active" : ""}`}
                onClick={() => onSelectNewTab(tabId)}
              >
                <Globe size={15} aria-hidden />
                <span>{t("browser.newTab")}</span>
              </button>
              <button
                type="button"
                className="subagent-task-panel-tab-close"
                aria-label={t("task.closeTab", { label: t("browser.newTab") })}
                title={t("task.closeTabTitle")}
                onClick={() => onCloseTab(tabId)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          ))}
          {filesOpen ? (
            <span
              data-task-panel-tab-id={TASK_PANEL_FILES_TAB_ID}
              className={`subagent-task-panel-tab-shell${filesSelected ? " is-active" : ""}`}
            >
              <button
                type="button"
                className={`subagent-task-panel-tab subagent-task-panel-tab--files${
                  filesSelected ? " is-active" : ""
                }`}
                role="tab"
                aria-selected={filesSelected}
                aria-controls="subagent-task-tab-files"
                onClick={onSelectFiles}
              >
                <FolderOpen size={15} aria-hidden />
                <span>{t("task.files")}</span>
              </button>
              <button
                type="button"
                className="subagent-task-panel-tab-close"
                aria-label={t("task.closeTab", { label: t("task.files") })}
                title={t("task.closeTabTitle")}
                onClick={() => onCloseTab(TASK_PANEL_FILES_TAB_ID)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          ) : null}
          {fileViewerOpen ? (
            <span
              data-task-panel-tab-id={TASK_PANEL_FILE_VIEWER_TAB_ID}
              className={`subagent-task-panel-tab-shell${fileViewerSelected ? " is-active" : ""}`}
            >
              <button
                type="button"
                className={`subagent-task-panel-tab subagent-task-panel-tab--file-viewer${
                  fileViewerSelected ? " is-active" : ""
                }`}
                role="tab"
                aria-selected={fileViewerSelected}
                aria-controls="subagent-task-tab-file-viewer"
                aria-label={t("fileViewer.tabLabel", {
                  name: fileTarget ? basename(fileTarget.path) : t("fileViewer.title"),
                })}
                title={fileTarget?.path ?? t("fileViewer.title")}
                onClick={onSelectFileViewer}
              >
                <FileText size={15} aria-hidden />
                <span>{fileTarget ? basename(fileTarget.path) : t("fileViewer.title")}</span>
              </button>
              <button
                type="button"
                className="subagent-task-panel-tab-close"
                aria-label={t("task.closeTab", {
                  label: fileTarget ? basename(fileTarget.path) : t("fileViewer.title"),
                })}
                title={t("task.closeTabTitle")}
                onClick={() => onCloseTab(TASK_PANEL_FILE_VIEWER_TAB_ID)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          ) : null}
          {reviewOpen ? (
            <span
              data-task-panel-tab-id={TASK_PANEL_REVIEW_TAB_ID}
              className={`subagent-task-panel-tab-shell${reviewSelected ? " is-active" : ""}`}
            >
              <button
                type="button"
                className={`subagent-task-panel-tab subagent-task-panel-tab--review${
                  reviewSelected ? " is-active" : ""
                }`}
                role="tab"
                aria-selected={reviewSelected}
                aria-controls="subagent-task-tab-review"
                onClick={onSelectReview}
              >
                <ListChecks size={15} aria-hidden />
                <span>{t("task.review")}</span>
              </button>
              <button
                type="button"
                className="subagent-task-panel-tab-close"
                aria-label={t("task.closeTab", { label: t("task.review") })}
                title={t("task.closeTabTitle")}
                onClick={() => onCloseTab(TASK_PANEL_REVIEW_TAB_ID)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          ) : null}
          {browserTabs.map((instance) => {
            const tabId = browserTaskTabId(instance.id);
            const isActive = activeTab === tabId;
            const isLoading = instance.isLoading === true;
            const label = isBrowserPlaceholderUrl(instance.url)
              ? t("browser.newTab")
              : instance.title?.trim() || instance.url || t("browser.newTab");
            return (
              <span
                key={tabId}
                data-task-panel-tab-id={tabId}
                className={`subagent-task-panel-tab-shell${isActive ? " is-active" : ""}${
                  isLoading ? " is-loading" : ""
                }`}
              >
                <button
                  type="button"
                  className={`subagent-task-panel-tab subagent-task-panel-tab--browser${
                    isActive ? " is-active" : ""
                  }${isLoading ? " is-loading" : ""}`}
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`subagent-task-tab-browser-${instance.id}`}
                  title={isBrowserPlaceholderUrl(instance.url) ? label : instance.url || label}
                  onClick={() => onSelectBrowser(instance.id)}
                >
                  {isLoading ? (
                    <LoaderCircle size={15} className="subagent-task-panel-tab-spinner" aria-hidden />
                  ) : (
                    <TaskBrowserTabIcon
                      {...(instance.faviconUrl ? { faviconUrl: instance.faviconUrl } : {})}
                      label={label}
                    />
                  )}
                  <span className="subagent-task-panel-tab-label">{label}</span>
                </button>
                <button
                  type="button"
                  className="subagent-task-panel-tab-close"
                  aria-label={t("task.closeTab", { label })}
                  title={t("task.closeTabTitle")}
                  onClick={() => onCloseTab(tabId)}
                >
                  <X size={13} aria-hidden />
                </button>
              </span>
            );
          })}
          {plan && planOpen ? (
            <span
              data-task-panel-tab-id={TASK_PANEL_PLAN_TAB_ID}
              className={`subagent-task-panel-tab-shell${planSelected ? " is-active" : ""}`}
            >
              <button
                type="button"
                className={`subagent-task-panel-tab subagent-task-panel-tab--plan${
                  planSelected ? " is-active" : ""
                }`}
                role="tab"
                aria-selected={planSelected}
                aria-controls="subagent-task-tab-plan"
                onClick={onSelectPlan}
              >
                <FileText size={15} aria-hidden />
                <span>{t("task.plan")}</span>
              </button>
              <button
                type="button"
                className="subagent-task-panel-tab-close"
                aria-label={t("task.closeTab", { label: t("task.plan") })}
                title={t("task.closeTabTitle")}
                onClick={() => onCloseTab(TASK_PANEL_PLAN_TAB_ID)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          ) : null}
          {openImageArtifacts.map((artifact) => {
            const tabId = imageGenerationTaskTabId(artifact.id);
            const isActive = activeTab === tabId;
            return (
              <span
                key={tabId}
                data-task-panel-tab-id={tabId}
                className={`subagent-task-panel-tab-shell${isActive ? " is-active" : ""}`}
              >
                <button
                  type="button"
                  className={`subagent-task-panel-tab${isActive ? " is-active" : ""}`}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onSelectImageArtifact(artifact.id)}
                >
                  <ImageIcon size={15} aria-hidden />
                  <span className="subagent-task-panel-tab-label">{t("task.image.title")}</span>
                </button>
                <button
                  type="button"
                  className="subagent-task-panel-tab-close"
                  title={t("task.closeTabTitle")}
                  onClick={() => onCloseTab(tabId)}
                >
                  <X size={13} aria-hidden />
                </button>
              </span>
            );
          })}
          {openTtsArtifacts.map((artifact) => {
            const tabId = ttsTaskTabId(artifact.id);
            const isActive = activeTab === tabId;
            return (
              <span
                key={tabId}
                data-task-panel-tab-id={tabId}
                className={`subagent-task-panel-tab-shell${isActive ? " is-active" : ""}`}
              >
                <button
                  type="button"
                  className={`subagent-task-panel-tab${isActive ? " is-active" : ""}`}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onSelectTtsArtifact?.(artifact.id)}
                >
                  <ImageIcon size={15} aria-hidden />
                  <span className="subagent-task-panel-tab-label">{t("task.tts.title")}</span>
                </button>
                <button
                  type="button"
                  className="subagent-task-panel-tab-close"
                  title={t("task.closeTabTitle")}
                  onClick={() => onCloseTab(tabId)}
                >
                  <X size={13} aria-hidden />
                </button>
              </span>
            );
          })}
          {openImageDisplayArtifacts.map((artifact) => {
            const tabId = imageDisplayTaskTabId(artifact.id);
            const isActive = activeTab === tabId;
            const label =
              artifact.title?.trim() ||
              artifact.sourceRef?.split(/[\\/]/u).at(-1) ||
              t("task.imageDisplay.title");
            return (
              <span
                key={tabId}
                data-task-panel-tab-id={tabId}
                className={`subagent-task-panel-tab-shell${isActive ? " is-active" : ""}`}
              >
                <button
                  type="button"
                  className={`subagent-task-panel-tab${isActive ? " is-active" : ""}`}
                  role="tab"
                  aria-selected={isActive}
                  title={label}
                  onClick={() => onSelectImageDisplayArtifact(artifact.id)}
                >
                  <ImageIcon size={15} aria-hidden />
                  <span className="subagent-task-panel-tab-label">{t("task.imageDisplay.title")}</span>
                </button>
                <button
                  type="button"
                  className="subagent-task-panel-tab-close"
                  title={t("task.closeTabTitle")}
                  onClick={() => onCloseTab(tabId)}
                >
                  <X size={13} aria-hidden />
                </button>
              </span>
            );
          })}
          {openSubagentCards.map((card) => {
            const roleLabel = subagentRoleLabel(card.agent.role, agentDisplayNames);
            const modelId = readSubagentModelBadge(card.agent)?.modelId;
            const modelShort = modelId ? shortenModelId(modelId) : undefined;
            const runningStatusText = card.running
              ? card.statusText?.trim() || t("task.processing")
              : undefined;
            const tabTitle = [roleLabel, modelShort, runningStatusText].filter(Boolean).join(" · ");
            const isActive = activeTab === card.key;
            return (
              <span
                key={card.key}
                data-task-panel-tab-id={card.key}
                className={`subagent-task-panel-tab-shell${isActive ? " is-active" : ""}`}
                style={resolveSubagentRowThemeStyle(card.agent.role, agentThemes)}
              >
                <button
                  type="button"
                  className={`subagent-task-panel-tab subagent-task-panel-tab--subagent${
                    isActive ? " is-active" : ""
                  }${card.running ? " is-running" : ""}`}
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`subagent-task-tab-${card.key}`}
                  title={tabTitle}
                  onClick={() => onSelectAgent(card.key)}
                >
                  <Bot size={15} aria-hidden />
                  <span className="subagent-task-panel-tab-label">
                    {roleLabel}
                    {modelShort ? (
                      <span className="subagent-task-panel-tab-model"> · {modelShort}</span>
                    ) : null}
                  </span>
                  {runningStatusText ? (
                    <span className="subagent-task-panel-tab-meta">{runningStatusText}</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  className="subagent-task-panel-tab-close"
                  aria-label={t("task.closeTab", { label: roleLabel })}
                  title={t("task.closeTabTitle")}
                  onClick={(event) => {
                    event.stopPropagation();
                    onCloseTab(card.key);
                  }}
                >
                  <X size={13} aria-hidden />
                </button>
              </span>
            );
          })}
          {openTerminalTabs.map((tab) => {
            const taskTabId = terminalTaskTabId(tab.id);
            const isActive = activeTab === taskTabId;
            const isSsh = tab.kind === "ssh";
            return (
              <span
                key={taskTabId}
                data-task-panel-tab-id={taskTabId}
                className={`subagent-task-panel-tab-shell${isActive ? " is-active" : ""}`}
              >
                <button
                  type="button"
                  className={`subagent-task-panel-tab subagent-task-panel-tab--terminal${isActive ? " is-active" : ""}`}
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`terminal-panel-tab-${tab.id}`}
                  title={
                    isSsh && tab.endpoint ? `${tab.label} · ${tab.endpoint}` : `${tab.label} · ${workspacePath}`
                  }
                  onClick={() => onSelectTerminalTab?.(tab.id)}
                >
                  {isSsh ? <Server size={15} aria-hidden /> : <SquareTerminal size={15} aria-hidden />}
                  <span>{tab.label}</span>
                </button>
                <button
                  type="button"
                  className="subagent-task-panel-tab-close"
                  aria-label={t("task.closeTab", { label: tab.label })}
                  title={t("task.closeTabTitle")}
                  onClick={() => onCloseTab(taskTabId)}
                >
                  <X size={13} aria-hidden />
                </button>
              </span>
            );
          })}
          {terminalTasksOpen ? (
            <span
              data-task-panel-tab-id={TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID}
              className={`subagent-task-panel-tab-shell${terminalTasksSelected ? " is-active" : ""}`}
            >
              <button
                type="button"
                className={`subagent-task-panel-tab subagent-task-panel-tab--terminal${
                  terminalTasksSelected ? " is-active" : ""
                }`}
                role="tab"
                aria-selected={terminalTasksSelected}
                aria-controls="subagent-task-tab-background-terminal"
                onClick={onSelectBackgroundTasks}
              >
                <Terminal size={15} aria-hidden />
                <span>{t("task.terminal")}</span>
              </button>
              <button
                type="button"
                className="subagent-task-panel-tab-close"
                aria-label={t("task.closeTab", { label: t("task.terminal") })}
                title={t("task.closeTabTitle")}
                onClick={() => onCloseTab(TASK_PANEL_BACKGROUND_TERMINAL_TAB_ID)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          ) : null}
          {sshBookmarksOpen ? (
            <span
              data-task-panel-tab-id={TASK_PANEL_SSH_BOOKMARKS_TAB_ID}
              className={`subagent-task-panel-tab-shell${sshBookmarksSelected ? " is-active" : ""}`}
            >
              <button
                type="button"
                className={`subagent-task-panel-tab subagent-task-panel-tab--ssh${
                  sshBookmarksSelected ? " is-active" : ""
                }`}
                role="tab"
                aria-selected={sshBookmarksSelected}
                aria-controls="subagent-task-tab-ssh-bookmarks"
                onClick={onSelectSshBookmarks}
              >
                <KeyRound size={15} aria-hidden />
                <span>{t("app.sshBookmarks.title")}</span>
              </button>
              <button
                type="button"
                className="subagent-task-panel-tab-close"
                aria-label={t("task.closeTab", { label: t("app.sshBookmarks.title") })}
                title={t("task.closeTabTitle")}
                onClick={() => onCloseTab(TASK_PANEL_SSH_BOOKMARKS_TAB_ID)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          ) : null}
          {startupScriptsOpen ? (
            <span
              data-task-panel-tab-id={TASK_PANEL_STARTUP_SCRIPTS_TAB_ID}
              className={`subagent-task-panel-tab-shell${startupScriptsSelected ? " is-active" : ""}`}
            >
              <button
                type="button"
                className={`subagent-task-panel-tab${startupScriptsSelected ? " is-active" : ""}`}
                role="tab"
                aria-selected={startupScriptsSelected}
                aria-controls="subagent-task-tab-startup-scripts"
                onClick={onSelectStartupScripts}
              >
                <Play size={15} aria-hidden />
                <span>{t("startupScripts.title")}</span>
              </button>
              <button
                type="button"
                className="subagent-task-panel-tab-close"
                aria-label={t("task.closeTab", { label: t("startupScripts.title") })}
                title={t("task.closeTabTitle")}
                onClick={() => onCloseTab(TASK_PANEL_STARTUP_SCRIPTS_TAB_ID)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          ) : null}
          {[
            { id: TASK_PANEL_IMAGE_GENERATION_TAB_ID, label: t("settings.imageGeneration.title"), Icon: Palette, pane: "image-generation" },
            { id: TASK_PANEL_VIDEO_GENERATION_TAB_ID, label: t("settings.video.title"), Icon: Video, pane: "video-generation" },
            { id: TASK_PANEL_SPEECH_GENERATION_TAB_ID, label: t("settings.tts.title"), Icon: AudioLines, pane: "speech-generation" },
          ].filter((tool) => openTabIds.includes(tool.id)).map(({ id, label, Icon, pane }) => (
            <span
              key={id}
              data-task-panel-tab-id={id}
              className={`subagent-task-panel-tab-shell${activeTab === id ? " is-active" : ""}`}
            >
              <button
                type="button"
                className={`subagent-task-panel-tab${activeTab === id ? " is-active" : ""}`}
                role="tab"
                aria-selected={activeTab === id}
                aria-controls={`subagent-task-tab-${pane}`}
                onClick={() => onSelectGenerationTool(id)}
              >
                <Icon size={15} aria-hidden />
                <span>{label}</span>
              </button>
              <button
                type="button"
                className="subagent-task-panel-tab-close"
                aria-label={t("task.closeTab", { label })}
                title={t("task.closeTabTitle")}
                onClick={() => onCloseTab(id)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          ))}
        </TaskPanelTabOrder>
        {onNewBrowserTab ? (
          <button
            type="button"
            className="subagent-task-panel-tab-add"
            aria-label={t("browser.newTab")}
            title={t("browser.newTab")}
            onClick={onNewBrowserTab}
          >
            <Plus size={17} aria-hidden />
          </button>
        ) : null}
      </header>

      <div className="subagent-task-panel-body">
        {[
          { id: TASK_PANEL_IMAGE_GENERATION_TAB_ID, pane: "image-generation", kind: "image" as const, Panel: ImageGenerationToolPanel },
          { id: TASK_PANEL_VIDEO_GENERATION_TAB_ID, pane: "video-generation", kind: "video" as const, Panel: VideoGenerationToolPanel },
          { id: TASK_PANEL_SPEECH_GENERATION_TAB_ID, pane: "speech-generation", kind: "speech" as const, Panel: SpeechGenerationToolPanel },
        ].filter((tool) => openTabIds.includes(tool.id)).map(({ id, pane, kind, Panel }) => (
          <div
            key={id}
            id={`subagent-task-tab-${pane}`}
            className={`subagent-task-panel-tab-pane ${activeTab === id ? "is-active" : "is-inactive"}`}
            role="tabpanel"
            hidden={activeTab !== id}
          >
            <Panel
              key={`${workspacePath}:${threadId ?? ""}`}
              context={{ workspacePath, ...(threadId ? { threadId } : {}) }}
              active={surfaceActive && generationToolsActive && activeTab === id}
              onOpenSettings={() => onOpenGenerationSettings(kind)}
            />
          </div>
        ))}
        {hasOpenTerminalTabs ? (
          <div
            className={`subagent-task-panel-tab-pane subagent-task-panel-tab-pane--terminal ${terminalTabSelected ? "is-active" : "is-inactive"}`}
            hidden={!terminalTabSelected}
          >
            {terminalPanel}
          </div>
        ) : null}
        {newTabIds.map((tabId) => (
          <div
            key={tabId}
            id={`subagent-task-tab-${tabId}`}
            className={`subagent-task-panel-tab-pane subagent-task-panel-tab-pane--new ${activeTab === tabId ? "is-active" : "is-inactive"}`}
            role="tabpanel"
            hidden={activeTab !== tabId}
          >
            <TaskPanelNewTab hideProjectTools={browserOnly} tabId={tabId} onOpenTool={onOpenHomeTool} onNavigate={onNavigateNewTab} />
          </div>
        ))}
        {filesSelected ? (
          <div id="subagent-task-tab-files" className="subagent-task-panel-tab-pane" role="tabpanel">
            <WorkspaceFileBrowser
              workspacePath={fileBrowserTarget?.workspacePath ?? workspacePath}
              {...(fileBrowserTarget && { target: fileBrowserTarget })}
              {...(threadId ? { threadId } : {})}
            />
          </div>
        ) : null}
        {fileViewerSelected ? (
          <div
            id="subagent-task-tab-file-viewer"
            className="subagent-task-panel-tab-pane subagent-task-panel-tab-pane--file-viewer"
            role="tabpanel"
          >
            <WorkspaceFileViewer
              workspacePath={workspacePath}
              {...(threadId ? { threadId } : {})}
              {...(fileTarget ? { target: fileTarget } : {})}
              onViewedFileChange={onViewedFileChange}
            />
          </div>
        ) : null}
        {reviewSelected ? (
          <div
            id="subagent-task-tab-review"
            className="subagent-task-panel-tab-pane subagent-task-panel-tab-pane--review"
            role="tabpanel"
          >
            <WorkspaceDiffPanel
              loading={(reviewLoading ?? false) && !reviewDiff}
              discardBusy={reviewDiscardBusy ?? false}
              refreshing={reviewLoading ?? false}
              {...(reviewError && { error: reviewError })}
              {...(reviewDiff && { diff: reviewDiff })}
              {...(reviewSelection && { selection: reviewSelection })}
              loadFileDiff={loadFileDiff}
              revision={reviewRevision ?? 0}
              onSelectItem={onSelectReviewItem}
              {...(onDiscardReviewPath && { onDiscardPath: onDiscardReviewPath })}
              {...(onDeleteReviewPath && { onDeletePath: onDeleteReviewPath })}
              {...(onOpenReviewFile && { onOpenInFiles: onOpenReviewFile })}
              {...(onOpenReviewContainingFolder && { onOpenContainingFolder: onOpenReviewContainingFolder })}
              {...(onRefreshReview && { onRefresh: onRefreshReview })}
            />
          </div>
        ) : null}
        <BrowserTaskWorkspace hideProjectTools={browserOnly} instances={browserTabs} activeBrowserId={activeBrowserId}
          surfaceActive={surfaceActive} split={browserSplit} splitBusy={browserSplitBusy}
          onChangeSplit={onChangeBrowserSplit} onToggleSplit={onToggleBrowserSplit}
          onSelectBrowser={onSelectBrowser} onOpenTool={onOpenHomeTool} />
        {planSelected && plan ? (
          <div id="subagent-task-tab-plan" className="subagent-task-panel-tab-pane" role="tabpanel">
            <PlanDetailPanel plan={plan} />
          </div>
        ) : null}
        {activeTtsArtifact ? (
          <div className="subagent-task-panel-tab-pane" role="tabpanel">
            <TtsArtifactPlayer key={activeTtsArtifact.id} artifact={activeTtsArtifact} />
          </div>
        ) : null}
        {imageSelected && activeImageArtifact ? (
          <div
            className="subagent-task-panel-tab-pane subagent-task-panel-tab-pane--image-artifact"
            role="tabpanel"
          >
            <ImageGenerationArtifactDetail
              artifact={activeImageArtifact}
              artifacts={imageArtifacts}
              surfaceActive={surfaceActive}
              {...(imageArtifactFocusNonce !== undefined ? { focusRequestId: imageArtifactFocusNonce } : {})}
              {...(onNavigateImageArtifact
                ? {
                    onNavigate: (toArtifactId: string) =>
                      onNavigateImageArtifact(activeImageArtifact.id, toArtifactId),
                  }
                : {})}
            />
          </div>
        ) : null}
        {imageDisplaySelected && activeImageDisplayArtifact ? (
          <div
            className="subagent-task-panel-tab-pane subagent-task-panel-tab-pane--image-artifact"
            role="tabpanel"
          >
            <ImageDisplayArtifactDetail
              artifact={activeImageDisplayArtifact}
              artifacts={imageDisplayArtifacts}
              surfaceActive={surfaceActive}
              {...(imageDisplayArtifactFocusNonce !== undefined
                ? { focusRequestId: imageDisplayArtifactFocusNonce }
                : {})}
              {...(onNavigateImageDisplayArtifact
                ? {
                    onNavigate: (toArtifactId: string) =>
                      onNavigateImageDisplayArtifact(activeImageDisplayArtifact.id, toArtifactId),
                  }
                : {})}
              {...(onDeleteImageDisplayArtifact ? { onDelete: onDeleteImageDisplayArtifact } : {})}
            />
          </div>
        ) : null}
        {activeSubagentCard ? (
          <div
            id={`subagent-task-tab-${activeSubagentCard.key}`}
            className="subagent-task-panel-tab-pane"
            role="tabpanel"
          >
            <div className="subagent-task-detail">
              <ObservedAcpSubagentCancellation
                live={liveAcpSubagents && surfaceActive && isThreadActive(threadStatus) &&
                  isSubagentActive(activeSubagentCard)}
                threadId={threadId} agentId={activeSubagentCard.agent.agentId}
              />
              <SubagentProjectionDetail
                key={JSON.stringify([threadId, activeSubagentCard.agent.agentInstanceId ?? activeSubagentCard.key,
                  projection?.historyRevision])}
                card={activeSubagentCard}
                {...(projection && { projection })}
                requestSpansById={requestSpansById}
                threadActive={isThreadActive(threadStatus ?? projection?.thread.status)}
                v2Only={v2Only}
              />
            </div>
          </div>
        ) : null}
        {terminalTasksSelected ? (
          <div
            id="subagent-task-tab-background-terminal"
            className="subagent-task-panel-tab-pane"
            role="tabpanel"
          >
            <BackgroundTerminalTasksPanel
              tasks={backgroundTasks}
              onOpenTask={onOpenTerminalTask}
              onStopTask={onStopTerminalTask}
            />
          </div>
        ) : null}
        {sshBookmarksSelected ? (
          <div id="subagent-task-tab-ssh-bookmarks" className="subagent-task-panel-tab-pane" role="tabpanel">
            <SshBookmarksPanel
              workspacePath={workspacePath}
              bookmarks={[...sshBookmarks]}
              {...(centerServerSyncVisible !== undefined ? { centerServerSyncVisible } : {})}
              {...(onSyncDomain ? { onSyncDomain } : {})}
              onBookmarksChange={onSshBookmarksChange}
              onConnect={onConnectSshBookmark}
            />
          </div>
        ) : null}
        {startupScriptsSelected ? (
          <div id="subagent-task-tab-startup-scripts" className="subagent-task-panel-tab-pane" role="tabpanel">
            <StartupScriptsPanel workspacePath={workspacePath} />
          </div>
        ) : null}
      </div>
    </section>
  );
}
