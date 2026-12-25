import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceFilePreview } from "../src/renderer/WorkspaceFilePreview";
import {
  WorkspaceFileViewer,
  WorkspaceFileViewerContextMenu,
} from "../src/renderer/WorkspaceFileViewer";
import { renderLocalized } from "./i18n-test";
import "../src/renderer/i18n";

test("renders a compact file viewer and defers its directory tree until requested", () => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { eco: undefined },
  });
  try {
    const html = renderToStaticMarkup(
      createElement(WorkspaceFileViewer, {
        workspacePath: "/repo",
        target: { path: "/repo/src/App.tsx", requestId: 1 },
      }),
    );

    expect(html).toContain('class="workspace-file-viewer"');
    expect(html).toContain('class="workspace-file-viewer__breadcrumbs"');
    expect(html).toContain(">repo</button>");
    expect(html).toContain(">App.tsx</button>");
    expect(html).toContain('class="workspace-file-header__open-group"');
    expect(html).toContain('aria-label="打开方式…"');
    expect(html).toContain(">打开</span>");
    expect(html).not.toContain("workspace-file-viewer__navigator");
  } finally {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: previousWindow,
    });
  }
});

test("an external Feed file exposes breadcrumbs and open actions", () => {
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", { configurable: true, value: { eco: undefined } });
  try {
    const html = renderToStaticMarkup(
      createElement(WorkspaceFileViewer, {
        workspacePath: "/repo",
        target: { path: "/outside/private.txt", requestId: 1 },
      }),
    );
    expect(html).toContain(">outside</button>");
    expect(html).toContain(">private.txt</button>");
    expect(html).toContain("workspace-file-header__open-group");
  } finally {
    Object.defineProperty(globalThis, "window", { configurable: true, value: previousWindow });
  }
});

test("renders an audio player stage with flex-filling media container styles", () => {
  const html = renderToStaticMarkup(
    createElement(WorkspaceFilePreview, {
      file: {
        path: "/repo/assets/audio/sample.mp3",
        name: "sample.mp3",
        size: 1024,
        kind: "audio",
        mimeType: "audio/mpeg",
        url: "eco-workspace://token/assets/audio/sample.mp3",
        revision: "1:2:1024:100",
      },
    }),
  );

  expect(html).toContain('class="workspace-file-browser__media-wrap workspace-file-browser__media-wrap--audio"');
  expect(html).toContain('class="workspace-file-browser__audio"');
  expect(html).toContain('src="eco-workspace://token/assets/audio/sample.mp3"');
  expect(html).toContain("controls");

  const css = fs.readFileSync(
    path.resolve(import.meta.dir, "../src/renderer/workspace-file-browser.css"),
    "utf8",
  );
  const mediaWrapRule = css.match(/\.workspace-file-browser__media-wrap\s*\{[^}]*\}/)?.[0] ?? "";
  expect(mediaWrapRule).toContain("flex: 1 1 auto");
  expect(mediaWrapRule).toContain("width: 100%");
});

test("image previews offer a keyboard accessible zoom action", () => {
  const html = renderToStaticMarkup(createElement(WorkspaceFilePreview, {
    file: { path: "/tmp/media_0.png", name: "media_0.png", kind: "image", size: 128,
      url: "eco-workspace://token/media_0.png" },
  }));
  expect(html).toContain('class="workspace-file-browser__zoom"');
  expect(html).toContain('aria-label="图片预览"');
  expect(html).toContain('alt="media_0.png"');
});

test("file viewer context menu renders Open containing folder in both languages", () => {
  const zh = renderLocalized(
    createElement(WorkspaceFileViewerContextMenu, { onOpenContainingFolder: () => undefined }),
    "zh-CN",
  );
  expect(zh).toContain('role="menuitem"');
  expect(zh).toContain("workspace-diff-context-menu-item");
  expect(zh).toContain("打开所在文件夹");

  const en = renderLocalized(
    createElement(WorkspaceFileViewerContextMenu, { onOpenContainingFolder: () => undefined }),
    "en-US",
  );
  expect(en).toContain('role="menuitem"');
  expect(en).toContain("Open containing folder");
});
