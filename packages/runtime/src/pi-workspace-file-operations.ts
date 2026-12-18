import type { EditOperations, ReadOperations, WriteOperations } from "@earendil-works/pi-coding-agent";
import { constants } from "node:fs";
import { access, lstat, mkdir, open, realpath } from "node:fs/promises";
import path from "node:path";
import { IMAGE_READ_DISABLED_REASON, isNativeImageFile } from "./native-image-read.js";

const WORKSPACE_SCOPE_ERROR = "此 SubAgent 的文件访问限于当前工作树。";

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/**
 * The SDK passes its final resolved target to these operations. Never approve
 * an input spelling and then let a different normalizer determine the I/O.
 * This is a file-tool boundary, not an OS sandbox for shell/MCP processes.
 */
export async function createPiScopedFileOperations(
  cwd: string,
  detectSupportedImage: NonNullable<ReadOperations["detectImageMimeType"]>,
): Promise<{ read: (withoutImages: boolean) => ReadOperations; edit: EditOperations; write: WriteOperations }> {
  const root = await realpath(cwd);
  const noFollow = constants.O_NOFOLLOW ?? 0;

  // For a not-yet-created output, append the missing suffix to the checked
  // real directory. Reject dangling links and never do I/O with source spelling.
  async function targetFor(resolved: string): Promise<string> {
    if (!path.isAbsolute(resolved)) throw new Error(WORKSPACE_SCOPE_ERROR);
    let current = path.normalize(resolved);
    const missing: string[] = [];
    for (;;) {
      let canonical: string;
      try {
        canonical = await realpath(current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        try {
          if ((await lstat(current)).isSymbolicLink()) throw new Error(WORKSPACE_SCOPE_ERROR);
        } catch (statError) {
          if ((statError as NodeJS.ErrnoException).code !== "ENOENT") throw statError;
        }
        const parent = path.dirname(current);
        if (parent === current) throw new Error(WORKSPACE_SCOPE_ERROR);
        missing.unshift(path.basename(current));
        current = parent;
        continue;
      }
      const target = path.join(canonical, ...missing);
      if (!inside(root, target)) throw new Error(WORKSPACE_SCOPE_ERROR);
      return target;
    }
  }

  async function readFile(resolved: string): Promise<Buffer> {
    const file = await open(await targetFor(resolved), constants.O_RDONLY | noFollow);
    try { return await file.readFile(); } finally { await file.close(); }
  }

  async function writeFile(resolved: string, content: string): Promise<void> {
    const file = await open(
      await targetFor(resolved),
      constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | noFollow,
    );
    try { await file.writeFile(content, "utf-8"); } finally { await file.close(); }
  }

  return {
    read: withoutImages => ({
      access: async resolved => access(await targetFor(resolved), constants.R_OK),
      readFile,
      async *createReadStream(resolved) {
        const file = await open(await targetFor(resolved), constants.O_RDONLY | noFollow);
        try {
          const stats = await file.stat();
          const end = stats.isFile() && stats.size > 0 ? stats.size - 1 : undefined;
          yield* file.createReadStream({ end, autoClose: false });
        } finally {
          await file.close();
        }
      },
      detectImageMimeType: async resolved => {
        const target = await targetFor(resolved);
        if (withoutImages && await isNativeImageFile(target, root)) {
          throw new Error(IMAGE_READ_DISABLED_REASON);
        }
        return detectSupportedImage(target);
      },
    }),
    edit: {
      access: async resolved => access(await targetFor(resolved), constants.W_OK),
      readFile,
      writeFile,
    },
    write: {
      mkdir: async resolved => { await mkdir(await targetFor(resolved), { recursive: true }); },
      writeFile,
    },
  };
}
