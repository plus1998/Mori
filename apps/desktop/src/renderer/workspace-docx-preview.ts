import { renderAsync } from "docx-preview";

export interface RenderedDocxFragment {
  stylesHtml: string;
  bodyHtml: string;
  pageCount: number;
}

const DISALLOWED_TAGS = "script, iframe, object, embed, form, base, meta, link";
const SAFE_HREF_RE = /^(?:https?:|mailto:|#)/i;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|x-icon|svg\+xml);/i;
const DOCX_PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'";

/**
 * 清洗 docx-preview 生成的 DOM 树，移除可执行内容与外链资源，
 * 与 `<iframe sandbox="">` + CSP 形成纵深防御。
 */
export function sanitizeDocxFragment(root: ParentNode): void {
  for (const node of Array.from(root.querySelectorAll(DISALLOWED_TAGS))) {
    node.remove();
  }
  for (const element of Array.from(root.querySelectorAll("*"))) {
    for (const attr of Array.from(element.attributes)) {
      const lower = attr.name.toLowerCase();
      if (lower.startsWith("on") || lower === "srcdoc") {
        element.removeAttribute(attr.name);
        continue;
      }
      if ((element.tagName === "A" || element.tagName === "AREA") && lower === "href") {
        const value = attr.value.trim();
        if (!SAFE_HREF_RE.test(value)) {
          element.removeAttribute(attr.name);
        }
        continue;
      }
      if (element.tagName === "IMG" && lower === "src") {
        if (!SAFE_DATA_IMAGE_RE.test(attr.value.trim())) {
          element.removeAttribute(attr.name);
        }
        continue;
      }
      if (element.tagName.toLowerCase() === "image" && (lower === "href" || lower === "xlink:href")) {
        if (!SAFE_DATA_IMAGE_RE.test(attr.value.trim())) {
          element.removeAttribute(attr.name);
        }
      }
    }
  }
}

export async function renderDocxFragment(
  bytes: ArrayBuffer,
  options: { ignoreWidth: boolean },
): Promise<RenderedDocxFragment> {
  const styleContainer = document.createElement("div");
  const bodyContainer = document.createElement("div");
  await renderAsync(bytes.slice(0), bodyContainer, styleContainer, {
    inWrapper: true,
    ignoreWidth: options.ignoreWidth,
    ignoreHeight: true,
    breakPages: true,
    useBase64URL: true,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    renderAltChunks: false,
    experimental: false,
  });
  sanitizeDocxFragment(styleContainer);
  sanitizeDocxFragment(bodyContainer);
  return {
    stylesHtml: styleContainer.innerHTML,
    bodyHtml: bodyContainer.innerHTML,
    pageCount: bodyContainer.querySelectorAll("section.docx").length,
  };
}

export function buildDocxPreviewDocument(
  fragment: RenderedDocxFragment,
  options: { theme: "light" | "dark"; zoom: number; ignoreWidth: boolean },
): string {
  const dark = options.theme === "dark";
  const clampedZoom = Math.min(2.5, Math.max(0.5, options.zoom));
  const surfaceBg = dark ? "#1c1e24" : "#e7e5e4";
  const shadow = dark ? "0 2px 12px rgba(0, 0, 0, 0.45)" : "0 2px 10px rgba(0, 0, 0, 0.12)";
  const fitWidthRule = options.ignoreWidth
    ? ".docx-wrapper > section.docx { width: 100% !important; max-width: 960px; box-sizing: border-box; }"
    : "";
  const hostCss = [
    "html, body { margin: 0; padding: 0; min-height: 100%; background: " + surfaceBg + "; }",
    ".docx-preview-stage { zoom: " + clampedZoom + "; min-height: 100%; }",
    ".docx-wrapper { background: " + surfaceBg + " !important; padding: 20px !important; min-height: 100vh; box-sizing: border-box; }",
    ".docx-wrapper > section.docx { box-shadow: " + shadow + " !important; margin-bottom: 18px !important; }",
    fitWidthRule,
  ].join("\n");
  return (
    "<!doctype html>" +
    '<meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${DOCX_PREVIEW_CSP}">` +
    `<style>${hostCss}</style>` +
    fragment.stylesHtml +
    `<div class="docx-preview-stage">${fragment.bodyHtml}</div>`
  );
}
