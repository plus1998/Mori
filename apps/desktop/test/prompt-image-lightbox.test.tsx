import { expect, spyOn, test } from "bun:test";
import { createElement } from "react";
import * as ReactDOM from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
import "../src/renderer/i18n";
import { PromptImageLightbox } from "../src/renderer/prompt-image-lightbox";

const noop = () => {};

function renderPromptLightbox(
  props: Parameters<typeof PromptImageLightbox>[0],
): string {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { body: {} },
  });
  const portalSpy = spyOn(ReactDOM, "createPortal").mockImplementation((node) => node as never);
  try {
    return renderToStaticMarkup(createElement(PromptImageLightbox, props));
  } finally {
    portalSpy.mockRestore();
    if (previousDocument) {
      Object.defineProperty(globalThis, "document", previousDocument);
    } else {
      Reflect.deleteProperty(globalThis, "document");
    }
  }
}

test("PromptImageLightbox renders gallery navigation when multiple images are provided", () => {
  const firstMarkup = renderPromptLightbox({
    image: { id: "img-1", mediaType: "image/png", data: "AA==" },
    alt: "用户上传的图片 1",
    label: "放大查看图片 1",
    navigation: { index: 0, count: 3, onPrevious: noop, onNext: noop },
    onClose: noop,
  });
  expect(firstMarkup).toContain('class="lightbox-gallery-navigation"');
  expect(firstMarkup).toContain('aria-label="第 1 项，共 3 项"');
  expect(firstMarkup).toContain('aria-label="上一项"');
  expect(firstMarkup).toContain('aria-label="下一项"');
  expect(firstMarkup).toContain('aria-keyshortcuts="ArrowLeft"');
  expect(firstMarkup).toContain('aria-keyshortcuts="ArrowRight"');
  expect(firstMarkup).toMatch(/disabled=""[^>]*aria-label="上一项"/);
  expect(firstMarkup).not.toMatch(/disabled=""[^>]*aria-label="下一项"/);

  const lastMarkup = renderPromptLightbox({
    image: { id: "img-3", mediaType: "image/png", data: "AA==" },
    alt: "用户上传的图片 3",
    label: "放大查看图片 3",
    navigation: { index: 2, count: 3, onPrevious: noop, onNext: noop },
    onClose: noop,
  });
  expect(lastMarkup).toContain('aria-label="第 3 项，共 3 项"');
  expect(lastMarkup).not.toMatch(/disabled=""[^>]*aria-label="上一项"/);
  expect(lastMarkup).toMatch(/disabled=""[^>]*aria-label="下一项"/);
});

test("PromptImageLightbox hides gallery navigation for a single image", () => {
  const markup = renderPromptLightbox({
    image: { id: "img-only", mediaType: "image/png", data: "AA==" },
    alt: "用户上传的图片 1",
    label: "放大查看图片 1",
    onClose: noop,
  });
  expect(markup).not.toContain('class="lightbox-gallery-navigation"');
});
