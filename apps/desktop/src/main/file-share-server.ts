import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pipeline } from "node:stream/promises";
import { identity, openSource } from "./file-share-source";
import type { ShareSource } from "../shared/file-share";

const derive = promisify(scrypt);
export async function hashPassword(password: string, salt: string) {
  return ((await derive(password, salt, 32)) as Buffer).toString("hex");
}
export type LocalShare = {
  id: string;
  token: string;
  source: ShareSource;
  host: string;
  port: number;
  expires: number;
  hash: string;
  tail: boolean;
};
export type ShareEvent = { id: string; kind: "expired" | "changed" | "idle" | "progress"; bytes?: number };
type Entry = {
  share: LocalShare;
  responses: Set<ServerResponse>;
  sessions: Map<string, number>;
  attempts: { at: number; peer: string }[];
};

export function selectRange(header: string | undefined, size: number) {
  if (!header || header.includes(",") || !header.startsWith("bytes=")) return;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || !(match[1] || match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : null;
}
const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function page(res: ServerResponse, body: string, status = 200) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mori · 文件分享</title>
<style>body{background:#f5f6f8;color:#23262d;font:16px system-ui;margin:15vh auto;padding:18px;max-width:390px}
main{background:white;border-radius:20px;padding:30px;box-shadow:0 6px 32px #1527410a;overflow-wrap:anywhere}
small{color:#526477}input,button{display:block;font:inherit;width:100%;padding:14px;border:1px solid #ddd;border-radius:10px;box-sizing:border-box;margin-top:16px}
button{background:#184d46;color:white;border:0}</style><main><small>Mori &nbsp; / &nbsp; 文件分享</small>${body}</main>`);
}

export class FileShareServer {
  private entries = new Map<string, Entry>();
  private active = new Map<string, Entry>();
  private listeners = new Map<string, ReturnType<typeof createServer>>();
  constructor(private notify: (event: ShareEvent) => void) {}
  async add(share: LocalShare) {
    const host = share.host;
    let server = this.listeners.get(host);
    if (!server) {
      server = createServer((req, res) => {
        void this.serve(req, res, host).catch(() => {
          if (res.headersSent) res.destroy();
          else res.writeHead(500).end();
        });
      });
      server.maxConnections = 64;
      server.setTimeout(60_000, (socket) => socket.destroy());
      await new Promise<void>((resolve, reject) => {
        server!.once("error", reject);
        server!.listen(share.port, host, () => {
          server!.off("error", reject);
          resolve();
        });
      });
      this.listeners.set(host, server);
    }
    const address = server.address();
    if (!address || typeof address === "string" || (share.port && share.port !== address.port))
      throw Error("原分享端口不可用");
    const entry: Entry = { share, responses: new Set(), sessions: new Map(), attempts: [] };
    this.entries.set(share.token, entry);
    this.active.set(share.id, entry);
    return address.port;
  }
  sweep(now = Date.now()) {
    for (const { share } of this.entries.values()) {
      if (share.expires <= now) this.remove(share.id, "expired");
    }
  }
  remove(id: string, reason?: "expired" | "changed") {
    const entry = this.active.get(id);
    if (!entry) return;
    this.entries.delete(entry.share.token);
    if (reason) this.notify({ kind: reason, id });
    if (reason !== "expired") for (const res of entry.responses) res.destroy();
    this.release(entry);
  }
  private release(entry: Entry) {
    const { host, token, id } = entry.share;
    if (entry.responses.size || this.entries.has(token) || !this.active.delete(id)) return;
    if (![...this.active.values()].some((e) => e.share.host === host)) {
      const server = this.listeners.get(host);
      server?.close();
      server?.closeAllConnections();
      this.listeners.delete(host);
    }
    this.notify({ kind: "idle", id });
  }
  private async serve(req: IncomingMessage, res: ServerResponse, host: string) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    );
    const match = /^\/s\/([\w-]+)(\/download)?$/.exec(req.url ?? "");
    const entry = match && this.entries.get(match[1]!);
    if (
      !entry ||
      entry.share.host !== host ||
      req.headers.host !== host + ":" + req.socket.localPort ||
      entry.share.expires <= Date.now() ||
      (entry.share.tail && !/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(req.socket.remoteAddress ?? ""))
    ) {
      res.writeHead(404).end();
      return;
    }
    const { share, sessions } = entry;
    const base = "/s/" + share.token;
    const cookie = req.headers.cookie?.match(/(?:^|;\s*)mori=([\w-]+)/)?.[1] ?? "";
    if (req.method === "POST" && !match[2] && share.hash) {
      const peer = req.socket.remoteAddress ?? "";
      entry.attempts = entry.attempts.filter((attempt) => attempt.at > Date.now() - 60000);
      if (
        entry.attempts.length >= 32 ||
        entry.attempts.filter((attempt) => attempt.peer === peer).length >= 8
      )
        return page(res, "<p>尝试过多，请稍后再试</p>", 429);
      entry.attempts.push({ at: Date.now(), peer });
      let body = "";
      for await (const chunk of req) {
        if (body.length + chunk.length > 2048) {
          res.writeHead(413).end();
          return;
        }
        body += chunk.toString();
      }
      const hash = await hashPassword(new URLSearchParams(body).get("password") ?? "", share.token);
      if (!timingSafeEqual(Buffer.from(hash), Buffer.from(share.hash)))
        return page(res, "<p>密码错误，请返回重试</p>", 403);
      const key = randomBytes(24).toString("base64url");
      for (const [k, t] of sessions) if (t <= Date.now()) sessions.delete(k);
      sessions.set(key, Math.min(Date.now() + 3600000, share.expires));
      res
        .writeHead(303, {
          "Set-Cookie": `mori=${key}; HttpOnly; SameSite=Strict; Path=${base}`,
          Location: base,
        })
        .end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405).end();
      return;
    }
    if (share.hash && (sessions.get(cookie) ?? 0) <= Date.now()) {
      if (match[2]) {
        res.writeHead(403).end();
        return;
      }
      return page(
        res,
        '<form method="post"><input name="password" type="password" placeholder="访问密码" required><button>验证密码</button></form>',
      );
    }
    if (!match[2])
      return page(
        res,
        `<h2>${escape(share.source.name)}</h2><p>${share.source.size.toLocaleString()} bytes</p><a href="${base}/download"><button>下载文件</button></a>`,
      );
    const opened = await openSource(share.source).catch(() => undefined);
    if (!opened) {
      res.writeHead(410).end();
      this.remove(share.id, "changed");
      return;
    }
    const { file, source } = opened;
    try {
      if (this.entries.get(share.token) !== entry || share.expires <= Date.now() || res.destroyed) {
        res.writeHead(410).end();
        return;
      }
      const tag = '"' + share.token + '"';
      const range = selectRange(
        req.headers["if-range"] && req.headers["if-range"] !== tag ? undefined : req.headers.range,
        source.size,
      );
      if (range === null) {
        res.writeHead(416, { "Content-Range": "bytes */" + source.size }).end();
        return;
      }
      res.writeHead(range ? 206 : 200, {
        "Content-Type": "application/octet-stream",
        "Accept-Ranges": "bytes",
        ETag: tag,
        "Content-Disposition":
          "attachment; filename*=UTF-8''" +
          encodeURIComponent(source.name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16)),
        "Content-Length": range ? range.end - range.start + 1 : source.size,
        ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${source.size}` } : {}),
      });
      if (req.method === "HEAD" || !source.size) {
        res.end();
        return;
      }
      entry.responses.add(res);
      const stream = file.createReadStream({
        start: range?.start ?? 0,
        end: range?.end ?? source.size - 1,
        autoClose: false,
      });
      let verifying = false;
      async function unchanged() {
        if (verifying || res.destroyed) return;
        verifying = true;
        try {
          const current = await identity(file).catch(() => null);
          if (!res.destroyed && current?.identity !== source.identity) invalidate();
        } finally {
          verifying = false;
        }
      }
      const invalidate = () => this.remove(share.id, "changed");
      const progress = setInterval(() => {
        void unchanged();
        this.notify({ id: share.id, kind: "progress", bytes: stream.bytesRead });
      }, 500);
      try {
        await pipeline(stream, res);
      } finally {
        clearInterval(progress);
        this.notify({ id: share.id, kind: "progress", bytes: 0 });
      }
    } finally {
      await file.close();
      entry.responses.delete(res);
      this.release(entry);
    }
  }
}
