import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  detectSupportedImageMimeTypeFromFile,
} from "@earendil-works/pi-coding-agent";
import { createPiScopedFileOperations } from "../src/pi-workspace-file-operations.js";

test("managed PI uses the native file tools with checked worktree I/O", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "mori-pi-workspace-"));
  try {
    const cwd = path.join(folder, "worktree");
    await mkdir(cwd);
    const scope = await createPiScopedFileOperations(cwd, detectSupportedImageMimeTypeFromFile);
    const write = createWriteToolDefinition(cwd, { operations: scope.write });
    const edit = createEditToolDefinition(cwd, { operations: scope.edit });
    const read = createReadToolDefinition(cwd, { operations: scope.read(true) });
    const target = path.join(cwd, "reports", "draft.txt");
    const ctx = { cwd } as Parameters<typeof write.execute>[4];
    await write.execute("write", { path: "reports/draft.txt", content: "draft\n" }, undefined, undefined, ctx);
    await edit.execute("edit", { path: target, edits: [{ oldText: "draft", newText: "ready" }] }, undefined, undefined, ctx);
    expect((await read.execute("read", { path: target }, undefined, undefined, ctx)).content).toEqual([
      { type: "text", text: "ready\n" },
    ]);
    expect(await readFile(target, "utf8")).toBe("ready\n");
    // Uniform contract: a separately authorized file-tool implementation receives an absolute target.
    await expect(scope.read(true).access("reports/draft.txt")).rejects.toThrow("工作树");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
