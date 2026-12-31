import { AudioLines, Check, Clock3, Maximize2, Ratio, Video, VolumeX, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { VideoReview } from "../shared/video-generation";
import type { VideoReference } from "./VideoReferences";

export function VideoReviewDialog({
  review,
  images,
  onCancel,
  onConfirm,
}: {
  review: VideoReview;
  images: VideoReference[];
  onCancel(): void;
  onConfirm(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [enlarged, setEnlarged] = useState("");
  const { input } = review;
  const web = review.apiCompat === "gemini_web";
  const gemini = web || review.apiCompat === "gemini_interactions_video";
  const frames = input.image_mode === "frames";
  useLayoutEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="settings-modal video-review"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (enlarged) setEnlarged("");
        else onCancel();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <Video size={18} />
        <h2 id={id}>{t("video.review")}</h2>
        <button type="button" aria-label={t("common.close")} onClick={onCancel}>
          <X size={17} />
        </button>
      </header>
      <div className="video-review-body">
        <div className="video-target">
          <strong>
            {review.providerName} · {review.model}
          </strong>
          <small>{review.endpoint}</small>
        </div>
        <div className="video-summary">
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
            {t(gemini ? "video.nativeAudio" : input.generate_audio ? "video.sound" : "video.silent")}
          </span>
        </div>
        <section>
          <h3>{t("video.promptLabel")}</h3>
          <p className="video-review-prompt">{input.prompt}</p>
        </section>
        <section>
          <h3>
            {t(frames ? "video.keyframes" : "video.reference")} · {images.length}
          </h3>
          {!images.length ? (
            <p className="generation-reference-hint">{t("video.textOnly")}</p>
          ) : (
            <div className="video-review-images">
              {images.map(({ name, url, path }, i) => (
                <button
                  type="button"
                  key={url}
                  aria-pressed={enlarged === url}
                  title={path}
                  onClick={() => setEnlarged(enlarged === url ? "" : url)}
                >
                  <img src={url} alt={name} />
                  <span>
                    {frames ? t(i ? "video.last" : "video.first") : i + 1} · {name}
                  </span>
                </button>
              ))}
            </div>
          )}
          {enlarged && (
            <button
              type="button"
              className="video-zoom"
              ref={(node) => {
                node?.scrollIntoView({ block: "nearest" });
              }}
              onClick={() => setEnlarged("")}
            >
              <img src={enlarged} alt={images.find((img) => img.url === enlarged)?.name} />
            </button>
          )}
        </section>
      </div>
      <footer>
        <p className="generation-reference-hint">
          {web ? t("video.webCharge") : t("video.charge")} {gemini && !web && t("video.geminiStore")}
        </p>
        <div>
          <button type="button" className="settings-secondary-button" onClick={onCancel}>
            {t("video.edit")}
          </button>
          <button type="button" className="settings-primary-button" onClick={onConfirm}>
            <Check size={15} />
            {t("video.confirm")}
          </button>
        </div>
      </footer>
    </dialog>,
    document.body,
  );
}
