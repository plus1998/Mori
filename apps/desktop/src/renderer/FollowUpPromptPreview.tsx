import { ImageOff } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { PromptImageAttachment, ThreadPendingFollowUp } from "../shared/ipc";
import { PromptImageContext, PromptImageLightbox } from "./prompt-image-lightbox";
import { formatThreadFollowUpPreview } from "./thread-follow-up-ui";
import { usePromptImageData } from "./use-prompt-image-data";
import { UserPromptBodyContent } from "./UserPromptBodyContent";

function showImagePreview(image: HTMLImageElement | null) {
  image?.showPopover();
}

function FollowUpThumbnail({ image, threadId, index, onOpen }: {
  image: PromptImageAttachment;
  threadId: string;
  index: number;
  onOpen: (index: number) => void;
}) {
  const { t } = useTranslation();
  const { data, loading } = usePromptImageData(image, `thread:${threadId}`);
  const [hovered, setHovered] = useState(false);
  const src = data && `data:${image.mediaType};base64,${data}`;
  return (
    <button
      type="button"
      className="follow-up-thumbnail"
      aria-label={t("activity.userImageOpen", { count: index + 1 })}
      aria-haspopup="dialog"
      disabled={!image.contentRef && !src}
      onClick={() => {
        setHovered(false);
        onOpen(index);
      }}
      onPointerEnter={(event) => setHovered(event.pointerType === "mouse" && event.buttons === 0)}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={() => setHovered(false)}
    >
      {src ? (
        <img
          src={src}
          alt={t("activity.userImageAlt", { count: index + 1 })}
          draggable={false}
          loading="lazy"
        />
      ) : loading ? null : (
        <ImageOff size={13} aria-label={t("app.imagePreviewUnavailable")} />
      )}
      {hovered && src ? (
        <img ref={showImagePreview} popover="manual" className="follow-up-thumbnail-preview" src={src} alt="" />
      ) : null}
    </button>
  );
}

export function FollowUpThumbnailStrip({
  images,
  threadId,
  scopeId,
}: {
  images: readonly PromptImageAttachment[];
  threadId: string;
  scopeId: string;
}) {
  const { t } = useTranslation();
  const [lightboxIndex, setLightboxIndex] = useState(-1);
  const selected = images[lightboxIndex];
  if (!images.length) return null;
  return (
    <>
      <span className="follow-up-thumbnails" role="group" aria-label={t("thread.followUpImages", { count: images.length })}>
        {images.map((image, index) => (
          <FollowUpThumbnail
            key={`${image.contentRef ?? "inline"}:${index}`}
            image={image}
            threadId={threadId}
            index={index}
            onOpen={setLightboxIndex}
          />
        ))}
      </span>
      {selected ? (
        <PromptImageContext.Provider value={`thread:${threadId}`}>
          <PromptImageLightbox
            image={{ ...selected, id: `${scopeId}:${lightboxIndex}` }}
            alt={t("activity.userImageAlt", { count: lightboxIndex + 1 })}
            label={t("activity.userImageOpen", { count: lightboxIndex + 1 })}
            {...(images.length > 1 ? {
              navigation: {
                index: lightboxIndex,
                count: images.length,
                onPrevious: () => setLightboxIndex(lightboxIndex - 1),
                onNext: () => setLightboxIndex(lightboxIndex + 1),
              },
            } : {})}
            onClose={() => setLightboxIndex(-1)}
          />
        </PromptImageContext.Provider>
      ) : null}
    </>
  );
}

export function FollowUpPromptPreview({ followUp, isEditing, editDisabled, onEdit }: {
  followUp: ThreadPendingFollowUp;
  isEditing: boolean;
  editDisabled: boolean;
  onEdit: (followUp: ThreadPendingFollowUp) => void;
}) {
  const { t } = useTranslation();
  // Parse complete reference tokens; the single-line layout handles truncation.
  const text = formatThreadFollowUpPreview(followUp, Infinity);
  const images = followUp.attachments;
  const [lightboxIndex, setLightboxIndex] = useState(-1);
  const selected = images?.[lightboxIndex];
  return (
    <>
      {text ? (
        <button
          type="button"
          className="follow-up-card-text"
          disabled={editDisabled}
          aria-label={isEditing ? t("thread.followUpEditing") : t("thread.editFollowUpAria")}
          title={isEditing ? t("thread.followUpEditing") : t("thread.editFollowUp")}
          onClick={() => onEdit(followUp)}
        >
          <UserPromptBodyContent text={text} interactive={false} />
        </button>
      ) : null}
      {images?.length ? (
        <span className="follow-up-thumbnails" role="group" aria-label={t("thread.followUpImages", { count: images.length })}>
          {images.map((image, index) => (
            <FollowUpThumbnail
              key={`${image.contentRef ?? "inline"}:${index}`}
              image={image}
              threadId={followUp.threadId}
              index={index}
              onOpen={setLightboxIndex}
            />
          ))}
        </span>
      ) : null}
      {selected && images ? (
        <PromptImageContext.Provider value={`thread:${followUp.threadId}`}>
          <PromptImageLightbox
            image={{ ...selected, id: `${followUp.id}:${lightboxIndex}` }}
            alt={t("activity.userImageAlt", { count: lightboxIndex + 1 })}
            label={t("activity.userImageOpen", { count: lightboxIndex + 1 })}
            {...(images.length > 1 ? {
              navigation: {
                index: lightboxIndex,
                count: images.length,
                onPrevious: () => setLightboxIndex(lightboxIndex - 1),
                onNext: () => setLightboxIndex(lightboxIndex + 1),
              },
            } : {})}
            onClose={() => setLightboxIndex(-1)}
          />
        </PromptImageContext.Provider>
      ) : null}
    </>
  );
}
