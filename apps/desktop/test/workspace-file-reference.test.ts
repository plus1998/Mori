import { describe, expect, test } from "bun:test";
import {
  decodeWorkspaceFileReference,
  encodeWorkspaceFileReference,
  fileAttachmentToken,
  formatWorkspaceFileReferenceLabel,
  isAbsoluteLocalFilePath,
  isWorkspacePathContained,
  linkifyWorkspaceFileReferences,
  parseFileAttachmentPath,
  parseWorkspaceFileReference,
  parseWorkspaceFileReferenceHref,
  workspaceFileExtensionBadge,
  workspaceFileReferenceRemarkPlugin,
} from "../src/renderer/workspace-file-reference";

describe("workspace file references", () => {
  test("formats display labels and extension badges for feed links", () => {
    expect(formatWorkspaceFileReferenceLabel({ path: "/tmp/example.ts", line: 1767 })).toBe(
      "example.ts (line 1767)",
    );
    expect(formatWorkspaceFileReferenceLabel({ path: String.raw`C:\work\App.tsx` })).toBe("App.tsx");
    expect(workspaceFileExtensionBadge("/tmp/example.ts")).toBe("ts");
    expect(workspaceFileExtensionBadge("/tmp/App.tsx")).toBe("tsx");
    expect(workspaceFileExtensionBadge("/tmp/Makefile")).toBe("file");
  });

  test("builds and validates @file attachment tokens", () => {
    expect(fileAttachmentToken("/tmp/a.ts")).toBe("@file{/tmp/a.ts}");
    expect(parseFileAttachmentPath("/tmp/a.ts")).toBe("/tmp/a.ts");
    expect(parseFileAttachmentPath(String.raw`C:\work\My File.ts`)).toBe(
      String.raw`C:\work\My File.ts`,
    );
    expect(parseFileAttachmentPath("relative/a.ts")).toBeUndefined();
    expect(parseFileAttachmentPath("//")).toBeUndefined();
    expect(parseFileAttachmentPath("//server/share/a.ts")).toBeUndefined();
    expect(isAbsoluteLocalFilePath("/tmp/a.ts")).toBe(true);
    expect(isAbsoluteLocalFilePath("relative/a.ts")).toBe(false);
    expect(isAbsoluteLocalFilePath("//")).toBe(false);
    expect(isAbsoluteLocalFilePath("//example.com/a.ts")).toBe(false);
    expect(isAbsoluteLocalFilePath("///tmp/a.ts")).toBe(false);
  });

  test("parses unix and windows paths with positive locations", () => {
    expect(parseWorkspaceFileReference("/tmp/example.ts:12:4")).toEqual({
      path: "/tmp/example.ts",
      line: 12,
      column: 4,
    });
    expect(parseWorkspaceFileReference(String.raw`C:\work\example.ts:8`)).toEqual({
      path: String.raw`C:\work\example.ts`,
      line: 8,
    });
    expect(parseWorkspaceFileReference("/tmp/example.ts:0")).toBeUndefined();
  });

  test("round trips encoded references and rejects urls", () => {
    const reference = { path: "/tmp/example.ts", line: 2, column: 3 };
    expect(decodeWorkspaceFileReference(encodeWorkspaceFileReference(reference))).toEqual(reference);
    expect(parseWorkspaceFileReference("https://example.com/a.ts")).toBeUndefined();
    expect(parseWorkspaceFileReference("file:///tmp/example.ts")).toBeUndefined();
    expect(parseWorkspaceFileReference("//")).toBeUndefined();
    expect(parseWorkspaceFileReference("//comment")).toBeUndefined();
    expect(parseWorkspaceFileReference("//example.com/a.ts")).toBeUndefined();
    expect(parseWorkspaceFileReference("///tmp/example.ts")).toBeUndefined();
  });

  test("recognizes encoded absolute markdown hrefs without intercepting web links", () => {
    expect(parseWorkspaceFileReferenceHref("/repo/My%20File.ts:12:3")).toEqual({
      path: "/repo/My File.ts",
      line: 12,
      column: 3,
    });
    expect(parseWorkspaceFileReferenceHref(String.raw`C:\repo\App.tsx:8`)).toEqual({
      path: String.raw`C:\repo\App.tsx`,
      line: 8,
    });
    expect(parseWorkspaceFileReferenceHref("https://example.com/a.ts")).toBeUndefined();
    expect(parseWorkspaceFileReferenceHref("//example.com/a.ts")).toBeUndefined();
    expect(parseWorkspaceFileReferenceHref("%E0%A4%A")).toBeUndefined();
  });

  test("decodes local file URLs and validates line fragments", () => {
    expect(parseWorkspaceFileReferenceHref("file:///repo/My%20%23%20File.ts#L12-L18")).toEqual({
      path: "/repo/My # File.ts",
      line: 12,
      endLine: 18,
    });
    expect(parseWorkspaceFileReferenceHref("file://localhost/C:/repo/App.tsx#L8C2")).toEqual({
      path: "C:/repo/App.tsx",
      line: 8,
      column: 2,
    });
    for (const href of [
      "file://server/share/a.ts#L4",
      "file:////server/share/a.ts",
      "file:///%2fserver/share/a.ts",
      "file:///repo/a%00.ts",
      "file:///repo/a.ts#L0",
      "file:///repo/a.ts#L12-L3",
      "file:///repo/a.ts#L99999999999999999",
    ]) expect(parseWorkspaceFileReferenceHref(href)).toBeUndefined();
  });

  test("linkifies text while preserving punctuation", () => {
    expect(linkifyWorkspaceFileReferences("See /tmp/example.ts:7, then continue.")).toEqual([
      { type: "text", value: "See " },
      {
        type: "link",
        value: "/tmp/example.ts:7",
        reference: { path: "/tmp/example.ts", line: 7 },
      },
      { type: "text", value: ", then continue." },
    ]);
    expect(linkifyWorkspaceFileReferences("https://example.com/a.ts file:///tmp/a.ts")).toEqual([
      { type: "text", value: "https://example.com/a.ts file:///tmp/a.ts" },
    ]);
    expect(
      linkifyWorkspaceFileReferences(
        "用 // 写注释，//foo/bar、///tmp/a.ts、ws://localhost:8080/ws 和 file:///C:/repo/App.tsx 都不是裸路径",
      ),
    ).toEqual([
      {
        type: "text",
        value:
          "用 // 写注释，//foo/bar、///tmp/a.ts、ws://localhost:8080/ws 和 file:///C:/repo/App.tsx 都不是裸路径",
      },
    ]);
    expect(linkifyWorkspaceFileReferences("输入/输出/缓存明细和事件时间继续作为次级信息展示。")).toEqual([
      { type: "text", value: "输入/输出/缓存明细和事件时间继续作为次级信息展示。" },
    ]);
  });

  test("linkifies @file attachment tokens before bare paths", () => {
    expect(linkifyWorkspaceFileReferences("See @file{/tmp/example.ts} please")).toEqual([
      { type: "text", value: "See " },
      {
        type: "link",
        value: "@file{/tmp/example.ts}",
        reference: { path: "/tmp/example.ts" },
      },
      { type: "text", value: " please" },
    ]);
    expect(
      linkifyWorkspaceFileReferences(String.raw`Also @file{C:\work\My File.ts} and /tmp/b.ts`),
    ).toEqual([
      { type: "text", value: "Also " },
      {
        type: "link",
        value: String.raw`@file{C:\work\My File.ts}`,
        reference: { path: String.raw`C:\work\My File.ts` },
      },
      { type: "text", value: " and " },
      {
        type: "link",
        value: "/tmp/b.ts",
        reference: { path: "/tmp/b.ts" },
      },
    ]);
    expect(linkifyWorkspaceFileReferences("@file{relative/path.ts}")).toEqual([
      { type: "text", value: "@file{relative/path.ts}" },
    ]);
  });

  test("checks lexical workspace containment across separators", () => {
    expect(isWorkspacePathContained("/workspace/project", "/workspace/project/src/a.ts")).toBe(true);
    expect(isWorkspacePathContained("/workspace/project", "/workspace/project-old/a.ts")).toBe(false);
    expect(isWorkspacePathContained(String.raw`C:\Project`, String.raw`c:\project\src\a.ts`)).toBe(true);
  });

  test("only transforms ordinary text nodes in the markdown AST", () => {
    const text = { type: "text", value: "See /tmp/example.ts:7" };
    const inlineCode = { type: "inlineCode", value: "/tmp/inline.ts" };
    const code = { type: "code", value: "/tmp/fenced.ts" };
    const link = {
      type: "link",
      url: "https://example.com",
      children: [{ type: "text", value: "/tmp/linked.ts" }],
    };
    const tree = { type: "root", children: [text, inlineCode, code, link] };

    workspaceFileReferenceRemarkPlugin()(tree);

    expect(tree.children.some((node) => node.type === "link" && node.url?.startsWith("eco-file:"))).toBe(
      true,
    );
    expect(tree.children.find((node) => node.type === "inlineCode")).toEqual(inlineCode);
    expect(tree.children.find((node) => node.type === "code")).toEqual(code);
    expect(tree.children.find((node) => node.type === "link" && node.url === link.url)).toEqual(link);
  });

  test("rejects malicious encoded references", () => {
    const payload = encodeURIComponent(JSON.stringify({ path: "javascript:alert(1)", line: 1 }));
    expect(decodeWorkspaceFileReference(payload)).toBeUndefined();
    expect(
      decodeWorkspaceFileReference(encodeURIComponent(JSON.stringify({ path: "//server/share" }))),
    ).toBeUndefined();
    expect(
      decodeWorkspaceFileReference(encodeURIComponent(JSON.stringify({ path: "/tmp/a", line: 0 }))),
    ).toBeUndefined();
  });
});
