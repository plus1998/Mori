import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import path from "node:path";
import type { ApprovalPlannedAction } from "./eco-approval-evidence";

export const MAX_REVIEW_QUERIES = 4;
export const REVIEW_TOOLS = ["read_file", "list_directory", "search"] as const;
export interface ReviewQuery {
  tool: (typeof REVIEW_TOOLS)[number];
  path: string;
  query: string;
}

type Observation = { tool: ReviewQuery["tool"]; path: string } & (
  | { data: string | Awaited<ReturnType<typeof scan>> }
  | { error: string }
);

const MAX_BYTES = 16_384;
const SENSITIVE =
  /^(?:\.|node_modules$|id_(?:rsa|ed25519|ecdsa)|credentials|secrets?|kubeconfig|npmrc|netrc)|\.(?:pem|key|p12|pfx|kdbx|jks|der|env)$/i;
const SECRET =
  /-----BEGIN [^-]*PRIVATE KEY-----|(?:password|passwd|api[_-]?key|(?:access[_-]?)?token|secret|authorization)["']?\s*[:=]\s*(?:["'`][^"'\n`]{4,}|[A-Za-z0-9_-]{12,})|\b(?:sk-[\w-]{20,}|gh[pousr]_[\w]{20,}|AKIA[A-Z0-9]{16}|Bearer\s+[\w.-]{12,})/i;

function inside(root: string, file: string) {
  const relative = path.relative(root, file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// Only expose text inside this approval's workspace. Reject links, special files and ambiguous paths.
async function checkedPath(root: string, file: string) {
  if (
    !inside(root, file) ||
    path
      .relative(root, file)
      .split(path.sep)
      .some((name) => SENSITIVE.test(name))
  ) {
    throw new Error("blocked");
  }
  const canonical = path.join(await realpath(root), path.relative(root, file));
  if ((await realpath(file)) !== canonical) throw new Error("blocked");
  return canonical;
}

async function readText(root: string, file: string) {
  const target = await checkedPath(root, file);
  const before = await lstat(target);
  if (!before.isFile() || before.nlink !== 1 || before.size > MAX_BYTES) throw new Error("unsupported");
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const current = await handle.stat();
    if (
      before.ino !== current.ino ||
      before.dev !== current.dev ||
      current.nlink !== 1 ||
      !current.isFile() ||
      (await checkedPath(root, file)) !== target
    )
      throw new Error("blocked");
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_BYTES || bytesRead !== current.size) throw new Error("unsupported");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, bytesRead));
    if (text.includes("\0") || SECRET.test(text)) throw new Error("blocked");
    return text;
  } finally {
    await handle.close();
  }
}

// Bounded literal search. Return locations, never dump matching source lines into the conversation.
async function scan(root: string, start: string, query: string, signal: AbortSignal) {
  const pending = [start];
  const items: string[] = [];
  let visited = 0,
    skipped = 0;
  for (const directory of pending) {
    const dir = await opendir(await checkedPath(root, directory));
    for await (const entry of dir) {
      signal.throwIfAborted();
      if (++visited > 400 || items.length >= 40) return { items, skipped, limited: true };
      if (entry.isSymbolicLink() || SENSITIVE.test(entry.name)) {
        skipped++;
        continue;
      }
      const file = path.join(directory, entry.name);
      const name = path.relative(start, file);
      if (!query) items.push(name + (entry.isDirectory() ? "/" : ""));
      else if (entry.isDirectory()) pending.push(file);
      else if (entry.isFile()) {
        try {
          const text = await readText(root, file);
          const index = text.indexOf(query);
          if (index >= 0) items.push(`${name}:${text.slice(0, index).split("\n").length}`);
        } catch {
          skipped++;
        }
      }
    }
  }
  return { items, skipped, limited: false };
}

export class ApprovalInvestigation {
  readonly summary: string[] = [];
  private readonly files = new Map<string, string>();
  private readonly root: string;
  private readonly cwd: string;
  private remaining = 24_000;
  private incomplete = false;

  constructor(
    action: ApprovalPlannedAction,
    private signal: AbortSignal,
    private english: boolean,
  ) {
    this.root = action.workspacePath;
    this.cwd = path.resolve(this.root, action.cwd);
  }

  async investigate({ tool, path: argument, query }: ReviewQuery): Promise<Observation> {
    this.signal.throwIfAborted();
    const file = path.resolve(this.cwd, argument);
    const name = inside(this.root, file) ? path.relative(this.root, file) || "." : "…";
    const label = name.replace(/\p{Cc}/gu, " ").slice(0, 300);
    try {
      if (
        !path.isAbsolute(this.root) ||
        !argument ||
        /\p{Cc}/u.test(argument) ||
        argument.length > 1000 ||
        query.length > 150 ||
        (tool === "search") !== Boolean(query)
      )
        throw new Error("invalid");
      let data: string | Awaited<ReturnType<typeof scan>>;
      let detail: string;
      if (tool === "read_file") {
        const text = await readText(this.root, file);
        const previous = this.files.get(file);
        if (previous !== undefined && previous !== text) throw new Error("changed");
        this.files.set(file, text);
        data = text;
        const lines = text.split("\n").length;
        detail = this.english ? `Read ${lines} lines` : `已读取 ${lines} 行`;
      } else {
        data = await scan(this.root, file, query, this.signal);
        const count = data.items.length;
        detail = this.english
          ? query
            ? `${count} matching files`
            : `${count} entries`
          : query
            ? `匹配 ${count} 个文件`
            : `${count} 个目录项`;
        if (data.limited || data.skipped) detail += this.english ? " (partial)" : "（部分结果）";
      }
      this.remaining -= JSON.stringify(data).length;
      if (this.remaining < 0) throw new Error("budget");
      this.summary.push(`${label} · ${detail}`);
      return { tool, path: argument, data };
    } catch (error) {
      this.signal.throwIfAborted();
      this.incomplete = true;
      const code = error instanceof Error ? error.message : "";
      const reason =
        code === "blocked"
          ? (["受保护或越界", "Protected or outside workspace"] as const)
          : code === "unsupported" || code === "budget"
            ? (["超出读取限制或不支持", "Unsupported or too large"] as const)
            : code === "changed"
              ? (["文件已变动", "File changed"] as const)
              : (["无法读取或解析", "Cannot read or parse"] as const);
      const message = reason[this.english ? 1 : 0];
      this.summary.push(`${label} · ${message}`);
      return { tool, path: argument, error: message };
    }
  }

  async verify() {
    if (this.incomplete) return false;
    for (const [file, text] of this.files) {
      this.signal.throwIfAborted();
      if ((await readText(this.root, file).catch(() => undefined)) !== text) {
        this.summary.push(
          `${path.relative(this.root, file)} · ${this.english ? "File changed" : "文件已变动"}`,
        );
        return false;
      }
    }
    return true;
  }
}
