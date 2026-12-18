import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { KnowledgeDocumentView, MoriOperatorKnowledgeTab } from "../src/renderer/MoriOperatorKnowledgeTab";
import type { KnowledgeDocDetail } from "../src/shared/im-operator";

const doc: KnowledgeDocDetail = {
  id: "record",
  title: "退款政策",
  sourcePlatform: "manual",
  sourceType: "markdown",
  sourceUrl: "",
  remoteToken: "internal-token",
  purpose: "内部答疑",
  summary: "不应在列表展开的摘要",
  visibilityScope: "owner_only",
  localMarkdownPath: "/private/knowledge/record.md",
  localOnly: true,
  contentCharCount: 100,
  unsupportedBlockCount: 0,
  syncedAt: "2026-01-01T09:00:00Z",
  updatedAt: "2026-01-01T09:00:00Z",
  createdAt: "2026-01-01T09:00:00Z",
  markdownContent: [
    "---",
    "id: record",
    "remote_token: internal-token",
    "---",
    "# 退款政策",
    "**七天内**",
    "",
    "[说明](https://example.invalid/info)",
    "![插图](https://example.invalid/pixel.png)",
    '<img src="https://example.invalid/image">',
    "<script>alert(1)</script>",
  ].join("\n"),
};

function library(empty = false) {
  return renderToStaticMarkup(
    <MoriOperatorKnowledgeTab
      assistantId="work"
      snapshot={{
        knowledgeDocs: empty ? [] : [doc],
        knowledgeIndex: {
          enabled: true,
          total: empty ? 0 : 125,
          indexed: 0,
          chunks: 0,
          pending: 0,
          failed: [],
          endpoint: "https://example.invalid/embed",
          model: "example-model",
        },
        projects: [],
        members: [],
      }}
      onReload={async () => {}}
      onOpenMemory={() => {}}
    />,
  );
}

test("知识库首页只列文档，分页使用完整总数", () => {
  const html = library();
  expect(html).toContain(doc.title);
  expect(html).toContain(">125<");
  expect(html).not.toContain(doc.purpose);
  expect(html).not.toContain(doc.summary);
  expect(html).not.toContain(doc.localMarkdownPath);
  expect(html).not.toContain("example.invalid");
  expect(html).not.toContain("<textarea");
  expect(html).not.toContain("moriOperatorUiCopy");
  const empty = library(true);
  expect(empty).not.toContain("<input");
  expect(empty.match(/data-variant="primary"/g)).toHaveLength(1);
});

test("成员预览只显示正文，不加载远程资源或暴露文档管理信息", () => {
  const html = renderToStaticMarkup(
    <KnowledgeDocumentView
      doc={doc}
      detail={doc}
      projects={[]}
      personal={false}
      assistantId="work"
      preview
      busy={false}
      run={() => {}}
      onSaved={async () => {}}
    />,
  );
  expect(html).toContain("<strong>七天内</strong>");
  expect(html.match(/退款政策/g)).toHaveLength(1);
  expect(html).not.toContain(doc.remoteToken);
  expect(html).not.toContain(doc.localMarkdownPath);
  expect(html).not.toContain("<details");
  expect(html).toContain("说明");
  expect(html).toContain("插图");
  expect(html).not.toMatch(/<(?:img|script|a)\b/i);
});
