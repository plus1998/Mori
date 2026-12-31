import { UserFacingErrorText } from "./UserFacingErrorText";
import { ChevronLeft, ChevronRight, Download, FolderOpen } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ImageGenerationArtifact } from "../shared/image-generation";
import { formatIpcInvokeError } from "./AppMessage";
import { SettingsButton } from "./components/SettingsControls";
import { GenerationCopyButton } from "./GenerationCopyButton";
import { ImageGenerationSourceLabel } from "./ImageGenerationSourceLabel";
import { ICON_SIZE, ICON_STROKE } from "./icon-metrics";
import { ImageLightbox } from "./image-lightbox";
import { useImageLibraryRevision } from "./use-image-library-revision";
import "./image-generation-artifact-detail.css";
import {
  createImageObjectUrlFromBase64,
  revokeImageObjectUrl,
  revokeImageObjectUrls,
} from "./image-object-url";

export interface ImageGenerationLightboxEntry {
  artifactId: string;
  imageIndex: number;
}

export function buildImageGenerationLightboxEntries(
  artifact: ImageGenerationArtifact,
  artifacts: readonly ImageGenerationArtifact[],
  crossTaskEnabled: boolean,
): ImageGenerationLightboxEntry[] {
  const scope = crossTaskEnabled ? artifacts : [artifact];
  return scope.flatMap((item) =>
    item.images.map((_, imageIndex) => ({
      artifactId: item.id,
      imageIndex,
    })),
  );
}

export function stepImageGenerationLightboxEntry(
  entries: readonly ImageGenerationLightboxEntry[],
  current: ImageGenerationLightboxEntry,
  delta: -1 | 1,
): ImageGenerationLightboxEntry | undefined {
  const index = entries.findIndex(
    (entry) => entry.artifactId === current.artifactId && entry.imageIndex === current.imageIndex,
  );
  if (index < 0) return undefined;
  return entries[index + delta];
}

const AUTO_FOCUS_GUARD_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"], [role="alertdialog"], [role="menu"]';

const KEYDOWN_GUARD_SELECTOR =
  'pre, input, textarea, select, video, audio, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], [role="menu"]';

interface LoadedArtifactImagesState {
  key: string;
  sources: string[];
  errors: Record<number, string>;
  loadError?: string;
}

export function ImageGenerationArtifactDetail({
  artifact,
  artifacts = [artifact],
  onNavigate,
  surfaceActive = true,
  focusRequestId,
}: {
  artifact: ImageGenerationArtifact;
  artifacts?: readonly ImageGenerationArtifact[];
  onNavigate?: (toArtifactId: string) => void;
  surfaceActive?: boolean;
  focusRequestId?: number;
}) {
  const { t } = useTranslation();
  const detailRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [lightboxTarget, setLightboxTarget] = useState<ImageGenerationLightboxEntry>();
  const imageCount = artifact.images.length;
  const libraryRevision = useImageLibraryRevision();
  const loadKey = `${artifact.id}:${imageCount}:${libraryRevision}`;
  const [loadedState, setLoadedState] = useState<LoadedArtifactImagesState>({
    key: "",
    sources: [],
    errors: {},
  });
  const [revealError, setRevealError] = useState<string>();

  const isCurrentLoaded = loadedState.key === loadKey;
  const images = isCurrentLoaded ? loadedState.sources : [];
  const imageErrors = isCurrentLoaded ? loadedState.errors : {};
  const loadError = isCurrentLoaded ? loadedState.loadError : undefined;
  const imagesLoading = imageCount > 0 && !isCurrentLoaded;

  const activeIndex = artifacts.findIndex((item) => item.id === artifact.id);
  const canNavigate = Boolean(onNavigate) && activeIndex >= 0 && artifacts.length > 1;
  const previousArtifact = canNavigate ? artifacts[activeIndex - 1] : undefined;
  const nextArtifact = canNavigate ? artifacts[activeIndex + 1] : undefined;

  const activePreviewIndex =
    lightboxTarget && lightboxTarget.artifactId === artifact.id && lightboxTarget.imageIndex < imageCount
      ? lightboxTarget.imageIndex
      : undefined;

  const crossTaskLightboxEnabled = Boolean(onNavigate) && activeIndex >= 0;
  const lightboxEntries = useMemo(
    () => buildImageGenerationLightboxEntries(artifact, artifacts, crossTaskLightboxEnabled),
    [artifact, artifacts, crossTaskLightboxEnabled],
  );
  const activeLightboxEntry =
    activePreviewIndex !== undefined
      ? { artifactId: artifact.id, imageIndex: activePreviewIndex }
      : undefined;
  const lightboxIndex = activeLightboxEntry
    ? lightboxEntries.findIndex(
        (entry) =>
          entry.artifactId === activeLightboxEntry.artifactId &&
          entry.imageIndex === activeLightboxEntry.imageIndex,
      )
    : -1;

  const selectLightboxEntry = useCallback(
    (entry: ImageGenerationLightboxEntry | undefined) => {
      if (!entry) return;
      setLightboxTarget(entry);
      if (entry.artifactId !== artifact.id) {
        onNavigate?.(entry.artifactId);
      }
    },
    [artifact.id, onNavigate],
  );

  const lightboxNavigation =
    activeLightboxEntry && lightboxIndex >= 0 && lightboxEntries.length > 1
      ? {
          index: lightboxIndex,
          count: lightboxEntries.length,
          onPrevious: () =>
            selectLightboxEntry(stepImageGenerationLightboxEntry(lightboxEntries, activeLightboxEntry, -1)),
          onNext: () =>
            selectLightboxEntry(stepImageGenerationLightboxEntry(lightboxEntries, activeLightboxEntry, 1)),
        }
      : undefined;

  const closeLightbox = useCallback(() => setLightboxTarget(undefined), []);

  const previousLibraryRevisionRef = useRef(libraryRevision);
  useEffect(() => {
    if (previousLibraryRevisionRef.current !== libraryRevision) {
      previousLibraryRevisionRef.current = libraryRevision;
      setLightboxTarget(undefined);
    }
  }, [libraryRevision]);

  useEffect(() => {
    setRevealError(undefined);
    setLightboxTarget((current) =>
      current && current.artifactId === artifact.id && current.imageIndex < imageCount ? current : undefined,
    );
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [artifact.id, imageCount]);

  const focusKey = `${artifact.id}:${focusRequestId ?? 0}`;
  const lastFocusedKeyRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!canNavigate || !surfaceActive || activePreviewIndex !== undefined) {
      lastFocusedKeyRef.current = undefined;
      return;
    }
    if (lastFocusedKeyRef.current === focusKey) return;
    lastFocusedKeyRef.current = focusKey;
    const detail = detailRef.current;
    if (!detail) return;
    const active = document.activeElement;
    if (active && detail.contains(active)) return;
    if (active instanceof Element && active.closest(AUTO_FOCUS_GUARD_SELECTOR)) return;
    detail.focus({ preventScroll: true });
  }, [canNavigate, surfaceActive, activePreviewIndex, focusKey]);

  useEffect(() => {
    let cancelled = false;
    const objectUrls: string[] = [];
    if (!imageCount) {
      setLoadedState({ key: loadKey, sources: [], errors: {} });
      return;
    }
    const eco = window.eco;
    if (!eco?.readImageGenerationArtifact) {
      setLoadedState({
        key: loadKey,
        sources: [],
        errors: {},
        loadError: t("settings.imageGeneration.desktopOnly"),
      });
      return;
    }
    void Promise.allSettled(
      Array.from({ length: imageCount }, (_, imageIndex) =>
        eco.readImageGenerationArtifact({ artifactId: artifact.id, imageIndex }),
      ),
    )
      .then((results) => {
        const sources: string[] = [];
        const errors: Record<number, string> = {};
        results.forEach((result, index) => {
          if (result.status === "rejected") {
            sources.push("");
            errors[index] = formatIpcInvokeError(result.reason);
            return;
          }
          const url = createImageObjectUrlFromBase64(result.value.mimeType, result.value.dataBase64);
          if (cancelled) revokeImageObjectUrl(url);
          else objectUrls.push(url);
          sources.push(url);
        });
        if (!cancelled) {
          setLoadedState({ key: loadKey, sources, errors });
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadedState({
            key: loadKey,
            sources: [],
            errors: {},
            loadError: error instanceof Error ? error.message : String(error),
          });
        }
      });
    return () => {
      cancelled = true;
      revokeImageObjectUrls(objectUrls);
    };
  }, [artifact.id, imageCount, loadKey, t]);

  async function handleRevealImage(imageIndex: number) {
    if (!window.eco?.revealImageGenerationArtifact) {
      setRevealError(t("task.image.openLocationUnavailable"));
      return;
    }
    setRevealError(undefined);
    try {
      await window.eco.revealImageGenerationArtifact({ artifactId: artifact.id, imageIndex });
    } catch (error) {
      setRevealError(error instanceof Error ? error.message : String(error));
    }
  }

  const navigateTo = useCallback(
    (target: ImageGenerationArtifact | undefined, keepContainerFocus = false) => {
      if (!target || !onNavigate) return;
      if (keepContainerFocus) {
        detailRef.current?.focus({ preventScroll: true });
      }
      onNavigate(target.id);
    },
    [onNavigate],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (
        !canNavigate ||
        activePreviewIndex !== undefined ||
        event.defaultPrevented ||
        event.nativeEvent.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      if (event.target instanceof Element && event.target.closest(KEYDOWN_GUARD_SELECTOR)) {
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const target = event.key === "ArrowLeft" ? previousArtifact : nextArtifact;
      const inBody =
        event.target instanceof Element && Boolean(event.target.closest(".image-artifact-detail-body"));
      navigateTo(target, inBody);
    },
    [canNavigate, activePreviewIndex, previousArtifact, nextArtifact, navigateTo],
  );

  const previewSrc = activePreviewIndex !== undefined ? images[activePreviewIndex] : undefined;
  const previewError =
    activePreviewIndex !== undefined ? (imageErrors[activePreviewIndex] ?? loadError) : undefined;
  const lightboxTitle = artifact.prompt.trim() || t("task.image.generated");

  const detailContent = (
    <>
      <header>
        <span className={`image-artifact-status is-${artifact.status}`} role="status">
          {t(`task.image.status.${artifact.status}`)}
        </span>
        <span className="image-artifact-provider">
          <ImageGenerationSourceLabel
            provider={artifact.provider}
            profileName={artifact.profileName}
            accounts={artifact.accounts}
          />
          {artifact.model ? ` · ${artifact.model}` : null}
        </span>
      </header>
      <section>
        <div className="generation-metadata-heading">
          <h3>{t("task.image.prompt")}</h3>
          <GenerationCopyButton value={artifact.prompt} label={t("imageLibrary.copyPrompt")} />
        </div>
        <p className="image-artifact-prompt">{artifact.prompt}</p>
      </section>
      <section>
        <div className="generation-metadata-heading">
          <h3>{t("task.image.parameters")}</h3>
          <GenerationCopyButton
            value={JSON.stringify(artifact.parameters, null, 2)}
            label={t("imageLibrary.copyParameters")}
          />
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the JSON scroller must support keyboard scrolling. */}
        <pre tabIndex={0} role="region" aria-label={t("task.image.parameters")}>
          {JSON.stringify(artifact.parameters, null, 2)}
        </pre>
      </section>
      {artifact.errorMessage ? (
        <section className="image-artifact-error">
          <h3>{t("task.image.error")}</h3>
          <p><UserFacingErrorText error={artifact.errorMessage} /></p>
        </section>
      ) : null}
      {loadError ? (
        <p className="image-artifact-error" role="alert">
          <UserFacingErrorText error={loadError} />
        </p>
      ) : null}
      {revealError ? (
        <p className="image-artifact-error" role="alert">
          <UserFacingErrorText error={revealError} />
        </p>
      ) : null}
      {images.length > 0 ? (
        <div className="image-artifact-gallery">
          {images.map((source, index) => {
            const image = artifact.images[index];
            return (
              <figure key={artifact.images[index]?.relativePath ?? index}>
                {source ? (
                  <button
                    type="button"
                    className="image-artifact-preview-button"
                    onClick={() => setLightboxTarget({ artifactId: artifact.id, imageIndex: index })}
                    aria-label={`${t("task.image.generated")} ${index + 1}`}
                  >
                    <img src={source} alt={`${t("task.image.generated")} ${index + 1}`} />
                  </button>
                ) : (
                  <p className="image-artifact-error" role="status">
                    <UserFacingErrorText error={imageErrors[index]} />
                  </p>
                )}
                <figcaption className="image-artifact-caption">
                  <span className="image-artifact-filename" title={artifact.images[index]?.absolutePath}>
                    {artifact.images[index]?.libraryImageId
                      ? artifact.images[index]?.absolutePath.split(/[\\/]/).pop()
                      : artifact.images[index]?.relativePath}
                  </span>
                  <div className="image-artifact-caption-actions">
                    <GenerationCopyButton kind="image" value={source} />
                    {artifact.images[index]?.libraryImageId && source ? (
                      <SettingsButton
                        type="button"
                        onClick={() => {
                          const id = artifact.images[index]?.libraryImageId;
                          if (!id || !window.eco) return;
                          void window.eco
                            .exportImageLibraryImages([id])
                            .then((result) => {
                              if (result.errors.length)
                                setRevealError(result.errors.map((error) => error.message).join("\n"));
                            })
                            .catch((error) => setRevealError(String(error)));
                        }}
                      >
                        <Download size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
                        <span>{t("imageLibrary.export")}</span>
                      </SettingsButton>
                    ) : null}
                    <SettingsButton
                      type="button"
                      disabled={!source}
                      onClick={() => void handleRevealImage(index)}
                      title={t("task.image.openLocation")}
                      aria-label={t("task.image.openLocation")}
                    >
                      <FolderOpen size={ICON_SIZE.sm} strokeWidth={ICON_STROKE} aria-hidden />
                      <span>{t("task.image.openLocation")}</span>
                    </SettingsButton>
                  </div>
                </figcaption>
                {image?.account ? (
                  <p className="image-artifact-image-source">
                    <ImageGenerationSourceLabel provider={artifact.provider} accounts={[image.account]} />
                  </p>
                ) : null}
              </figure>
            );
          })}
        </div>
      ) : null}
    </>
  );

  return (
    <section
      ref={detailRef}
      className={
        canNavigate
          ? "image-artifact-detail image-artifact-detail--generation has-nav"
          : "image-artifact-detail image-artifact-detail--generation"
      }
      tabIndex={canNavigate ? -1 : undefined}
      onKeyDown={canNavigate ? handleKeyDown : undefined}
    >
      {canNavigate ? (
        <div ref={bodyRef} className="image-artifact-detail-body">
          {detailContent}
        </div>
      ) : (
        detailContent
      )}
      {canNavigate ? (
        <div className="image-artifact-nav-bar">
          <nav className="image-artifact-nav" aria-label={t("task.image.keyboardHint")}>
            <button
              type="button"
              onClick={() => navigateTo(previousArtifact, activeIndex === 1)}
              disabled={!previousArtifact}
              aria-label={t("task.image.previous")}
              title={`${t("task.image.previous")} (←)`}
              aria-keyshortcuts="ArrowLeft"
            >
              <ChevronLeft size={15} aria-hidden />
            </button>
            <span
              className="image-artifact-nav-position"
              role="status"
              aria-label={t("task.image.position", {
                current: activeIndex + 1,
                total: artifacts.length,
              })}
            >
              {activeIndex + 1}
              <span aria-hidden> / </span>
              {artifacts.length}
            </span>
            <button
              type="button"
              onClick={() => navigateTo(nextArtifact, activeIndex === artifacts.length - 2)}
              disabled={!nextArtifact}
              aria-label={t("task.image.next")}
              title={`${t("task.image.next")} (→)`}
              aria-keyshortcuts="ArrowRight"
            >
              <ChevronRight size={15} aria-hidden />
            </button>
            <span className="image-artifact-nav-hint">{t("task.image.keyboardHint")}</span>
          </nav>
        </div>
      ) : null}
      {activePreviewIndex !== undefined ? (
        <ImageLightbox
          src={previewSrc ?? ""}
          loading={imagesLoading && !previewSrc && !previewError}
          error={previewError}
          alt={`${t("task.image.generated")} ${activePreviewIndex + 1}`}
          title={lightboxTitle}
          dialogLabel={t("task.image.generated")}
          onClose={closeLightbox}
          {...(previewSrc ? { onOpenFolder: () => void handleRevealImage(activePreviewIndex) } : {})}
          {...(lightboxNavigation ? { navigation: lightboxNavigation } : {})}
        />
      ) : null}
    </section>
  );
}
