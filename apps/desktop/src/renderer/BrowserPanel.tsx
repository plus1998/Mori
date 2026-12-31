import { formatUserFacingError } from "./user-facing-error";
import { UserFacingErrorText } from "./UserFacingErrorText";
import {
  AudioLines, Video,
  Palette,
  Play,
  ArrowLeft,
  ArrowRight,
  Camera,
  ExternalLink,
  Download,
  FolderOpen,
  KeyRound,
  ListChecks,
  LoaderCircle,
  MoreHorizontal,
  RefreshCw,
  Smartphone,
  Terminal,
  MousePointer2,
  TextSelect,
  Columns2,
  AppWindow,
  Hand,
  Sparkles,
} from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  isMoriBrowserScopeId,
  type BrowserViewState,
  resolveBrowserNavigateTarget,
} from "../shared/browser";
import { BrowserViewportControls } from "./BrowserViewportControls";
import { BrowserDownloadsPanel } from "./BrowserDownloadsPanel";
import { BrowserPanelOverlay } from "./BrowserPanelOverlay";
import { BrowserWebviewViewportMarker } from "./BrowserWebviewViewportMarker";
import { useBrowserInstanceIds } from "./browser-state-store";
import type { TaskPanelHomeTool } from "./task-panel-tabs";
import { insertBrowserSelection, MORI_BROWSER_ATTACH_EVENT } from "./browser-selection-events";
import { formatIpcInvokeError } from "./AppMessage";
import { BrowserAddressInput, browserAddressDisplayValue } from "./BrowserAddressInput";
import { showBrowserScreenshot } from "./browser-screenshot-events";
import { BrowserToolbarMenu, type BrowserToolbarMenuItem } from "./BrowserToolbarMenu";

import { FileShareToolButton } from "./FileSharePanel";
import "./browser-window.css";
import "./subagent-task-drawer-home.css";

const ICON_SIZE = 15;

export interface BrowserPanelProps {
  standalone?: boolean;
  hideProjectTools?: boolean;
  /** True when this browser task-panel tab is the active pane. */
  active: boolean;
  /** A split's secondary pane stays visible without taking the focused browser. */
  visible?: boolean;
  /** Eco browser instance id for this task tab. */
  browserId: string;
  onOpenTool: (browserId: string, tool: TaskPanelHomeTool) => void;
  onToggleSplit?: () => void;
  split?: boolean;
  splitBusy?: boolean;
}

/**
 * Right task-panel browser chrome. Guest WebContents are owned by
 * {@link browserWebviewPool} in {@link BrowserWebviewLayer}; this panel only
 * publishes viewport bounds via {@link BrowserWebviewViewportMarker}.
 */
export function BrowserPanel({ active, visible = active, browserId, onOpenTool, onToggleSplit, split, splitBusy, standalone = false, hideProjectTools = false }: BrowserPanelProps) {
  const { t } = useTranslation();
  const toolHomeTitleId = `browser-tool-home-title-${browserId}`;
  const [state, setState] = useState<BrowserViewState | undefined>();
  const [address, setAddress] = useState("");
  const [showViewportControls, setShowViewportControls] = useState<boolean | null>(null);
  const [selecting, setSelecting] = useState<"element" | "text">();
  const [selectionError, setSelectionError] = useState<string>();
  const [showDownloads, setShowDownloads] = useState(false);
  const [openingExternal, setOpeningExternal] = useState(false);
  const [capturingScreenshot, setCapturingScreenshot] = useState(false);
  const [screenshotError, setScreenshotError] = useState<string>();
  const [toolbarMenu, setToolbarMenu] = useState<{
    trigger: HTMLElement;
    focusOnOpen: boolean;
    compactNav: boolean;
  }>();
  const [externalOpenError, setExternalOpenError] = useState<{
    browserId: string;
    url: string;
    message: string;
  }>();
  const selectionRequest = useRef(0);
  const addressInputId = useId();
  const [addressMenuOpen, setAddressMenuOpen] = useState(false);
  const [windowError, setWindowError] = useState<string>();
  const [movingWindow, setMovingWindow] = useState(false);
  /** Main drops a closed browser from its guest list — never focus a page that is gone. */
  const liveBrowserIds = useBrowserInstanceIds();
  const instance = state?.allInstances.find((item) => item.id === browserId);
  const browserLive = standalone ? Boolean(instance) : liveBrowserIds.includes(browserId);
  const inOtherWindow = Boolean(instance?.windowed && !standalone);
  const downloads = instance?.downloads;
  const viewportControlsVisible = showViewportControls ?? Boolean(instance?.viewport);
  const displayUrl = instance?.url ?? "about:blank";
  const canGoBack = instance?.canGoBack ?? false;
  const canGoForward = instance?.canGoForward ?? false;
  const isLoading = instance?.isLoading ?? false;
  const isMoriBrowser = isMoriBrowserScopeId(instance?.threadId ?? "");
  const moriBusy =
    isMoriBrowser &&
    (state?.activeMoriBrowserScopeIds
      ? state.activeMoriBrowserScopeIds.includes(instance?.threadId ?? "")
      : Boolean(state?.moriBrowserActive));
  const showToolHome = instance !== undefined && !isLoading && displayUrl === "about:blank";

  useEffect(() => {
    void window.eco?.getBrowserState?.().then((next) => {
      setState(next);
      const url = next.allInstances.find((i) => i.id === browserId)?.url;
      if (url === undefined) return;
      setAddress(url === "about:blank" ? "" : url);
    });
  }, [browserId]);

  useEffect(() => {
    if (!active || !browserLive || standalone || inOtherWindow) {
      return;
    }
    void window.eco?.browserFocus?.({ browserId, reveal: true });
    void window.eco?.browserSetVisible?.({ visible: true, browserId }).then((next) => {
      if (next) {
        setState(next);
      }
    });
  }, [active, browserId, browserLive, standalone, inOtherWindow]);

  useEffect(() => {
    const unsubscribe = window.eco?.onBrowserStateChanged?.((next) => {
      setState(next);
      if (!visible) {
        return;
      }
      if (!addressMenuOpen && document.activeElement?.id !== addressInputId) {
        const url = next.allInstances.find((i) => i.id === browserId)?.url;
        if (url === undefined) return;
        setAddress(url === "about:blank" ? "" : url);
      }
    });
    return () => unsubscribe?.();
  }, [visible, addressInputId, addressMenuOpen, browserId]);

  async function submitAddress(event: FormEvent) {
    event.preventDefault();
    const url = resolveBrowserNavigateTarget(address);
    if (!url || !window.eco?.browserNavigate) {
      return;
    }
    event.currentTarget.querySelector("input")?.blur();
    const next = await window.eco.browserNavigate({ url, reveal: true, browserId });
    setState(next);
    const shown = next.allInstances.find((i) => i.id === browserId)?.url;
    if (shown === undefined) return;
    setAddress(shown === "about:blank" ? "" : shown);
  }

  useEffect(() => {
    if (!active) {
      selectionRequest.current += 1;
      setSelecting(undefined);
      void window.eco?.browserCancelSelection(browserId);
    }
    return () => {
      selectionRequest.current += 1;
      void window.eco?.browserCancelSelection(browserId);
    };
  }, [active, browserId]);

  useEffect(() => {
    if (!visible) setToolbarMenu(undefined);
  }, [visible]);

  async function captureSelection(kind: "element" | "text") {
    if (selecting) { await window.eco?.browserCancelSelection(browserId); return; }
    const request = ++selectionRequest.current;
    setSelecting(kind);
    setSelectionError(undefined);
    try {
      if (!window.eco) throw new Error(t("browser.selection.unavailable"));
      const selection = await window.eco.browserCaptureSelection({ browserId, kind });
      if (request === selectionRequest.current && selection) insertBrowserSelection(selection);
    } catch (error) {
      if (request === selectionRequest.current) setSelectionError(formatIpcInvokeError(error));
    } finally {
      if (request === selectionRequest.current) setSelecting(undefined);
    }
  }

  async function openExternal() {
    if (openingExternal) return;
    setOpeningExternal(true);
    setExternalOpenError(undefined);
    try {
      if (!window.eco?.browserOpenExternal) throw new Error(t("browser.openExternalUnavailable"));
      await window.eco.browserOpenExternal(browserId);
    } catch (error) {
      setExternalOpenError({ browserId, url: displayUrl, message: formatIpcInvokeError(error) });
    } finally {
      setOpeningExternal(false);
    }
  }

  async function captureScreenshot() {
    if (capturingScreenshot) return;
    setCapturingScreenshot(true);
    setScreenshotError(undefined);
    try {
      if (!window.eco?.browserCaptureScreenshot) throw new Error(t("browser.screenshotUnavailable"));
      const artifact = await window.eco.browserCaptureScreenshot(browserId);
      showBrowserScreenshot({ artifactId: artifact.id, scopeId: artifact.threadId });
    } catch (error) {
      setScreenshotError(formatIpcInvokeError(error));
    } finally {
      setCapturingScreenshot(false);
    }
  }

  async function moveWindow(windowed: boolean) {
    if (movingWindow) return;
    setMovingWindow(true);
    setWindowError(undefined);
    try {
      if (!window.eco) throw new Error(t("browser.selection.unavailable"));
      await window.eco.browserSetWindowed(browserId, windowed);
    }
    catch (error) { setWindowError(formatIpcInvokeError(error)); }
    finally { setMovingWindow(false); }
  }

  const toolbarMenuItems: BrowserToolbarMenuItem[] = [
    ...(!instance?.presentationLocked ? [{
      id: "window", label: t(standalone ? "browser.window.dock" : "browser.window.detach"), icon: <AppWindow size={ICON_SIZE} />,
      disabled: movingWindow || !instance, onSelect: () => void moveWindow(!standalone),
    }] : []),
    ...(toolbarMenu?.compactNav ? [
      { id: "back", label: t("browser.back"), icon: <ArrowLeft size={ICON_SIZE} />, disabled: !canGoBack, onSelect: () => void window.eco?.browserGoBack?.(browserId) },
      { id: "forward", label: t("browser.forward"), icon: <ArrowRight size={ICON_SIZE} />, disabled: !canGoForward, onSelect: () => void window.eco?.browserGoForward?.(browserId) },
      { id: "reload", label: t("browser.reload"), icon: <RefreshCw size={ICON_SIZE} />, onSelect: () => void window.eco?.browserReload?.(browserId) },
    ] : []),
    {
      id: "text", label: t("browser.selection.text"), icon: <TextSelect size={ICON_SIZE} />,
      disabled: showToolHome || isLoading || Boolean(selecting), onSelect: () => void captureSelection("text"),
    },
    {
      id: "downloads", label: t("browser.downloads.title"), icon: <Download size={ICON_SIZE} />,
      active: showDownloads, count: downloads?.length ?? 0, onSelect: () => setShowDownloads(value => !value),
    },
    {
      id: "external", label: t("browser.openExternal"), icon: <ExternalLink size={ICON_SIZE} />,
      disabled: !displayUrl || displayUrl === "about:blank" || openingExternal, onSelect: () => void openExternal(),
    },
    ...(onToggleSplit ? [{
      id: "split", label: t(split ? "browser.split.exit" : "browser.split.start"), icon: <Columns2 size={ICON_SIZE} />,
      active: Boolean(split), disabled: splitBusy ?? false, onSelect: onToggleSplit,
    }] : []),
  ];

  if (inOtherWindow) return (
    <div className="browser-panel browser-window-placeholder" role="status">
      <AppWindow size={28} />
      <p>{t("browser.window.opened")}</p>
      <button type="button" onClick={() => void window.eco?.browserFocus({ browserId })}>{t("browser.window.focus")}</button>
      {!instance?.presentationLocked ? <button type="button" disabled={movingWindow} onClick={() => void moveWindow(false)}>{t("browser.window.dock")}</button> : null}
      {windowError ? <p role="alert"><UserFacingErrorText error={windowError} /></p> : null}
    </div>
  );

  return (
    <div className="browser-panel" aria-label={t("browser.title")}>
      <div className="browser-panel-chrome">
        <div className="browser-panel-leading">
          <div className="browser-panel-nav">
            <button
              type="button"
              className="browser-panel-icon-btn"
              disabled={!canGoBack}
              onClick={() => void window.eco?.browserGoBack?.(browserId)}
              aria-label={t("browser.back")}
              title={t("browser.back")}
            >
              <ArrowLeft size={ICON_SIZE} />
            </button>
            <button
              type="button"
              className="browser-panel-icon-btn"
              disabled={!canGoForward}
              onClick={() => void window.eco?.browserGoForward?.(browserId)}
              aria-label={t("browser.forward")}
              title={t("browser.forward")}
            >
              <ArrowRight size={ICON_SIZE} />
            </button>
            <span className="browser-panel-nav-divider" aria-hidden />
            <button
              type="button"
              className="browser-panel-icon-btn"
              onClick={() => void window.eco?.browserReload?.(browserId)}
              aria-label={t("browser.reload")}
              title={t("browser.reload")}
            >
              {isLoading ? (
                <LoaderCircle size={ICON_SIZE} className="browser-panel-spin" />
              ) : (
                <RefreshCw size={ICON_SIZE} />
              )}
            </button>
          </div>
          <button
            type="button"
            className={`browser-panel-icon-btn${selecting === "element" ? " is-active" : ""}`}
            aria-label={t(selecting === "element" ? "browser.selection.cancel" : "browser.selection.element")}
            title={t(selecting === "element" ? "browser.selection.cancel" : "browser.selection.element")}
            aria-pressed={selecting === "element"}
            disabled={showToolHome || isLoading || selecting === "text"}
            onClick={() => void captureSelection("element")}
          >
            <MousePointer2 size={ICON_SIZE} />
          </button>
        </div>
        <form className="browser-panel-address-form" onSubmit={(event) => void submitAddress(event)}>
          <label className="sr-only" htmlFor={addressInputId}>
            {t("browser.address")}
          </label>
          <BrowserAddressInput
            id={addressInputId}
            value={address}
            displayValue={browserAddressDisplayValue(displayUrl)}
            onValueChange={setAddress}
            onEditingEnd={() => setAddress(displayUrl === "about:blank" ? "" : displayUrl)}
            onMenuOpenChange={setAddressMenuOpen}
            active={active}
          />
        </form>
        <div className="browser-panel-actions">
          {isMoriBrowser && (!standalone || moriBusy) ? (
            <button type="button" className="browser-panel-icon-btn"
              aria-label={t(moriBusy ? "moriUi.moriAssistant.browserTakeover" : "moriUi.moriAssistant.browserHandoff")}
              title={t(moriBusy ? "moriUi.moriAssistant.browserTakeover" : "moriUi.moriAssistant.browserHandoff")}
              disabled={!moriBusy && (showToolHome || !state?.agentIntegrationEnabled)}
              onClick={() => {
                if (moriBusy) {
                  void window.eco?.moriAssistantCancel().catch(error => setSelectionError(formatIpcInvokeError(error)));
                } else {
                  window.dispatchEvent(new CustomEvent(MORI_BROWSER_ATTACH_EVENT, { detail: browserId }));
                }
              }}>
              {moriBusy ? <Hand size={ICON_SIZE} aria-hidden /> : <Sparkles size={ICON_SIZE} aria-hidden />}
            </button>
          ) : null}
          <button
            type="button"
            className="browser-panel-icon-btn"
            disabled={!instance || showToolHome || isLoading || capturingScreenshot}
            aria-busy={capturingScreenshot}
            aria-label={t("browser.screenshot")}
            title={t("browser.screenshot")}
            onClick={() => void captureScreenshot()}
          >
            {capturingScreenshot ? <LoaderCircle size={ICON_SIZE} className="browser-panel-spin" /> : <Camera size={ICON_SIZE} />}
          </button>
          <button
            type="button"
            className={`browser-panel-icon-btn${instance?.viewport ? " is-active" : ""}`}
            aria-label={t("browser.viewportDevice")}
            title={t("browser.viewportDevice")}
            aria-expanded={viewportControlsVisible}
            onClick={() => setShowViewportControls(!viewportControlsVisible)}
          >
            <Smartphone size={ICON_SIZE} />
          </button>
          <button
            type="button"
            className="browser-panel-icon-btn browser-toolbar-more"
            aria-label={t("browser.moreActions")}
            title={t("browser.moreActions")}
            aria-haspopup="menu"
            aria-expanded={Boolean(toolbarMenu)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              const trigger = event.currentTarget;
              setToolbarMenu(current => current ? undefined : {
                trigger,
                focusOnOpen: event.detail === 0,
                compactNav: (trigger.closest(".browser-panel")?.getBoundingClientRect().width ?? Infinity) <= 260,
              });
            }}
          >
            <MoreHorizontal size={ICON_SIZE} />
            {downloads?.length ? <span className="browser-toolbar-more-badge">{downloads.length}</span> : null}
          </button>
        </div>
      </div>
      {toolbarMenu ? (
        <BrowserToolbarMenu trigger={toolbarMenu.trigger} label={t("browser.moreActions")}
          items={toolbarMenuItems} focusOnOpen={toolbarMenu.focusOnOpen} onClose={() => setToolbarMenu(undefined)} />
      ) : null}
      {externalOpenError?.browserId === browserId && externalOpenError.url === displayUrl ? (
        <div className="browser-viewport-error" role="alert">
          {t("browser.openExternalFailed", { error: formatUserFacingError(externalOpenError.message, { translate: t }) })}
        </div>
      ) : null}
      {screenshotError ? (
        <div className="browser-viewport-error" role="alert">
          {t("browser.screenshotFailed", { error: formatUserFacingError(screenshotError, { translate: t }) })}
        </div>
      ) : null}
      {windowError ? <div className="browser-viewport-error" role="alert"><UserFacingErrorText error={windowError} /></div> : null}
      {visible && (showDownloads || selecting === "element") ? (
        <BrowserPanelOverlay browserId={browserId}>
          {showDownloads ? <BrowserDownloadsPanel browserId={browserId} files={downloads ?? []} onClose={() => setShowDownloads(false)} /> : null}
          {selecting === "element" ? <div className="browser-selection-hint" role="status">{t("browser.selection.hint")}</div> : null}
        </BrowserPanelOverlay>
      ) : null}
      {viewportControlsVisible ? (
        <BrowserViewportControls browserId={browserId} viewport={instance?.viewport} onChange={setState} />
      ) : null}
      {selectionError ? <div className="browser-viewport-error" role="alert"><UserFacingErrorText error={selectionError} /></div> : null}
      {instance?.viewportError ? (
        <div className="browser-viewport-error" role="alert">
          <UserFacingErrorText error={instance.viewportError} />
        </div>
      ) : null}
      <div className="browser-panel-content">
        {showToolHome && !standalone && !hideProjectTools && !isMoriBrowser ? (
          <section
            className="task-panel-home-actions browser-panel-tool-home"
            aria-labelledby={toolHomeTitleId}
          >
            <h2 id={toolHomeTitleId}>{t("browser.toolsTitle")}</h2>
            <button type="button" onClick={() => onOpenTool(browserId, "review")}>
              <ListChecks size={17} aria-hidden />
              <span>{t("task.review")}</span>
            </button>
            <button type="button" onClick={() => onOpenTool(browserId, "terminal")}>
              <Terminal size={17} aria-hidden />
              <span>{t("task.terminal")}</span>
            </button>
            <button type="button" onClick={() => onOpenTool(browserId, "files")}>
              <FolderOpen size={17} aria-hidden />
              <span>{t("task.files")}</span>
            </button>
            <FileShareToolButton />
            <button type="button" onClick={() => onOpenTool(browserId, "sshBookmarks")}>
              <KeyRound size={17} aria-hidden />
              <span>{t("app.sshBookmarks.title")}</span>
            </button>
            <button type="button" onClick={() => onOpenTool(browserId, "imageGeneration")}>
              <Palette size={17} aria-hidden />
              <span>{t("settings.imageGeneration.title")}</span>
            </button>
            <button type="button" onClick={() => onOpenTool(browserId, "videoGeneration")}>
              <Video size={17} aria-hidden />
              <span>{t("settings.video.title")}</span>
            </button>
            <button type="button" onClick={() => onOpenTool(browserId, "speechGeneration")}>
              <AudioLines size={17} aria-hidden />
              <span>{t("settings.tts.title")}</span>
            </button>
            <button type="button" onClick={() => onOpenTool(browserId, "startupScripts")}>
              <Play size={17} aria-hidden />
              <span>{t("startupScripts.title")}</span>
            </button>
          </section>
        ) : null}
        <BrowserWebviewViewportMarker browserId={browserId} active={visible} />
      </div>
    </div>
  );
}
