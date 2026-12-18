import { expect, test } from "bun:test";
import { resolveRelativeMarkdownLink } from "../src/renderer/markdown-file-link";
import { renderFeedMarkdownHtml } from "../src/renderer/prosemirror/feed-markdown";

test("a relative file link preserves its label and resolves against the active worktree", () => {
  const html = renderFeedMarkdownHtml("[查看实施计划及验收记录](docs/file-sharing-plan.md)");
  expect(html).toContain(">查看实施计划及验收记录</a>");
  for (const root of ["/repo", "/repo/worktrees/feature", "C:/Mori Workspace"]) {
    expect(resolveRelativeMarkdownLink("docs/file-sharing-plan.md", root)).toEqual({
      path: `${root}/docs/file-sharing-plan.md`,
    });
  }
});

test("relative links in Markdown previews use the document directory and retain source ranges", () => {
  const doc = "/repo/docs/guide.md";
  expect(resolveRelativeMarkdownLink("./other.md#summary", "/repo", doc)).toEqual({
    path: "/repo/docs/other.md",
  });
  expect(resolveRelativeMarkdownLink("../src/My%20App.kt#L28-L36", "/repo", doc)).toEqual({
    path: "/repo/src/My App.kt", line: 28, endLine: 36,
  });
  expect(resolveRelativeMarkdownLink("src/app.ts:12:3", "C:\\repo")).toEqual({
    path: "C:/repo/src/app.ts", line: 12, column: 3,
  });
});

test("relative resolution excludes other protocols, absolute paths, fragments and workspace escapes", () => {
  for (const href of [
    "https://example.com/a.md", "file:///tmp/a", "mailto:test@example.com", "//host/path", "#section",
    "C:/other/a.ts", "/tmp/a", "%2Ftmp/a", "../secret", "%2E%2E%2Fsecret", "a%00.md", "%ZZ",
  ]) {
    expect(resolveRelativeMarkdownLink(href, "/repo")).toBeUndefined();
  }
});
