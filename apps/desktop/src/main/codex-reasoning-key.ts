import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { link, mkdir, open, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const KEY_BYTES = 32;

async function readKey(file: string): Promise<Buffer> {
  const fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size !== KEY_BYTES || (process.platform !== "win32" && (stat.mode & 0o077) !== 0))
      throw new Error("Invalid local Codex reasoning key");
    const key = Buffer.alloc(KEY_BYTES);
    if ((await fd.read(key, 0, KEY_BYTES, 0)).bytesRead !== KEY_BYTES)
      throw new Error("Invalid local Codex reasoning key");
    return key;
  } finally {
    await fd.close();
  }
}

/** Local machine key; no API credential, protected reasoning, or route data is persisted here. */
export async function loadCodexReasoningKey(dataDir: string): Promise<Buffer> {
  await mkdir(dataDir, { recursive: true });
  const file = path.join(dataDir, "codex-reasoning-key.v1");
  try {
    return await readKey(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const temporary = file + "." + randomBytes(16).toString("hex");
  await writeFile(temporary, randomBytes(KEY_BYTES), { mode: 0o600, flag: "wx" });
  try {
    // Publish a complete key without replacing one created by another instance.
    try {
      await link(temporary, file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return await readKey(file);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}
