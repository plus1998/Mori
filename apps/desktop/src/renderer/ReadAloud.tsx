import { UserFacingErrorText } from "./UserFacingErrorText";
import { i18n } from "./i18n";
import {
  AlertCircle,
  ArrowUpRight,
  Bell,
  BellOff,
  Check,
  Cloud,
  LoaderCircle,
  Monitor,
  Square,
  Volume2,
} from "lucide-react";
import {
  type CSSProperties,
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { markdownToSpeechText, splitSpeechText } from "../shared/speech-text";
import {
  CLEAR_READ_ALOUD_STYLE,
  DEFAULT_READ_ALOUD_STYLE,
  DOUBAO_TTS_3_VOICES,
  defaultReadAloudVoice,
  isDoubaoTts3,
  isTtsApiCompat,
  isTtsVoiceCompatible,
  type ReadAloudEngine,
  type ReadAloudSettingsInput,
  type ReadAloudSettingsSnapshot,
  type TtsApiCompat,
  ttsProviderForApi,
} from "../shared/tts";
import { CustomCombobox } from "./components/CustomCombobox";
import { CustomSelect } from "./components/CustomSelect";
import { SettingsButton } from "./components/SettingsControls";
import { Switch } from "./components/Switch";
import { MediaCandidateSelect } from "./MediaCandidateSelect";
import {
  type AutoReadCandidate,
  ReadAloudAutoReadTracker,
  ReadAloudController,
  type ReadAloudPlayer,
} from "./read-aloud-controller";
import {
  ThreadNotificationPanel,
  type ThreadSessionMessageMuteControl,
} from "./ThreadNotificationPanel";
import "./capability-settings.css";
import "./tts.css";

class DesktopReadAloudPlayer implements ReadAloudPlayer {
  private finish: ((error?: Error) => void) | undefined;
  private generation = 0;
  stop(): void {
    ++this.generation;
    this.finish?.(new Error(i18n.t("desktopGlobal.readAloud.stopped")));
  }
  play(bytes: Uint8Array, mimeType: string, onStarted: () => void): Promise<void> {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
    const audio = new Audio(url);
    return new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        if (this.finish !== finish) return;
        this.finish = undefined;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
        URL.revokeObjectURL(url);
        if (error) reject(error);
        else resolve();
      };
      this.finish = finish;
      audio.onended = () => finish();
      audio.onerror = () => finish(new Error(i18n.t("desktopGlobal.readAloud.audioFailed")));
      void audio
        .play()
        .then(() => {
          if (this.finish === finish) onStarted();
        })
        .catch((error: unknown) => finish(error instanceof Error ? error : new Error(String(error))));
    });
  }
  async speak(sourceText: string, onStarted: () => void): Promise<void> {
    if (!("speechSynthesis" in window)) throw new Error(i18n.t("desktopGlobal.readAloud.unsupported"));
    const generation = this.generation;
    const engine = window.speechSynthesis;
    let voices = engine.getVoices();
    if (!voices.length) {
      await new Promise<void>((resolve) => {
        const done = () => {
          engine.removeEventListener("voiceschanged", done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 1000);
        engine.addEventListener("voiceschanged", done, { once: true });
      });
      voices = engine.getVoices();
    }
    if (generation !== this.generation) return;
    const text = markdownToSpeechText(sourceText);
    if (!text) throw new Error(i18n.t("desktopGlobal.readAloud.empty"));
    const language = /[\u3400-\u9fff]/u.test(text) ? /^(zh|cmn|yue)/i : /^en/i;
    const selectedVoice = localStorage.getItem("eco.readAloud.systemVoice");
    const voice = selectedVoice
      ? voices.find((entry) => entry.localService && entry.voiceURI === selectedVoice)
      : voices.find((entry) => entry.localService && language.test(entry.lang));
    if (selectedVoice && !voice) throw new Error(i18n.t("desktopGlobal.readAloud.voiceUnavailable"));
    if (!voice) throw new Error(i18n.t("desktopGlobal.readAloud.noVoice"));
    for (const segment of splitSpeechText(text)) {
      if (generation !== this.generation) return;
      await new Promise<void>((resolve, reject) => {
        const utterance = new SpeechSynthesisUtterance(segment);
        utterance.voice = voice;
        utterance.lang = voice.lang;
        const finish = (error?: Error) => {
          if (this.finish !== finish) return;
          this.finish = undefined;
          utterance.onend = null;
          utterance.onerror = null;
          utterance.onstart = null;
          if (error) {
            engine.cancel();
            reject(error);
          } else resolve();
        };
        this.finish = finish;
        utterance.onstart = onStarted;
        utterance.onend = () => finish();
        utterance.onerror = (event) => finish(new Error(i18n.t("desktopGlobal.readAloud.systemFailure",{detail:event.error})));
        engine.speak(utterance);
      });
    }
  }
}

const storedEngine =
  typeof localStorage === "undefined" ? null : localStorage.getItem("eco.readAloud.engine");
export const readAloud = new ReadAloudController(
  () => {
    if (!window.eco?.startReadAloud) throw new Error(i18n.t("desktopGlobal.readAloud.upgrade"));
    return window.eco;
  },
  new DesktopReadAloudPlayer(),
  {
    engine: storedEngine === "system" ? "system" : "online",
    autoRead:
      typeof localStorage !== "undefined" && localStorage.getItem("eco.readAloud.autoRead") === "true",
  },
);
export const ReadAloudThreadContext = createContext("");
export const useReadAloud = () =>
  useSyncExternalStore(readAloud.subscribe, readAloud.getSnapshot, readAloud.getSnapshot);

export function ReadAloudButton({ entryId, sourceText }: { entryId: string; sourceText: string }) {
  const threadId = useContext(ReadAloudThreadContext);
  const playback = useSyncExternalStore(
    readAloud.subscribe,
    () => {
      const snapshot = readAloud.getSnapshot();
      return snapshot.threadId === threadId && snapshot.entryId === entryId ? snapshot.state : "idle";
    },
    () => "idle",
  );
  const { t } = useTranslation();
  if (!threadId) return null;
  const active = playback === "preparing" || playback === "speaking";
  const preparing = playback === "preparing";
  return (
    <button
      type="button"
      className={`run-log-message-meta-button read-aloud-message-button${active ? " is-reading" : ""}${playback === "failed" ? " is-failed" : ""}`}
      title={t(preparing ? "readAloud.preparing" : active ? "readAloud.stop" : "readAloud.speak")}
      aria-label={t(active ? "readAloud.stop" : "readAloud.speak")}
      aria-pressed={active}
      onClick={() => {
        if (active) readAloud.stop();
        else void readAloud.speak(threadId, entryId, sourceText);
      }}
    >
      {preparing ? (
        <LoaderCircle size={16} strokeWidth={1.75} className="tts-artifact-spinner" aria-hidden />
      ) : active ? (
        <Square size={12} fill="currentColor" aria-hidden />
      ) : playback === "failed" ? (
        <AlertCircle size={16} strokeWidth={1.75} aria-hidden />
      ) : (
        <Volume2 size={16} strokeWidth={1.75} aria-hidden />
      )}
    </button>
  );
}

function setReadAloudEngine(engine: ReadAloudEngine) {
  if (readAloud.getSnapshot().engine === engine) return;
  readAloud.setEngine(engine);
  localStorage.setItem("eco.readAloud.engine", engine);
}

function setReadAloudAutoRead(enabled: boolean) {
  readAloud.setAutoRead(enabled);
  localStorage.setItem("eco.readAloud.autoRead", String(enabled));
}

function ReadAloudEngineChoice() {
  const { engine } = useReadAloud();
  const { t } = useTranslation();
  return (
    <fieldset
      className="settings-segmented-control read-aloud-engine-choice"
      aria-label={t("readAloud.engine")}
    >
      <button
        type="button"
        className={engine === "online" ? "active" : undefined}
        aria-pressed={engine === "online"}
        onClick={() => setReadAloudEngine("online")}
      >
        <Cloud size={14} aria-hidden />
        {t("readAloud.online")}
      </button>
      <button
        type="button"
        className={engine === "system" ? "active" : undefined}
        aria-pressed={engine === "system"}
        onClick={() => setReadAloudEngine("system")}
      >
        <Monitor size={14} aria-hidden />
        {t("readAloud.system")}
      </button>
    </fieldset>
  );
}

function ReadAloudAutoReadSwitch() {
  const { autoRead } = useReadAloud();
  const { t } = useTranslation();
  return (
    <Switch
      checked={autoRead}
      aria-label={t("readAloud.autoRead")}
      onCheckedChange={(checked) => setReadAloudAutoRead(checked)}
    />
  );
}

export function ThreadNotificationControls({
  threadId,
  onOpenSettings,
  wechatFollowEnabled,
  onWechatFollowChange,
  sessionMessageMute,
}: {
  threadId: string;
  onOpenSettings: () => void;
  wechatFollowEnabled: boolean;
  onWechatFollowChange(enabled: boolean): Promise<void>;
  sessionMessageMute?: ThreadSessionMessageMuteControl | undefined;
}) {
  const state = useReadAloud();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({ visibility: "hidden" });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const active = state.threadId === threadId && (state.state === "preparing" || state.state === "speaking");
  const error = state.threadId === threadId ? state.error : undefined;
  const sessionMuted = Boolean(sessionMessageMute?.muted);
  const triggerLabel = sessionMuted
    ? `${t("settings.notifications")} · ${t("sessionMessaging.control.mutedLabel")}`
    : t("settings.notifications");
  useEffect(() => {
    if (!threadId) return;
    readAloud.stop();
    setOpen(false);
    const stopHidden = () => {
      if (document.hidden) readAloud.stop();
    };
    document.addEventListener("visibilitychange", stopHidden);
    const stopBlurred = () => readAloud.stop();
    window.addEventListener("blur", stopBlurred);
    return () => {
      document.removeEventListener("visibilitychange", stopHidden);
      window.removeEventListener("blur", stopBlurred);
      readAloud.stop();
    };
  }, [threadId]);
  useEffect(() => {
    if (error) setOpen(true);
  }, [error]);
  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(368, window.innerWidth - 24);
      setPanelStyle({
        position: "fixed",
        width,
        top: rect.bottom + 8,
        left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        maxHeight: window.innerHeight - rect.bottom - 20,
      });
    };
    position();
    panelRef.current?.focus();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      const panel = panelRef.current;
      if (!(target instanceof Element) || panel?.contains(target) || triggerRef.current?.contains(target))
        return;
      const menu = target.closest('[role="listbox"][id]');
      if (menu && panel?.querySelector(`[aria-controls="${CSS.escape(menu.id)}"]`)) return;
      setOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const closeForProviders = () => setOpen(false);
    window.addEventListener("mori:configure-providers", closeForProviders);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("mori:configure-providers", closeForProviders);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);
  return (
    <>
      <div className="read-aloud-toolbar">
        <button
          ref={triggerRef}
          type="button"
          className={`codex-main-toolbar-button read-aloud-toolbar-trigger${open ? " is-active" : ""}${error ? " has-error" : sessionMuted ? " is-session-muted" : ""}`}
          aria-label={triggerLabel}
          title={triggerLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {error ? (
            <AlertCircle size={15} aria-hidden />
          ) : sessionMuted ? (
            <BellOff size={15} aria-hidden />
          ) : (
            <Bell size={15} aria-hidden />
          )}
          {(wechatFollowEnabled || state.autoRead) && !error ? (
            <i className="read-aloud-auto-dot" aria-hidden />
          ) : null}
        </button>
        {active ? (
          <button
            type="button"
            className="read-aloud-toolbar-stop"
            onClick={() => readAloud.stop()}
            title={t("readAloud.stop")}
            aria-label={t("readAloud.stop")}
          >
            {state.state === "preparing" ? (
              <LoaderCircle size={13} className="tts-artifact-spinner" aria-hidden />
            ) : (
              <Square size={10} fill="currentColor" aria-hidden />
            )}
            <span>
              {t(state.state === "preparing" ? "readAloud.preparingLabel" : "readAloud.speakingLabel")}
            </span>
          </button>
        ) : null}
      </div>
      {open
        ? createPortal(
            <div
              ref={panelRef}
              className="read-aloud-popover"
              style={panelStyle}
              role="dialog"
              aria-label={t("settings.notifications")}
              tabIndex={-1}
            >
              <ThreadNotificationPanel
                wechatFollowEnabled={wechatFollowEnabled}
                onWechatFollowChange={onWechatFollowChange}
                sessionMessageMute={sessionMessageMute}
                readAloudHasError={Boolean(error)}
                onClose={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                readAloudContent={
                  <>
                    <ReadAloudEngineChoice />
                    {state.engine === "system" ? (
                      <p className="read-aloud-help">{t("readAloud.systemHint")}</p>
                    ) : null}
                    <ReadAloudConfiguration
                      onManageProviders={() => {
                        setOpen(false);
                        onOpenSettings();
                      }}
                    />
                    <div className="read-aloud-auto-row">
                      <div>
                        <strong>{t("readAloud.autoRead")}</strong>
                        <small>{t("readAloud.autoReadHint")}</small>
                      </div>
                      <ReadAloudAutoReadSwitch />
                    </div>
                    {error ? (
                      <div className="read-aloud-error" role="alert">
                        <AlertCircle size={15} aria-hidden />
                        <p><UserFacingErrorText error={error} /></p>
                      </div>
                    ) : null}
                  </>
                }
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

const READ_ALOUD_VOICES = {
  gemini: ["Kore", "Puck", "Aoede", "Charon", "Fenrir", "Leda", "Orus", "Zephyr"].map((voice) => ({
    value: voice,
    label: voice,
  })),
  doubao: [
    { value: "zh_female_vv_uranus_bigtts", label: "Vivi 2.0" },
    { value: "zh_female_xiaohe_uranus_bigtts", label: "小何 2.0" },
    { value: "zh_male_m191_uranus_bigtts", label: "云舟 2.0" },
    { value: "zh_male_taocheng_uranus_bigtts", label: "小天 2.0" },
    { value: "zh_female_qingxinnvsheng_uranus_bigtts", label: "清新女声 2.0" },
    { value: "en_male_tim_uranus_bigtts", label: "Tim · English" },
    { value: "en_female_dacey_uranus_bigtts", label: "Dacey · English" },
  ],
};

const READ_ALOUD_STYLES = [
  { value: "relaxed", label: "readAloud.styleRelaxed", text: DEFAULT_READ_ALOUD_STYLE },
  { value: "clear", label: "readAloud.styleClear", text: CLEAR_READ_ALOUD_STYLE },
] as const;

function ReadAloudConfiguration({ onManageProviders }: { onManageProviders: () => void }) {
  const { engine } = useReadAloud();
  return engine === "system" ? (
    <SystemReadAloudVoices />
  ) : (
    <OnlineReadAloudConfiguration onManageProviders={onManageProviders} />
  );
}

interface ReaderDraft extends ReadAloudSettingsInput {
  profileId: string;
  apiCompat?: TtsApiCompat;
}

export function OnlineReadAloudConfiguration({
  onManageProviders,
  inSettings = false,
  active = true,
}: {
  onManageProviders?: () => void;
  inSettings?: boolean;
  active?: boolean;
}) {
  const { t, i18n } = useTranslation();
  // New instructions follow the UI language. Never translate or replace a saved custom direction.
  const styles =
    i18n.resolvedLanguage === "en-US"
      ? ([
          {
            ...READ_ALOUD_STYLES[0],
            text: "Speak warmly and conversationally, with relaxed pacing and natural pauses. Read the original verbatim, without adding or rewriting anything.",
          },
          {
            ...READ_ALOUD_STYLES[1],
            text: "Read naturally and clearly at a steady, moderate pace. Keep the wording exactly as written.",
          },
        ] as const)
      : READ_ALOUD_STYLES;
  const modelId = useId();
  const presetId = useId();
  const voiceId = useId();
  const styleId = useId();
  const [settings, setSettings] = useState<ReadAloudSettingsSnapshot>();
  const [draft, setDraft] = useState<ReaderDraft>();
  const [issue, setIssue] = useState("");
  const [loadIssue, setLoadIssue] = useState("");
  const [saving, setSaving] = useState(false);
  const requestVersion = useRef(0);
  useEffect(() => {
    if (!active) return;
    if (!window.eco?.getReadAloudSettings) {
      setLoadIssue(t("readAloud.upgrade"));
      return;
    }
    const refresh = () => {
      const request = ++requestVersion.current;
      void window.eco
        ?.getReadAloudSettings()
        .then((snapshot) => {
          if (request !== requestVersion.current) return;
          setLoadIssue("");
          setSettings(snapshot);
        })
        .catch((error: unknown) => {
          if (request === requestVersion.current)
            setLoadIssue(error instanceof Error ? error.message : String(error));
        });
    };
    refresh();
    window.addEventListener("mori:catalog-updated", refresh);
    window.addEventListener("mori:tts-profiles-changed", refresh);
    return () => {
      requestVersion.current++;
      window.removeEventListener("mori:catalog-updated", refresh);
      window.removeEventListener("mori:tts-profiles-changed", refresh);
    };
  }, [active, t]);

  const form = draft ?? settings;
  if (!form || !settings)
    return (
      <p className={loadIssue ? "read-aloud-error" : "read-aloud-help"} role={loadIssue ? "alert" : "status"}>
        {loadIssue || t("readAloud.loading")}
      </p>
    );
  const catalog = settings.candidateModelId !== undefined;
  const profile = settings.profiles.find((entry) => entry.id === form.profileId);
  const sameCandidate = settings.candidateModelId === form.candidateModelId;
  const apiCompat = sameCandidate ? settings.apiCompat : form.apiCompat;
  const provider = apiCompat ? ttsProviderForApi(apiCompat) : profile?.provider;
  const configured = catalog ? Boolean(form.candidateModelId && apiCompat) : Boolean(profile);
  const showVoiceAndStyle = !inSettings || configured;
  const doubao3 = isDoubaoTts3(provider, catalog ? settings.model : profile?.model, apiCompat);
  const invalidVoice = Boolean(form.voice.trim()) && !isTtsVoiceCompatible(form.voice, apiCompat);
  const presets = provider && provider !== "openai_compatible" ? READ_ALOUD_VOICES[provider] : undefined;
  const confirmChange = sameCandidate && settings.requiresConfirmation;
  const dirty =
    confirmChange ||
    !sameCandidate ||
    (!catalog && settings.profileId !== form.profileId) ||
    settings.voice !== form.voice ||
    settings.style !== form.style;

  function stopOnline() {
    if (readAloud.getSnapshot().engine === "online") readAloud.stop();
  }

  async function save(disconnect = false) {
    if (!form || saving || (!disconnect && (invalidVoice || !configured))) return;
    setSaving(true);
    setIssue("");
    stopOnline();
    try {
      if (!window.eco?.saveReadAloudSettings) throw new Error(t("readAloud.upgrade"));
      const snapshot = await window.eco.saveReadAloudSettings({
        profileId: form.profileId,
        ...(disconnect ? { disconnect: true } : {}),
        voice: form.voice,
        style: form.style,
        ...(form.candidateModelId ? { candidateModelId: form.candidateModelId } : {}),
      });
      requestVersion.current++;
      setSettings(snapshot);
      setDraft(undefined);
    } catch (error) {
      setIssue(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="read-aloud-configuration">
      {catalog ? (
        <div className="read-aloud-field">
          <label htmlFor={modelId}>{t("readAloud.model")}</label>
          <MediaCandidateSelect
            id={modelId}
            capability="tts"
            active={active}
            value={form.candidateModelId ?? ""}
            disabled={saving}
            aria-label={t("readAloud.model")}
            {...(inSettings && {
              inlineStatus: {
                valueIsDraft: !sameCandidate,
                savedModelName: sameCandidate ? settings.model || profile?.model : undefined,
                savedUnavailable: sameCandidate && Boolean(settings.unavailableReason),
              },
            })}
            onChange={(next) => {
              if (!isTtsApiCompat(next.apiCompat)) return;
              stopOnline();
              setIssue("");
              setDraft(
                next.candidateModelId === settings.candidateModelId
                  ? undefined
                  : {
                      profileId: "",
                      candidateModelId: next.candidateModelId,
                      apiCompat: next.apiCompat,
                      voice: defaultReadAloudVoice(
                        ttsProviderForApi(next.apiCompat),
                        next.modelId,
                        next.apiCompat,
                      ),
                      style: styles[0].text,
                    },
              );
            }}
          />
          {settings.candidateModelId && sameCandidate && !draft ? (
            <button
              type="button"
              className="settings-text-button"
              disabled={saving}
              onClick={() => void save(true)}
            >
              {t("settings.tts.disconnect")}
            </button>
          ) : null}
          {confirmChange ? <p className="read-aloud-help">{t("readAloud.confirmModel")}</p> : null}
        </div>
      ) : null}
      {!catalog ? (
        <label className="read-aloud-field" htmlFor={presetId}>
          <span>{t("readAloud.provider")}</span>
          <span className="read-aloud-select">
            <CustomSelect
              id={presetId}
              value={form.profileId}
              disabled={saving}
              onChange={(event) => {
                stopOnline();
                const next = settings.profiles.find((entry) => entry.id === event.target.value);
                if (!next) {
                  setDraft({ ...form, profileId: "" });
                  return;
                }
                setDraft(
                  next.id === settings.profileId && sameCandidate
                    ? undefined
                    : {
                        profileId: next.id,
                        ...(next.candidateModelId ? { candidateModelId: next.candidateModelId } : {}),
                        ...(next.apiCompat ? { apiCompat: next.apiCompat } : {}),
                        voice: next.voice || defaultReadAloudVoice(next.provider, next.model, next.apiCompat),
                        style: next.style || styles[0].text,
                      },
                );
              }}
            >
              {!profile ? <option value="">{t("readAloud.chooseProvider")}</option> : null}
              {settings.profiles.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </CustomSelect>
          </span>
          {profile ? <small>{profile.model}</small> : null}
        </label>
      ) : null}
      {showVoiceAndStyle ? (
        <>
          <label className="read-aloud-field" htmlFor={voiceId}>
            <span>{t("readAloud.voice")}</span>
            {doubao3 ? (
              <CustomCombobox
                id={voiceId}
                value={form.voice}
                options={DOUBAO_TTS_3_VOICES}
                maxLength={256}
                disabled={saving || !configured}
                placeholder={t("readAloud.voiceHint")}
                onChange={(voice) => setDraft({ ...form, voice })}
              />
            ) : presets ? (
              <span className="read-aloud-select">
                <CustomSelect
                  id={voiceId}
                  value={form.voice}
                  disabled={saving || !configured}
                  onChange={(event) => setDraft({ ...form, voice: event.target.value })}
                >
                  {!presets.some((voice) => voice.value === form.voice) ? (
                    <option value={form.voice}>{form.voice || t("readAloud.voiceMissing")}</option>
                  ) : null}
                  {presets.map((voice) => (
                    <option key={voice.value} value={voice.value}>
                      {voice.label}
                    </option>
                  ))}
                </CustomSelect>
              </span>
            ) : (
              <input
                id={voiceId}
                value={form.voice}
                maxLength={256}
                disabled={saving || !configured}
                placeholder={t("readAloud.voiceHint")}
                onChange={(event) => setDraft({ ...form, voice: event.target.value })}
              />
            )}
          </label>
          {invalidVoice && configured ? (
            <p role="alert" className="read-aloud-error">
              {t(doubao3 ? "readAloud.doubao3VoiceHint" : "readAloud.incompatibleVoice")}
            </p>
          ) : null}
          <div className="read-aloud-field">
            <label htmlFor={styleId}>{t("readAloud.style")}</label>
            <span className="read-aloud-select">
              <CustomSelect
                id={styleId}
                value={styles.find((preset) => preset.text === form.style)?.value ?? "custom"}
                disabled={saving || !configured}
                onChange={(event) => {
                  const preset = styles.find((entry) => entry.value === event.target.value);
                  if (preset) setDraft({ ...form, style: preset.text });
                }}
              >
                {styles.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {t(preset.label)}
                  </option>
                ))}
                <option value="custom" disabled>
                  {t("readAloud.styleCustom")}
                </option>
              </CustomSelect>
            </span>
            <textarea
              aria-label={t("readAloud.styleDetails")}
              value={form.style}
              rows={3}
              maxLength={4000}
              disabled={saving || !configured}
              onChange={(event) => setDraft({ ...form, style: event.target.value })}
            />
          </div>
        </>
      ) : null}
      {!catalog && !profile?.hasApiKey && (onManageProviders || inSettings) ? (
        <div className="read-aloud-provider-notice">
          <span>{t(profile ? "readAloud.keyMissing" : "readAloud.profileMissing")}</span>
          <button
            type="button"
            className="settings-text-button"
            onClick={onManageProviders ?? (() => window.dispatchEvent(new Event("mori:configure-providers")))}
          >
            {t(inSettings ? "settings.tts.manageProviders" : "readAloud.manageProviders")}
            <ArrowUpRight size={12} aria-hidden />
          </button>
        </div>
      ) : null}
      {issue || loadIssue ? (
        <div className="read-aloud-error" role="alert">
          <AlertCircle size={15} aria-hidden />
          <p>{issue || loadIssue}</p>
        </div>
      ) : null}
      {showVoiceAndStyle ? (
        <ReadAloudSaveButton
          inSettings={inSettings}
          disabled={!dirty || saving || !configured || invalidVoice || !form.voice.trim() || !form.style.trim()}
          saving={saving}
          saved={!dirty && configured}
          onClick={() => void save()}
        />
      ) : null}
    </div>
  );
}

function ReadAloudSaveButton({
  inSettings, disabled, saving, saved, onClick,
}: { inSettings: boolean; disabled: boolean; saving: boolean; saved: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  const label = t(saving ? "readAloud.saving" : saved ? "readAloud.saved" : "readAloud.save");
  const icon = saving
    ? <LoaderCircle size={14} className="tts-artifact-spinner" aria-hidden />
    : saved ? <Check size={14} aria-hidden /> : null;

  return inSettings ? (
    <SettingsButton className="tts-settings-reader-save" variant="primary" disabled={disabled} onClick={onClick}>
      {icon}{label}
    </SettingsButton>
  ) : (
    <button type="button" className="read-aloud-save" disabled={disabled} onClick={onClick}>
      {icon}{label}
    </button>
  );
}

function SystemReadAloudVoices() {
  const systemVoiceId = useId();
  const { t } = useTranslation();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selected, setSelected] = useState(() => localStorage.getItem("eco.readAloud.systemVoice") ?? "");
  useEffect(() => {
    const speech = window.speechSynthesis;
    if (!speech) return;
    const update = () =>
      setVoices([
        ...new Map(
          speech
            .getVoices()
            .filter((voice) => voice.localService)
            .map((voice) => [voice.voiceURI, voice]),
        ).values(),
      ]);
    update();
    speech.addEventListener("voiceschanged", update);
    return () => speech.removeEventListener("voiceschanged", update);
  }, []);
  return (
    <div className="read-aloud-configuration">
      <label className="read-aloud-field" htmlFor={systemVoiceId}>
        <span>{t("readAloud.voice")}</span>
        <span className="read-aloud-select">
          <CustomSelect
            id={systemVoiceId}
            value={selected}
            disabled={!voices.length}
            onChange={(event) => {
              readAloud.stop();
              setSelected(event.target.value);
              localStorage.setItem("eco.readAloud.systemVoice", event.target.value);
            }}
          >
            <option value="">
              {t(voices.length ? "readAloud.voiceByLanguage" : "readAloud.noLocalVoice")}
            </option>
            {selected && !voices.some((voice) => voice.voiceURI === selected) ? (
              <option value={selected}>{t("readAloud.selectedVoiceUnavailable")}</option>
            ) : null}
            {voices.map((voice) => (
              <option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name} · {voice.lang}
              </option>
            ))}
          </CustomSelect>
        </span>
      </label>
    </div>
  );
}

export function useReadAloudAutoRead(
  threadId: string,
  running: boolean,
  candidate: AutoReadCandidate | undefined,
  runningRunId?: string,
): void {
  const autoRead = useSyncExternalStore(
    readAloud.subscribe,
    () => readAloud.getSnapshot().autoRead,
    () => false,
  );
  const candidateId = candidate?.id;
  const candidateText = candidate?.text;
  const candidateRunId = candidate?.runId;
  const tracker = useRef(new ReadAloudAutoReadTracker());
  useEffect(() => {
    const resetHidden = () => {
      if (document.hidden) tracker.current = new ReadAloudAutoReadTracker();
    };
    document.addEventListener("visibilitychange", resetHidden);
    const resetBlurred = () => {
      tracker.current = new ReadAloudAutoReadTracker();
    };
    window.addEventListener("blur", resetBlurred);
    return () => {
      document.removeEventListener("visibilitychange", resetHidden);
      window.removeEventListener("blur", resetBlurred);
    };
  }, []);
  useEffect(() => {
    const next = tracker.current.observe(
      threadId,
      running,
      candidateId && candidateText !== undefined
        ? { id: candidateId, text: candidateText, ...(candidateRunId && { runId: candidateRunId }) }
        : undefined,
      autoRead && !document.hidden && document.hasFocus(),
      runningRunId,
    );
    if (next) void readAloud.speak(threadId, next.id, next.text);
  }, [threadId, running, candidateId, candidateText, candidateRunId, autoRead, runningRunId]);
}
