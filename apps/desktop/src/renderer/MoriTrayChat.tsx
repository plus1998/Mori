import { UserFacingErrorText } from "./UserFacingErrorText";
import type { ConversationMessage } from "@eco/shared";
import {
  AlertCircle,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  History,
  LoaderCircle,
  Maximize2,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { MoriAssistantSnapshot } from "../shared/mori-assistant";
import { defaultBuiltinMascotForAssistant } from "../shared/mori-avatar";
import type { MoriTrayState } from "../shared/mori-tray";
import type { PromptImagePreview } from "../shared/prompt-image-metadata";
import { ActivityFeedLayoutContext } from "./activity-feed-layout-context";
import { BROWSER_HTML_OPEN_EVENT, BROWSER_LINK_OPEN_EVENT, isHttpishHref } from "./browser-link";
import {
  COMPOSER_MAX_IMAGES,
  type ComposerImageAttachment,
  readImageFileAsAttachment,
  readPromptImageData,
  revokeComposerAttachmentPreviews,
  toPromptImageAttachments,
} from "./composer-attachments";
import { MarkdownContent } from "./MarkdownContent";
import { MoriAvatar } from "./MoriAvatar";
import { MoriVaultSavePromptCard } from "./MoriVaultSettings";
import {
  composeTrayQuestionAnswer,
  createTrayWheelGesture,
  isTrayExpandedHeight,
  isTrayGlassSearch,
  mergeTrayMessages,
  readTrayDraft,
  readTraySelectedAssistant,
  resolveTrayFileReferencePath,
  selectTrayAssistant,
  shouldMarkTrayRead,
  trayCurrentSessionTitle,
  trayDesktopSessions,
  trayDraftKey,
  trayDragShouldCollapse,
  trayDragShouldExpand,
  trayMessageImages,
  trayRestoreScrollTop,
  trayViewTargetId,
  traySnapshotMatchesSelection,
  trayUnreadForAssistant,
  trayVisibleMessageKind,
  writeTrayDraft,
  writeTraySelectedAssistant,
} from "./mori-tray-api";
import { type MoriTrayTextKey, moriTrayText } from "./mori-tray-i18n";
import { dismissMarkdownLightbox } from "./prosemirror/feed-markdown";
import { PromptImageContext, PromptImageLightbox } from "./prompt-image-lightbox";
import { StreamingMarkdownContent } from "./StreamingMarkdownContent";
import { APP_THEME_STORAGE_KEY, readStoredAppTheme, resolveAppTheme, subscribeToSystemTheme } from "./theme";
import { WorkPortrait } from "./WorkPortrait";
import { WORKSPACE_FILE_REFERENCE_EVENT, type WorkspaceFileReference } from "./workspace-file-reference";
import { WorkAssistantGroupFeed,useWorkAssistantGroupFeed } from "./WorkAssistantGroupFeed";
import { moriOperatorUiText } from "./mori-ui-copy";
import "./mori-tray.css";

function trayApi() {
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function useTrayText() {
  const { i18n } = useTranslation();
  return useCallback((key: MoriTrayTextKey) => moriTrayText(i18n.language, key), [i18n.language]);
}

export function MoriTrayMessage({
  message,
  hydrated,
  onOpenImage,
}: {
  message: ConversationMessage;
  hydrated: Record<string, { src?: string; error?: string }>;
  onOpenImage: (image: PromptImagePreview) => void;
}) {
  const t = useTrayText();
  const kind = trayVisibleMessageKind(message);
  if (kind === "hidden") return null;
  const images = trayMessageImages(message);
  return (
    <div className={`mori-tray-message is-${kind}`} data-message-id={message.messageId}>
      <div className="mori-tray-bubble">
        {images.length > 0 ? (
          <div className="mori-tray-message-images">
            {images.map((image) => {
              const entry = hydrated[`${message.messageId}:${image.id}`];
              return (
                <button
                  key={image.id}
                  type="button"
                  className="mori-tray-message-image"
                  aria-label={t("openImage")}
                  onClick={() => onOpenImage(image as PromptImagePreview)}
                >
                  {image.data ? (
                    <img src={`data:${image.mediaType};base64,${image.data}`} alt={t("imageAlt")} />
                  ) : entry?.src ? (
                    <img src={entry.src} alt={t("imageAlt")} />
                  ) : entry?.error ? (
                    <span className="mori-tray-message-image-placeholder" role="alert">
                      {t("imageLoadFailed")}
                    </span>
                  ) : (
                    <span className="mori-tray-message-image-placeholder">{t("imageAlt")}</span>
                  )}
                </button>
              );
            })}
          </div>
        ) : null}
        {message.body.trim() ? (
          kind === "assistant" ? (
            <StreamingMarkdownContent
              text={message.body}
              streaming={message.status === "streaming"}
              className="mori-tray-markdown"
            />
          ) : (
            <MarkdownContent text={message.body} userPrompt className="mori-tray-markdown" />
          )
        ) : null}
      </div>
    </div>
  );
}

export function MoriTrayChat() {
  const t = useTrayText();
  const {i18n}=useTranslation();
  const [trayState, setTrayState] = useState<MoriTrayState>();
  const [trayError, setTrayError] = useState("");
  // One selection generation covers the assistant, explicit history and
  // the window's lifecycle. A slow A → B → A read must not install the
  // original A response into the new selection.
  const [selection,setSelection]=useState<{assistantId:string|undefined;threadId:string|undefined;epoch:number}>({assistantId:undefined,threadId:undefined,epoch:0});
  const selectionRef=useRef(selection);
  const {assistantId:selectedAssistantId,threadId:selectedThreadId,epoch:selectionEpoch}=selection;
  const updateSelection=useCallback((assistantId:string|undefined,threadId:string|undefined,force=false)=>{
    const previous=selectionRef.current;
    if(!force&&previous.assistantId===assistantId&&previous.threadId===threadId)return;
    const next={assistantId,threadId,epoch:previous.epoch+1};
    selectionRef.current=next;
    setSelection(next);
  },[]);
  const setSelectedThreadId=useCallback((id:string|undefined)=>updateSelection(selectionRef.current.assistantId,id),[updateSelection]);
  const [loadedSnapshot,setSnapshot]=useState<{value:MoriAssistantSnapshot;requestedThreadId:string|undefined;epoch:number}>();
  const selectionAvailable=!!trayState?.assistants.some(a=>a.id===selectedAssistantId);
  // Undefined is the live primary request, not a wildcard matching whichever
  // read-only history happened to be rendered on the previous paint.
  const snapshot=selectionAvailable&&loadedSnapshot?.epoch===selectionEpoch&&loadedSnapshot.requestedThreadId===selectedThreadId&&
    traySnapshotMatchesSelection(loadedSnapshot?.value,selectedAssistantId,selectedThreadId)
    ?loadedSnapshot.value:undefined;
  const [errorState,setErrorState]=useState<{epoch:number;message:string}>();
  const snapshotError=errorState?.epoch===selectionEpoch?errorState.message:"";
  const setSnapshotError=useCallback((message:string)=>setErrorState({epoch:selectionRef.current.epoch,message}),[]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [answering, setAnswering] = useState(false);
  const [answer, setAnswer] = useState("");
  const [questionSelections, setQuestionSelections] = useState<Record<string, string>>({});
  const [questionCustoms, setQuestionCustoms] = useState<Record<string, string>>({});
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [olderMessages, setOlderMessages] = useState<ConversationMessage[]>([]);
  const [olderCursor, setOlderCursor] = useState<string>();
  const [olderHasMore, setOlderHasMore] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [draftImages, setDraftImages] = useState<Record<string, ComposerImageAttachment[]>>({});
  const [lightboxImage, setLightboxImage] = useState<PromptImagePreview>();
  const [hydrated, setHydrated] = useState<Record<string, { src?: string; error?: string }>>({});
  // Compact (340x126) by default on every open; the native window animates
  // to 340x640 on expand. `expanded` is the requested intent, while
  // `observedExpanded`/`expandedSettled` track the real window size.
  const [glass] = useState(() => {
    try {
      return isTrayGlassSearch(window.location.search);
    } catch {
      return false;
    }
  });
  const [expanded, setExpanded] = useState(false);
  const [observedExpanded, setObservedExpanded] = useState(() =>
    typeof window !== "undefined" ? isTrayExpandedHeight(window.innerHeight) : false,
  );
  const [expandedSettled, setExpandedSettled] = useState(false);

  const seqRef = useRef(0);
  const failedEpochRef=useRef<number|undefined>(undefined);
  const inFlightKeyRef = useRef<string | null>(null);
  const pendingRefreshRef = useRef<{ queued: boolean; resetOlder: boolean | undefined }>({
    queued: false,
    resetOlder: undefined,
  });
  const followEndRef = useRef(true);
  const lastMarkedRef = useRef("");
  const scrollRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLElement>(null);
  const pendingRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const historyTriggerRef = useRef<HTMLButtonElement>(null);
  const draftImagesRef = useRef(draftImages);
  draftImagesRef.current = draftImages;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const wheelGestureRef = useRef(createTrayWheelGesture());
  const dragRef = useRef<{ startY: number } | undefined>(undefined);
  const scrollPositionsRef = useRef(new Map<string, number>());
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;

  const assistants = trayState?.assistants ?? [];
  const activeAssistant = assistants.find((item) => item.id === selectedAssistantId);
  const draftKey = selectedAssistantId ? trayDraftKey(selectedAssistantId, selectedThreadId) : "";
  const draft =
    selectedAssistantId && draftKey
      ? (drafts[draftKey] ?? readTrayDraft(storage(), selectedAssistantId, selectedThreadId))
      : "";
  const images = draftKey ? (draftImages[draftKey] ?? []) : [];
  const effectiveThreadId = snapshot?.currentThreadId;
  const readOnlyHistory=selectedThreadId!==undefined;
  const visibleMessages = useMemo(
    () => (snapshot ? mergeTrayMessages(olderMessages, snapshot.messages) : []),
    [olderMessages, snapshot],
  );
  const groupFeed=useWorkAssistantGroupFeed(activeAssistant?.kind==="work"&&!readOnlyHistory&&expanded&&snapshot?.settings.enabled?activeAssistant.id:undefined,"tray");
  // On first load, never mount partial scoped content or show a fictional
  // disabled assistant. A known good snapshot may remain during background
  // refresh of the same selection; a new epoch always starts unready.
  const ready=!!snapshot&&groupFeed.ready;
  const initialError=(!snapshot?snapshotError:"")||(!groupFeed.ready?groupFeed.error:"")||(!trayState?trayError:"");
  const noAvailableAssistants=!!trayState&&!trayState.assistants.length;
  const trulyDisabled=snapshot?.settings.enabled===false;
  const unavailable=ready&&trulyDisabled;
  const retryInitial=()=>{
    if(!trayState||!selectionAvailable)void refreshTrayState();
    if(selectedAssistantId)void refreshSnapshot({resetOlder:true,retry:true});
    if(!groupFeed.ready)groupFeed.reload();
  };
  const hasGroup=!!groupFeed.view?.messages.length;
  const lastGroup=groupFeed.view?.messages.at(-1);
  const groupAt=lastGroup?.replies.reduce((at,r)=>r.at>at?r.at:at,lastGroup.at)??"";
  const desktopAt=visibleMessages.reduce((at,m)=>m.occurredAt&&m.occurredAt>at?m.occurredAt:at,"");
  const groupAfter=hasGroup&&(!desktopAt||groupAt>=desktopAt);
  const groupSignature=lastGroup&&JSON.stringify([lastGroup.key,lastGroup.status,lastGroup.text,lastGroup.replies.map(r=>[r.key,r.at,r.text,r.recalled])]);
  const groupSection=hasGroup&&groupFeed.view?<WorkAssistantGroupFeed view={groupFeed.view} canShowMore={groupFeed.canShowMore} showMore={groupFeed.showMore}/>:null;
  const sessions = useMemo(() => trayDesktopSessions(snapshot).filter(s=>s.threadId!==snapshot?.primaryDesktopThreadId), [snapshot]);
  const filteredSessions = useMemo(() => {
    const query = historyQuery.trim().toLowerCase();
    return query ? sessions.filter((item) => item.title.toLowerCase().includes(query)) : sessions;
  }, [sessions, historyQuery]);

  // Theme follows the main window / OS, like the standalone panel window.
  useEffect(() => {
    document.documentElement.dataset.moriSurface = "tray";
    const sync = () => {
      document.documentElement.dataset.theme = resolveAppTheme(readStoredAppTheme());
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === APP_THEME_STORAGE_KEY) sync();
    };
    window.addEventListener("storage", onStorage);
    const offSystemTheme = subscribeToSystemTheme(sync);
    return () => {
      delete document.documentElement.dataset.moriSurface;
      window.removeEventListener("storage", onStorage);
      offSystemTheme();
    };
  }, []);

  const trayStateSeq=useRef(0);
  const refreshTrayState = useCallback(async () => {
    const seq=++trayStateSeq.current;
    try {
      const state=await trayApi().moriTrayState();
      if(seq!==trayStateSeq.current)return;
      setTrayState(state);
      setTrayError("");
    } catch (error) {
      if(seq===trayStateSeq.current)setTrayError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const refreshSnapshot = useCallback(async (options?: { resetOlder?: boolean; retry?:boolean }) => {
    const { assistantId, threadId, epoch } = selectionRef.current;
    if(document.visibilityState!=="visible")return;
    if(failedEpochRef.current===epoch&&!options?.retry)return;
    if(options?.retry)failedEpochRef.current=undefined;
    if (!assistantId) {
      setSnapshot(undefined);
      setLoading(false);
      return;
    }
    const key = `${assistantId}::${threadId ?? "default"}::${epoch}`;
    if (inFlightKeyRef.current === key) {
      // Coalesce bursts (e.g. per-token change events) into one trailing fetch.
      // Keep the queued flag even when the new call carries no options.
      pendingRefreshRef.current.queued = true;
      if (options?.resetOlder !== undefined) pendingRefreshRef.current.resetOlder = options.resetOlder;
      return;
    }
    inFlightKeyRef.current = key;
    pendingRefreshRef.current.queued = false;
    pendingRefreshRef.current.resetOlder = undefined;
    const seq = ++seqRef.current;
    setLoading(true);
    setSnapshotError("");
    try {
      const next = await trayApi().moriTraySnapshot(assistantId, threadId);
      if (
        seq !== seqRef.current ||
        selectionRef.current.epoch !== epoch ||
        selectionRef.current.assistantId !== assistantId ||
        selectionRef.current.threadId !== threadId
      )
        return;
      if (!traySnapshotMatchesSelection(next, assistantId, threadId)) throw Error("The selected assistant response did not match the current selection.");
      // Migration: only import the draft belonging to the real primary
      // thread. A remembered historical thread is never opened or used as a
      // delivery target. Keep any older draft under its original key.
      if(threadId===undefined&&next.primaryDesktopThreadId){
        const primary=next.primaryDesktopThreadId,defaultKey=trayDraftKey(assistantId,undefined);
        const legacy=readTrayDraft(storage(),assistantId,primary);
        if(legacy&&draftsRef.current[defaultKey]===undefined&&!readTrayDraft(storage(),assistantId,undefined)){
          setDrafts(current=>current[defaultKey]!==undefined?current:{...current,[defaultKey]:legacy});
          writeTrayDraft(storage(),assistantId,undefined,legacy);
          if(readTrayDraft(storage(),assistantId,undefined)===legacy)writeTrayDraft(storage(),assistantId,primary,"");
        }
      }
      failedEpochRef.current=undefined;
      setSnapshot({value:next,requestedThreadId:threadId,epoch});
      setSnapshotError("");
      if (options?.resetOlder) {
        setOlderCursor(next.messageCursor);
        setOlderHasMore(Boolean(next.hasMoreMessages && next.messageCursor));
      }
    } catch (error) {
      if (
        seq !== seqRef.current ||
        selectionRef.current.epoch !== epoch ||
        selectionRef.current.assistantId !== assistantId ||
        selectionRef.current.threadId !== threadId
      )
        return;
      // A failed read may be a revoked binding or a removed assistant.
      // Do not keep its historical content or repeatedly flash an error into
      // a loading state on unrelated tray/assistant notifications.
      failedEpochRef.current=epoch;
      setSnapshot(undefined);
      setSnapshotError(error instanceof Error ? error.message : String(error));
    } finally {
      if (seq === seqRef.current) {
        inFlightKeyRef.current = null;
        setLoading(false);
        const { queued, resetOlder } = pendingRefreshRef.current;
        pendingRefreshRef.current = { queued: false, resetOlder: undefined };
        if (queued&&selectionRef.current.epoch===epoch) void refreshSnapshot(resetOlder ? { resetOlder: true } : undefined);
      }
    }
  }, []);

  const expandSeqRef = useRef(0);
  const pendingSettleRef = useRef(false);
  const requestExpand = useCallback(() => {
    if (expandedRef.current) return;
    const seq = ++expandSeqRef.current;
    setExpanded(true);
    setExpandedSettled(false);
    void trayApi()
      .moriTraySetExpanded(true)
      .then(() => {
        if (expandSeqRef.current !== seq) return;
        // Native resolves only once the expanded size is in place.
        if (isTrayExpandedHeight(window.innerHeight)) setExpandedSettled(true);
        else pendingSettleRef.current = true;
      })
      .catch((error: unknown) => {
        if (expandSeqRef.current !== seq) return; // superseded by hide / a newer request
        setExpanded(false);
        setSnapshotError(error instanceof Error ? error.message : String(error));
      });
  }, []);

  const requestCollapse = useCallback(() => {
    if (!expandedRef.current) return;
    const seq = ++expandSeqRef.current;
    setExpanded(false);
    setExpandedSettled(false);
    pendingSettleRef.current = false;
    restoredForRef.current = undefined;
    setHistoryOpen(false);
    setSelectedThreadId(undefined);
    setHistoryQuery("");
    setLightboxImage(undefined);
    dismissMarkdownLightbox();
    wheelGestureRef.current.reset();
    dragRef.current = undefined;
    void trayApi()
      .moriTraySetExpanded(false)
      .then(() => {
        if (expandSeqRef.current === seq) setExpandedSettled(false);
      })
      .catch((error: unknown) => {
        if (expandSeqRef.current !== seq) return;
        setExpanded(true);
        setSnapshotError(error instanceof Error ? error.message : String(error));
      });
  }, []);

  // Observe the real window size: the native animation owns the geometry.
  // Settled is driven by the moriTraySetExpanded resolve (size in place);
  // resize only completes a pending settle if the size lands after resolve.
  useEffect(() => {
    const sync = () => {
      const isExpanded = isTrayExpandedHeight(window.innerHeight);
      setObservedExpanded(isExpanded);
      if (pendingSettleRef.current && isExpanded) {
        pendingSettleRef.current = false;
        setExpandedSettled(true);
      }
    };
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  // Every reopen starts compact and clears overlays; drafts and scroll
  // positions are kept (text drafts persist, image drafts stay in memory).
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return;
      expandSeqRef.current++;
      pendingSettleRef.current = false;
      restoredForRef.current = undefined;
      setExpanded(false);
      setExpandedSettled(false);
      setHistoryOpen(false);
      updateSelection(selectionRef.current.assistantId,undefined,true);
      setHistoryQuery("");
      setLightboxImage(undefined);
      dismissMarkdownLightbox();
      wheelGestureRef.current.reset();
      dragRef.current = undefined;
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  // Restore once per (list DOM instance, conversation): the list is
  // unmounted by history/collapse/hide, so a fresh node must restore again.
  // Never mark restored before a real node and a matching snapshot render.
  const restoredForRef = useRef<{ node: HTMLElement; key: string } | undefined>(undefined);
  useLayoutEffect(() => {
    if (!expanded || historyOpen || !draftKey || !ready || loading || !snapshot) return;
    if (!traySnapshotMatchesSelection(snapshot, selectedAssistantId, selectedThreadId)) return;
    const node = scrollRef.current;
    if (!node || (restoredForRef.current?.node === node && restoredForRef.current.key === draftKey)) return;
    const saved = scrollPositionsRef.current.get(draftKey);
    // No saved offset means the reader was following the newest message.
    followEndRef.current = saved === undefined;
    node.scrollTop = trayRestoreScrollTop({
      followEnd: followEndRef.current,
      saved,
      scrollHeight: node.scrollHeight,
    });
    restoredForRef.current = { node, key: draftKey };
  }, [expanded, historyOpen, draftKey, ready, loading, snapshot, selectedAssistantId, selectedThreadId]);

  // Resolve only the remembered assistant once the tray state arrives.
  // selectedAssistantId starts undefined, so this runs before any snapshot
  // request; later trayState refreshes are no-ops for the current assistant.
  useEffect(() => {
    if (!trayState) return;
    const rememberedId = selectedAssistantId ?? readTraySelectedAssistant(storage());
    const nextId = selectTrayAssistant(trayState.assistants, rememberedId);
    if (!nextId) {
      if (selectedAssistantId !== undefined) {
        updateSelection(undefined,undefined);
        setSnapshot(undefined);
        setLoading(false);
      }
      return;
    }
    if (nextId === selectedAssistantId) return;
    updateSelection(nextId,undefined);
    writeTraySelectedAssistant(storage(), nextId);
    setOlderMessages([]);
    setAnswer("");
  }, [trayState, selectedAssistantId,updateSelection]);

  useEffect(() => {
    if (!selectedAssistantId) return;
    setOlderMessages([]);
    setOlderCursor(undefined);
    setOlderHasMore(false);
    setAnswer("");
    setQuestionSelections({});
    setQuestionCustoms({});
    restoredForRef.current = undefined;
    followEndRef.current = !scrollPositionsRef.current.has(trayDraftKey(selectedAssistantId, selectedThreadId));
    void refreshSnapshot({ resetOlder: true });
  }, [selectedAssistantId, selectedThreadId, selectionEpoch, refreshSnapshot]);

  useEffect(() => {
    void refreshTrayState();
    const offTray = window.eco?.onMoriTrayChanged?.(() => {
      if (document.visibilityState === "visible") void refreshTrayState();
    });
    const offAssistants = window.eco?.onMoriAssistantsChanged?.((event) => {
      if (document.visibilityState !== "visible") return;
      // Only this assistant's chat changes refresh the snapshot; registry
      // changes only affect the assistant list, operator changes do not
      // affect chat, and other assistants' activity must not churn this window.
      if (event.reason === "registry") {
        void refreshTrayState();
        return;
      }
      if (event.reason !== "assistant") return;
      if (event.assistantId && event.assistantId !== selectionRef.current.assistantId) return;
      // Content refresh is coalesced inside refreshSnapshot; older-page
      // state is preserved so early history is not re-fetched from page one.
      void refreshSnapshot();
    });
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      void refreshTrayState();
      void refreshSnapshot();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshTrayState();
        void refreshSnapshot();
      }else {
        setHistoryOpen(false);
        setSelectedThreadId(undefined);
        setHistoryQuery("");
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      offTray?.();
      offAssistants?.();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refreshTrayState, refreshSnapshot]);

  useEffect(() => {
    if (snapshot?.pendingInput?.id) {
      setAnswer("");
      setQuestionSelections({});
      setQuestionCustoms({});
    }
  }, [snapshot?.pendingInput?.id]);

  // Keep the newest message in view unless the user scrolled up to read.
  useEffect(() => {
    if (!followEndRef.current) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [visibleMessages, snapshot?.status, loading, groupSignature, groupAfter]);

  const maybeMarkRead = useCallback(() => {
    const { assistantId, threadId } = selectionRef.current;
    if (!ready || !assistantId || historyOpen || lightboxImage || document.querySelector(".markdown-lightbox")) return;
    // Compact never clears unread; expanded requires the animation to have
    // settled at the expanded size, with focus and the list at the bottom.
    if (!expandedRef.current || !observedExpanded || !expandedSettled) return;
    // Do not clear unread until this list instance has restored its position.
    if (restoredForRef.current?.node !== scrollRef.current ||
        restoredForRef.current?.key !== trayDraftKey(assistantId, threadId)) return;
    if (document.visibilityState !== "visible") return;
    if (!traySnapshotMatchesSelection(snapshot, assistantId, threadId)) return;
    const targetThreadId = trayViewTargetId(threadId, snapshot);
    if (!targetThreadId || snapshot?.currentThreadId !== targetThreadId) return;
    const node = scrollRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const visible = rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    const hasOverflow = node.scrollHeight > node.clientHeight + 1;
    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    if (
      !shouldMarkTrayRead({
        focused: document.hasFocus(),
        hasNode: true,
        visible,
        hasOverflow,
        distanceFromBottom,
        expanded: expandedRef.current && observedExpanded && expandedSettled,
      })
    )
      return;
    const lastMessageId = visibleMessages.at(-1)?.messageId ?? "";
    const key = `${assistantId}::${targetThreadId}::${lastMessageId}::${snapshot.pendingInput?.id ?? ""}::${snapshot.status}`;
    if (lastMarkedRef.current === key) return;
    lastMarkedRef.current = key;
    void trayApi()
      .moriTrayMarkRead(assistantId, targetThreadId)
      .then(() => refreshTrayState())
      .catch(() => {
        // Unread state is recomputed on the next change event; do not hide the chat.
        lastMarkedRef.current = "";
      });
  }, [
    snapshot,
    ready,
    visibleMessages,
    refreshTrayState,
    historyOpen,
    lightboxImage,
    observedExpanded,
    expandedSettled,
  ]);

  useEffect(() => {
    maybeMarkRead();
  }, [maybeMarkRead]);

  useEffect(() => {
    const onFocus = () => maybeMarkRead();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [maybeMarkRead]);

  // Hydrate contentRef-only history images (data thumbnails render directly).
  useEffect(() => {
    const threadId = effectiveThreadId;
    if (!threadId) return;
    const readChunk = window.eco?.readPromptImageChunk;
    if (!readChunk) return;
    let cancelled = false;
    for (const message of visibleMessages) {
      for (const image of trayMessageImages(message)) {
        if (image.data || !image.contentRef) continue;
        const contentRef = image.contentRef;
        const key = `${message.messageId}:${image.id}`;
        if (hydrated[key]) continue;
        void (async () => {
          try {
            const resolved = await readPromptImageData({
              contextKey: `thread:${threadId}`,
              contentRef,
              mediaType: image.mediaType,
              readChunk,
            });
            if (!cancelled) {
              setHydrated((current) => ({
                ...current,
                [key]: { src: `data:${image.mediaType};base64,${resolved.data}` },
              }));
            }
          } catch (error) {
            if (!cancelled) {
              setHydrated((current) => ({
                ...current,
                [key]: { error: error instanceof Error ? error.message : String(error) },
              }));
            }
          }
        })();
      }
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleMessages, effectiveThreadId]);

  useEffect(
    () => () => {
      for (const list of Object.values(draftImagesRef.current)) revokeComposerAttachmentPreviews(list);
    },
    [],
  );

  const changeDraft = useCallback(
    (text: string) => {
      if (!selectedAssistantId) return;
      setDrafts((current) => ({ ...current, [draftKey]: text }));
      writeTrayDraft(storage(), selectedAssistantId, selectedThreadId, text);
    },
    [selectedAssistantId, selectedThreadId, draftKey],
  );

  const addImages = useCallback(
    async (files: File[]) => {
      if (!ready || trulyDisabled || !selectedAssistantId || sending || selectionRef.current.epoch!==selectionEpoch) return;
      // Attaching an image needs the expanded composer (thumbnails + text).
      if (!expandedRef.current) requestExpand();
      const current = draftImages[draftKey] ?? [];
      const next = [...current];
      for (const file of files) {
        if (next.length >= COMPOSER_MAX_IMAGES) {
          if(selectionRef.current.epoch===selectionEpoch)setSnapshotError(t("tooManyImages"));
          break;
        }
        if (!file.type.startsWith("image/")) continue;
        const image = await readImageFileAsAttachment(file);
        if (!image) {
          if(selectionRef.current.epoch===selectionEpoch)setSnapshotError(file.size > 5 * 1024 * 1024 ? t("imageTooLarge") : t("imageUnsupported"));
          continue;
        }
        next.push(image);
      }
      if (next.length !== current.length) {
        setDraftImages((state) => ({ ...state, [draftKey]: next }));
        if(selectionRef.current.epoch===selectionEpoch)setSnapshotError("");
      }
    },
    [ready,trulyDisabled,selectionEpoch,selectedAssistantId, sending, draftKey, draftImages, t, requestExpand],
  );

  const removeImage = useCallback(
    (id: string) => {
      const current = draftImages[draftKey] ?? [];
      revokeComposerAttachmentPreviews(current.filter((image) => image.id === id));
      setDraftImages((state) => ({
        ...state,
        [draftKey]: current.filter((image) => image.id !== id),
      }));
    },
    [draftKey, draftImages],
  );

  const send = useCallback(async () => {
    if (!selectedAssistantId || sending || !draftKey || readOnlyHistory || !ready || selectionRef.current.epoch!==selectionEpoch) return;
    if (!traySnapshotMatchesSelection(snapshot, selectedAssistantId, selectedThreadId)) return;
    const assistantId = selectedAssistantId;
    const targetThreadId = snapshot?.primaryDesktopThreadId??snapshot?.currentThreadId;
    const text = draft;
    const currentImages = draftImages[draftKey] ?? [];
    if ((!text.trim() && currentImages.length === 0) || !snapshot?.settings.enabled) return;
    setSending(true);
    setSnapshotError("");
    try {
      const result = await trayApi().moriTraySend(
        assistantId,
        targetThreadId,
        text,
        crypto.randomUUID(),
        toPromptImageAttachments(currentImages),
      );
      revokeComposerAttachmentPreviews(currentImages);
      // Clear both the captured draft key and the returned thread's key: a
      // background lock may have migrated the default draft into the locked
      // key while this send was in flight, and it must not reappear.
      const clearedKeys = new Set([draftKey, trayDraftKey(assistantId, result.threadId)]);
      setDraftImages((state) => {
        const next = { ...state };
        for (const key of clearedKeys) delete next[key];
        return next;
      });
      setDrafts((state) => {
        const next = { ...state };
        for (const key of clearedKeys) {
          // Only drop a key still holding the sent text; a newer draft typed
          // after switching away and back must survive.
          if (next[key] === text) delete next[key];
        }
        return next;
      });
      for (const id of new Set([selectedThreadId, result.threadId])) {
        if (readTrayDraft(storage(), assistantId, id) === text) {
          writeTrayDraft(storage(), assistantId, id, "");
        }
      }
      if (
        selectionRef.current.epoch!==selectionEpoch||
        selectionRef.current.assistantId !== assistantId ||
        selectionRef.current.threadId !== selectedThreadId
      )
        return;
      followEndRef.current = true;
      scrollPositionsRef.current.delete(draftKey);
      await refreshSnapshot();
      textareaRef.current?.focus();
    } catch (error) {
      if (
        selectionRef.current.epoch===selectionEpoch&&
        selectionRef.current.assistantId === assistantId &&
        selectionRef.current.threadId === selectedThreadId
      ) {
        setSnapshotError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setSending(false);
    }
  }, [readOnlyHistory,ready,selectionEpoch,
    selectedAssistantId,
    selectedThreadId,
    draftKey,
    draft,
    draftImages,
    sending,
    snapshot,
    refreshSnapshot,
  ]);

  const loadOlder = useCallback(async () => {
    if (!ready || !selectedAssistantId || olderLoading || !olderCursor) return;
    const assistantId = selectedAssistantId;
    const targetThreadId = trayViewTargetId(selectedThreadId, snapshot);
    if (!targetThreadId) return;
    const node = scrollRef.current;
    const height = node?.scrollHeight ?? 0;
    const top = node?.scrollTop ?? 0;
    setOlderLoading(true);
    try {
      const page = await trayApi().moriTraySnapshot(assistantId, targetThreadId, olderCursor);
      const stillCurrent =
        selectionRef.current.epoch===selectionEpoch&&
        selectionRef.current.assistantId === assistantId &&
        (selectionRef.current.threadId === undefined || selectionRef.current.threadId === targetThreadId) &&
        page.assistantId === assistantId &&
        page.currentThreadId === targetThreadId;
      if (!stillCurrent) return;
      setOlderMessages((current) => mergeTrayMessages(page.messages, current));
      setOlderCursor(page.messageCursor);
      setOlderHasMore(Boolean(page.hasMoreMessages && page.messageCursor));
      requestAnimationFrame(() => {
        if (node) node.scrollTop = top + node.scrollHeight - height;
      });
    } catch (error) {
      if (
        selectionRef.current.epoch===selectionEpoch&&
        selectionRef.current.assistantId === assistantId &&
        selectionRef.current.threadId === selectedThreadId
      ) {
        setSnapshotError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setOlderLoading(false);
    }
  }, [ready,selectedAssistantId, selectedThreadId, selectionEpoch, snapshot, olderCursor, olderLoading]);

  const selectAssistant = useCallback(
    (assistantId: string) => {
      if (assistantId === selectedAssistantId) return;
      setHistoryOpen(false);
      updateSelection(assistantId,undefined);
      writeTraySelectedAssistant(storage(), assistantId);
      setHistoryQuery("");
    },
    [selectedAssistantId,updateSelection],
  );

  const selectSession = useCallback(
    (threadId: string) => {
      if (!selectedAssistantId) return;
      setHistoryOpen(false);
      setHistoryQuery("");
      setSelectedThreadId(threadId);
      historyTriggerRef.current?.focus();
    },
    [selectedAssistantId],
  );

  const openMain = useCallback(() => {
    if (!selectedAssistantId) return;
    const assistantId = selectedAssistantId;
    void trayApi()
      .moriTrayOpenMain(assistantId, selectedThreadId)
      .catch((error) => {
        if (
          selectionRef.current.assistantId === assistantId &&
          selectionRef.current.threadId === selectedThreadId
        ) {
          setSnapshotError(error instanceof Error ? error.message : String(error));
        }
      });
  }, [selectedAssistantId, selectedThreadId, snapshot]);

  const hide = useCallback(() => {
    expandSeqRef.current++; // invalidate any in-flight expand/collapse intent
    pendingSettleRef.current = false;
    restoredForRef.current = undefined;
    setExpanded(false);
    setHistoryOpen(false);
    setSelectedThreadId(undefined);
    setHistoryQuery("");
    setLightboxImage(undefined);
    dismissMarkdownLightbox();
    wheelGestureRef.current.reset();
    dragRef.current = undefined;
    void trayApi()
      .moriTrayHide()
      .catch((error) => setSnapshotError(error instanceof Error ? error.message : String(error)));
  }, []);

  // Esc: close the local history menu first, then dismiss the tray window
  // (original convention; collapse is via the expand/collapse button).
  // The image lightbox owns its own Esc handling while open.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (lightboxImage || document.querySelector(".markdown-lightbox")) return;
      if (historyOpen) {
        event.preventDefault();
        event.stopPropagation();
        setHistoryOpen(false);
        historyTriggerRef.current?.focus();
        return;
      }
      event.preventDefault();
      hide();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [historyOpen, lightboxImage, hide]);

  useEffect(() => {
    const onBrowserLink = (event: Event) => {
      const url = (event as CustomEvent<string>).detail;
      if (typeof url !== "string" || !url.trim()) return;
      if (isHttpishHref(url)) {
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
      openMain();
    };
    const onBrowserHtml = () => {
      openMain();
    };
    const onWorkspaceFile = (event: Event) => {
      const reference = (event as CustomEvent<WorkspaceFileReference>).detail;
      if (!reference?.path) return;
      const targetPath = resolveTrayFileReferencePath(reference.path, snapshot?.workspacePath);
      if (targetPath && window.eco?.openFileExternally) {
        void window.eco.openFileExternally(targetPath).catch((error) => {
          setSnapshotError(error instanceof Error ? error.message : String(error));
        });
        return;
      }
      openMain();
    };
    window.addEventListener(BROWSER_LINK_OPEN_EVENT, onBrowserLink);
    window.addEventListener(BROWSER_HTML_OPEN_EVENT, onBrowserHtml);
    window.addEventListener(WORKSPACE_FILE_REFERENCE_EVENT, onWorkspaceFile);
    return () => {
      window.removeEventListener(BROWSER_LINK_OPEN_EVENT, onBrowserLink);
      window.removeEventListener(BROWSER_HTML_OPEN_EVENT, onBrowserHtml);
      window.removeEventListener(WORKSPACE_FILE_REFERENCE_EVENT, onWorkspaceFile);
    };
  }, [openMain, snapshot?.workspacePath]);

  const handleFeedLayoutChange = useCallback(() => {
    if (!followEndRef.current) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, []);

  // Pull up to expand: accumulated upward wheel/trackpad deltas (horizontal
  // and pinch-zoom gestures ignored), or an upward pointer drag on a
  // non-interactive area. Downward drag collapses an expanded tray.
  const onTrayWheel = (event: ReactWheelEvent) => {
    if (expandedRef.current || event.ctrlKey) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if (wheelGestureRef.current.push(event.deltaY, event.deltaMode, Date.now())) requestExpand();
  };

  // Drag only starts on the header / composer chrome, never on the message
  // list, so selecting text there cannot collapse the tray.
  const onTrayPointerDown = (event: ReactPointerEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target?.closest(".mori-tray-header, .mori-tray-composer")) return;
    if (target.closest("button, input, textarea, select, a, [role='tab']")) return;
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startY: event.clientY };
  };

  const onTrayPointerMove = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (!expandedRef.current && trayDragShouldExpand(drag.startY, event.clientY)) {
      dragRef.current = undefined;
      requestExpand();
    } else if (expandedRef.current && trayDragShouldCollapse(drag.startY, event.clientY)) {
      dragRef.current = undefined;
      requestCollapse();
    }
  };

  const endTrayDrag = () => {
    dragRef.current = undefined;
  };

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    void send();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files: File[] = [];
    for (const item of Array.from(event.clipboardData.items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length === 0) return;
    event.preventDefault();
    void addImages(files);
  };

  const autoGrow = () => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(120, Math.max(24, node.scrollHeight))}px`;
  };

  useLayoutEffect(autoGrow, [draft, expanded, historyOpen]);

  const respondToPending = useCallback(
    async (pendingId: string, value: string) => {
      const assistantId = selectedAssistantId;
      if (!assistantId || answering) return;
      setAnswering(true);
      try {
        await trayApi().moriAssistantRespond(pendingId, value, assistantId);
        if (
          selectionRef.current.assistantId !== assistantId ||
          selectionRef.current.threadId !== selectedThreadId
        )
          return;
        setAnswer("");
        setQuestionSelections({});
        setQuestionCustoms({});
        await refreshSnapshot();
      } catch (error) {
        if (
          selectionRef.current.assistantId === assistantId &&
          selectionRef.current.threadId === selectedThreadId
        ) {
          setSnapshotError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        setAnswering(false);
      }
    },
    [selectedAssistantId, selectedThreadId, answering, refreshSnapshot],
  );

  // Focus the composer when the window is shown, unless a local menu,
  // lightbox or pending question already owns the input.
  const focusStateRef = useRef({ historyOpen, lightboxImage, pendingInput: snapshot?.pendingInput });
  focusStateRef.current = { historyOpen, lightboxImage, pendingInput: snapshot?.pendingInput };
  useEffect(() => {
    const focusComposer = () => {
      const state = focusStateRef.current;
      if (state.historyOpen || state.lightboxImage || state.pendingInput) return;
      const active = document.activeElement;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
      textareaRef.current?.focus({ preventScroll: true });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") focusComposer();
    };
    if (document.visibilityState === "visible" && document.hasFocus()) focusComposer();
    window.addEventListener("focus", focusComposer);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", focusComposer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [snapshot?.settings.enabled,ready]);

  const pendingInput = !ready||readOnlyHistory?undefined:snapshot?.pendingInput;
  const disabled = trulyDisabled || !ready;

  // Measure the floating composer / pending card and publish their heights
  // as CSS variables so message padding and card placement adapt instead of
  // relying on fixed offsets. Writing styles directly avoids re-renders
  // (and any scroll reset) when the composer grows.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const sync = (node: HTMLElement | null, name: string) => {
      root.style.setProperty(name, `${node?.offsetHeight ?? 0}px`);
    };
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const target = entry.target as HTMLElement;
        if (target === composerRef.current) sync(target, "--mori-tray-composer-height");
        else if (target === pendingRef.current) sync(target, "--mori-tray-pending-height");
      }
      const list = scrollRef.current;
      if (list && followEndRef.current) list.scrollTop = list.scrollHeight;
    });
    if (composerRef.current) observer.observe(composerRef.current, { box: "border-box" });
    if (pendingRef.current) observer.observe(pendingRef.current, { box: "border-box" });
    else sync(null, "--mori-tray-pending-height");
    return () => observer.disconnect();
  }, [expanded, pendingInput?.id, historyOpen]);

  const statusText = pendingInput
    ? pendingInput.kind === "approval"
      ? t("waitingApproval")
      : t("waitingAnswer")
    : snapshot?.status === "running" || snapshot?.status === "waiting"
      ? t("processing")
      : "";

  return (
    <div
      ref={rootRef}
      className={`mori-tray${glass ? " is-glass" : ""}${expanded ? " is-expanded" : " is-compact"}${readOnlyHistory ? " is-history" : ""}`}
      role="dialog"
      aria-label={t("title")}
      data-expanded={expanded}
      data-glass={glass}
      onWheel={onTrayWheel}
      onPointerDown={onTrayPointerDown}
      onPointerMove={onTrayPointerMove}
      onPointerUp={endTrayDrag}
      onPointerCancel={endTrayDrag}
    >
      <header className="mori-tray-header">
        <div className="mori-tray-assistants" role="tablist" aria-label={t("switchAssistant")}>
          {assistants.map((assistant) => {
            const selected = assistant.id === selectedAssistantId;
            const unread = trayUnreadForAssistant(
              trayState,
              assistant.id,
              selected ? (effectiveThreadId ?? selectedThreadId) : undefined,
            );
            return (
              <button
                key={assistant.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-current={selected ? "true" : undefined}
                aria-label={`${assistant.name}${unread ? ` · ${t("unread")}` : ""}`}
                title={assistant.name}
                className={`mori-tray-assistant${selected ? " is-selected" : ""}`}
                onClick={() => selectAssistant(assistant.id)}
              >
                <span className="mori-tray-assistant-avatar">
                  {assistant.kind === "personal" ? (
                    <MoriAvatar avatar={assistant.avatar ?? defaultBuiltinMascotForAssistant("personal")} size={36} />
                  ) : (
                    <WorkPortrait name={assistant.name} avatar={assistant.avatar} size={36} defaultToMascot />
                  )}
                  {unread ? <span className="mori-tray-unread-dot" aria-hidden /> : null}
                  {selected && pendingInput ? <span className="mori-tray-pending-dot" aria-hidden /> : null}
                </span>
                <span className="mori-tray-assistant-name">{assistant.name}</span>
              </button>
            );
          })}
          {assistants.length === 0 ? (
            <span className="mori-tray-no-assistants">{t("noAssistants")}</span>
          ) : null}
        </div>
        <div className="mori-tray-header-actions">
          {!expanded && pendingInput ? (
            <button
              type="button"
              className="mori-tray-icon-button mori-tray-pending-button"
              aria-label={pendingInput.kind === "approval" ? t("waitingApproval") : t("waitingAnswer")}
              title={pendingInput.kind === "approval" ? t("waitingApproval") : t("waitingAnswer")}
              onClick={requestExpand}
            >
              <AlertCircle size={18} aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            className="mori-tray-icon-button mori-tray-expand-button"
            aria-label={expanded ? t("collapse") : t("expand")}
            aria-expanded={expanded}
            title={expanded ? t("collapse") : t("expand")}
            onClick={() => (expanded ? requestCollapse() : requestExpand())}
          >
            {expanded ? <ChevronDown size={18} aria-hidden /> : <ChevronUp size={18} aria-hidden />}
          </button>
          <button
            ref={historyTriggerRef}
            type="button"
            className="mori-tray-icon-button"
            aria-label={t("history")}
            aria-expanded={historyOpen}
            disabled={!ready}
            onClick={() => {
              restoredForRef.current = undefined; // list unmounts behind history
              if (!expanded) requestExpand();
              setHistoryOpen(true);
            }}
          >
            <History size={17} aria-hidden />
          </button>
          <button
            type="button"
            className="mori-tray-icon-button"
            aria-label={t("openMain")}
            disabled={!snapshot}
            onClick={openMain}
          >
            <Maximize2 size={16} aria-hidden />
          </button>
          <button type="button" className="mori-tray-icon-button" aria-label={t("close")} onClick={hide}>
            <X size={17} aria-hidden />
          </button>
        </div>
      </header>

      {expanded && activeAssistant && readOnlyHistory && !historyOpen ? (
        <p className="mori-tray-current">
          <strong>{trayCurrentSessionTitle(snapshot,effectiveThreadId)??t("history")}</strong>
        </p>
      ) : null}

      {historyOpen && expanded ? (
        <section className="mori-tray-history" aria-label={t("history")}>
          <div className="mori-tray-history-head">
            <strong>{t("history")}</strong>
            <button
              type="button"
              className="mori-tray-icon-button"
              aria-label={t("closeHistory")}
              onClick={() => setHistoryOpen(false)}
            >
              <X size={16} aria-hidden />
            </button>
          </div>
          <label className="mori-tray-history-search">
            <Search size={15} aria-hidden />
            <input
              value={historyQuery}
              onChange={(event) => setHistoryQuery(event.target.value)}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchHistory")}
            />
          </label>
          <div className="mori-tray-history-list">
            {filteredSessions.length === 0 ? (
              <p className="mori-tray-history-empty">{historyQuery ? t("noMatches") : t("noHistory")}</p>
            ) : (
              filteredSessions.map((session) => (
                <button
                  key={session.threadId}
                  type="button"
                  className={`mori-tray-history-item${session.threadId === (effectiveThreadId ?? selectedThreadId) ? " is-current" : ""}`}
                  aria-current={
                    session.threadId === (effectiveThreadId ?? selectedThreadId) ? "true" : undefined
                  }
                  onClick={() => selectSession(session.threadId)}
                >
                  <span>{session.title}</span>
                  {trayState?.unreadThreadIds.includes(session.threadId) ? (
                    <span className="mori-tray-unread-dot" aria-hidden />
                  ) : null}
                </button>
              ))
            )}
          </div>
        </section>
      ) : (
        <>
          {expanded ? (
            <section
              ref={scrollRef}
              className="mori-tray-messages"
              aria-label={t("title")}
              onScroll={() => {
                // During the expand animation the browser clamps scrollTop;
                // never let that overwrite the remembered position.
                if (!expandedSettled) return;
                const node = scrollRef.current;
                if (!node) return;
                if (!draftKey || restoredForRef.current?.node !== node || restoredForRef.current.key !== draftKey) return;
                followEndRef.current = node.scrollHeight - node.scrollTop - node.clientHeight <= 8;
                if (followEndRef.current) scrollPositionsRef.current.delete(draftKey);
                else scrollPositionsRef.current.set(draftKey, node.scrollTop);
                if (followEndRef.current) maybeMarkRead();
              }}
            >
              {!ready ? (readOnlyHistory&&(
                <p className="mori-tray-loading" role={initialError?"alert":"status"}>
                  {initialError?t("trayLoadFailed"):t("loadingAssistant")}
                  {initialError?<button type="button" onClick={retryInitial}>{t("retry")}</button>:null}
                </p>
              )) : <>
              {olderHasMore ? (
                <button
                  type="button"
                  className="mori-tray-load-older"
                  disabled={olderLoading}
                  onClick={() => void loadOlder()}
                >
                  {olderLoading ? <LoaderCircle size={14} className="spinning" aria-hidden /> : null}
                  {olderLoading ? t("loadingOlder") : t("loadOlder")}
                </button>
              ) : null}
              {loading && !snapshot ? (
                <p className="mori-tray-loading" role="status">
                  {t("loading")}
                </p>
              ) : null}
              {!loading && !snapshot && !snapshotError ? (
                <div className="mori-tray-empty">
                  <h2>{t("emptyTitle")}</h2>
                  <p>{t("emptyHint")}</p>
                </div>
              ) : null}
              {snapshot && visibleMessages.length === 0&&!hasGroup && !loading ? (
                <div className="mori-tray-empty">
                  <h2>{t("emptyTitle")}</h2>
                  <p>{t("emptyHint")}</p>
                </div>
              ) : null}
              {!groupAfter&&groupSection}
              {hasGroup&&visibleMessages.length>0?<div className="work-group-feed-desktop-divider">{moriOperatorUiText("你与助理的桌面对话")}</div>:null}
              <ActivityFeedLayoutContext.Provider value={handleFeedLayoutChange}>
                <PromptImageContext.Provider
                  value={effectiveThreadId ? `thread:${effectiveThreadId}` : undefined}
                >
                  {visibleMessages.map((message) => (
                    <MoriTrayMessage
                      key={message.messageId}
                      message={message}
                      hydrated={hydrated}
                      onOpenImage={(image) => setLightboxImage(image)}
                    />
                  ))}
                </PromptImageContext.Provider>
              </ActivityFeedLayoutContext.Provider>
              {groupAfter&&groupSection}
              {snapshot?.status === "running" || snapshot?.status === "waiting" ? (
                <p className="mori-tray-typing" role="status" aria-label={statusText}>
                  <span className="mori-tray-typing-dot" />
                  <span className="mori-tray-typing-dot" />
                  <span className="mori-tray-typing-dot" />
                </p>
              ) : null}
              {trayError || snapshotError || snapshot?.error || groupFeed.error ? (
                <p className="mori-tray-error" role="alert">
                  <UserFacingErrorText error={trayError || snapshotError || snapshot?.error || groupFeed.error} />
                </p>
              ) : null}
              </>}
            </section>
          ) : null}

          {!expanded && ready && (trayError || snapshotError || snapshot?.error) ? (
            <p className="mori-tray-compact-error" role="alert">
              <UserFacingErrorText error={trayError || snapshotError || snapshot?.error} />
            </p>
          ) : null}

          {pendingInput && expanded ? (
            <div ref={pendingRef} className="mori-tray-pending">
              {pendingInput.kind === "vault_save" && pendingInput.vaultSave ? (
                <MoriVaultSavePromptCard
                  pendingId={pendingInput.id}
                  title={pendingInput.title}
                  {...(pendingInput.detail ? { detail: pendingInput.detail } : {})}
                  request={pendingInput.vaultSave}
                  disabled={answering}
                  onSubmit={async (payload) => {
                    setAnswering(true);
                    try {
                      await trayApi().moriAssistantVaultSaveRespond(payload, selectedAssistantId);
                      await refreshSnapshot();
                    } catch (error) {
                      setSnapshotError(error instanceof Error ? error.message : String(error));
                    } finally {
                      setAnswering(false);
                    }
                  }}
                />
              ) : (
                <form
                  className="mori-tray-question"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (pendingInput.kind === "approval" || answering) return;
                    const value = pendingInput.questions?.length
                      ? composeTrayQuestionAnswer(pendingInput.questions, questionSelections, questionCustoms)
                      : answer;
                    if (!value.trim()) return;
                    void respondToPending(pendingInput.id, value);
                  }}
                >
                  <strong>{pendingInput.title}</strong>
                  {pendingInput.detail ? (
                    <pre className="mori-tray-question-detail">{pendingInput.detail}</pre>
                  ) : null}
                  {pendingInput.kind === "approval" ? (
                    <div className="mori-tray-approval-actions">
                      <button
                        type="button"
                        className="mori-tray-approval-button is-deny"
                        disabled={answering}
                        onClick={() => void respondToPending(pendingInput.id, "拒绝")}
                      >
                        {t("deny")}
                      </button>
                      <button
                        type="button"
                        className="mori-tray-approval-button is-allow"
                        disabled={answering}
                        onClick={() => void respondToPending(pendingInput.id, "允许")}
                      >
                        {t("allow")}
                      </button>
                    </div>
                  ) : pendingInput.questions?.length ? (
                    <>
                      {pendingInput.questions.map((question) => (
                        <fieldset key={question.id} className="mori-tray-question-item">
                          <legend>
                            {question.header ? (
                              <span className="mori-tray-question-header">{question.header}</span>
                            ) : null}
                            <span>{question.question}</span>
                          </legend>
                          {question.options?.length ? (
                            <div className="mori-tray-question-options">
                              {question.options.map((option) => (
                                <button
                                  key={option.label}
                                  type="button"
                                  aria-pressed={questionSelections[question.id] === option.label}
                                  className={`mori-tray-question-option${questionSelections[question.id] === option.label ? " is-selected" : ""}`}
                                  disabled={answering}
                                  onClick={() =>
                                    setQuestionSelections((current) => ({
                                      ...current,
                                      [question.id]: option.label,
                                    }))
                                  }
                                >
                                  <span>{option.label}</span>
                                  {option.description ? <small>{option.description}</small> : null}
                                </button>
                              ))}
                            </div>
                          ) : null}
                          <input
                            value={questionCustoms[question.id] ?? ""}
                            onChange={(event) =>
                              setQuestionCustoms((current) => ({
                                ...current,
                                [question.id]: event.target.value,
                              }))
                            }
                            placeholder={t("customAnswerPlaceholder")}
                            aria-label={`${question.header} ${question.question}`}
                            disabled={answering}
                          />
                        </fieldset>
                      ))}
                      <button
                        type="submit"
                        className="mori-tray-approval-button is-allow"
                        disabled={
                          answering ||
                          !composeTrayQuestionAnswer(
                            pendingInput.questions,
                            questionSelections,
                            questionCustoms,
                          ).trim()
                        }
                      >
                        {answering ? t("answering") : t("answerContinue")}
                      </button>
                    </>
                  ) : (
                    <>
                      <input
                        value={answer}
                        onChange={(event) => setAnswer(event.target.value)}
                        placeholder={t("answerPlaceholder")}
                        aria-label={t("answerLabel")}
                        disabled={answering}
                      />
                      <button
                        type="submit"
                        className="mori-tray-approval-button is-allow"
                        disabled={!answer.trim() || answering}
                      >
                        {answering ? t("answering") : t("answerContinue")}
                      </button>
                    </>
                  )}
                </form>
              )}
            </div>
          ) : null}

          <footer ref={composerRef} className="mori-tray-composer">
            {readOnlyHistory ? (
              <div className="mori-tray-history-notice" role="status">
                <span>{i18n.t("moriSidebar.readOnlyHistory")}</span>
                <button type="button" className="mori-tray-history-return"
                  onClick={()=>{setSelectedThreadId(undefined);setHistoryOpen(false);setHistoryQuery("");}}>
                  {i18n.t("moriSidebar.returnToAssistant")}
                </button>
              </div>
            ) : <>
            {!ready ? (
              <div className="mori-tray-input-row mori-tray-input-state" role={initialError?"alert":"status"}>
                {!noAvailableAssistants&&!initialError?<LoaderCircle size={16} className="spinning" aria-hidden />:null}
                <span>{initialError?t("trayLoadFailed"):noAvailableAssistants?t("noAssistants"):t("loadingAssistant")}</span>
                {initialError?<button type="button" onClick={retryInitial}>{t("retry")}</button>:null}
              </div>
            ) : <>
            {images.length > 0 ? (
              <div className="mori-tray-attachments">
                {images.map((image) => (
                  <span key={image.id} className="mori-tray-attachment">
                    <img src={image.previewUrl} alt="" />
                    <button type="button" aria-label={t("removeImage")} onClick={() => removeImage(image.id)}>
                      <X size={12} aria-hidden />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            {unavailable ? (
              <p className="mori-tray-disabled" role="status">
                {t("assistantDisabled")} · {t("assistantDisabledHint")}
              </p>
            ) : null}
            <div className="mori-tray-input-row">
              {!expanded && (images.length > 0 || draft.includes("\n")) ? (
                <button
                  type="button"
                  className="mori-tray-draft-badge"
                  onClick={requestExpand}
                  aria-label={t("expand")}
                  title={t("expand")}
                >
                  {images.length > 0 ? `${images.length} · ` : ""}
                  {draft.includes("\n") ? "\u2026" : ""}
                  {images.length > 0 ? t("addImage") : t("expand")}
                </button>
              ) : null}
              <button
                type="button"
                className="mori-tray-plus"
                aria-label={t("addImage")}
                disabled={sending || disabled || !selectedAssistantId}
                onClick={() => fileInputRef.current?.click()}
              >
                <Plus size={18} aria-hidden />
              </button>
              <textarea
                ref={textareaRef}
                value={draft}
                rows={1}
                placeholder={disabled ? t("assistantDisabled") : t("messagePlaceholder")}
                aria-label={t("title")}
                disabled={sending || disabled || !selectedAssistantId}
                onChange={(event) => changeDraft(event.target.value)}
                onKeyDown={onComposerKeyDown}
                onPaste={onPaste}
              />
              <button
                type="button"
                className="mori-tray-send"
                aria-label={t("send")}
                disabled={
                  sending || disabled || !selectedAssistantId || (!draft.trim() && images.length === 0)
                }
                onClick={() => void send()}
              >
                {sending ? (
                  <LoaderCircle size={17} className="spinning" aria-hidden />
                ) : (
                  <ArrowUp size={18} aria-hidden />
                )}
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length) void addImages(files);
              }}
            />
            </>}
            </>}
          </footer>
        </>
      )}

      {expanded && lightboxImage ? (
        <PromptImageContext.Provider value={effectiveThreadId ? `thread:${effectiveThreadId}` : undefined}>
          <PromptImageLightbox
            image={lightboxImage}
            alt={t("imageAlt")}
            label={t("openImage")}
            onClose={() => setLightboxImage(undefined)}
          />
        </PromptImageContext.Provider>
      ) : null}
    </div>
  );
}
