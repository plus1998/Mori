import { UserFacingErrorText } from "./UserFacingErrorText";
import { ArrowLeft, ArrowRight, ImagePlus, X } from "lucide-react";
import { type DragEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { VIDEO_MAX_ENCODED_IMAGE_BYTES } from "../shared/video-generation";
import {
  createImageObjectUrlFromBase64,
  revokeImageObjectUrl,
  revokeImageObjectUrls,
} from "./image-object-url";
import { readWorkspaceFileDrag, WORKSPACE_FILE_DRAG_MIME } from "./workspace-file-drag";

export interface VideoReference {
  path: string;
  name: string;
  url: string;
  hash: string;
  encodedBytes: number;
}

function acceptsDrop(event: DragEvent) {
  const { types } = event.dataTransfer;
  return types.includes("Files") || types.includes(WORKSPACE_FILE_DRAG_MIME);
}

export function useVideoReferences() {
  const { t } = useTranslation();
  const [images, setImages] = useState<VideoReference[]>([]);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const urls = useRef(new Set<string>());
  const operation = useRef(0);
  useEffect(() => {
    const owned = urls.current;
    return () => {
      operation.current++;
      revokeImageObjectUrls(owned);
      owned.clear();
    };
  }, []);

  async function add(limit: number, transfer?: DataTransfer) {
    const api = window.eco;
    if (!api || picking) return;
    setPicking(true);
    setError("");
    const batch = ++operation.current;
    const additions: VideoReference[] = [];
    try {
      const internal = transfer && readWorkspaceFileDrag(transfer);
      const paths = !transfer
        ? await api.pickImageGenerationInputs()
        : internal
          ? [internal]
          : Array.from(transfer.files, (file) => api.getPathForFile(file));
      if (transfer && (!paths.length || paths.some((path) => !path))) throw new Error(t("video.localFiles"));
      if (images.length + paths.length > limit) throw new Error(t("generation.imageLimit", { count: limit }));
      let total = images.reduce((sum, image) => sum + image.encodedBytes, 0);
      for (const path of paths) {
        const file = await api.readImageView({ path });
        if (!file.ok) {
          const code = file.code.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
          throw new Error(path.split(/[\\/]/).pop() + " · " + t("activity.imageView.error." + code));
        }
        if (!["image/png", "image/jpeg", "image/webp"].includes(file.mimeType))
          throw new Error(t("video.localFiles"));
        total += file.dataBase64.length;
        if (total > VIDEO_MAX_ENCODED_IMAGE_BYTES) throw new Error(t("video.referenceSize"));
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(file.dataBase64));
        const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
          "",
        );
        const url = createImageObjectUrlFromBase64(file.mimeType, file.dataBase64);
        additions.push({ path, name: file.fileName, url, hash, encodedBytes: file.dataBase64.length });
        const preview = new Image();
        preview.src = url;
        await preview.decode();
        if (operation.current !== batch) return;
      }
      if (operation.current !== batch) return;
      for (const image of additions) urls.current.add(image.url);
      setImages((previous) => [...previous, ...additions]);
    } catch (caught) {
      if (batch === operation.current) setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      for (const image of additions) if (!urls.current.has(image.url)) revokeImageObjectUrl(image.url);
      if (operation.current === batch) setPicking(false);
    }
  }

  function dragHandlers(disabled: boolean, limit: number) {
    return {
      onDragOver(event: DragEvent) {
        if (!acceptsDrop(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = disabled ? "none" : "copy";
        setDragging(!disabled);
      },
      onDragLeave(event: DragEvent) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDragging(false);
      },
      onDrop(event: DragEvent) {
        if (!acceptsDrop(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        if (!disabled) void add(limit, event.dataTransfer);
      },
    };
  }
  function remove(index: number) {
    const image = images[index];
    if (!image) return;
    urls.current.delete(image.url);
    revokeImageObjectUrl(image.url);
    setImages((previous) => previous.filter((_, i) => i !== index));
    setError("");
  }
  function move(from: number, to: number) {
    setImages((previous) => {
      const next = previous.slice();
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  }
  return { images, add, remove, move, dragHandlers, dragging, picking, error };
}

export function VideoReferenceField({
  references,
  frames,
  limit,
  onFrames,
}: {
  references: ReturnType<typeof useVideoReferences>;
  frames: boolean;
  limit: number;
  onFrames: ((value: boolean) => void) | undefined;
}) {
  const { t } = useTranslation();
  const { images, picking, dragging, add, remove, move, error } = references;
  return (
    <div className="video-refs">
      <div className="video-field-heading">
        <span>
          {t("video.materials")}{" "}
          <small>
            {images.length} / {limit}
          </small>
        </span>
        {onFrames && images.length > 0 && (
          <div className="video-segment">
            <button type="button" aria-pressed={!frames} onClick={() => onFrames(false)}>
              {t("video.reference")}
            </button>
            <button
              type="button"
              aria-pressed={frames}
              title={t("video.frames")}
              disabled={images.length > 2}
              onClick={() => onFrames(true)}
            >
              {t("video.keyframes")}
            </button>
          </div>
        )}
      </div>
      <div className="video-ref-grid" data-dragging={dragging}>
        {images.map(({ url, name, path }, i) => (
          <div className="video-ref" key={url} title={path}>
            <img src={url} alt={name} draggable={false} />
            <span className="video-ref-index">{frames ? t(i ? "video.last" : "video.first") : i + 1}</span>
            <button
              className="video-remove"
              type="button"
              aria-label={t("generation.removeReference", { name })}
              onClick={() => {
                remove(i);
                if (images.length === 1) onFrames?.(false);
              }}
            >
              <X size={13} />
            </button>
            {images.length > 1 && (
              <div className="video-order">
                {i > 0 && (
                  <button
                    type="button"
                    aria-label={t("video.moveLeft", { name })}
                    onClick={() => move(i, i - 1)}
                  >
                    <ArrowLeft size={13} />
                  </button>
                )}
                {i < images.length - 1 && (
                  <button
                    type="button"
                    aria-label={t("video.moveRight", { name })}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowRight size={13} />
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {images.length < limit && (
          <button
            type="button"
            className="video-drop"
            disabled={picking}
            aria-label={t("generation.references")}
            onClick={() => void add(limit)}
          >
            <ImagePlus size={20} strokeWidth={1.6} />
            <span>
              {t(
                picking
                  ? "video.reading"
                  : dragging
                    ? "video.release"
                    : images.length
                      ? "video.add"
                      : "video.drop",
              )}
            </span>
            {!images.length && <small>PNG · JPEG · WebP</small>}
          </button>
        )}
      </div>
      {(error || images.length > limit) && (
        <p className="generation-error" role="alert">
          <UserFacingErrorText error={error || t("generation.imageLimit", { count: limit })} />
        </p>
      )}
    </div>
  );
}
