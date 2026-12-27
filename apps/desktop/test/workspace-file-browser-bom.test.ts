import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  readFilePreviewChunk,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "../src/main/workspace-file-browser";

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const PAGE_BYTES = 2 * 1024 * 1024;
let workspacePath = "";

beforeEach(async () => {
  workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "eco-workspace-bom-"));
});

afterEach(async () => {
  await fs.rm(workspacePath, { recursive: true, force: true });
});

async function saveText(filePath: string, content: string) {
  const file = await readWorkspaceFile({ workspacePath, filePath });
  expect(file.kind).toBe("text");
  if (!file.revision) throw new Error("Missing file revision");
  const request = { workspacePath, filePath, content, revision: file.revision };
  return writeWorkspaceFile(request);
}

test("editing BOM UTF-8 preserves exactly the original signature and leading content characters", async () => {
  const filePath = path.join(workspacePath, "bom.txt");
  await fs.writeFile(filePath, Buffer.concat([BOM, Buffer.from("old")]));
  await saveText(filePath, "新内容");
  expect(await fs.readFile(filePath)).toEqual(Buffer.concat([BOM, Buffer.from("新内容")]));

  // One encoding signature followed by a genuine U+FEFF in the file content.
  await fs.writeFile(filePath, Buffer.concat([BOM, Buffer.from("\ufeff你好\r\n")]));
  const initial = await readWorkspaceFile({ workspacePath, filePath });
  expect(initial).toMatchObject({ kind: "text", content: "\ufeff你好\r\n", utf8Bom: true });

  const content = "\ufeff编辑后😀\r\n";
  const saved = await saveText(filePath, content);
  const expected = Buffer.concat([BOM, Buffer.from(content)]);
  expect(saved.size).toBe(expected.length);
  expect(await fs.readFile(filePath)).toEqual(expected);
  expect(await readWorkspaceFile({ workspacePath, filePath })).toMatchObject({
    kind: "text",
    content,
    utf8Bom: true,
  });

  const raw = await readFilePreviewChunk({ filePath });
  expect(Buffer.from(raw.data, "base64")).toEqual(expected);
  expect(raw.nextOffset).toBe(expected.length);

  await saveText(filePath, "");
  expect(await fs.readFile(filePath)).toEqual(BOM);
  expect(await readWorkspaceFile({ workspacePath, filePath })).toMatchObject({
    kind: "text",
    content: "",
    utf8Bom: true,
    size: BOM.length,
  });
});

test("editing ordinary UTF-8 and empty files does not insert or strip user characters", async () => {
  for (const original of ["无 BOM", ""]) {
    const filePath = path.join(workspacePath, original ? "plain.txt" : "empty.txt");
    await fs.writeFile(filePath, original);
    expect(await readWorkspaceFile({ workspacePath, filePath })).toMatchObject({
      kind: "text",
      content: original,
      utf8Bom: false,
    });
    await saveText(filePath, "新内容");
    expect(await fs.readFile(filePath)).toEqual(Buffer.from("新内容"));
    await saveText(filePath, "");
    expect(await fs.readFile(filePath)).toEqual(Buffer.alloc(0));
    await saveText(filePath, "\ufeff用户输入");
    // U+FEFF entered by the user must appear once, not be stripped or doubled.
    expect(await fs.readFile(filePath)).toEqual(Buffer.from("\ufeff用户输入"));
  }
});

test("a BOM-prefixed ASCII page advances by raw bytes, preserving a U+FEFF at the next page start", async () => {
  const filePath = path.join(workspacePath, "pages.txt");
  const firstContent = "a".repeat(PAGE_BYTES - BOM.length);
  const tail = "\ufefftail";
  await fs.writeFile(filePath, Buffer.concat([BOM, Buffer.from(firstContent + tail)]));
  const first = await readWorkspaceFile({ workspacePath, filePath });
  expect(first.kind).toBe("text");
  expect(first.content).toBe(firstContent);
  expect(first.truncated).toBe(true);
  expect(first.nextOffset).toBe(PAGE_BYTES);
  expect(first.utf8Bom).toBe(true);
  if (first.nextOffset === undefined || !first.revision) throw new Error("Missing continuation metadata");
  const next = await readWorkspaceFile({
    workspacePath,
    filePath,
    offset: first.nextOffset,
    revision: first.revision,
  });
  expect(next).toMatchObject({ kind: "text", content: tail, utf8Bom: true });
  expect(next.nextOffset).toBeUndefined();
  expect(next.truncated).toBeUndefined();
});

test("large multibyte files with or without BOM use exact UTF-8 byte boundaries for every page", async () => {
  const content = `${"汉".repeat(1_400_000)}😀最后`;
  for (const bom of [true, false]) {
    const filePath = path.join(workspacePath, bom ? "chinese-bom.txt" : "chinese.txt");
    const bytes = Buffer.concat([bom ? BOM : Buffer.alloc(0), Buffer.from(content)]);
    await fs.writeFile(filePath, bytes);
    let offset = 0;
    let revision: string | undefined;
    const pages: string[] = [];
    for (let pageNumber = 0; pageNumber < 4; pageNumber += 1) {
      const page = await readWorkspaceFile({
        workspacePath,
        filePath,
        offset,
        ...(revision ? { revision } : {}),
      });
      expect(page.kind).toBe("text");
      expect(page.utf8Bom).toBe(bom);
      expect(page.content).not.toContain("\ufffd");
      revision = page.revision;
      if (page.content === undefined) throw new Error("Missing text from read");
      const pageContent = page.content;
      pages.push(pageContent);
      const consumed = Buffer.byteLength(pageContent, "utf8") + (offset === 0 && bom ? BOM.length : 0);
      expect(consumed).toBeGreaterThan(0);
      expect(consumed).toBeLessThanOrEqual(PAGE_BYTES);
      if (page.nextOffset === undefined) {
        expect(offset + consumed).toBe(bytes.length);
        break;
      }
      expect(page.nextOffset).toBe(offset + consumed);
      expect(page.nextOffset).toBeLessThan(bytes.length);
      offset = page.nextOffset;
    }
    expect(pages.join("")).toBe(content);
    expect(pages.length).toBe(3);
  }
});

test("concurrent offset reads preserve page-start U+FEFF and distinguish BOM metadata", async () => {
  const filePath = path.join(workspacePath, "bom.txt");
  const plainPath = path.join(workspacePath, "plain.txt");
  await fs.writeFile(filePath, Buffer.concat([BOM, Buffer.from("abc\ufeff汉")]));
  await fs.writeFile(plainPath, "abc\ufeff汉");

  const [initial, bomChunk, plainChunk] = await Promise.all([
    readWorkspaceFile({ workspacePath, filePath }),
    readWorkspaceFile({ workspacePath, filePath, offset: 6 }),
    readWorkspaceFile({ workspacePath, filePath: plainPath, offset: 3 }),
  ]);
  expect(initial).toMatchObject({ kind: "text", content: "abc\ufeff汉", utf8Bom: true });
  expect(bomChunk).toMatchObject({ kind: "text", content: "\ufeff汉", utf8Bom: true });
  expect(plainChunk).toMatchObject({ kind: "text", content: "\ufeff汉", utf8Bom: false });
  if (!initial.revision) throw new Error("Missing file revision");
  const end = await readWorkspaceFile({
    workspacePath,
    filePath,
    offset: initial.size,
    revision: initial.revision,
  });
  expect(end).toMatchObject({ kind: "text", content: "", utf8Bom: true });
  expect(end.nextOffset).toBeUndefined();
  expect((await readWorkspaceFile({ workspacePath, filePath, offset: 1 })).kind).toBe("unsupported");
  for (const offset of [-1, 1.5, initial.size + 1]) {
    await expect(readWorkspaceFile({ workspacePath, filePath, offset })).rejects.toThrow(
      "Invalid file offset",
    );
  }
});

test("BOM-aware conditional saves use the persisted bytes and never save over a stale encoding revision", async () => {
  const filePath = path.join(workspacePath, "encoding-change.txt");
  await fs.writeFile(filePath, Buffer.concat([BOM, Buffer.from("abc")]));
  const base = await readWorkspaceFile({ workspacePath, filePath });
  if (!base.revision) throw new Error("Missing file revision");
  // Preserve the byte length and restore mtime, but replace the encoding signature.
  const before = await fs.stat(filePath);
  const external = Buffer.from("abcdef");
  await fs.writeFile(filePath, external);
  await fs.utimes(filePath, before.atime, before.mtime);
  await expect(writeWorkspaceFile({ workspacePath, filePath, content: "draft", revision: base.revision }))
    .rejects.toThrow("WORKSPACE_FILE_REVISION_CONFLICT");
  expect(await fs.readFile(filePath)).toEqual(external);

  await fs.writeFile(filePath, Buffer.concat([BOM, Buffer.from("abc")]));
  const first = await saveText(filePath, "😀".repeat(17000));
  expect(first.revision).toBe((await readWorkspaceFile({ workspacePath, filePath })).revision);
  expect(first.size).toBe(BOM.length + 17000 * 4);
  const second = await writeWorkspaceFile({ workspacePath, filePath, content: "再次保存", revision: first.revision });
  expect(await fs.readFile(filePath)).toEqual(Buffer.concat([BOM, Buffer.from("再次保存")]));
  expect(second.revision).toBe((await readWorkspaceFile({ workspacePath, filePath })).revision);
});
