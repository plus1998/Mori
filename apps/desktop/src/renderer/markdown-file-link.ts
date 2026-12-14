import { isPathInsideWorkspace, normalizePathSegments } from "./markdown-local-images";
import { parentDirectory } from "./workspace-file-browser-logic";
import {
  isAbsoluteLocalFilePath,
  parseWorkspaceFileLocation,
  type WorkspaceFileReference,
} from "./workspace-file-reference";

/** Resolve at click time so a cached Markdown document never captures another thread's workspace. */
export function resolveRelativeMarkdownLink(
  href: string,
  workspacePath: string,
  markdownFilePath?: string,
): WorkspaceFileReference | undefined {
  if (!isAbsoluteLocalFilePath(workspacePath) || !href || /^[\\/#?]|^[a-z][a-z\d+.-]*:/i.test(href)) {
    return undefined;
  }
  const directory = markdownFilePath ? parentDirectory(markdownFilePath) : workspacePath;
  const root = isPathInsideWorkspace(workspacePath, directory) ? workspacePath : directory;
  const hash = href.indexOf("#");
  const fragment = hash < 0 ? "" : href.slice(hash);
  const raw = (hash < 0 ? href : href.slice(0, hash)).split("?")[0];
  if (!raw) return undefined;
  let relative: string;
  try {
    relative = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  if (/^[\\/]|^[a-z][a-z\d+.-]*:|[\u0000-\u001f\u007f]/i.test(relative)) return undefined;
  const path = normalizePathSegments(`${directory}/${relative}`);
  if (!isPathInsideWorkspace(root, path)) return undefined;
  // Share the absolute-link parser for :line:column and #Lstart-Lend.
  return parseWorkspaceFileLocation(path + (/^#L\d/.test(fragment) ? fragment : ""));
}
