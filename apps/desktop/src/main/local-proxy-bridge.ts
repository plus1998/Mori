import http from "node:http";
import net, { type Socket } from "node:net";
import { PassThrough } from "node:stream";
import tls from "node:tls";
import { startSocksToHttpBridge, type SocksBridgeDiagnostic } from "./socks-http-bridge";
import { appendUpstreamLogLine } from "./upstream-log";

export interface LocalProxyBridge {
  /** Value suitable for Chromium `--proxy-server=...`. */
  readonly proxyServerArg: string;
  /** True when a local loopback HTTP proxy server was spawned for this target. */
  readonly isLocalBridge: boolean;
  close(): void;
  getLastFailure(): SocksBridgeDiagnostic | undefined;
}

function parseConnectAuthority(authority: string): { host: string; port: number } {
  const match = /^(\[[0-9a-fA-F:.]+\]|[^\s:/?#@[\]\\]+)(?::([0-9]+))?$/u.exec(authority);
  if (!match?.[1]) throw new Error("Invalid CONNECT authority");
  const host = match[1].replace(/^\[|\]$/gu, "");
  if (match[1].startsWith("[") && net.isIP(host) !== 6) throw new Error("Invalid IPv6 address");
  const port = match[2] === undefined ? 443 : Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid CONNECT port");
  return { host, port };
}

function formatAuthority(host: string, port: number): string {
  return net.isIP(host) === 6 ? `[${host}]:${port}` : `${host}:${port}`;
}

/**
 * Loopback-only unauthenticated HTTP proxy that forwards to an authenticated
 * upstream HTTP or HTTPS proxy. Keeps credentials in Node memory rather than
 * Chromium CLI flags or interactive browser auth dialogs.
 */
export async function startHttpAuthProxyBridge(
  proxyUrl: string,
  options: { connectTimeoutMs?: number } = {},
): Promise<LocalProxyBridge> {
  let url: URL;
  try {
    url = new URL(proxyUrl);
  } catch {
    throw new Error("代理地址格式无效。");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new Error("不支持的 HTTP 代理地址。");
  }
  const isTlsUpstream = url.protocol === "https:";
  const upstreamHost = url.hostname.replace(/^\[|\]$/gu, "");
  const upstreamPort = url.port ? Number(url.port) : isTlsUpstream ? 443 : 80;
  if (!Number.isInteger(upstreamPort) || upstreamPort < 1 || upstreamPort > 65535) {
    throw new Error("代理端口无效。");
  }
  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const authHeader =
    username || password
      ? `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`
      : undefined;
  const timeoutMs = options.connectTimeoutMs ?? 15_000;
  const proxyEndpoint = `${url.protocol}//${url.host}`;
  const secrets = [...new Set([url.username, url.password, username, password, authHeader ?? ""].filter(Boolean))];
  const redact = (text: string) => secrets.reduce((value, secret) => value.split(secret).join("[redacted]"), text);

  let closed = false;
  let lastFailure: SocksBridgeDiagnostic | undefined;
  const sockets = new Set<Socket>();
  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
  };

  const recordFailure = (destination: string, message: string, code = "HTTP_PROXY_FAILED") => {
    const event: SocksBridgeDiagnostic = {
      connectionId: `http:${Date.now()}`,
      event: "failure",
      proxyEndpoint,
      destination,
      phase: "tcp-connect",
      elapsedMs: 0,
      code,
      message: redact(message),
    };
    lastFailure = event;
    appendUpstreamLogLine(`[http-proxy-bridge] ${JSON.stringify(event)}\n`);
  };

  const openUpstreamSocket = (destination: string): Promise<Socket> =>
    new Promise<Socket>((resolve, reject) => {
      const socket: Socket = isTlsUpstream
        ? tls.connect({ host: upstreamHost, port: upstreamPort, servername: net.isIP(upstreamHost) ? undefined : upstreamHost })
        : net.connect({ host: upstreamHost, port: upstreamPort });
      socket.setNoDelay(true);
      track(socket);
      const timer = setTimeout(() => {
        socket.destroy(Object.assign(new Error("Upstream HTTP proxy timed out"), { code: "ETIMEDOUT" }));
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        socket.off("connect", onReady);
        socket.off("secureConnect", onReady);
        socket.off("error", onError);
        socket.off("close", onClose);
      };
      const onReady = () => {
        cleanup();
        resolve(socket);
      };
      const onError = (error: Error) => {
        cleanup();
        recordFailure(destination, error.message, (error as NodeJS.ErrnoException).code ?? "HTTP_PROXY_CONNECT_FAILED");
        reject(error);
      };
      const onClose = () => {
        cleanup();
        reject(new Error("Upstream HTTP proxy closed before connect"));
      };
      socket.once(isTlsUpstream ? "secureConnect" : "connect", onReady);
      socket.once("error", onError);
      socket.once("close", onClose);
    });

  const server = http.createServer((request, response) => {
    let target: URL;
    try {
      target = new URL(request.url ?? "");
      if (target.protocol !== "http:" || target.username || target.password || target.hash) {
        throw new Error("Invalid proxy request");
      }
    } catch {
      response.writeHead(400).end();
      return;
    }
    const destLabel = formatAuthority(target.hostname.replace(/^\[|\]$/gu, ""), Number(target.port) || 80);
    void openUpstreamSocket(destLabel)
      .then((socket) => {
        if (closed || response.destroyed) {
          socket.destroy();
          return;
        }
        const headers: http.OutgoingHttpHeaders = { ...request.headers, host: target.host };
        delete headers["proxy-authorization"];
        delete headers["proxy-connection"];
        if (authHeader) headers["proxy-authorization"] = authHeader;
        const upstream = http.request(
          {
            method: request.method,
            path: target.toString(),
            headers,
            createConnection: () => socket,
          },
          (incoming) => {
            response.writeHead(incoming.statusCode ?? 502, incoming.headers);
            incoming.pipe(response);
            incoming.on("error", () => response.destroy());
          },
        );
        upstream.on("error", (error) => {
          recordFailure(destLabel, error.message);
          if (!response.headersSent) response.writeHead(502).end();
          else response.destroy();
        });
        response.once("close", () => upstream.destroy());
        request.once("error", () => upstream.destroy());
        request.pipe(upstream);
      })
      .catch(() => {
        if (!response.destroyed) response.writeHead(502).end();
      });
  });

  server.on("connection", track);
  server.on("connect", (request, client, head) => {
    let destination: { host: string; port: number };
    try {
      destination = parseConnectAuthority(request.url ?? "");
    } catch {
      client.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }
    const authority = formatAuthority(destination.host, destination.port);
    const input = new PassThrough();
    if (head.length) input.write(head);
    client.once("close", () => input.destroy());
    client.pipe(input);

    void openUpstreamSocket(authority)
      .then((socket) => {
        if (closed || client.destroyed) {
          socket.destroy();
          return;
        }
        const lines = [
          `CONNECT ${authority} HTTP/1.1`,
          `Host: ${authority}`,
          ...(authHeader ? [`Proxy-Authorization: ${authHeader}`] : []),
          "Proxy-Connection: Keep-Alive",
          "",
          "",
        ];
        socket.write(lines.join("\r\n"));

        let headerBuf = Buffer.alloc(0);
        const timer = setTimeout(() => {
          socket.destroy(Object.assign(new Error("Upstream CONNECT handshake timed out"), { code: "ETIMEDOUT" }));
        }, timeoutMs);

        const cleanupHandshake = () => {
          clearTimeout(timer);
          socket.off("data", onData);
          socket.off("error", onHandshakeError);
          socket.off("close", onHandshakeClose);
        };

        const failClient = (statusLine: string, message: string, code?: string) => {
          cleanupHandshake();
          recordFailure(authority, message, code);
          input.destroy();
          socket.destroy();
          if (!client.destroyed) client.end(`${statusLine}\r\nConnection: close\r\n\r\n`);
        };

        const onHandshakeError = (error: NodeJS.ErrnoException) => {
          failClient("HTTP/1.1 502 Bad Gateway", error.message, error.code ?? "HTTP_PROXY_HANDSHAKE_FAILED");
        };
        const onHandshakeClose = () => {
          failClient("HTTP/1.1 502 Bad Gateway", "Upstream proxy closed during CONNECT handshake");
        };
        const onData = (chunk: Buffer) => {
          headerBuf = Buffer.concat([headerBuf, chunk]);
          if (headerBuf.length > 32 * 1024) {
            failClient("HTTP/1.1 502 Bad Gateway", "Upstream CONNECT response header too large");
            return;
          }
          const headerEnd = headerBuf.indexOf("\r\n\r\n");
          if (headerEnd === -1) return;
          cleanupHandshake();
          const headerText = headerBuf.subarray(0, headerEnd).toString("latin1");
          const firstLine = headerText.split("\r\n")[0] ?? "";
          const statusMatch = /^HTTP\/\d+\.\d+\s+(\d{3})\b/u.exec(firstLine);
          const statusCode = statusMatch?.[1] ? Number(statusMatch[1]) : 0;
          if (statusCode < 200 || statusCode >= 300) {
            failClient(
              statusCode === 407 ? "HTTP/1.1 407 Proxy Authentication Required" : "HTTP/1.1 502 Bad Gateway",
              `Upstream proxy rejected CONNECT (${firstLine || "unknown"})`,
              statusCode === 407 ? "PROXY_AUTH_FAILED" : "HTTP_PROXY_REJECTED",
            );
            return;
          }
          const trailing = headerBuf.subarray(headerEnd + 4);
          client.on("error", () => socket.destroy());
          socket.on("error", () => client.destroy());
          client.once("close", () => socket.destroy());
          socket.once("close", () => {
            if (socket.readableEnded) client.end();
            else client.destroy();
          });
          socket.once("close", () => input.destroy());
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (trailing.length > 0) client.write(trailing);
          input.pipe(socket).pipe(client);
        };

        socket.on("data", onData);
        socket.once("error", onHandshakeError);
        socket.once("close", onHandshakeClose);
      })
      .catch(() => {
        input.destroy();
        if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
      });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("无法启动本地 HTTP 代理转接。");
  }

  return {
    proxyServerArg: `http://127.0.0.1:${address.port}`,
    isLocalBridge: true,
    getLastFailure: () => lastFailure,
    close() {
      if (closed) return;
      closed = true;
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}

/**
 * Prepares a Chromium-compatible `--proxy-server` target for an account proxy URL.
 * - SOCKS4/SOCKS5 (with or without credentials) always routes through the local HTTP bridge
 *   so Chromium never leaks DNS or silently drops SOCKS5 password auth.
 * - Authenticated HTTP/HTTPS proxies route through a loopback HTTP auth bridge so
 *   credentials never appear on process command lines or trigger browser auth dialogs.
 * - Plain unauthenticated HTTP/HTTPS proxies are passed directly.
 */
export async function prepareBrowserProxyBridge(
  proxyMode: string,
  rawProxyUrl?: string,
): Promise<LocalProxyBridge | undefined> {
  if (proxyMode === "direct" || proxyMode === "system") return undefined;
  const trimmed = rawProxyUrl?.trim();
  if (!trimmed) {
    throw new Error("手动代理模式需要填写代理地址。");
  }
  const normalized = trimmed.replace(/^socks:/iu, "socks5:");
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("账号代理地址格式无效，请检查代理配置。");
  }
  if (["socks4:", "socks5:", "socks5h:"].includes(parsed.protocol)) {
    const socksBridge = await startSocksToHttpBridge(normalized);
    return {
      proxyServerArg: `http://127.0.0.1:${socksBridge.port}`,
      isLocalBridge: true,
      close: () => socksBridge.close(),
      getLastFailure: () => socksBridge.getLastFailure(),
    };
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    if (parsed.username || parsed.password) {
      return startHttpAuthProxyBridge(normalized);
    }
    return {
      proxyServerArg: `${parsed.protocol}//${parsed.host}`,
      isLocalBridge: false,
      close: () => {},
      getLastFailure: () => undefined,
    };
  }
  throw new Error(`外置浏览器不支持此代理协议：${parsed.protocol}`);
}
