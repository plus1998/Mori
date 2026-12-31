import { formatUserFacingError } from "./user-facing-error";
import { Maximize2, Minimize2, Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DOCX_PREVIEW_MAX_BYTES, DOCX_PREVIEW_TIMEOUT_MS } from "../shared/docx-preview";
import {
  buildDocxPreviewDocument,
  renderDocxFragment,
  type RenderedDocxFragment,
} from "./workspace-docx-preview";

export default function WorkspaceDocxPreview({
  url,
  size,
  name,
}: {
  url: string;
  size: number;
  name: string;
}) {
  const { t } = useTranslation();
  const [bytes, setBytes] = useState<ArrayBuffer>();
  const [fragment, setFragment] = useState<RenderedDocxFragment>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [zoom, setZoom] = useState(1);
  const [ignoreWidth, setIgnoreWidth] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );

  useEffect(() => {
    const root = document.documentElement;
    const updateTheme = () => setTheme(root.dataset.theme === "dark" ? "dark" : "light");
    updateTheme();
    const observer = new MutationObserver(updateTheme);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    setBytes(undefined);
    setFragment(undefined);
    setError(undefined);
    setLoading(true);
    setZoom(1);
    setIgnoreWidth(false);

    const fail = (message: string) => {
      if (!active || controller.signal.aborted) return;
      clearTimeout(timeout);
      controller.abort();
      setError(message);
      setLoading(false);
    };

    void (async () => {
      try {
        if (size > DOCX_PREVIEW_MAX_BYTES) throw new Error(t("fileBrowser.docxTooLarge"));
        timeout = setTimeout(() => fail(t("fileBrowser.docxTimeout")), DOCX_PREVIEW_TIMEOUT_MS);
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(t("fileBrowser.readFailed"));
        const length = response.headers.get("Content-Length");
        if (length !== null && Number(length) !== size) throw new Error(t("fileBrowser.docxChanged"));
        const loadedBytes = await response.arrayBuffer();
        if (!active || controller.signal.aborted) return;
        if (loadedBytes.byteLength !== size) throw new Error(t("fileBrowser.docxChanged"));
        clearTimeout(timeout);
        setBytes(loadedBytes);
      } catch (caught) {
        if (!active || controller.signal.aborted) return;
        fail(caught instanceof Error ? caught.message : String(caught));
      }
    })();

    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [url, size, t]);

  useEffect(() => {
    if (!bytes) return;
    let active = true;
    setLoading(true);
    setError(undefined);
    const timeout = setTimeout(() => {
      if (!active) return;
      active = false;
      setError(t("fileBrowser.docxTimeout"));
      setLoading(false);
    }, DOCX_PREVIEW_TIMEOUT_MS);

    void renderDocxFragment(bytes, { ignoreWidth })
      .then((rendered) => {
        if (!active) return;
        clearTimeout(timeout);
        setFragment(rendered);
        setLoading(false);
      })
      .catch((caught) => {
        if (!active) return;
        clearTimeout(timeout);
        setError(caught instanceof Error ? caught.message : String(caught));
        setLoading(false);
      });

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [bytes, ignoreWidth, t]);

  const srcDoc = useMemo(
    () => (fragment ? buildDocxPreviewDocument(fragment, { theme, zoom, ignoreWidth }) : undefined),
    [fragment, theme, zoom, ignoreWidth],
  );

  return (
    <div className="workspace-docx-preview" aria-busy={loading}>
      <div className="workspace-file-browser__mode-toggle workspace-docx-preview__toolbar">
        <button
          type="button"
          className="workspace-file-browser__mode-btn"
          disabled={loading || !fragment || zoom <= 0.5}
          onClick={() => setZoom((current) => Math.max(0.5, Math.round((current - 0.25) * 100) / 100))}
          aria-label={t("fileBrowser.zoomOut")}
          title={t("fileBrowser.zoomOut")}
        >
          <Minus size={14} />
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          className="workspace-file-browser__mode-btn"
          disabled={loading || !fragment || zoom >= 2.5}
          onClick={() => setZoom((current) => Math.min(2.5, Math.round((current + 0.25) * 100) / 100))}
          aria-label={t("fileBrowser.zoomIn")}
          title={t("fileBrowser.zoomIn")}
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          className={`workspace-file-browser__mode-btn ${ignoreWidth ? "is-active" : ""}`}
          disabled={loading || !fragment}
          onClick={() => setIgnoreWidth((current) => !current)}
          title={t(ignoreWidth ? "fileBrowser.docxOriginalWidth" : "fileBrowser.docxFitWidth")}
        >
          {ignoreWidth ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          <span>{t(ignoreWidth ? "fileBrowser.docxFitWidth" : "fileBrowser.docxOriginalWidth")}</span>
        </button>
        {fragment && fragment.pageCount > 0 ? (
          <span className="workspace-docx-preview__pages">
            {t("fileBrowser.docxPages", { count: fragment.pageCount })}
          </span>
        ) : null}
      </div>
      <div className="workspace-file-browser__status">{t("fileBrowser.docxNotice")}</div>
      {error ? (
        <p role="alert" className="workspace-file-browser__error">
          {t("fileBrowser.docxFailed", { message: formatUserFacingError(error, { translate: t }) })}
        </p>
      ) : loading || !srcDoc ? (
        <div className="workspace-file-browser__message">{t("fileBrowser.loadingPreview")}</div>
      ) : (
        <iframe
          className="workspace-docx-preview__frame"
          title={name}
          sandbox=""
          srcDoc={srcDoc}
        />
      )}
    </div>
  );
}
