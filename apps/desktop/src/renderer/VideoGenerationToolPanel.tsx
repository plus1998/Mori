import { UserFacingErrorText } from "./UserFacingErrorText";
import {
  ChevronRight,
  Clapperboard,
  LoaderCircle,
  Minus,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type GenerationToolContext, generationToolScopeId } from "../shared/generation-tools";
import type { ImageDisplayArtifact } from "../shared/image-display";
import {
  GEMINI_VIDEO_RESOLUTIONS,
  VIDEO_LIMITS,
  VIDEO_RATIOS,
  VIDEO_RESOLUTIONS,
  type VideoInput,
  type VideoReview,
  type VideoSettingsSnapshot,
} from "../shared/video-generation";
import { CustomSelect } from "./components/CustomSelect";
import { ToolHeader } from "./GenerationToolPanel";
import { createImageObjectUrlFromBase64, revokeImageObjectUrl } from "./image-object-url";
import { MediaArtifactPreview } from "./MediaArtifactPreview";
import { useVideoReferences, VideoReferenceField } from "./VideoReferences";
import { VideoReviewDialog } from "./VideoReviewDialog";
import "./video-generation.css";

function VideoPreview({ artifact }: { artifact: ImageDisplayArtifact }) {
  const { t } = useTranslation();
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let disposed = false;
    let url: string | undefined;
    void window.eco
      ?.readImageDisplay({ artifactId: artifact.id })
      .then((result) => {
        if (disposed) return;
        if (!result.ok) {
          const key = result.code.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
          throw new Error(t("activity.imageDisplay.error." + key));
        }
        url = createImageObjectUrlFromBase64(result.mimeType, result.dataBase64);
        setSrc(url);
      })
      .catch((error) => setError(String(error)));
    return () => {
      disposed = true;
      revokeImageObjectUrl(url);
    };
  }, [artifact.id, t]);
  if (error) return <p role="alert"><UserFacingErrorText error={error} /></p>;
  return src ? (
    <MediaArtifactPreview
      src={src}
      title={artifact.title ?? artifact.id}
      mimeType={artifact.mimeType}
      onOpenImage={() => {}}
    />
  ) : (
    <p>{t("activity.imageDisplay.loading")}</p>
  );
}

export function VideoGenerationToolPanel({
  context,
  active,
  onOpenSettings,
}: {
  context: GenerationToolContext;
  active: boolean;
  onOpenSettings(): void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const { workspacePath, threadId } = context;
  const scope = useMemo(() => ({ workspacePath, ...(threadId && { threadId }) }), [workspacePath, threadId]);
  const scopeId = generationToolScopeId(scope);
  const [settings, setSettings] = useState<VideoSettingsSnapshot>();
  const [videos, setVideos] = useState<ImageDisplayArtifact[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [expanded, setExpanded] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const references = useVideoReferences();
  const [review, setReview] = useState<VideoReview>();
  const [preparing, setPreparing] = useState(false);
  const reviewId = useRef<string | undefined>(undefined);
  const operation = useRef(0);
  const [input, setInput] = useState<Omit<Required<VideoInput>, "input_images">>({
    prompt: "",
    duration: 5,
    resolution: "720p",
    ratio: "adaptive",
    image_mode: "reference",
    generate_audio: true,
  });
  const patch = (values: Partial<VideoInput>) => setInput((previous) => ({ ...previous, ...values }));
  const refresh = useCallback(async () => {
    try {
      if (!window.eco) throw new Error(t("settings.video.desktopOnly"));
      const [snapshot, media, ids] = await Promise.all([
        window.eco.getVideoSettings(),
        window.eco.listImageDisplayArtifacts(scopeId),
        window.eco.pendingVideos(scope),
      ]);
      setSettings(snapshot);
      setVideos(
        media.filter(
          (item) =>
            item.mimeType === "video/mp4" && item.sourceRef?.split(/[\\/]/).includes("generated-video"),
        ),
      );
      setPending(ids);
    } catch (error) {
      setError(String(error));
    }
  }, [scopeId, scope, t]);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const remove = window.eco?.onImageDisplayArtifactChanged((artifact) => {
      if (artifact.threadId === scopeId) void refresh();
    });
    const removeDeleted = window.eco?.onImageDisplayArtifactDeleted((event) => {
      if (event.threadId === scopeId) void refresh();
    });
    window.addEventListener("focus", refresh);
    return () => {
      remove?.();
      removeDeleted?.();
      window.removeEventListener("focus", refresh);
    };
  }, [active, refresh, scopeId]);

  const web = settings?.apiCompat === "gemini_web";
  const gemini = web || settings?.apiCompat === "gemini_interactions_video";
  useEffect(() => {
    setInput((previous) => ({
      ...previous,
      image_mode: web ? "reference" : previous.image_mode,
      ratio: gemini ? "16:9" : "adaptive",
      resolution: "720p",
      duration: 5,
      generate_audio: true,
    }));
  }, [gemini, web]);

  const discard = useCallback(
    (id: string) => {
      void window.eco
        ?.discardVideoReview(scope, id)
        .catch((error) => console.error("[video] discard review", error));
    },
    [scope],
  );
  useEffect(() => {
    if (!active) {
      setReview(undefined);
      setPreparing(false);
    }
    return () => {
      operation.current++;
      if (reviewId.current) discard(reviewId.current);
      reviewId.current = undefined;
    };
  }, [active, discard]);
  const disabled =
    busy ||
    preparing ||
    Boolean(review) ||
    references.picking ||
    !settings?.enabled ||
    !settings.model ||
    !workspacePath;
  const frames = input.image_mode === "frames";
  const limits = VIDEO_LIMITS[settings?.apiCompat ?? "ark_seedance"];
  const maxImages = frames ? 2 : limits.references;
  const minDuration = limits.minSeconds;
  const maxDuration = frames && references.images.length === 2 ? limits.maxFrameSeconds : limits.maxSeconds;
  const canReview =
    !disabled &&
    Boolean(input.prompt.trim()) &&
    references.images.length <= maxImages &&
    input.duration >= minDuration &&
    input.duration <= maxDuration &&
    Number.isInteger(input.duration);
  async function prepareReview() {
    if (!canReview || !settings || !window.eco || reviewId.current) return;
    const pending = ++operation.current;
    setPreparing(true);
    setError("");
    try {
      const result = await window.eco.reviewVideo(
        scope,
        { ...input, input_images: references.images.map((image) => image.path) },
        settings.candidateModelId,
        references.images.map((image) => image.hash),
      );
      if (operation.current !== pending) return discard(result.id);
      reviewId.current = result.id;
      setReview(result);
    } catch (error) {
      setError(String(error));
    } finally {
      if (operation.current === pending) setPreparing(false);
    }
  }
  function closeReview() {
    if (reviewId.current) discard(reviewId.current);
    reviewId.current = undefined;
    setReview(undefined);
  }
  async function submit(taskId?: string) {
    if (busy || !window.eco) return;
    const id = taskId ?? reviewId.current;
    if (!id) return;
    reviewId.current = undefined;
    setReview(undefined);
    setBusy(true);
    setError("");
    try {
      const result = taskId
        ? await window.eco.resumeVideo(scope, taskId)
        : await window.eco.createVideo(scope, id);
      setExpanded(result.id);
    } catch (error) {
      setError(String(error));
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  return (
    <section className="generation-tool video-tool" {...references.dragHandlers(disabled, maxImages)}>
      {active && review && (
        <VideoReviewDialog
          review={review}
          images={references.images}
          onCancel={closeReview}
          onConfirm={() => void submit()}
        />
      )}
      <ToolHeader
        title={t("settings.video.title")}
        context={scope}
        profile={
          settings?.model && settings.providerName
            ? { name: settings.providerName, model: settings.model.replace(/^models\//, "") }
            : undefined
        }
        loading={busy}
        onRefresh={() => void refresh()}
        onOpenSettings={onOpenSettings}
      />
      {!workspacePath ? (
        <p className="generation-notice">{t("generation.chooseProject")}</p>
      ) : (
        settings &&
        (!settings.enabled || !settings.model) && (
          <p className="generation-notice">{settings.unavailableReason ?? t("video.configure")}</p>
        )
      )}
      <form
        className="generation-form"
        onSubmit={(event) => {
          event.preventDefault();
          void prepareReview();
        }}
      >
        <fieldset disabled={disabled}>
          <label className="video-prompt">
            <span className="video-field-heading">
              {t("video.promptLabel")}
              <small>{input.prompt.length} / 4000</small>
            </span>
            <textarea
              rows={4}
              required
              maxLength={4000}
              placeholder={t("video.prompt")}
              value={input.prompt}
              onChange={(event) => patch({ prompt: event.target.value })}
            />
          </label>
          <VideoReferenceField
            references={references}
            frames={frames}
            limit={maxImages}
            onFrames={
              web
                ? undefined
                : (enabled) =>
                    patch({
                      image_mode: enabled ? "frames" : "reference",
                      ...(!gemini && enabled && { ratio: "adaptive" as const }),
                    })
            }
          />
          <div className="generation-options">
            <div className="video-length">
              <label htmlFor={`${formId}-duration`}>
                {t("video.duration", { min: minDuration, max: maxDuration })}
              </label>
              <div className="video-stepper">
                <button
                  type="button"
                  disabled={input.duration <= minDuration}
                  aria-label={t("video.shorten")}
                  onClick={() => patch({ duration: input.duration - 1 })}
                >
                  <Minus size={14} />
                </button>
                <input
                  id={`${formId}-duration`}
                  type="number"
                  min={minDuration}
                  max={maxDuration}
                  required
                  value={input.duration || ""}
                  onChange={(e) => patch({ duration: Number(e.target.value) })}
                />
                <button
                  type="button"
                  disabled={input.duration >= maxDuration}
                  aria-label={t("video.lengthen")}
                  onClick={() => patch({ duration: Math.max(minDuration, input.duration + 1) })}
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>
            <label htmlFor={`${formId}-resolution`}>
              {t("generation.resolution")}
              <CustomSelect
                id={`${formId}-resolution`}
                disabled={web}
                value={input.resolution}
                onChange={(e) => patch({ resolution: e.target.value as typeof input.resolution })}
              >
                {(web ? ["720p"] : gemini ? GEMINI_VIDEO_RESOLUTIONS : VIDEO_RESOLUTIONS).map((value) => (
                  <option value={value} key={value}>
                    {value}
                  </option>
                ))}
              </CustomSelect>
            </label>
            {gemini ? (
              <div className="video-aspect">
                <span>{t("generation.aspectRatio")}</span>
                <div className="video-segment">
                  <button
                    type="button"
                    aria-pressed={input.ratio === "16:9"}
                    onClick={() => patch({ ratio: "16:9" })}
                  >
                    <RectangleHorizontal size={16} />
                    16:9
                  </button>
                  <button
                    type="button"
                    aria-pressed={input.ratio === "9:16"}
                    onClick={() => patch({ ratio: "9:16" })}
                  >
                    <RectangleVertical size={16} />
                    9:16
                  </button>
                </div>
              </div>
            ) : (
              <label htmlFor={`${formId}-ratio`}>
                {t("generation.aspectRatio")}
                <CustomSelect
                  id={`${formId}-ratio`}
                  disabled={frames}
                  value={input.ratio}
                  onChange={(e) => patch({ ratio: e.target.value as typeof input.ratio })}
                >
                  {VIDEO_RATIOS.map((value) => (
                    <option value={value} key={value}>
                      {value === "adaptive" ? t("video.adaptive") : value}
                    </option>
                  ))}
                </CustomSelect>
              </label>
            )}
            {!gemini && (
              <label htmlFor={`${formId}-audio`}>
                {t("video.audio")}
                <CustomSelect
                  id={`${formId}-audio`}
                  value={String(input.generate_audio)}
                  onChange={(e) => patch({ generate_audio: e.target.value === "true" })}
                >
                  <option value="true">{t("video.sound")}</option>
                  <option value="false">{t("video.silent")}</option>
                </CustomSelect>
              </label>
            )}
          </div>
        </fieldset>
        {gemini && (
          <p className="generation-reference-hint">{t(web ? "video.webHint" : "video.geminiHint")}</p>
        )}
        {!gemini && input.resolution === "1080p" && (
          <p className="generation-reference-hint">{t("video.hevc")}</p>
        )}
        {input.duration > maxDuration && (
          <p role="alert" className="generation-error">
            {t("video.maxDuration", { count: maxDuration })}
          </p>
        )}
        <div className="video-actions">
          <span>{t("video.reviewHint")}</span>
          <button type="submit" className="settings-primary-button generation-submit" disabled={!canReview}>
            {busy || preparing ? (
              <LoaderCircle size={16} className="generation-spinner" />
            ) : (
              <Video size={16} />
            )}
            {t(busy ? "generation.generating" : "video.generate")}
          </button>
        </div>
      </form>
      {error && (
        <p className="generation-error" role="alert">
          <UserFacingErrorText error={error} />
        </p>
      )}
      <section className="generation-history">
        <h3>{t("generation.history")}</h3>
        {!pending.length && !videos.length && (
          <div className="video-empty">
            <Clapperboard size={18} strokeWidth={1.5} />
            {t("generation.empty")}
          </div>
        )}
        {pending.map((id) => (
          <button
            type="button"
            key={id}
            className="settings-secondary-button"
            disabled={disabled}
            onClick={() => void submit(id)}
          >
            {t("video.resume")} · {id}
          </button>
        ))}
        {videos.map((artifact) => (
          <div className="generation-history-item" key={artifact.id}>
            <button
              className="generation-history-toggle"
              type="button"
              aria-expanded={expanded === artifact.id}
              onClick={() => setExpanded(expanded === artifact.id ? "" : artifact.id)}
            >
              <ChevronRight size={14} className="generation-history-chevron" aria-hidden />
              <span className="generation-history-text">{artifact.title}</span>
              <time>{new Date(artifact.createdAt).toLocaleString()}</time>
            </button>
            {active && expanded === artifact.id && (
              <>
                <VideoPreview artifact={artifact} />
                {artifact.sourceRef && (
                  <button
                    className="settings-secondary-button"
                    type="button"
                    onClick={() => {
                      if (artifact.sourceRef)
                        void window.eco
                          ?.openContainingFolder(artifact.sourceRef)
                          .catch((error) => setError(String(error)));
                    }}
                  >
                    {t("video.reveal")}
                  </button>
                )}
              </>
            )}
          </div>
        ))}
      </section>
    </section>
  );
}
