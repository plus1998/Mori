import type { Node as PMNode } from "prosemirror-model";
import type { NodeView } from "prosemirror-view";
import { getMaterialIconUrl, resolveMaterialIconName } from "../material-file-icon";
import {
  formatWorkspaceFileReferenceLabel,
  type WorkspaceFileReference,
} from "../workspace-file-reference";
import { probeWorkspacePath, type WorkspacePathInspector } from "../workspace-path-info";

export interface WorkspacePathNodeViewOptions {
  node: PMNode;
  reference: WorkspaceFileReference;
  href: string;
  title: string;
  rawText: string | null;
  api?: WorkspacePathInspector;
}

function buildFileRefAnchor(
  reference: WorkspaceFileReference,
  href: string,
  title: string,
  kind: "unresolved" | "file" | "directory",
): { anchor: HTMLAnchorElement; icon: HTMLImageElement } {
  const anchor = document.createElement("a");
  anchor.setAttribute("href", href);
  anchor.className = "markdown-file-ref";
  anchor.title = title;
  anchor.dataset.ecoFile = "1";
  anchor.dataset.ecoPathKind = kind;

  const icon = document.createElement("img");
  icon.className = "markdown-file-ref__icon";
  icon.src = getMaterialIconUrl(
    kind === "directory" ? "folder" : resolveMaterialIconName(reference.path),
  );
  icon.alt = "";
  icon.width = 14;
  icon.height = 14;
  icon.draggable = false;
  icon.setAttribute("aria-hidden", "true");
  icon.hidden = kind === "unresolved";

  const label = document.createElement("span");
  label.className = "markdown-file-ref__label";
  label.textContent = formatWorkspaceFileReferenceLabel(reference);

  anchor.append(icon, label);
  return { anchor, icon };
}

function sameFileRefAttrs(left: PMNode, right: PMNode): boolean {
  return (
    right.type.name === "file_ref" &&
    left.attrs.path === right.attrs.path &&
    left.attrs.line === right.attrs.line &&
    left.attrs.column === right.attrs.column &&
    left.attrs.endLine === right.attrs.endLine &&
    left.attrs.href === right.attrs.href &&
    left.attrs.rawText === right.attrs.rawText
  );
}

/**
 * Type comes from the file system, never from the path's extension or trailing slash.
 * Bare paths matched from prose (`rawText !== null`) stay literal text until the
 * filesystem confirms an existing local file or directory.
 */
export function createWorkspacePathNodeView({
  node,
  reference,
  href,
  title,
  rawText,
  api = typeof window !== "undefined" ? window.eco : undefined,
}: WorkspacePathNodeViewOptions): NodeView {
  let destroyed = false;

  if (rawText !== null) {
    const dom = document.createElement("span");
    dom.className = "markdown-file-ref-raw";
    dom.dataset.ecoFileCandidate = "1";
    dom.dataset.ecoPathKind = "unresolved";
    dom.textContent = rawText;

    if (api?.inspectWorkspacePath) {
      void probeWorkspacePath(reference.path, api)
        .then((info) => {
          if (destroyed) return;
          dom.dataset.ecoPathKind = info.kind;
          if (info.kind === "file" || info.kind === "directory") {
            const { anchor } = buildFileRefAnchor(reference, href, title, info.kind);
            dom.replaceChildren(anchor);
          }
        })
        .catch(() => {
          if (destroyed) return;
          dom.dataset.ecoPathKind = "error";
        });
    }

    return {
      dom,
      update(updated) {
        return sameFileRefAttrs(node, updated);
      },
      ignoreMutation(mutation) {
        return mutation.type !== "selection";
      },
      destroy() {
        destroyed = true;
      },
    };
  }

  const { anchor: dom, icon } = buildFileRefAnchor(reference, href, title, "unresolved");
  if (api?.inspectWorkspacePath) {
    void probeWorkspacePath(reference.path, api)
      .then((info) => {
        if (destroyed) return;
        dom.dataset.ecoPathKind = info.kind;
        if (info.kind === "file" || info.kind === "directory") {
          icon.src = getMaterialIconUrl(
            info.kind === "directory" ? "folder" : resolveMaterialIconName(reference.path),
          );
          icon.hidden = false;
        }
      })
      .catch((error: unknown) => {
        if (destroyed) return;
        dom.dataset.ecoPathKind = "error";
        dom.title = `${dom.title}\n${error instanceof Error ? error.message : String(error)}`;
      });
  }

  return {
    dom,
    update(updated) {
      return sameFileRefAttrs(node, updated);
    },
    ignoreMutation(mutation) {
      return mutation.type !== "selection";
    },
    destroy() {
      destroyed = true;
    },
  };
}
