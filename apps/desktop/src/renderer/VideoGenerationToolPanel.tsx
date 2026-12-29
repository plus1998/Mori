import { ImagePlus, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { type GenerationToolContext, generationToolScopeId } from "../shared/generation-tools";
import type { ImageDisplayArtifact } from "../shared/image-display";
import {
  VIDEO_RATIOS,
  VIDEO_RESOLUTIONS,
  type VideoInput,
  type VideoSettingsSnapshot,
} from "../shared/video-generation";
import { CustomSelect } from "./components/CustomSelect";
import { ToolHeader } from "./GenerationToolPanel";
import { createImageObjectUrlFromBase64, revokeImageObjectUrl } from "./image-object-url";
import { MediaArtifactPreview } from "./MediaArtifactPreview";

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
  if (error) return <p role="alert">{error}</p>;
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
  const [input, setInput] = useState<Required<VideoInput>>({
    prompt: "",
    duration: 5,
    resolution: "720p",
    ratio: "adaptive",
    image_mode: "reference",
    input_images: [],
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

  const disabled = busy || !settings?.enabled || !settings.model || !workspacePath;
  const frames = input.image_mode === "frames";
  const maxImages = frames ? 2 : 10;
  async function submit(taskId?: string) {
    if (disabled || !settings || !window.eco) return;
    setBusy(true);
    setError("");
    try {
      const result = taskId
        ? await window.eco.resumeVideo(scope, taskId)
        : await window.eco.createVideo(scope, input, settings.candidateModelId);
      setExpanded(result.id);
    } catch (error) {
      setError(String(error));
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  return (
    <section className="generation-tool">
      <ToolHeader
        title={t("settings.video.title")}
        context={scope}
        profile={
          settings?.model && settings.providerName
            ? { name: settings.providerName, model: settings.model }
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
          void submit();
        }}
      >
        <fieldset disabled={disabled}>
          <label>
            {t("generation.prompt")}
            <textarea
              rows={4}
              required
              maxLength={4000}
              placeholder={t("video.prompt")}
              value={input.prompt}
              onChange={(event) => patch({ prompt: event.target.value })}
            />
          </label>
          <div className="generation-options">
            <label>
              {t("video.duration")}
              <input
                type="number"
                min={4}
                max={30}
                required
                value={input.duration || ""}
                onChange={(e) => patch({ duration: Number(e.target.value) })}
              />
            </label>
            <label htmlFor={`${formId}-resolution`}>
              {t("generation.resolution")}
              <CustomSelect
                id={`${formId}-resolution`}
                value={input.resolution}
                onChange={(e) => patch({ resolution: e.target.value as typeof input.resolution })}
              >
                {VIDEO_RESOLUTIONS.map((value) => (
                  <option value={value} key={value}>
                    {value}
                  </option>
                ))}
              </CustomSelect>
            </label>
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
          </div>
          <div className="generation-references">
            <button
              type="button"
              className="settings-secondary-button"
              onClick={async () => {
                try {
                  if (!window.eco) throw new Error(t("settings.video.desktopOnly"));
                  const files = await window.eco.pickImageGenerationInputs();
                  if (files.length) patch({ input_images: [...input.input_images, ...files] });
                } catch (error) {
                  setError(String(error));
                }
              }}
            >
              <ImagePlus size={14} />
              {t("generation.references")}
            </button>
            {input.input_images.length > 0 && (
              <CustomSelect
                aria-label={t("video.mode")}
                value={input.image_mode}
                onChange={(e) =>
                  patch(
                    e.target.value === "frames"
                      ? { image_mode: "frames", ratio: "adaptive" }
                      : { image_mode: "reference" },
                  )
                }
              >
                <option value="reference">{t("video.reference")}</option>
                <option value="frames">{t("video.frames")}</option>
              </CustomSelect>
            )}
            {input.input_images.map((file, i) => (
              // A first and last frame may intentionally reference the same file.
              // biome-ignore lint/suspicious/noArrayIndexKey: the frame position defines its role
              <span className="generation-reference" key={file + i} title={file}>
                <span>
                  {i + 1}. {file.split(/[\\/]/).pop()}
                </span>
                <button
                  type="button"
                  aria-label={t("generation.removeReference", { name: file })}
                  onClick={() => {
                    const images = input.input_images.filter((_, index) => index !== i);
                    patch({ input_images: images, ...(!images.length && { image_mode: "reference" }) });
                  }}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
          {input.input_images.length > maxImages && (
            <p className="generation-error">{t("generation.imageLimit", { count: maxImages })}</p>
          )}
        </fieldset>
        <p className="generation-reference-hint">{t("video.charge")}</p>
        {input.resolution === "1080p" && <p className="generation-reference-hint">{t("video.hevc")}</p>}
        <button
          type="submit"
          className="settings-primary-button generation-submit"
          disabled={disabled || !input.prompt.trim() || input.input_images.length > maxImages}
        >
          {t(busy ? "generation.generating" : "video.generate")}
        </button>
      </form>
      {error && (
        <p className="generation-error" role="alert">
          {error}
        </p>
      )}
      <section className="generation-history">
        <h3>{t("generation.history")}</h3>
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
