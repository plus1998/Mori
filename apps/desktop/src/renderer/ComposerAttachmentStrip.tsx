import { X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ComposerImageAttachment } from "./composer-attachments";
import { ImageLightbox } from "./image-lightbox";

export function ComposerAttachmentStrip({ attachments, removeDisabled, onRemove }: {
  attachments: readonly ComposerImageAttachment[];
  removeDisabled?: boolean;
  onRemove: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const previewAttachments = attachments.filter(attachment => attachment.previewUrl);
  const lightboxIndex = previewAttachments.findIndex(attachment => attachment.id === lightboxId);
  const lightbox = previewAttachments[lightboxIndex];
  const lightboxNumber = lightbox ? attachments.indexOf(lightbox) + 1 : 0;
  const lightboxAlt = `${t("app.pastedImages")} ${lightboxNumber}`;
  const closeLightbox = () => setLightboxId(null);
  return (
    <>
      {attachments.length > 0 ? (
        <ul className="composer-attachments" aria-label={t("app.pastedImages")}>
          {attachments.map((attachment, index) => {
            const alt = `${t("app.pastedImages")} ${index + 1}`;
            const openLabel = t("app.openPastedImage", { count: index + 1 });
            return (
              <li key={attachment.id} className="composer-attachment">
                <button
                  type="button"
                  className="composer-attachment-preview"
                  disabled={!attachment.previewUrl}
                  onClick={() => {
                    if (!attachment.previewUrl) return;
                    setLightboxId(attachment.id);
                  }}
                  aria-label={attachment.previewUrl ? openLabel : t("app.imagePreviewUnavailable")}
                >
                  {attachment.previewUrl ? (
                    <img src={attachment.previewUrl} alt={alt} draggable={false} />
                  ) : (
                    <span className="composer-attachment-preview-missing">
                      {t("app.imagePreviewUnavailable")}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="composer-attachment-remove"
                  aria-label={t("app.removeImage")}
                  disabled={removeDisabled}
                  onClick={() => onRemove(attachment.id)}
                >
                  <X size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {lightbox?.previewUrl ? (
        <ImageLightbox
          src={lightbox.previewUrl}
          alt={lightboxAlt}
          title={lightboxAlt}
          dialogLabel={t("app.openPastedImage", { count: lightboxNumber })}
          {...(previewAttachments.length > 1
            ? {
                navigation: {
                  index: lightboxIndex,
                  count: previewAttachments.length,
                  onPrevious: () => setLightboxId(
                    previewAttachments[lightboxIndex - 1]?.id ?? lightbox.id,
                  ),
                  onNext: () => setLightboxId(
                    previewAttachments[lightboxIndex + 1]?.id ?? lightbox.id,
                  ),
                },
              }
            : {})}
          onClose={closeLightbox}
        />
      ) : null}
    </>
  );
}
