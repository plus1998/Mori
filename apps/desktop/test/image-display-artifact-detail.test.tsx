import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../src/renderer/i18n";
import {
  ImageDisplayArtifactDetail,
  shouldAutoFocusImageDisplayDetail,
} from "../src/renderer/SubagentTaskDrawer";
import type { ImageDisplayArtifact } from "../src/shared/image-display";

function makeArtifact(id: string, title: string, mimeType = "image/png"): ImageDisplayArtifact {
  return {
    id,
    threadId: "thr_test",
    status: "completed",
    sourceKind: "path",
    title,
    mimeType,
    filePath: `/tmp/${id}.png`,
    bytes: 1024,
    createdAt: "2026-12-21T02:00:00.000Z",
    updatedAt: "2026-12-21T02:00:00.000Z",
  };
}

const noop = () => {};

test("renders previous/next navigation across displayed media items", () => {
  const artifacts = [
    makeArtifact("a-1", "第一张"),
    makeArtifact("a-2", "第二张"),
    makeArtifact("a-3", "第三张"),
  ];

  const firstMarkup = renderToStaticMarkup(
    createElement(ImageDisplayArtifactDetail, {
      artifact: artifacts[0]!,
      artifacts,
      onNavigate: noop,
    }),
  );
  expect(firstMarkup).toContain('class="image-artifact-nav"');
  expect(firstMarkup).toContain('aria-label="第 1 项，共 3 项"');
  expect(firstMarkup).toContain('aria-label="上一项"');
  expect(firstMarkup).toContain('aria-label="下一项"');
  expect(firstMarkup).toContain('aria-keyshortcuts="ArrowLeft"');
  expect(firstMarkup).toContain('aria-keyshortcuts="ArrowRight"');
  expect(firstMarkup).toMatch(/disabled=""[^>]*aria-label="上一项"/);
  expect(firstMarkup).not.toMatch(/disabled=""[^>]*aria-label="下一项"/);

  const middleMarkup = renderToStaticMarkup(
    createElement(ImageDisplayArtifactDetail, {
      artifact: artifacts[1]!,
      artifacts,
      onNavigate: noop,
    }),
  );
  expect(middleMarkup).toContain('aria-label="第 2 项，共 3 项"');
  expect(middleMarkup).not.toMatch(/disabled=""[^>]*aria-label="上一项"/);
  expect(middleMarkup).not.toMatch(/disabled=""[^>]*aria-label="下一项"/);

  const lastMarkup = renderToStaticMarkup(
    createElement(ImageDisplayArtifactDetail, {
      artifact: artifacts[2]!,
      artifacts,
      onNavigate: noop,
    }),
  );
  expect(lastMarkup).toContain('aria-label="第 3 项，共 3 项"');
  expect(lastMarkup).not.toMatch(/disabled=""[^>]*aria-label="上一项"/);
  expect(lastMarkup).toMatch(/disabled=""[^>]*aria-label="下一项"/);
});

test("hides navigation for a single item or when navigation callback is absent", () => {
  const only = makeArtifact("a-only", "唯一一张");
  const second = makeArtifact("a-second", "第二张");

  const singleMarkup = renderToStaticMarkup(
    createElement(ImageDisplayArtifactDetail, {
      artifact: only,
      artifacts: [only],
      onNavigate: noop,
    }),
  );
  expect(singleMarkup).not.toContain('class="image-artifact-nav"');

  const noCallbackMarkup = renderToStaticMarkup(
    createElement(ImageDisplayArtifactDetail, {
      artifact: only,
      artifacts: [only, second],
    }),
  );
  expect(noCallbackMarkup).not.toContain('class="image-artifact-nav"');
});

test("auto-focuses displayed media detail when opened from non-input triggers and respects focus guards", () => {
  const detailChild = { closest: () => null } as unknown as Element;
  const detail = {
    contains: (node: Node | null) => node === (detail as unknown as Node) || node === detailChild,
  } as unknown as HTMLElement;
  const cardTriggerButton = {
    closest: () => null,
  } as unknown as Element;
  const composerTextbox = {
    closest: (selector: string) => (selector.includes('[role="textbox"]') ? composerTextbox : null),
  } as unknown as Element;
  const activeDialog = {
    closest: (selector: string) => (selector.includes('[role="dialog"]') ? activeDialog : null),
  } as unknown as Element;

  expect(
    shouldAutoFocusImageDisplayDetail({
      canNavigate: true,
      surfaceActive: true,
      lightboxOpen: false,
      detail,
      activeElement: cardTriggerButton,
    }),
  ).toBe(true);

  expect(
    shouldAutoFocusImageDisplayDetail({
      canNavigate: true,
      surfaceActive: true,
      lightboxOpen: false,
      detail,
      activeElement: detailChild,
    }),
  ).toBe(false);

  expect(
    shouldAutoFocusImageDisplayDetail({
      canNavigate: true,
      surfaceActive: true,
      lightboxOpen: false,
      detail,
      activeElement: composerTextbox,
    }),
  ).toBe(false);

  expect(
    shouldAutoFocusImageDisplayDetail({
      canNavigate: true,
      surfaceActive: true,
      lightboxOpen: false,
      detail,
      activeElement: activeDialog,
    }),
  ).toBe(false);

  expect(
    shouldAutoFocusImageDisplayDetail({
      canNavigate: false,
      surfaceActive: true,
      lightboxOpen: false,
      detail,
      activeElement: cardTriggerButton,
    }),
  ).toBe(false);

  expect(
    shouldAutoFocusImageDisplayDetail({
      canNavigate: true,
      surfaceActive: false,
      lightboxOpen: false,
      detail,
      activeElement: cardTriggerButton,
    }),
  ).toBe(false);

  expect(
    shouldAutoFocusImageDisplayDetail({
      canNavigate: true,
      surfaceActive: true,
      lightboxOpen: true,
      detail,
      activeElement: cardTriggerButton,
    }),
  ).toBe(false);
});
