import { formatUserFacingError } from "./user-facing-error";
import { UserFacingErrorText } from "./UserFacingErrorText";
import { shortcutMatches } from "./keyboard-shortcuts";
import type { Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { AudioLines, Check, Eye, Pencil, TriangleAlert } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  WORKSPACE_FILE_REVISION_CONFLICT,
  type WorkspaceFileReadResult,
  type WorkspaceFileWriteRequest,
  type WorkspaceFileWriteResult,
} from "../shared/ipc";
import { ImageLightbox } from "./image-lightbox";
import { MarkdownContent } from "./MarkdownContent";
import { useImageCopyMenu } from "./use-image-copy-menu";
import { WorkspaceTablePreview } from "./WorkspaceTablePreview";
import { htmlPreviewDocument } from "./workspace-document-preview";
import { clampTargetColumn, clampTargetLine, languageForFile } from "./workspace-file-browser-logic";

export type WorkspaceFile = WorkspaceFileReadResult;
const LazyPdfPreview = lazy(() => import("./WorkspacePdfPreview"));
const LazySpreadsheetPreview = lazy(() => import("./WorkspaceSpreadsheetPreview"));
const LazyDocxPreview = lazy(() => import("./WorkspaceDocxPreview"));

export interface WorkspaceFilePreviewTarget {
  line?: number;
  endLine?: number;
  column?: number;
  requestId: number;
}

interface WorkspaceWriteApi {
  writeWorkspaceFile(input: WorkspaceFileWriteRequest): Promise<WorkspaceFileWriteResult>;
}

/**
 * CodeMirror 浅色主题本身几乎不带 token 配色，深色依赖 oneDark；
 * 两边都挂独立 HighlightStyle，避免只剩默认 fallback 导致「看起来没高亮」。
 */
const LazyCodeMirror = lazy(async () => {
  const [
    { default: CodeMirror },
    { languages },
    { Decoration, EditorView, highlightActiveLine },
    { HighlightStyle, LanguageDescription, syntaxHighlighting },
    { tags },
  ] = await Promise.all([
    import("@uiw/react-codemirror"),
    import("@codemirror/language-data"),
    import("@codemirror/view"),
    import("@codemirror/language"),
    import("@lezer/highlight"),
  ]);

  const softLightHighlighting = syntaxHighlighting(
    HighlightStyle.define([
      { tag: tags.comment, color: "#8a9a8f", fontStyle: "italic" },
      { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], color: "#8b5fbf" },
      { tag: [tags.variableName, tags.definition(tags.variableName)], color: "#b16b45" },
      { tag: [tags.string, tags.special(tags.string)], color: "#5d9165" },
      { tag: [tags.number, tags.bool, tags.atom, tags.null], color: "#4387c5" },
      { tag: [tags.typeName, tags.className, tags.namespace], color: "#7167a8" },
      { tag: [tags.function(tags.variableName)], color: "#587aa3" },
      { tag: [tags.propertyName, tags.labelName], color: "#a06f4d" },
      { tag: [tags.operator, tags.punctuation], color: "#4e83b5" },
      { tag: [tags.meta, tags.annotation], color: "#8870a7" },
      { tag: tags.invalid, color: "#b65f68" },
    ]),
  );

  /** oneDark 已带语法色；再补一层同色系，防止 reconfigure / fallback 竞态后 token 无色。 */
  const softDarkHighlighting = syntaxHighlighting(
    HighlightStyle.define([
      { tag: tags.comment, color: "#7d8799", fontStyle: "italic" },
      { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], color: "#c678dd" },
      { tag: [tags.variableName, tags.definition(tags.variableName)], color: "#e06c75" },
      { tag: [tags.string, tags.special(tags.string)], color: "#98c379" },
      { tag: [tags.number, tags.bool, tags.atom, tags.null], color: "#d19a66" },
      { tag: [tags.typeName, tags.className, tags.namespace], color: "#e5c07b" },
      { tag: [tags.function(tags.variableName)], color: "#61afef" },
      { tag: [tags.propertyName, tags.labelName], color: "#e06c75" },
      { tag: [tags.operator, tags.punctuation], color: "#56b6c2" },
      { tag: [tags.meta, tags.annotation], color: "#7d8799" },
      { tag: tags.invalid, color: "#ffffff" },
    ]),
  );

  function resolveLanguageDescription(filePath: string) {
    const byFilename = LanguageDescription.matchFilename(languages, filePath);
    if (byFilename) return byFilename;
    const mapped = languageForFile(filePath);
    if (!mapped) return undefined;
    // matchLanguageName 会匹配 name + alias（例如 cpp → C++）
    return LanguageDescription.matchLanguageName(languages, mapped, true) ?? undefined;
  }

  return {
    default: function WorkspaceCodeEditor({
      content,
      path,
      targetLine,
      targetEndLine,
      targetColumn,
      className,
      readOnly = true,
      onChange,
      onSave,
    }: {
      content: string;
      path: string;
      targetLine?: number;
      targetEndLine?: number;
      targetColumn?: number;
      className?: string;
      readOnly?: boolean;
      onChange?: (value: string) => void;
      onSave?: () => void;
    }) {
      const [extension, setExtension] = useState<Extension | null>(null);
      const [ready, setReady] = useState(false);
      const editorRef = useRef<EditorView | null>(null);
      const onSaveRef = useRef(onSave);
      onSaveRef.current = onSave;
      const [theme, setTheme] = useState<"dark" | "light">(() =>
        document.documentElement.dataset.theme === "dark" ? "dark" : "light",
      );
      const scrollToTarget = useCallback(
        (view: EditorView, lineNumber: number | undefined) => {
          if (lineNumber === undefined || lineNumber > view.state.doc.lines) return;
          const line = view.state.doc.line(lineNumber);
          const column = clampTargetColumn(targetColumn, line.length) ?? 1;
          const anchor = line.from + column - 1;
          view.dispatch({
            selection: { anchor },
            effects: EditorView.scrollIntoView(anchor, { y: "center" }),
          });
        },
        [targetColumn],
      );
      useEffect(() => {
        let active = true;
        setExtension(null);
        setReady(false);
        const description = resolveLanguageDescription(path);
        if (!description) {
          // 无匹配语言也要标记 ready，避免编辑器一直不挂载
          setReady(true);
          return () => {
            active = false;
          };
        }
        void description
          .load()
          .then((loaded) => {
            if (active) {
              setExtension(loaded);
              setReady(true);
            }
          })
          .catch((error: unknown) => {
            // 缺口：load 失败时编辑器仍可读，但不能 silently 变成「无语法色」而不留痕迹
            console.warn("[WorkspaceFilePreview] language load failed", path, error);
            if (active) setReady(true);
          });
        return () => {
          active = false;
        };
      }, [path]);
      useEffect(() => {
        const root = document.documentElement;
        const updateTheme = () => setTheme(root.dataset.theme === "dark" ? "dark" : "light");
        updateTheme();
        const observer = new MutationObserver(updateTheme);
        observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
        return () => observer.disconnect();
      }, []);
      useEffect(() => {
        if (editorRef.current) scrollToTarget(editorRef.current, targetLine);
      }, [content, path, scrollToTarget, targetColumn, targetLine]);
      const saveKeymap = useMemo(() => EditorView.domEventHandlers({
        keydown: (event) => {
          if (!shortcutMatches(event, "file-save")) return false;
          event.preventDefault();
          onSaveRef.current?.();
          return true;
        },
      }), []);
      // useMemo：避免每次 render 新建 extensions 触发 reconfigure，冲掉刚挂上的 language support
      const editableExtensions = useMemo(
        () => [
          EditorView.lineWrapping,
          highlightActiveLine(),
          // Decorate only visible lines. Selecting an entire range would make typing overwrite it.
          ...(targetLine ? [EditorView.decorations.of((view) => {
            const { doc } = view.state;
            const first = Math.max(targetLine, doc.lineAt(view.viewport.from).number);
            const last = Math.min(targetEndLine ?? targetLine, doc.lineAt(view.viewport.to).number);
            const mark = Decoration.line({ class: "workspace-file-reference-line" });
            const ranges = [];
            for (let n = first; n <= last; n++) ranges.push(mark.range(doc.line(n).from));
            return Decoration.set(ranges);
          })] : []),
          theme === "light" ? softLightHighlighting : softDarkHighlighting,
          ...(readOnly ? [] : [saveKeymap]),
          ...(extension ? [extension] : []),
        ],
        [extension, readOnly, saveKeymap, targetLine, targetEndLine, theme],
      );
      // 语言就绪后再挂载编辑器，避免「先空挂再 reconfigure」导致高亮不刷新
      if (!ready) {
        return <div className={className ?? "workspace-file-browser__editor"} />;
      }
      return (
        <CodeMirror
          className={className ?? "workspace-file-browser__editor"}
          value={content}
          theme={theme}
          readOnly={readOnly}
          basicSetup={{
            foldGutter: false,
            foldKeymap: false,
          }}
          extensions={editableExtensions}
          {...(onChange ? { onChange } : {})}
          onCreateEditor={(view) => {
            editorRef.current = view;
            scrollToTarget(view, targetLine);
          }}
        />
      );
    },
  };
});

function dataUrl(file: WorkspaceFile): string | undefined {
  return (
    file.url ?? (file.base64 && file.mimeType ? `data:${file.mimeType};base64,${file.base64}` : undefined)
  );
}

/** 复制结果的小浮标：图片预览右上角，几秒后自动消失。 */
function MediaCopyStatus({ state }: { state: "copied" | "failed" }) {
  const { t } = useTranslation();
  return (
    <span
      className={`workspace-file-browser__copy-status workspace-file-browser__copy-status--${state}`}
      role="status"
    >
      {state === "copied" ? <Check size={13} aria-hidden /> : <TriangleAlert size={13} aria-hidden />}
      <span>{state === "copied" ? t("lightbox.copyImageDone") : t("lightbox.copyImageFailed")}</span>
    </span>
  );
}

/**
 * 图片 / 音频 / 视频预览。图片支持右键复制到剪贴板，与图片浏览器（ImageLightbox）共用同一套
 * 右键菜单与复制管线：PNG 原样写入，其他格式重编码为 PNG。
 */
function WorkspaceMediaPreview({ file }: { file: WorkspaceFile }) {
  const { t } = useTranslation();
  const src = dataUrl(file);
  const copyMenu = useImageCopyMenu(src);
  const [zoomed, setZoomed] = useState(false);
  const [failedSource, setFailedSource] = useState<string>();
  if (!src) {
    return <div className="workspace-file-browser__message">{t("fileBrowser.mediaMissing")}</div>;
  }
  const isImage = file.kind === "image";
  const mediaKey = `${src}:${file.revision ?? ""}`;
  return (
    <div
      className={`workspace-file-browser__media-wrap${file.kind === "audio" ? " workspace-file-browser__media-wrap--audio" : ""}`}
      {...(isImage ? { onContextMenu: copyMenu.openMenu } : {})}
    >
      {isImage ? (
        <button
          type="button"
          className="workspace-file-browser__zoom"
          aria-label={t("imageGallery.preview")}
          title={t("fileBrowser.zoomIn")}
          onClick={() => setZoomed(true)}
        >
          <img
            key={mediaKey}
            className="workspace-file-browser__media"
            src={src}
            alt={file.name}
            onError={() => setFailedSource(src)}
          />
        </button>
      ) : null}
      {isImage && zoomed ? (
        <ImageLightbox
          src={src}
          title={file.name}
          alt={file.name}
          dialogLabel={t("imageGallery.preview")}
          onClose={() => setZoomed(false)}
        />
      ) : null}
      {file.kind === "audio" ? (
        <>
          <AudioLines size={42} className="workspace-file-browser__audio-icon" aria-hidden />
          <audio
            key={mediaKey}
            className="workspace-file-browser__audio"
            src={src}
            controls
            preload="metadata"
            aria-label={file.name}
            onError={() => setFailedSource(src)}
          />
        </>
      ) : null}
      {file.kind === "video" ? (
        <video
          key={mediaKey}
          className="workspace-file-browser__media"
          src={src}
          controls
          preload="metadata"
          aria-label={file.name}
          onError={() => setFailedSource(src)}
        />
      ) : null}
      {failedSource === src ? (
        <p role="alert" className="workspace-file-browser__error">
          {t("fileBrowser.mediaPlaybackError")}
        </p>
      ) : null}
      {copyMenu.copyState ? <MediaCopyStatus state={copyMenu.copyState} /> : null}
      {copyMenu.menu}
    </div>
  );
}

/** SVG 预览（文本源码渲染出来的图）同样可以右键复制，写入时重编码为 PNG。 */
function WorkspaceSvgPreview({ name, draft }: { name: string; draft: string }) {
  const svgDataUrl = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(draft)))}`;
  const copyMenu = useImageCopyMenu(svgDataUrl);
  return (
    <div className="workspace-file-browser__svg-preview" onContextMenu={copyMenu.openMenu}>
      <img src={svgDataUrl} alt={name} className="workspace-file-browser__svg-image" />
      {copyMenu.copyState ? <MediaCopyStatus state={copyMenu.copyState} /> : null}
      {copyMenu.menu}
    </div>
  );
}

export function WorkspaceFilePreview({
  file,
  target,
  workspacePath,
  onDirtyChange,
  onReload,
}: {
  file: WorkspaceFile;
  target?: WorkspaceFilePreviewTarget;
  workspacePath?: string;
  onDirtyChange?: (dirty: boolean) => void;
  onReload?: () => void;
}) {
  const { t } = useTranslation();
  const editable = file.kind === "text" && !file.truncated && !file.readOnly && Boolean(workspacePath);
  const [viewMode, setViewMode] = useState<"edit" | "preview">("preview");
  const baselineRef = useRef(file.content ?? "");
  const revisionRef = useRef(file.revision);
  const [draft, setDraft] = useState(file.content ?? "");
  const [dirty, setDirty] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "error" | "conflict">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const draftRef = useRef(draft);
  const savingRef = useRef(false);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;

  const [nextOffset, setNextOffset] = useState(file.nextOffset);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<string>();
  const pageGeneration = useRef(0);

  // 判断是否是 Markdown 或 SVG 文件
  const isMarkdown = useMemo(() => {
    const ext = file.path.toLowerCase().split(".").pop();
    return ext === "md" || ext === "markdown";
  }, [file.path]);

  const isSvg = useMemo(() => {
    const ext = file.path.toLowerCase().split(".").pop();
    return ext === "svg";
  }, [file.path]);

  const isHtml = useMemo(() => {
    const ext = file.path.toLowerCase().split(".").pop();
    return ext === "html" || ext === "htm";
  }, [file.path]);

  const extension = file.path.toLowerCase().split(".").pop();
  const isTable = extension === "csv" || extension === "tsv";
  const hasPreview = isMarkdown || isSvg || isHtml || isTable;
  useEffect(() => {
    setViewMode(hasPreview ? "preview" : "edit");
  }, [hasPreview, file.path]);
  const showModeToggle = hasPreview;

  useEffect(() => {
    pageGeneration.current += 1;
    setNextOffset(file.nextOffset);
    setLoadingMore(false);
    setPageError(undefined);
    const next = file.content ?? "";
    baselineRef.current = next;
    revisionRef.current = file.revision;
    draftRef.current = next;
    savingRef.current = false;
    setDraft(next);
    setDirty(false);
    setSaveStatus("idle");
    setSaveError(null);
    onDirtyChangeRef.current?.(false);
    return () => {
      pageGeneration.current += 1;
    };
  }, [file.content, file.path, file.revision, file.nextOffset, target?.requestId, workspacePath]);

  const updateDirty = useCallback((nextDraft: string) => {
    const nextDirty = nextDraft !== baselineRef.current;
    setDirty(nextDirty);
    onDirtyChangeRef.current?.(nextDirty);
  }, []);

  const handleChange = useCallback(
    (value: string) => {
      draftRef.current = value;
      setDraft(value);
      updateDirty(value);
      if (saveStatus === "error") {
        setSaveStatus("idle");
        setSaveError(null);
      }
    },
    [saveStatus, updateDirty],
  );

  const handleSave = useCallback(async () => {
    if (!editable || !workspacePath || savingRef.current) return;
    if (draftRef.current === baselineRef.current) return;
    const revision = revisionRef.current;
    if (!revision) {
      setSaveStatus("conflict");
      return;
    }
    const api = window.eco as unknown as WorkspaceWriteApi | undefined;
    if (!api?.writeWorkspaceFile) {
      setSaveStatus("error");
      setSaveError(t("fileBrowser.apiUnavailable"));
      return;
    }
    savingRef.current = true;
    setSaveStatus("saving");
    setSaveError(null);
    const contentToSave = draftRef.current;
    const generation = pageGeneration.current;
    try {
      const result = await api.writeWorkspaceFile({
        workspacePath,
        filePath: file.path,
        content: contentToSave,
        revision,
      });
      if (generation !== pageGeneration.current) return;
      baselineRef.current = contentToSave;
      revisionRef.current = result.revision;
      // Edits typed while saving remain unsaved against the new baseline.
      updateDirty(draftRef.current);
      setSaveStatus("idle");
    } catch (error) {
      if (generation !== pageGeneration.current) return;
      const message = error instanceof Error ? error.message : t("fileBrowser.unknownError");
      setSaveStatus(message.includes(WORKSPACE_FILE_REVISION_CONFLICT) ? "conflict" : "error");
      setSaveError(message);
    } finally {
      if (generation === pageGeneration.current) savingRef.current = false;
    }
  }, [editable, file.path, t, updateDirty, workspacePath]);

  async function loadMore() {
    if (nextOffset === undefined || !workspacePath || loadingMore) return;
    const generation = pageGeneration.current;
    setLoadingMore(true);
    setPageError(undefined);
    try {
      if (!window.eco?.readWorkspaceFile) throw new Error(t("fileBrowser.apiUnavailable"));
      const chunk = await window.eco.readWorkspaceFile({
        workspacePath,
        filePath: file.path,
        offset: nextOffset,
        ...(file.revision ? { revision: file.revision } : {}),
      });
      if (generation !== pageGeneration.current) return;
      if (chunk.kind !== "text" || chunk.content === undefined) throw new Error(t("fileBrowser.readFailed"));
      setDraft((current) => current + chunk.content);
      setNextOffset(chunk.nextOffset);
    } catch (caught) {
      if (generation === pageGeneration.current)
        setPageError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (generation === pageGeneration.current) setLoadingMore(false);
    }
  }

  if (file.kind === "docx") {
    return file.url ? (
      <Suspense
        fallback={<div className="workspace-file-browser__message">{t("fileBrowser.loadingPreview")}</div>}
      >
        <LazyDocxPreview
          key={`${file.url}:${file.revision ?? ""}:${target?.requestId ?? 0}`}
          url={file.url}
          size={file.size}
          name={file.name}
        />
      </Suspense>
    ) : (
      <div className="workspace-file-browser__message">{t("fileBrowser.readFailed")}</div>
    );
  }
  if (file.kind === "spreadsheet") {
    return file.url ? (
      <Suspense
        fallback={<div className="workspace-file-browser__message">{t("fileBrowser.loadingPreview")}</div>}
      >
        <LazySpreadsheetPreview
          key={`${file.url}:${file.revision ?? ""}:${target?.requestId ?? 0}`}
          url={file.url}
          size={file.size}
        />
      </Suspense>
    ) : (
      <div className="workspace-file-browser__message">{t("fileBrowser.readFailed")}</div>
    );
  }
  if (file.kind === "pdf") {
    return file.url ? (
      <Suspense
        fallback={<div className="workspace-file-browser__message">{t("fileBrowser.loadingPreview")}</div>}
      >
        <LazyPdfPreview key={file.url} url={file.url} size={file.size} name={file.name} />
      </Suspense>
    ) : (
      <div className="workspace-file-browser__message">{t("fileBrowser.mediaMissing")}</div>
    );
  }
  if (file.kind === "image" || file.kind === "audio" || file.kind === "video") {
    return <WorkspaceMediaPreview file={file} />;
  }
  if (file.kind === "unsupported") {
    return (
      <div className="workspace-file-browser__message">{file.reason || t("fileBrowser.unsupported")}</div>
    );
  }
  const lines = draft.split(/\r?\n/).length;
  const targetLine = clampTargetLine(target?.line, lines);
  const selectedLineLength =
    targetLine === undefined ? undefined : draft.split(/\r?\n/)[targetLine - 1]?.length;
  const targetColumn =
    selectedLineLength === undefined ? undefined : clampTargetColumn(target?.column, selectedLineLength);
  const statusMessage =
    saveStatus === "saving"
      ? t("fileBrowser.saving")
      : saveStatus === "conflict"
        ? t("fileBrowser.saveConflict")
        : saveStatus === "error"
          ? `${t("fileBrowser.saveFailed")}: ${saveError ? formatUserFacingError(saveError, { translate: t }) : t("fileBrowser.unknownError")}`
          : dirty
            ? t("fileBrowser.unsaved")
            : null;

  // 渲染预览内容
  const renderPreviewContent = () => {
    if (isMarkdown) {
      return (
        <div className="workspace-file-browser__markdown-preview">
          <MarkdownContent
            text={draft}
            {...(workspacePath ? { localImageContext: { workspacePath, filePath: file.path } } : {})}
          />
        </div>
      );
    }
    if (isHtml)
      return (
        <div className="workspace-html-preview">
          <div className="workspace-file-browser__status">{t("fileBrowser.htmlStaticPreview")}</div>
          <iframe title={file.name} sandbox="" srcDoc={htmlPreviewDocument(draft, file.url)} />
        </div>
      );
    if (isTable)
      return <WorkspaceTablePreview content={draft} delimiter={extension === "tsv" ? "\t" : ","} />;
    if (isSvg) {
      return <WorkspaceSvgPreview name={file.name} draft={draft} />;
    }
    return null;
  };

  return (
    <div className="workspace-file-browser__preview-body">
      {showModeToggle && (
        <div className="workspace-file-browser__mode-toggle">
          {showModeToggle && (
            <>
              <button
                type="button"
                className={`workspace-file-browser__mode-btn ${viewMode === "preview" ? "is-active" : ""}`}
                onClick={() => setViewMode("preview")}
                title={t("fileBrowser.previewMode")}
              >
                <Eye size={14} />
                <span>{t("fileBrowser.preview")}</span>
              </button>
              <button
                type="button"
                className={`workspace-file-browser__mode-btn ${viewMode === "edit" ? "is-active" : ""}`}
                onClick={() => setViewMode("edit")}
                title={t(editable ? "fileBrowser.editMode" : "fileBrowser.source")}
              >
                <Pencil size={14} />
                <span>{t(editable ? "fileBrowser.edit" : "fileBrowser.source")}</span>
              </button>
            </>
          )}
        </div>
      )}
      {viewMode === "preview" && hasPreview ? (
        renderPreviewContent()
      ) : (
        <Suspense
          fallback={<div className="workspace-file-browser__message">{t("fileBrowser.loadingEditor")}</div>}
        >
          <LazyCodeMirror
            key={`${file.path}:${target?.requestId ?? 0}`}
            content={draft}
            path={file.path}
            readOnly={!editable}
            {...(editable && handleChange ? { onChange: handleChange } : {})}
            {...(editable ? { onSave: () => void handleSave() } : {})}
            {...(target?.endLine === undefined ? {} : { targetEndLine: target.endLine })}
            {...(targetLine === undefined ? {} : { targetLine })}
            {...(targetColumn === undefined ? {} : { targetColumn })}
          />
        </Suspense>
      )}
      {nextOffset !== undefined ? (
        <div className="workspace-file-browser__status workspace-file-browser__load-more">
          <span>
            {t("fileBrowser.partialContent", {
              loaded: Math.round(nextOffset / 1024),
              total: Math.ceil(file.size / 1024),
            })}
          </span>
          <button
            type="button"
            className="workspace-file-browser__mode-btn"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {t(loadingMore ? "fileBrowser.loadingPreview" : "fileBrowser.loadMore")}
          </button>
        </div>
      ) : null}
      {pageError ? (
        <p role="alert" className="workspace-file-browser__error">
          <UserFacingErrorText error={pageError} />
        </p>
      ) : null}
      {file.readOnly ? (
        <div className="workspace-file-browser__status">{t("fileBrowser.readOnly")}</div>
      ) : null}
      {statusMessage ? (
        <div
          className={[
            "workspace-file-browser__status",
            saveStatus === "error" || saveStatus === "conflict" ? "is-error" : "",
            saveStatus === "conflict" ? "workspace-file-browser__save-conflict" : "",
            dirty && saveStatus !== "error" && saveStatus !== "conflict" ? "is-dirty" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          role="status"
        >
          <span>{statusMessage}</span>
          {saveStatus === "conflict" && onReload ? (
            <button type="button" className="workspace-file-browser__mode-btn" onClick={onReload}>
              {t("fileBrowser.reloadDisk")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
