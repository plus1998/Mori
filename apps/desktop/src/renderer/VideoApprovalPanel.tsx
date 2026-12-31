import { UserFacingErrorText } from "./UserFacingErrorText";
import {
  AudioLines,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Clock3,
  Info,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Ratio,
  Video,
  VolumeX,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { VIDEO_MAX_ENCODED_IMAGE_BYTES, type VideoReview } from "../shared/video-generation";
import type { BashApprovalPanelProps } from "./BashApprovalPanel";
import { GenerationCopyButton } from "./GenerationCopyButton";
import { ImageLightbox } from "./image-lightbox";
import { createImageObjectUrlFromBase64, revokeImageObjectUrls } from "./image-object-url";
import "./video-approval.css";

type PreviewReader = (id: string, index: number) => Promise<{ mimeType: string; dataBase64: string }>;
const filename = (file: string) => file.split(/[\\/]/).pop() || file;
const readPreview: PreviewReader = (id, index) => {
  if (!window.eco) throw new Error("Desktop unavailable");
  return window.eco.readVideoApprovalImage(id, index);
};

function Prompt({ text }: { text: string }) {
  const { t } = useTranslation();
  const id = useId();
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const p = ref.current;
    if (!p || expanded) return;
    const measure = () => setLong(p.scrollHeight > p.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(p);
    return () => observer.disconnect();
  }, [expanded]);
  return (
    <div className="video-approval-prompt">
      <div className="video-approval-label">
        <strong>{t("video.promptLabel")}</strong>
        {long && (
          <button
            type="button"
            aria-controls={id}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {t(expanded ? "common.collapse" : "approval.video.expand")}
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        )}
        <GenerationCopyButton value={text} label={t("common.copy")} />
      </div>
      <p ref={ref} id={id} data-expanded={expanded}>
        {text}
      </p>
    </div>
  );
}

export function VideoApprovalPanel({
  review,
  queueCount,
  busy,
  variant = "dock",
  onResolve,
  onSkip,
  readImage = readPreview,
}: BashApprovalPanelProps & { review: VideoReview; readImage?: PreviewReader }) {
  const { t } = useTranslation();
  const { input, apiCompat, id } = review;
  const web = apiCompat === "gemini_web";
  const frames = input.image_mode === "frames";
  const paths = input.input_images;
  const [urls, setUrls] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState<number>();
  const [feedback, setFeedback] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  const editing = feedback !== undefined;
  useEffect(() => {
    if (!paths.length) return;
    let disposed = false;
    const owned: string[] = [];
    async function load() {
      let encodedBytes = 0;
      for (const [i, file] of paths.entries()) {
        try {
          const image = await readImage(id, i);
          if (disposed) return;
          encodedBytes += image.dataBase64.length;
          if (encodedBytes > VIDEO_MAX_ENCODED_IMAGE_BYTES) {
            setError(t("video.referenceSize"));
            return;
          }
          const url = createImageObjectUrlFromBase64(image.mimeType, image.dataBase64);
          owned.push(url);
          const preview = new Image();
          preview.src = url;
          await preview.decode();
          if (disposed) return;
          setUrls([...owned]);
        } catch {
          if (!disposed) setError(t("approval.video.previewError", { name: filename(file) }));
          return;
        }
      }
    }
    setUrls([]);
    setError("");
    void load();
    return () => {
      disposed = true;
      revokeImageObjectUrls(owned);
    };
  }, [id, paths, readImage, t]);
  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || busy || zoom !== undefined || event.key !== "Escape")
        return;
      event.preventDefault();
      if (editing) setFeedback(undefined);
      else onSkip();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy, editing, zoom, onSkip]);
  const deny = () => {
    const value = feedback?.trim();
    if (!busy) onResolve({ decision: "denied", ...(value && { feedback: value }) });
  };
  const activePath = zoom === undefined ? undefined : paths[zoom];
  const fullTarget = [review.providerName, review.model, review.endpoint].join(" · ");
  const card = (
    <section className="video-approval" aria-label={t("video.review")} aria-busy={!!busy}>
      <div className="video-approval-content">
        <header className="video-approval-head">
          <div className="video-approval-title">
            <Clapperboard size={18} aria-hidden />
            <strong>{t("approval.video.title")}</strong>
            <span data-paid={!web}>{t(web ? "approval.video.subscription" : "approval.video.paid")}</span>
            {queueCount && queueCount > 1 ? (
              <small>{t("approval.bash.queueBadge", { count: queueCount })}</small>
            ) : null}
          </div>
          <div className="video-approval-specs">
            <span>
              <Clock3 />
              {t("video.seconds", { duration: input.duration })}
            </span>
            <span>
              <Maximize2 />
              {input.resolution}
            </span>
            <span>
              <Ratio />
              {input.ratio === "adaptive" ? t("video.adaptive") : input.ratio}
            </span>
            <span>
              {input.generate_audio ? <AudioLines /> : <VolumeX />}
              {t(input.generate_audio ? "approval.video.audio" : "video.silent")}
            </span>
          </div>
        </header>
        <div className="video-approval-target" title={fullTarget}>
          <b>{review.model}</b> · {review.providerName}
          {!web && <> · {review.endpoint}</>}
        </div>
        <Prompt text={input.prompt} />
        {paths.length > 0 && (
          <div className="video-approval-materials">
            <strong>
              {t(frames ? "video.keyframes" : "video.reference")} <span>{paths.length}</span>
            </strong>
            <div className="video-approval-strip">
              {paths.map((file, i) => {
                const position = frames ? t(i ? "video.last" : "video.first") : i + 1;
                return (
                  <button
                    key={`${position}:${file}`}
                    type="button"
                    disabled={!urls[i]}
                    title={file}
                    aria-label={`${position} · ${filename(file)}`}
                    onClick={() => setZoom(i)}
                  >
                    {urls[i] ? (
                      <img src={urls[i]} alt={filename(file)} />
                    ) : (
                      !error && <LoaderCircle size={15} className="spinning" />
                    )}
                    <span>{position}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {error && <div role="alert"><UserFacingErrorText error={error} /></div>}
        <div className="video-approval-notice">
          <Info size={14} aria-hidden />
          <span>
            {t(web ? "video.webCharge" : "video.charge")}{" "}
            {apiCompat === "gemini_interactions_video" && t("video.geminiStore")}
          </span>
        </div>
      </div>
      <footer className="video-approval-actions">
        {editing ? (
          <input
            ref={field}
            disabled={busy}
            value={feedback}
            placeholder={t("approval.video.feedbackHint")}
            aria-label={t("approval.bash.feedbackAria")}
            onChange={(e) => setFeedback(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && feedback.trim()) {
                e.preventDefault();
                deny();
              }
            }}
          />
        ) : (
          <>
            <button type="button" disabled={busy} onClick={onSkip}>
              {t("common.skip")}
            </button>
            <button type="button" disabled={busy} onClick={() => setFeedback("")}>
              <MessageSquare size={14} />
              {t("approval.video.feedback")}
            </button>
          </>
        )}
        <button
          type="button"
          className="video-approval-secondary"
          disabled={busy}
          onClick={editing ? () => setFeedback(undefined) : deny}
        >
          {t(editing ? "common.cancel" : "approval.bash.deny")}
        </button>
        {editing ? (
          <button
            className="video-approval-primary"
            type="button"
            disabled={busy || !feedback.trim()}
            onClick={deny}
          >
            {t("approval.video.denyFeedback")}
          </button>
        ) : (
          <button
            className="video-approval-primary"
            type="button"
            disabled={busy || !!error || urls.length !== paths.length}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
            onClick={() => onResolve({ decision: "approved" })}
          >
            {busy ? <LoaderCircle className="spinning" size={15} /> : <Video size={15} />}
            {t(busy ? "common.processing" : "video.confirm")}
          </button>
        )}
      </footer>
      {zoom !== undefined && activePath && urls[zoom] && (
        <ImageLightbox
          src={urls[zoom]}
          alt={filename(activePath)}
          title={activePath}
          dialogLabel={t("video.reference")}
          onClose={() => setZoom(undefined)}
          navigation={{
            index: zoom,
            count: urls.length,
            onNext: () => setZoom(zoom + 1),
            onPrevious: () => setZoom(zoom - 1),
          }}
        />
      )}
    </section>
  );
  return variant === "dock" ? (
    <div className="codex-composer is-compact bash-approval-dock-shell">
      <div className="composer-primary video-approval-host">{card}</div>
    </div>
  ) : (
    <div className="bash-approval-panel codex-style">{card}</div>
  );
}
