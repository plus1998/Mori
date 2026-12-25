import { expect, test } from "bun:test";
import { composerReferenceToken } from "../src/shared/composer-references";
import { parseWorkspaceFileReferenceHref } from "../src/renderer/workspace-file-reference";
import {
  createFeedMarkdownDoc,
  createFeedMarkdownPlugins,
  feedMarkdownSchema,
  fileRefHref,
  isMermaidLang,
  markdownTableHeaderMinWidthCh,
  renderFeedMarkdownHtml,
} from "../src/renderer/prosemirror/feed-markdown";

test("user prompt markdown preserves inline references and code", () => {
  const reference = { kind: "web_selection" as const, id: "selection-1", label: "页面", detail: "选区" };
  const token = composerReferenceToken(reference);
  const doc = createFeedMarkdownDoc(`**重点 ${token}**\n@file{/tmp/a b.ts}\n\`${token}\``, true);
  const nodes: string[] = [];
  let selectionId = "";
  let filePath = "";
  let codeText = "";
  doc.descendants((node) => {
    nodes.push(node.type.name);
    if (node.type.name === "prompt_ref") selectionId = node.attrs.id;
    if (node.type.name === "file_ref") filePath = node.attrs.path;
    if (node.isText && node.marks.some((mark) => mark.type.name === "code")) codeText = node.text ?? "";
  });
  expect(selectionId).toBe(reference.id);
  expect(filePath).toBe("/tmp/a b.ts");
  expect(codeText).toBe(token);
  expect(nodes).toContain("hard_break");
  expect(renderFeedMarkdownHtml(`**重点** ${token}`, true)).toContain("<strong>重点</strong>");
  expect(renderFeedMarkdownHtml(`**重点** ${token}`, true)).toContain("@页面");
});

test("a pasted SVG after user message text remains a complete code block", () => {
  const svg = [
    '<?xml version="1.0"?>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">',
    '  <!-- Keep the outer </svg> intact. -->',
    '  <svg><path d="M0 0h24v24H0z"/></svg>',
    '',
    '</svg>',
  ].join("\n");
  const message = `看下这个\n${svg}\n**补充说明**`;
  const doc = createFeedMarkdownDoc(message, true);

  expect(doc.childCount).toBe(3);
  expect(doc.firstChild?.textContent).toBe("看下这个");
  expect(doc.child(1).type.name).toBe("code_block");
  expect(doc.child(1).attrs.params).toBe("svg");
  expect(doc.child(1).textContent).toBe(svg);
  const html = renderFeedMarkdownHtml(message, true);
  expect(html).toContain('<code class="language-svg">');
  expect(html).toContain("&lt;svg");
  expect(html).toContain("<strong>补充说明</strong>");
  expect(html).not.toContain("<svg");
});

test("single-line SVG remains literal inside user prose and dedicated code fences", () => {
  const svg = '<svg><text>**原文** &amp; `code`</text></svg>';
  const doc = createFeedMarkdownDoc(`请检查 ${svg} **这里**`, true);
  const inline = doc.firstChild?.child(1);
  expect(inline?.text).toBe(svg);
  expect(inline?.marks[0]?.type.name).toBe("code");
  expect(doc.firstChild?.lastChild?.marks[0]?.type.name).toBe("strong");
  expect(createFeedMarkdownDoc(`\`\`\`svg\n${svg}\n\`\`\``, true).firstChild?.textContent).toBe(svg);
});

test("user prompt markdown renders @multi_agents chip with SVG namespace and clean title", () => {
  const reference = {
    kind: "multi_agents" as const,
    id: "6313659d-cf44-4e9f-99e3-ed23298ad695",
    label: "Codex-Luna",
    detail: "独立会话 · Coder1, Coder2 · 并发 10",
  };
  const token = composerReferenceToken(reference);
  const doc = createFeedMarkdownDoc(`${token} 接入，你负责验收`, true);
  let promptRefNode: import("prosemirror-model").Node | undefined;
  doc.descendants((node) => {
    if (node.type.name === "prompt_ref") promptRefNode = node;
  });
  expect(promptRefNode?.attrs).toMatchObject(reference);
  const domSpec = feedMarkdownSchema.nodes.prompt_ref!.spec.toDOM!(promptRefNode!) as unknown[];
  expect(domSpec[0]).toBe("span");
  expect(domSpec[1]).toMatchObject({
    "data-reference-kind": "multi_agents",
    title: "Codex-Luna · 独立会话 · Coder1, Coder2 · 并发 10",
  });
  const svgSpec = domSpec[2] as unknown[];
  expect(svgSpec[0]).toBe("http://www.w3.org/2000/svg svg");

  const html = renderFeedMarkdownHtml(`${token} 接入，你负责验收`, true);
  expect(html).toContain('data-reference-kind="multi_agents"');
  expect(html).toContain("<svg ");
  expect(html).toContain("@Codex-Luna");
  expect(html).not.toContain("@multi_agents{");

  const emptyDetailToken = composerReferenceToken({ ...reference, detail: "" });
  expect(renderFeedMarkdownHtml(emptyDetailToken, true)).toContain('title="Codex-Luna"');
});

test("createFeedMarkdownDoc models paragraphs, code fences, and file refs", () => {
  const doc = createFeedMarkdownDoc(
    ["hello", "", "```ts", "const x = 1", "```", "", "See /tmp/a.ts:2"].join("\n"),
  );
  const types: string[] = [];
  doc.descendants((node) => {
    types.push(node.type.name);
  });
  expect(types).toContain("paragraph");
  expect(types).toContain("code_block");
  expect(types).toContain("file_ref");
});

test("createFeedMarkdownDoc recognizes @file attachment tokens", () => {
  const doc = createFeedMarkdownDoc("Please inspect @file{/tmp/report.md}");
  let fileRefPath: string | undefined;
  doc.descendants((node) => {
    if (node.type.name === "file_ref") {
      fileRefPath = String(node.attrs.path);
    }
  });
  expect(fileRefPath).toBe("/tmp/report.md");
});

test("Feed renders a local file URL with a line range as a workspace file reference", () => {
  const text = "[speakerRoster.ts](file:///repo/src/server/service/speakerRoster.ts#L239-L426)";
  for (const userPrompt of [false, true]) {
    const doc = createFeedMarkdownDoc(text, userPrompt);
    const ref = doc.firstChild?.firstChild;
    expect(ref?.type.name).toBe("file_ref");
    expect(ref?.attrs.href).toStartWith("eco-file:");
    expect(parseWorkspaceFileReferenceHref(ref?.attrs.href)).toEqual({
      path: "/repo/src/server/service/speakerRoster.ts",
      line: 239,
      endLine: 426,
    });
    const html = renderFeedMarkdownHtml(text, userPrompt);
    expect(html).toContain("speakerRoster.ts (lines 239–426)");
    expect(html).not.toContain('href="file:');
  }
});

test("createFeedMarkdownDoc models GFM tables and blockquotes", () => {
  const doc = createFeedMarkdownDoc(
    ["> quoted", "", "| a | b |", "| --- | --- |", "| 1 | 2 |", "", "~~old~~"].join("\n"),
  );
  const types: string[] = [];
  const marks: string[] = [];
  doc.descendants((node) => {
    types.push(node.type.name);
    for (const mark of node.marks) marks.push(mark.type.name);
  });
  expect(types).toContain("blockquote");
  expect(types).toContain("table");
  expect(types).toContain("table_header");
  expect(types).toContain("table_cell");
  expect(marks).toContain("strikethrough");
});

test("renderFeedMarkdownHtml keeps external links and fenced language labels", () => {
  const html = renderFeedMarkdownHtml("[Docs](https://example.com)\n\n```json\n{}\n```");
  expect(html).toContain('href="https://example.com"');
  expect(html).toContain('target="_blank"');
  expect(html).toContain("markdown-code-block__language");
  expect(html).toContain(">json<");
});

test("inline code mark uses markdown-inline-code class in the document model", () => {
  const doc = createFeedMarkdownDoc("use `foo` here");
  let saw = false;
  doc.descendants((node) => {
    if (!node.isText) return;
    if (node.marks.some((m) => m.type.name === "code")) {
      saw = true;
      expect(node.text).toBe("foo");
    }
  });
  expect(saw).toBe(true);
  const html = renderFeedMarkdownHtml("use `foo` here");
  expect(html).toContain('class="markdown-inline-code"');
  expect(html).toContain(">foo<");
});

test("renders CJK emphasis beside punctuation without inserting spaces", () => {
  const cases: Array<[string, string]> = [
    [
      "**混用登录模型和自定义模型的子代理，需要单独设计。**原生子代理由父进程创建。",
      "<strong>混用登录模型和自定义模型的子代理，需要单独设计。</strong>原生子代理由父进程创建。",
    ],
    [
      "**两个进程仍能修改同一个项目目录。**分开 `CODEX_HOME` 隔离的是 Codex 自身状态。",
      '<strong>两个进程仍能修改同一个项目目录。</strong>分开 <code class="markdown-inline-code">CODEX_HOME</code> 隔离的是 Codex 自身状态。',
    ],
    ["请看**「重要」**说明。", "请看<strong>「重要」</strong>说明。"],
    ["这里*强调。*继续。", "这里<em>强调。</em>继续。"],
    ["这里***重要。***继续。", "这里<strong><em>重要。</em></strong>继续。"],
    ["**テスト。**続き", "<strong>テスト。</strong>続き"],
  ];
  for (const [source, html] of cases) {
    expect(renderFeedMarkdownHtml(source)).toBe(`<p>${html}</p>`);
  }
});

test("CJK emphasis keeps literal markers in code and escaped text", () => {
  expect(renderFeedMarkdownHtml("`**中文。**后续`")).toBe(
    '<p><code class="markdown-inline-code">**中文。**后续</code></p>',
  );
  expect(renderFeedMarkdownHtml("\\*\\*中文。\\*\\*后续")).toBe("<p>**中文。**后续</p>");
  const fenced = renderFeedMarkdownHtml("```text\n**中文。**后续\n```");
  expect(fenced).toContain("**中文。**后续");
  expect(fenced).not.toContain("<strong>");
  expect(renderFeedMarkdownHtml("**English.**continuation")).toBe("<p>**English.**continuation</p>");
});

test("renderFeedMarkdownHtml serializes tables blockquotes and file refs", () => {
  const html = renderFeedMarkdownHtml(
    ["> note", "", "| h |", "| --- |", "| c |", "", "See @file{/tmp/x.ts} and /media/activity/templates/*"].join("\n"),
  );
  expect(html).toContain("<blockquote>");
  expect(html).toContain('<table class="markdown-table">');
  expect(html).toContain("<th");
  expect(html).toContain('class="markdown-table-th"');
  expect(html).toContain("min-width:");
  expect(html).toContain("<td>");
  expect(html).toContain("markdown-file-ref");
  expect(html).not.toMatch(/class="markdown-file-ref"[^>]*target="_blank"/);
  expect(html).toContain('class="markdown-file-ref-raw"');
  expect(html).toContain("/media/activity/templates/*");
});

test("bare slash paths preserve original text and inline marks until filesystem pre-resolution", () => {
  const text = "感觉不需要每个目录单独配白名单啊，直接走 /media/activity/templates/* 都是白名单";
  for (const userPrompt of [false, true]) {
    const doc = createFeedMarkdownDoc(text, userPrompt);
    expect(doc.textContent).toBe(text);
    let candidateRawText: string | null | undefined;
    doc.descendants((node) => {
      if (node.type.name === "file_ref") candidateRawText = node.attrs.rawText;
    });
    expect(candidateRawText).toBe("/media/activity/templates/*");

    const html = renderFeedMarkdownHtml(text, userPrompt);
    expect(html).toContain('class="markdown-file-ref-raw"');
    expect(html).toContain("/media/activity/templates/*");
    expect(html).not.toContain('class="markdown-file-ref"');
    expect(html).not.toContain("<a ");
  }

  const boldHtml = renderFeedMarkdownHtml("**直接走 /api/v1/users 都是白名单**", true);
  expect(boldHtml).toContain('<strong><span class="markdown-file-ref-raw"');
  expect(boldHtml).toContain("/api/v1/users</span></strong>");
});

test("markdownTableHeaderMinWidthCh prefers about half the unwrapped measure", () => {
  expect(markdownTableHeaderMinWidthCh("abcd")).toBe(4); // floor
  expect(markdownTableHeaderMinWidthCh("abcdefgh")).toBe(4);
  expect(markdownTableHeaderMinWidthCh("abcdefghij")).toBe(5);
  // CJK counts double → "路由示例" (4 chars → 8 units) → min 4ch
  expect(markdownTableHeaderMinWidthCh("路由示例")).toBe(4);
  expect(markdownTableHeaderMinWidthCh("输入单价与价差说明文字")).toBe(11);
  expect(markdownTableHeaderMinWidthCh("x".repeat(80))).toBe(28); // cap
});

test("isMermaidLang matches mermaid fence params", () => {
  expect(isMermaidLang("mermaid")).toBe(true);
  expect(isMermaidLang("Mermaid")).toBe(true);
  expect(isMermaidLang("mermaid theme")).toBe(true);
  expect(isMermaidLang("ts")).toBe(false);
  expect(isMermaidLang("")).toBe(false);
});

test("renderFeedMarkdownHtml marks mermaid fences without rendering SVG", () => {
  const html = renderFeedMarkdownHtml(["```mermaid", "graph TD", "  A-->B", "```"].join("\n"));
  expect(html).toContain("markdown-code-block--mermaid");
  expect(html).toContain("language-mermaid");
  expect(html).toContain("A--&gt;B");
  expect(html).not.toContain("<svg");
});

test("renderFeedMarkdownHtml renders html fences as preview cards", () => {
  const html = renderFeedMarkdownHtml(
    ["```html", "<html><title>Demo</title><body>Hi</body></html>", "```"].join("\n"),
  );
  expect(html).toContain("markdown-code-block--html");
  expect(html).toContain("markdown-html-card");
  expect(html).toContain("Demo");
  expect(html).not.toContain("<body>Hi</body>");
});

test("createFeedMarkdownDoc keeps raw HTML blocks and does not invent file refs", () => {
  const doc = createFeedMarkdownDoc(
    [
      "# Title",
      "",
      "<details>",
      "<summary>展开</summary>",
      "",
      "隐藏内容",
      "",
      "</details>",
      "",
      '<div style="color:red">提示</div>',
    ].join("\n"),
  );
  const json = JSON.stringify(doc.toJSON());
  expect(json).toContain("html_block");
  expect(json).toContain("<details>");
  expect(json).toContain("提示");
  expect(json).not.toContain('"type":"file_ref"');
});

test("renderFeedMarkdownHtml emits raw HTML for block tags", () => {
  const html = renderFeedMarkdownHtml(
    [
      '<div style="color:red"><strong>提示框</strong></div>',
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
    ].join("\n"),
  );
  expect(html).toContain('<div style="color:red"><strong>提示框</strong></div>');
  expect(html).toContain("markdown-table");
  expect(html).not.toContain("markdown-file-ref");
});

test("does not parse double slashes or non-http schemes as file_ref links", () => {
  const text = "用 // 表示注释，或者 //foo/bar、///tmp/a.ts、ws://localhost:8080/ws";
  const doc = createFeedMarkdownDoc(text);
  let hasFileRef = false;
  doc.descendants((node) => {
    if (node.type.name === "file_ref") hasFileRef = true;
  });
  expect(hasFileRef).toBe(false);
  const html = renderFeedMarkdownHtml(text);
  expect(html).not.toContain("markdown-file-ref");
  expect(html).not.toContain("<a ");
});

test("fileRefHref falls back to eco-file encoding when raw path cannot round-trip through decodeURI", () => {
  const reference = { path: String.raw`C:\work\100%done.ts`, line: 10 };
  const href = fileRefHref(reference);
  expect(href).toStartWith("eco-file:");
  expect(parseWorkspaceFileReferenceHref(href)).toEqual(reference);
});

test("feed markdown click handler prevents top-level navigation for unresolved file refs and bare anchors", () => {
  const prevElement = globalThis.Element;
  const prevAnchor = globalThis.HTMLAnchorElement;

  class FakeElement {
    private readonly attrs: Record<string, string>;
    readonly classList: { contains: (name: string) => boolean };
    constructor(attrs: Record<string, string>, classes: string[] = []) {
      this.attrs = attrs;
      const set = new Set(classes);
      this.classList = { contains: (name) => set.has(name) };
    }
    getAttribute(name: string): string | null {
      return this.attrs[name] ?? null;
    }
    closest(selector: string): FakeElement | null {
      if (selector === "a" && this instanceof FakeAnchor) return this;
      return null;
    }
  }
  class FakeAnchor extends FakeElement {}

  globalThis.Element = FakeElement as unknown as typeof Element;
  globalThis.HTMLAnchorElement = FakeAnchor as unknown as typeof HTMLAnchorElement;
  try {
    const plugin = createFeedMarkdownPlugins()[0]!;
    const onClick = plugin.props.handleDOMEvents!.click!;

    const brokenFileRef = new FakeAnchor({ href: "//foo" }, ["markdown-file-ref"]);
    let prevented = false;
    const handledFileRef = onClick(
      {} as never,
      { target: brokenFileRef, preventDefault: () => { prevented = true; } } as unknown as MouseEvent,
    );
    expect(handledFileRef).toBe(true);
    expect(prevented).toBe(true);

    const bareRelativeAnchor = new FakeAnchor({ href: "//example.com" });
    prevented = false;
    const handledBare = onClick(
      {} as never,
      { target: bareRelativeAnchor, preventDefault: () => { prevented = true; } } as unknown as MouseEvent,
    );
    expect(handledBare).toBe(true);
    expect(prevented).toBe(true);

    const hashAnchor = new FakeAnchor({ href: "#section" });
    prevented = false;
    const handledHash = onClick(
      {} as never,
      { target: hashAnchor, preventDefault: () => { prevented = true; } } as unknown as MouseEvent,
    );
    expect(handledHash).toBe(false);
    expect(prevented).toBe(false);
  } finally {
    globalThis.Element = prevElement;
    globalThis.HTMLAnchorElement = prevAnchor;
  }
});

test("absolute Markdown paths keep code fragments out of the filename", () => {
  const doc = createFeedMarkdownDoc("[ScreenCapture](/repo/My%20App/ScreenCapture.kt#L28-L36)");
  const ref = doc.firstChild?.firstChild;
  expect(ref?.type.name).toBe("file_ref");
  expect(parseWorkspaceFileReferenceHref(ref?.attrs.href)).toEqual({
    path: "/repo/My App/ScreenCapture.kt",
    line: 28,
    endLine: 36,
  });
});
