import { ComposerReferenceIcon } from "./ComposerReferenceIcon";
import { composerReferenceTitle } from "./composer-reference-presentation";
import { parsePromptSegments, skillToken } from "./composer-skills";
import { MaterialFileIcon } from "./MaterialFileIcon";
import { dispatchWorkspaceFileReference, workspaceFileReferenceBasename } from "./workspace-file-reference";
import { previewBrowserSelection } from "./browser-selection-events";

/** Render user-prompt text with `@file{abs}` chips; other tokens stay literal. */
export function UserPromptBodyContent({ text, interactive = true }: { text: string; interactive?: boolean }) {
  const segments = parsePromptSegments(text);
  const hasFileChip = segments.some((segment) => segment.type === "file" || segment.type === "reference");
  if (!hasFileChip) {
    return text;
  }
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.type === "text") {
          return <span key={`t-${index}`}>{segment.value}</span>;
        }
        if (segment.type === "skill") {
          return <span key={`s-${index}`}>{skillToken(segment.name)}</span>;
        }
        if (segment.type === "reference") {
          const ref = segment.reference;
          const title = composerReferenceTitle(ref);
          if (ref.kind === "web_selection" && interactive) return (
            <button key={`r-${index}`} type="button" className="markdown-file-ref run-log-user-prompt-file-ref composer-reference-display"
              data-reference-kind={ref.kind} title={title} onClick={() => previewBrowserSelection(ref.id)}>
              <ComposerReferenceIcon reference={ref} size={13} /><span>@{ref.label}</span>
            </button>
          );
          return (
            <span
              key={`r-${index}`}
              className="markdown-file-ref run-log-user-prompt-file-ref composer-reference-display"
              data-reference-kind={ref.kind}
              title={title}
            >
              <ComposerReferenceIcon reference={ref} size={13} />
              <span>@{ref.label}</span>
            </span>
          );
        }
        const label = workspaceFileReferenceBasename(segment.path);
        if (!interactive) return (
          <span key={`f-${index}-${segment.path}`} className="markdown-file-ref run-log-user-prompt-file-ref" title={segment.path}>
            <MaterialFileIcon path={segment.path} size={14} className="markdown-file-ref__icon" />
            <span className="markdown-file-ref__label">{label}</span>
          </span>
        );
        return (
          <button
            key={`f-${index}-${segment.path}`}
            type="button"
            className="markdown-file-ref run-log-user-prompt-file-ref"
            title={segment.path}
            onClick={() => dispatchWorkspaceFileReference({ path: segment.path })}
          >
            <MaterialFileIcon path={segment.path} size={14} className="markdown-file-ref__icon" />
            <span className="markdown-file-ref__label">{label}</span>
          </button>
        );
      })}
    </>
  );
}
