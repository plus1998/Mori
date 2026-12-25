import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createFeedMarkdownDoc } from "../src/renderer/prosemirror/feed-markdown";
import { createWorkspacePathNodeView } from "../src/renderer/prosemirror/workspace-path-node-view";
import type { WorkspacePathInfo } from "../src/shared/ipc";

class FakeElement {
  readonly tagName: string;
  className = "";
  title = "";
  src = "";
  alt = "";
  width = 0;
  height = 0;
  draggable = true;
  hidden = false;
  dataset: Record<string, string> = {};
  readonly attributes: Record<string, string> = {};
  children: Array<FakeElement | string> = [];

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get textContent(): string {
    return this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("");
  }

  set textContent(value: string) {
    this.children = value ? [value] : [];
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }

  append(...nodes: Array<FakeElement | string>): void {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: Array<FakeElement | string>): void {
    this.children = [...nodes];
  }
}

function findFirstFileRef(text: string, userPrompt = false) {
  const doc = createFeedMarkdownDoc(text, userPrompt);
  let found: import("prosemirror-model").Node | undefined;
  doc.descendants((node) => {
    if (!found && node.type.name === "file_ref") {
      found = node;
    }
  });
  if (!found) throw new Error(`Expected file_ref in: ${text}`);
  return found;
}

const originalDocument = globalThis.document;

beforeEach(() => {
  globalThis.document = {
    createElement: (tag: string) => new FakeElement(tag),
  } as unknown as Document;
});

afterEach(() => {
  globalThis.document = originalDocument;
});

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test("bare path stays plain original text when pre-resolution reports missing, unsupported, or error", async () => {
  for (const scenario of [
    { text: "直接走 /media/activity/templates/* 都是白名单", raw: "/media/activity/templates/*", result: { kind: "missing" as const } },
    { text: "输出到 /dev/null", raw: "/dev/null", result: { kind: "unsupported" as const } },
    { text: "读取 /var/root/secret", raw: "/var/root/secret", error: new Error("EACCES") },
  ]) {
    const node = findFirstFileRef(scenario.text, true);
    const inspectWorkspacePath = mock(async (): Promise<WorkspacePathInfo> => {
      if ("error" in scenario && scenario.error) throw scenario.error;
      return { path: String(node.attrs.path), kind: scenario.result!.kind };
    });

    const view = createWorkspacePathNodeView({
      node,
      reference: { path: String(node.attrs.path) },
      href: String(node.attrs.href),
      title: String(node.attrs.path),
      rawText: String(node.attrs.rawText),
      api: { inspectWorkspacePath },
    });
    const dom = view.dom as unknown as FakeElement;

    expect(dom.tagName).toBe("SPAN");
    expect(dom.className).toBe("markdown-file-ref-raw");
    expect(dom.dataset.ecoPathKind).toBe("unresolved");
    expect(dom.textContent).toBe(scenario.raw);

    await flushMicrotasks();

    expect(dom.tagName).toBe("SPAN");
    expect(dom.textContent).toBe(scenario.raw);
    expect(dom.children.every((child) => typeof child === "string")).toBe(true);
    expect(dom.dataset.ecoPathKind).toBe("error" in scenario ? "error" : scenario.result!.kind);
  }
});

test("bare path upgrades to clickable file or directory chip only after filesystem confirms it exists", async () => {
  const fileNode = findFirstFileRef("检查 /repo/src/App.tsx:12", true);
  let resolveFile!: (info: WorkspacePathInfo) => void;
  const fileApi = {
    inspectWorkspacePath: mock(() => new Promise<WorkspacePathInfo>((resolve) => { resolveFile = resolve; })),
  };

  const fileView = createWorkspacePathNodeView({
    node: fileNode,
    reference: { path: "/repo/src/App.tsx", line: 12 },
    href: "/repo/src/App.tsx:12",
    title: "/repo/src/App.tsx:12",
    rawText: "/repo/src/App.tsx:12",
    api: fileApi,
  });
  const fileDom = fileView.dom as unknown as FakeElement;
  expect(fileDom.textContent).toBe("/repo/src/App.tsx:12");
  expect(fileDom.children.every((child) => typeof child === "string")).toBe(true);

  resolveFile({ path: "/repo/src/App.tsx", kind: "file" });
  await Promise.resolve();
  await Promise.resolve();

  expect(fileDom.dataset.ecoPathKind).toBe("file");
  const anchor = fileDom.children[0] as FakeElement;
  expect(anchor.tagName).toBe("A");
  expect(anchor.className).toBe("markdown-file-ref");
  expect(anchor.getAttribute("href")).toBe("/repo/src/App.tsx:12");
  expect(anchor.title).toBe("/repo/src/App.tsx:12");
  const icon = anchor.children[0] as FakeElement;
  expect(icon.tagName).toBe("IMG");
  expect(icon.hidden).toBe(false);
  expect(icon.src).toContain("react_ts");
  const label = anchor.children[1] as FakeElement;
  expect(label.textContent).toBe("App.tsx (line 12)");

  const dirNode = findFirstFileRef("目录 /repo/apps", false);
  const dirView = createWorkspacePathNodeView({
    node: dirNode,
    reference: { path: "/repo/apps" },
    href: "/repo/apps",
    title: "/repo/apps",
    rawText: "/repo/apps",
    api: {
      inspectWorkspacePath: mock(async () => ({ path: "/repo/apps", kind: "directory" as const })),
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  const dirAnchor = (dirView.dom as unknown as FakeElement).children[0] as FakeElement;
  expect((dirAnchor.children[0] as FakeElement).src).toContain("folder");
  expect((dirAnchor.children[1] as FakeElement).textContent).toBe("apps");
});

test("bare path stays plain text when desktop inspector API is unavailable or view is destroyed before resolution", async () => {
  const node = findFirstFileRef("路径 /repo/a.ts");
  const noApiView = createWorkspacePathNodeView({
    node,
    reference: { path: "/repo/a.ts" },
    href: "/repo/a.ts",
    title: "/repo/a.ts",
    rawText: "/repo/a.ts",
    api: undefined,
  });
  expect((noApiView.dom as unknown as FakeElement).textContent).toBe("/repo/a.ts");
  expect((noApiView.dom as unknown as FakeElement).dataset.ecoPathKind).toBe("unresolved");

  let resolve!: (info: WorkspacePathInfo) => void;
  const pendingView = createWorkspacePathNodeView({
    node,
    reference: { path: "/repo/a.ts" },
    href: "/repo/a.ts",
    title: "/repo/a.ts",
    rawText: "/repo/a.ts",
    api: { inspectWorkspacePath: mock(() => new Promise<WorkspacePathInfo>((r) => { resolve = r; })) },
  });
  pendingView.destroy?.();
  resolve({ path: "/repo/a.ts", kind: "file" });
  await Promise.resolve();
  await Promise.resolve();
  expect((pendingView.dom as unknown as FakeElement).textContent).toBe("/repo/a.ts");
  expect((pendingView.dom as unknown as FakeElement).children.every((child) => typeof child === "string")).toBe(true);
});

test("node view reuses identical file_ref attrs during streaming updates and preserves explicit file links", async () => {
  const explicitNode = findFirstFileRef("[AGENTS.md](file:///repo/AGENTS.md#L15-L19)");
  const sameNode = findFirstFileRef("[AGENTS.md](file:///repo/AGENTS.md#L15-L19)");
  const differentNode = findFirstFileRef("[README.md](file:///repo/README.md)");

  const view = createWorkspacePathNodeView({
    node: explicitNode,
    reference: { path: "/repo/AGENTS.md", line: 15, endLine: 19 },
    href: String(explicitNode.attrs.href),
    title: "/repo/AGENTS.md:15–19",
    rawText: null,
    api: {
      inspectWorkspacePath: mock(async () => ({ path: "/repo/AGENTS.md", kind: "missing" as const })),
    },
  });
  const dom = view.dom as unknown as FakeElement;
  expect(dom.tagName).toBe("A");
  expect((dom.children[0] as FakeElement).hidden).toBe(true);

  await Promise.resolve();
  await Promise.resolve();
  expect(dom.dataset.ecoPathKind).toBe("missing");
  expect((dom.children[0] as FakeElement).hidden).toBe(true);
  expect(view.update?.(sameNode, [], {} as never)).toBe(true);
  expect(view.update?.(differentNode, [], {} as never)).toBe(false);
});
