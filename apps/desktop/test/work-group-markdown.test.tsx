import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkGroupMarkdown } from "../src/renderer/WorkGroupMarkdown";

test("work group text uses passive semantic Markdown for common conversational syntax", () => {
  const source = "已补接 `main` 并 **未部署上线**：\n\n- **合并方式**：Fast-forward\n- *同步状态*：正常\n\n3. 第三项\n4. 第四项\n\n> 引用说明\n\n```sh\nprintf '<unsafe>'\n```\n\n第一行\n第二行\n\n## 标题";
  const rendered = renderToStaticMarkup(<WorkGroupMarkdown text={source}/>);
  expect(rendered).toContain("<code>main</code>");
  expect(rendered).toContain("<strong>未部署上线</strong>");
  expect(rendered).toContain("<ul><li><strong>合并方式</strong>：Fast-forward</li><li><em>同步状态</em>：正常</li></ul>");
  expect(rendered).toContain('<ol start="3"><li>第三项</li><li>第四项</li></ol>');
  expect(rendered).toContain("<blockquote><p>引用说明</p></blockquote>");
  expect(rendered).toContain("<pre><code>printf &#x27;&lt;unsafe&gt;&#x27;\n</code></pre>");
  expect(rendered).toContain("第一行<br/>第二行");
  expect(rendered).toContain("<h2>标题</h2>");
  expect(rendered).not.toContain("**未部署上线**");
});

test("external group Markdown never builds an actionable link, HTML, resource, workspace or custom URL", () => {
  const source = [
    "**仍然安全加粗**",
    "[普通链接](https://example.invalid/probe) ![远端图](https://example.invalid/pixel.png)",
    "[脚本](javascript:alert(1)) [本地](file:///PRIVATE/path) [data](data:text/html,payload) [blob](blob:https://example.invalid/123)",
    "[工作区](eco-workspace://private) [应用](app://private) ![本地图](file:///PRIVATE/image.png)",
    "<script>window.__GROUP_MARKDOWN_EXECUTED=true</script>",
    '<img src="https://example.invalid/raw.png" onerror="alert(1)"> <iframe src="https://example.invalid/frame"></iframe>',
    '<a href="https://example.invalid/raw-link">raw</a> <https://example.invalid/auto>',
    "[reference]: https://example.invalid/reference", "[ref][reference]",
  ].join("\n\n");
  const rendered = renderToStaticMarkup(<WorkGroupMarkdown text={source}/>);
  expect(rendered).toContain("<strong>仍然安全加粗</strong>");
  expect(rendered).toContain("[普通链接](https://example.invalid/probe)");
  expect(rendered).toContain("![远端图](https://example.invalid/pixel.png)");
  expect(rendered).toContain("[脚本](javascript:alert(1))");
  expect(rendered).toContain("[本地](file:///PRIVATE/path)");
  expect(rendered).toContain("[blob](blob:https://example.invalid/123)");
  expect(rendered).toContain("[工作区](eco-workspace://private)");
  expect(rendered).toContain("&lt;script&gt;window.__GROUP_MARKDOWN_EXECUTED=true&lt;/script&gt;");
  expect(rendered).toContain("&lt;img src=");
  expect(rendered).toContain("&lt;iframe src=");
  expect(rendered).toContain("&lt;https://example.invalid/auto&gt;");
  expect(rendered).toContain("[reference]: https://example.invalid/reference");
  // Only escaped literal text may contain src/href/onerror. No element opening
  // tag or real attribute can trigger a browser, resource, file or action.
  expect(rendered).not.toMatch(/<(?:a|img|iframe|script|object|embed|form|input|video|audio|svg|style|link)\b/i);
  expect(rendered).not.toMatch(/<[^>]+\s(?:src|href|onerror|onclick|style)=/i);
});

test("recalled and attachment labels, long plain text and Japanese/Chinese punctuation remain readable",()=>{
  for(const text of ["[已发送图片]","[已发送文件]","回复已撤回","前文**显示信息**（状态）","普通文本："+"长标识-".repeat(250)]){
    const rendered=renderToStaticMarkup(<WorkGroupMarkdown text={text}/>);
    expect(rendered).toContain(text.includes("**")?"<strong>显示信息</strong>":text);
    expect(rendered).not.toContain("<img");
  }
});


test("built-in tables and strikethrough render only fixed safe elements, never token style attributes",()=>{
  const source="~~旧结论~~\n\n|事项|状态|\n|:---|---:|\n|复核|**完成**|";
  const rendered=renderToStaticMarkup(<WorkGroupMarkdown text={source}/>);
  expect(rendered).toContain("<s>旧结论</s>");
  expect(rendered).toContain('<div class="work-group-markdown-table" tabindex="0"><table><thead><tr><th>事项</th><th>状态</th></tr></thead><tbody><tr><td>复核</td><td><strong>完成</strong></td></tr></tbody></table></div>');
  expect(rendered).not.toContain("style=");
});

test("deep nesting fails closed to the complete original message",()=>{
  const source="> ".repeat(40)+"深层末尾必须保留";
  const rendered=renderToStaticMarkup(<WorkGroupMarkdown text={source}/>);
  expect(rendered).toBe(source.replaceAll(">","&gt;"));
});
