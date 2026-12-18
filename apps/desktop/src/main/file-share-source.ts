import { constants } from "node:fs";
import { lstat, open, realpath, type FileHandle } from "node:fs/promises";
import path from "node:path";
import type { ShareSource } from "../shared/file-share";

function inside(root: string, target: string) {
  const rel = path.relative(root, target);
  return rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}

export async function identity(file: FileHandle) {
  const stat = await file.stat({ bigint: true });
  if (!stat.isFile()) throw Error("请选择普通文件");
  return {
    size: Number(stat.size),
    identity: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("-"),
  };
}

export async function openSource(input: { path: string; root?: string; identity?: string }) {
  if (!path.isAbsolute(input.path) || (input.root !== undefined && !path.isAbsolute(input.root)))
    throw Error("文件路径无效");
  const target = path.resolve(input.path);
  const root = input.root && (await realpath(input.root));
  const canonical = await realpath(target);
  if (root && (!inside(root, canonical) || !inside(path.resolve(input.root!), target)))
    throw Error("文件不在当前工作区");
  const stat = await lstat(target, { bigint: true });
  if (!stat.isFile()) throw Error("仅支持普通文件，目录和符号链接无法分享");
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const meta = await identity(file);
    if (
      !meta.identity.startsWith([stat.dev, stat.ino, ""].join("-")) ||
      (input.identity !== undefined && meta.identity !== input.identity) ||
      (await realpath(target)) !== canonical
    )
      throw Error("文件已变更，请重新选择");
    const source: ShareSource = {
      path: target,
      ...(input.root ? { root: input.root } : {}),
      name: path.basename(target),
      ...meta,
    };
    return { file, source };
  } catch (error) {
    await file.close();
    throw error;
  }
}

export async function inspectSource(input: Parameters<typeof openSource>[0]) {
  const { file, source } = await openSource(input);
  await file.close();
  return source;
}
