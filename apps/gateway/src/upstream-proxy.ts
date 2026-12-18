/** Explicit outbound transport for Gateway requests and fixed-purpose desktop clients. */

export const GATEWAY_SUPPORTED_PROXY_PROTOCOLS = ["http:", "https:", "socks5:", "socks:"] as const;

/** Internal transport metadata, never copied to the wire. Present + undefined means direct. */
export const UPSTREAM_PROXY_URL = Symbol.for("eco.gateway.upstreamProxyUrl");
type ProxyRequestInit = RequestInit & { [UPSTREAM_PROXY_URL]?: string | undefined };

export function parseUpstreamProxyUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes("\r") || trimmed.includes("\n")) {
    throw new Error("Upstream proxy URL must not contain newlines.");
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Invalid upstream proxy URL.");
  }
  if (!GATEWAY_SUPPORTED_PROXY_PROTOCOLS.some(protocol => protocol === url.protocol)) {
    throw new Error("Unsupported proxy protocol. Use http://, https://, socks5://, or socks://.");
  }
  if (!url.hostname) {
    throw new Error("Upstream proxy URL missing host.");
  }
  return trimmed;
}

/** Pin the already resolved provider/account transport, regardless of target origin. */
export function bindUpstreamProxy(fetcher: typeof fetch, proxyUrl?: string): typeof fetch {
  return ((input, init: ProxyRequestInit | undefined) =>
    fetcher(input, { ...init, [UPSTREAM_PROXY_URL]: proxyUrl } as ProxyRequestInit)) as typeof fetch;
}

export interface UpstreamFetchController {
  fetch: typeof fetch;
  /** Close all owned dispatchers. */
  close: () => void;
}

type Undici = typeof import("undici");
type Dispatcher = import("undici").Dispatcher;
type ProxiedFetchFn = (
  input: RequestInfo | URL,
  init?: RequestInit & { dispatcher?: Dispatcher },
) => Promise<Response>;

function fetchViaDispatcher(
  request: ProxiedFetchFn,
  dispatcher: Dispatcher,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  if (!(input instanceof Request)) return request(input, { ...init, dispatcher });
  // The npm Undici package has its own Request class. Keep native Bun/Node
  // Request callers compatible without copying the body or dropping its signal.
  const inherited = {
    signal: input.signal,
    method: input.method,
    headers: input.headers,
    cache: input.cache,
    credentials: input.credentials,
    integrity: input.integrity,
    keepalive: input.keepalive,
    mode: input.mode,
    redirect: input.redirect,
    referrer: input.referrer,
    referrerPolicy: input.referrerPolicy,
    ...(input.body ? { body: input.body, duplex: "half" } : {}),
  };
  return request(input.url, { ...inherited, ...init, dispatcher });
}

/** An explicit plain dispatcher also bypasses a process-wide or environment proxy.
 * Keep it alive until the caller has consumed the response, never change the global dispatcher. */
export async function withDirectUpstreamFetch<T>(run: (fetcher: typeof fetch) => Promise<T>): Promise<T> {
  // Use the package's full Agent API in both Electron and Bun, not a runtime shim.
  const { Agent, fetch: directFetch } = await import("undici/index.js");
  const dispatcher = new Agent({ pipelining: 0 });
  try {
    const request = directFetch as unknown as ProxiedFetchFn;
    return await run((input, init) => fetchViaDispatcher(request, dispatcher, input, init));
  } finally {
    await dispatcher.destroy();
  }
}

function closeDispatcher(dispatcher: Dispatcher): void {
  void dispatcher.close().catch(() => {});
}

const MAX_CACHED_PROXIES = 32;

/**
 * No origin table, mutable default, process dispatcher, or environment proxy.
 * Gateway passes the selected account/provider's URL on each request. Clients
 * with a single explicit route (e.g. a connection test) may pin it at creation.
 */
export function createUpstreamFetchController(explicitProxy?: string): UpstreamFetchController {
  const pinnedProxy = parseUpstreamProxyUrl(explicitProxy);
  const dispatchers = new Map<string, Dispatcher>();
  let undici: Promise<Undici> | undefined;
  let direct: Dispatcher | undefined;
  let closed = false;

  function getProxyDispatcher(proxyUrl: string, ProxyAgent: Undici["ProxyAgent"]): Dispatcher {
    const cached = dispatchers.get(proxyUrl);
    if (cached) {
      dispatchers.delete(proxyUrl);
      dispatchers.set(proxyUrl, cached);
      return cached;
    }
    const dispatcher = new ProxyAgent(proxyUrl);
    dispatchers.set(proxyUrl, dispatcher);
    if (dispatchers.size > MAX_CACHED_PROXIES) {
      const oldest = dispatchers.entries().next().value;
      if (oldest) {
        dispatchers.delete(oldest[0]);
        closeDispatcher(oldest[1]);
      }
    }
    return dispatcher;
  }

  const controlledFetch: typeof fetch = async (input, init) => {
    const requestInit = init as ProxyRequestInit | undefined;
    const proxy = requestInit && Object.hasOwn(requestInit, UPSTREAM_PROXY_URL)
      ? parseUpstreamProxyUrl(requestInit[UPSTREAM_PROXY_URL])
      : pinnedProxy;
    const signal = requestInit?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    if (closed) throw new Error("Upstream transport is closed.");
    const sanitized = { ...requestInit };
    delete sanitized[UPSTREAM_PROXY_URL];

    // Bun's bare "undici" import is a shim; the full package implements Agents.
    const { Agent, ProxyAgent, fetch: upstreamFetch } = await (undici ??= import("undici/index.js"));
    signal?.throwIfAborted();
    if (closed) throw new Error("Upstream transport is closed.");
    const fetchWithDispatcher = upstreamFetch as unknown as ProxiedFetchFn;
    if (!proxy) {
      return fetchViaDispatcher(fetchWithDispatcher, direct ??= new Agent(), input, sanitized);
    }
    let dispatcher: Dispatcher;
    try {
      dispatcher = getProxyDispatcher(proxy, ProxyAgent);
    } catch {
      // Proxy construction/parsing exceptions can contain the authenticated URL.
      throw new Error("Invalid upstream proxy configuration.");
    }
    let response: Response;
    try {
      response = await fetchViaDispatcher(fetchWithDispatcher, dispatcher, input, sanitized);
    } catch {
      signal?.throwIfAborted();
      // Do not leak a proxy address/credentials through provider errors or logs.
      // Failures (including retry) must never change the chosen transport.
      throw new Error("Upstream proxy fetch failed.");
    }
    if (response.status === 407) {
      // Plain HTTP forwarding may expose a proxy's raw authentication page.
      void response.body?.cancel().catch(() => {});
      throw new Error("Upstream proxy authentication failed.");
    }
    return response;
  };

  return {
    fetch: controlledFetch,
    close: () => {
      closed = true;
      if (direct) closeDispatcher(direct);
      for (const dispatcher of dispatchers.values()) closeDispatcher(dispatcher);
      dispatchers.clear();
    },
  };
}
