import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildDocxPreviewDocument,
  sanitizeDocxFragment,
} from "../src/renderer/workspace-docx-preview";
import { WorkspaceFilePreview } from "../src/renderer/WorkspaceFilePreview";
import "../src/renderer/i18n";

interface FakeAttr {
  name: string;
  value: string;
}

class FakeElement {
  tagName: string;
  attributes: FakeAttr[];
  removed = false;

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName;
    this.attributes = Object.entries(attrs).map(([name, value]) => ({ name, value }));
  }

  remove() {
    this.removed = true;
  }

  removeAttribute(name: string) {
    this.attributes = this.attributes.filter((attr) => attr.name !== name);
  }

  getAttribute(name: string): string | undefined {
    return this.attributes.find((attr) => attr.name === name)?.value;
  }
}

test("sanitizeDocxFragment strips executable tags, event handlers, unsafe links and external images", () => {
  const script = new FakeElement("SCRIPT");
  const iframe = new FakeElement("IFRAME", { srcdoc: "<script>alert(1)</script>" });
  const badLink = new FakeElement("A", { href: "javascript:alert(1)", onclick: "evil()" });
  const goodLink = new FakeElement("A", { href: "https://example.com/doc" });
  const externalImg = new FakeElement("IMG", { src: "https://tracker.example/pixel.png", onerror: "evil()" });
  const inlineImg = new FakeElement("IMG", { src: "data:image/png;base64,iVBORw0KGgo=" });
  const svgExternalImg = new FakeElement("image", { "xlink:href": "https://evil.example/a.svg" });

  const all = [script, iframe, badLink, goodLink, externalImg, inlineImg, svgExternalImg];
  const root = {
    querySelectorAll(selector: string) {
      if (selector === "*") return all.filter((node) => !node.removed);
      const disallowed = new Set(selector.split(",").map((tag) => tag.trim().toUpperCase()));
      return all.filter((node) => disallowed.has(node.tagName.toUpperCase()));
    },
  } as unknown as ParentNode;

  sanitizeDocxFragment(root);

  expect(script.removed).toBe(true);
  expect(iframe.removed).toBe(true);
  expect(badLink.getAttribute("href")).toBeUndefined();
  expect(badLink.getAttribute("onclick")).toBeUndefined();
  expect(goodLink.getAttribute("href")).toBe("https://example.com/doc");
  expect(externalImg.getAttribute("src")).toBeUndefined();
  expect(externalImg.getAttribute("onerror")).toBeUndefined();
  expect(inlineImg.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
  expect(svgExternalImg.getAttribute("xlink:href")).toBeUndefined();
});

test("buildDocxPreviewDocument enforces CSP ahead of content and clamps zoom", () => {
  const html = buildDocxPreviewDocument(
    {
      stylesHtml: "<style>.docx { color: #111; }</style>",
      bodyHtml: '<div class="docx-wrapper"><section class="docx"><p>正文</p></section></div>',
      pageCount: 1,
    },
    { theme: "dark", zoom: 4, ignoreWidth: true },
  );

  expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("正文"));
  expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'");
  expect(html).toContain("zoom: 2.5;");
  expect(html).toContain("width: 100% !important;");
});

test("WorkspaceFilePreview shows an explicit error when a DOCX preview lacks a stream URL", () => {
  const html = renderToStaticMarkup(
    createElement(WorkspaceFilePreview, {
      file: {
        path: "/repo/doc.docx",
        name: "doc.docx",
        size: 1024,
        kind: "docx",
        readOnly: true,
      },
    }),
  );

  expect(html).toContain("读取文件失败");
});
