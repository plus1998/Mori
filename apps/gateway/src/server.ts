import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import http from "node:http";
import { normalizeProvider } from "./provider-config.js";
import { handlePostChatCompletions } from "./routes/chat-completions.js";
import { handleGetModels, handlePostMessages, handlePostMessagesCountTokens } from "./routes/messages.js";
import { handleHealth, handlePostResponses, handlePostResponsesCompact } from "./routes/responses.js";
import type {
  GatewayConfig,
  GatewayProvider,
  GatewayRequestLifecycleObserver,
  GatewayToolWriteObserver,
  GatewayUpstreamErrorInfo,
  GatewayUsageObserver,
} from "./types.js";
import { createUpstreamFetchController } from "./upstream-proxy.js";

export type GatewayLogFn = (message: string) => void;

export interface EcoGatewayServer {
  port: number;
  /** In-process request handler (Bridge / embedded callers). */
  handleRequest: GatewayFetchHandler;
  stop: () => void;
  getProviders: () => GatewayProvider[];
  setProviders: (providers: GatewayProvider[]) => void;
  setCredentialResolver: (resolver: GatewayConfig["resolveCredential"]) => void;
  setCredentialReporter: (reporter: GatewayConfig["reportCredentialResult"]) => void;
}

/** The binding is provided by the local Bridge after candidate/actor resolution, never by public HTTP. */
export interface CodexGatewayRequestBoundary {
  accountId?: string;
  /** Ordinary (non-lease) turn with an identity matched against the native host registry. */
  scoped?: false;
  verifiedReasoningThreadId?: string;
}
export type GatewayFetchHandler = (
  request: Request, provider?: GatewayProvider, candidateId?: string, codexBoundary?: CodexGatewayRequestBoundary,
) => Response | Promise<Response>;

export interface StartEcoGatewayOptions {
  fetchImpl?: typeof fetch;
  onLog?: GatewayLogFn;
  onUsage?: GatewayUsageObserver;
  onRequestLifecycle?: GatewayRequestLifecycleObserver;
  /**
   * The model began writing a tool call. Codex's app-server reports a tool only once its
   * arguments are complete, so this is the only signal for the (often minute-long) write.
   */
  onToolWriteStarted?: GatewayToolWriteObserver;
  /**
   * When true, do not bind a public TCP port. Desktop Bridge owns the public
   * listener and calls handleRequest in-process.
   */
  embedded?: boolean;
  /**
   * Map Codex thread id → Eco thread id. Enables the per-thread MCP Hub
   * namespace repair on Responses streams (local models drop `namespace`).
   */
  resolveEcoThreadIdFromCodex?: (codexThreadId: string) => string | undefined;
}

const defaultTransport = createUpstreamFetchController();

export function createGatewayFetchHandler(
  config: GatewayConfig,
  fetchImpl: typeof fetch = defaultTransport.fetch,
  sharedLog: GatewayLogFn = defaultGatewayLog,
  onUsage?: GatewayUsageObserver,
  sharedLifecycle?: GatewayRequestLifecycleObserver,
  onProvidersChanged?: (providers: readonly GatewayProvider[]) => void,
  resolveEcoThreadIdFromCodex?: (codexThreadId: string) => string | undefined,
  onToolWriteStarted?: GatewayToolWriteObserver,
): GatewayFetchHandler {
  const sharedConfig = config;
  return async (request, provider, candidateId, codexBoundary) => {
    request.signal.throwIfAborted();
    // Auxiliary requests (e.g. Git diffs) must not persist prompts or provider
    // error bodies. Consume this local marker before any upstream header copy.
    const omitContent = request.headers.get("x-eco-omit-log-content") === "1";
    if (request.headers.has("x-eco-omit-log-content")) {
      const headers = new Headers(request.headers);
      headers.delete("x-eco-omit-log-content");
      request = new Request(request, { headers, signal: request.signal });
    }
    const onLog: GatewayLogFn = omitContent ? () => {} : sharedLog;
    const onRequestLifecycle = omitContent && sharedLifecycle ? metadataOnly(sharedLifecycle) : sharedLifecycle;
    let config = provider ? { ...sharedConfig, providers: [{ ...normalizeProvider(provider), ...(provider.managedClaudeRequest && { managedClaudeRequest: true as const }) }] } : sharedConfig;
    // Account state can persist subscription errors. Keep the machine code
    // for cooldown / quota policy, not a provider's echo of the request.
    const accountId = codexBoundary?.accountId;
    const scoped = codexBoundary !== undefined && codexBoundary.scoped !== false;
    if (scoped) config = { ...config, scopedCodexGeneration: true };
    const resolveCredential = config.resolveCredential;
    if (accountId && resolveCredential)
      config = { ...config, resolveCredential: input => resolveCredential({ ...input, boundAccountId: accountId }) };
    const routeFetch: typeof fetch = scoped || provider?.managedClaudeRequest
      ? (input, init) => fetchImpl(input, { ...init, redirect: "error" })
      : fetchImpl;
    const report = config.reportCredentialResult;
    if (omitContent && report) {
      config = {
        ...config,
        reportCredentialResult: (result) =>
          report(result.error ? { ...result, error: errorMetadata(result.error, result.statusCode) } : result),
      };
    }
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const startedAt = Date.now();

    if (request.method === "GET" && (path === "/health" || path === "/v1/health")) {
      return handleHealth(config);
    }

    if (request.method === "GET" && path === "/v1/models") {
      return handleGetModels(config);
    }

    if (request.method === "PUT" && path === "/v1/providers") {
      const response = await handlePutProviders(request, config, onProvidersChanged);
      onLog(
        `PUT /v1/providers → ${response.status} providers=${config.providers.length} models=${config.providers.flatMap((p) => p.models).join(",")}`,
      );
      return response;
    }

    // Codex may POST `/responses` when base_url ends with `/v1` and the client
    // URL-joins an absolute `/responses` path (same pattern as `/responses/compact`).
    if (request.method === "POST" && (path === "/v1/responses" || path === "/responses")) {
      const response = await handlePostResponses(
        request,
        config,
        routeFetch,
        onLog,
        onUsage,
        onRequestLifecycle,
        resolveEcoThreadIdFromCodex,
        onToolWriteStarted,
        candidateId,
        codexBoundary?.verifiedReasoningThreadId,
      );
      onLog(`POST ${path} → ${response.status} (${Date.now() - startedAt}ms)`);
      return response;
    }

    if (request.method === "POST" && (path === "/v1/responses/compact" || path === "/responses/compact")) {
      const response = await handlePostResponsesCompact(
        request,
        config,
        routeFetch,
        onLog,
        onUsage,
        onRequestLifecycle,
      );
      onLog(`POST ${path} → ${response.status} (${Date.now() - startedAt}ms)`);
      return response;
    }

    if (request.method === "POST" && path === "/v1/messages") {
      const response = await handlePostMessages(
        request,
        config,
        routeFetch,
        onLog,
        onUsage,
        onRequestLifecycle,
      );
      onLog(`POST /v1/messages → ${response.status} (${Date.now() - startedAt}ms)`);
      return response;
    }

    if (request.method === "POST" && path === "/v1/messages/count_tokens") {
      const response = await handlePostMessagesCountTokens(request, config, routeFetch, onLog);
      onLog(`POST /v1/messages/count_tokens → ${response.status} (${Date.now() - startedAt}ms)`);
      return response;
    }

    if (request.method === "POST" && (path === "/v1/chat/completions" || path === "/chat/completions")) {
      const response = await handlePostChatCompletions(
        request,
        config,
        fetchImpl,
        onLog,
        onUsage,
        onRequestLifecycle,
      );
      onLog(`POST /v1/chat/completions → ${response.status} (${Date.now() - startedAt}ms)`);
      return response;
    }

    onLog(`${request.method} ${path} → 404`);
    return Response.json({ error: { message: "Not found" } }, { status: 404 });
  };
}

function errorMetadata(error?: GatewayUpstreamErrorInfo, status?: number): GatewayUpstreamErrorInfo {
  const code = error?.code;
  return {
    message: status ? `HTTP ${status}` : "Request failed",
    ...(code && /^[a-zA-Z0-9_.-]{1,80}$/.test(code) ? { code } : {}),
  };
}

function metadataOnly(observer: GatewayRequestLifecycleObserver): GatewayRequestLifecycleObserver {
  return (event) => {
    if (event.type === "upstream.failed" || event.type === "logical.failed") {
      const errorInfo = errorMetadata(event.errorInfo, event.statusCode);
      return observer({ ...event, error: errorInfo.message, errorInfo });
    }
    if (event.type === "upstream.cancelled" || event.type === "logical.cancelled") {
      return observer({ ...event, reason: "Cancelled" });
    }
    return observer(event);
  };
}

function defaultGatewayLog(message: string): void {
  process.stderr.write(`[eco-gateway] ${message}\n`);
}

async function handlePutProviders(
  request: Request,
  config: GatewayConfig,
  onProvidersChanged?: (providers: readonly GatewayProvider[]) => void,
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: { message: "Invalid JSON body" } }, { status: 400 });
  }
  if (!Array.isArray(body) || body.length === 0) {
    return Response.json({ error: { message: "Body must be a non-empty provider array" } }, { status: 400 });
  }
  try {
    config.providers = body.map((entry) => normalizeProvider(entry as GatewayProvider));
    onProvidersChanged?.(config.providers);
  } catch (error) {
    return Response.json(
      {
        error: {
          message: error instanceof Error ? error.message : String(error),
        },
      },
      { status: 400 },
    );
  }
  return Response.json({
    ok: true,
    providers: config.providers.map((provider) => ({
      id: provider.id,
      upstreamKind: provider.upstreamKind,
      models: provider.models,
    })),
  });
}

/** Node http server — runs in Electron main / Node without Bun. */
export async function startEcoGateway(
  config: GatewayConfig,
  options?: StartEcoGatewayOptions,
): Promise<EcoGatewayServer> {
  // Normalize and validate provider configuration before accepting requests.
  config.providers = config.providers.map(normalizeProvider);
  const transport = options?.fetchImpl ? undefined : createUpstreamFetchController();
  const handler = createGatewayFetchHandler(
    config,
    options?.fetchImpl ?? transport!.fetch,
    options?.onLog ?? defaultGatewayLog,
    options?.onUsage,
    options?.onRequestLifecycle,
    undefined,
    options?.resolveEcoThreadIdFromCodex,
    options?.onToolWriteStarted,
  );

  let server: http.Server | undefined;
  let port = config.port;

  if (!options?.embedded) {
    server = http.createServer((req, res) => {
      void dispatchNodeRequest(req, res, handler).catch((error) => {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify({
              error: {
                message: error instanceof Error ? error.message : String(error),
              },
            }),
          );
        } else {
          res.destroy(error instanceof Error ? error : undefined);
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server?.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server?.off("error", onError);
        resolve();
      };
      server!.once("error", onError);
      server!.once("listening", onListening);
      server!.listen(config.port, config.host);
    });

    const address = server.address();
    port =
      address && typeof address === "object" && typeof address.port === "number" ? address.port : config.port;
  }

  return {
    port,
    handleRequest: handler,
    stop: () => {
      server?.close();
      transport?.close();
    },
    getProviders: () => config.providers,
    setProviders: (providers) => {
      config.providers = providers.map(normalizeProvider);
    },
    setCredentialResolver: (resolver) => {
      if (resolver) config.resolveCredential = resolver;
      else delete config.resolveCredential;
    },
    setCredentialReporter: (reporter) => {
      if (reporter) config.reportCredentialResult = reporter;
      else delete config.reportCredentialResult;
    },
  };
}

export async function dispatchNodeRequest(
  req: IncomingMessage,
  res: ServerResponse,
  handler: (request: Request) => Response | Promise<Response>,
): Promise<void> {
  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  // IncomingMessage closes after a normal POST body, before generation starts.
  // The response socket is authoritative while waiting for headers or streaming.
  const onClose = () => {
    if (!res.writableFinished) abort();
  };
  req.once("aborted", abort);
  res.once("close", onClose);
  try {
    if (req.aborted || res.destroyed) return;
    const webRequest = await nodeRequestToWebRequest(req, signal);
    signal.throwIfAborted();
    const webResponse = await handler(webRequest);
    if (signal.aborted) {
      void webResponse.body?.cancel(signal.reason).catch(() => {});
      return;
    }
    await writeWebResponseToNode(webResponse, res, signal);
  } catch (error) {
    // Both HTTP listeners would otherwise try to send a 500 to a closed socket.
    if (!signal.aborted && !res.destroyed) throw error;
  } finally {
    req.off("aborted", abort);
    res.off("close", onClose);
  }
}

async function nodeRequestToWebRequest(req: IncomingMessage, signal: AbortSignal): Promise<Request> {
  const host = req.headers.host ?? "127.0.0.1";
  const url = `http://${host}${req.url ?? "/"}`;
  const method = (req.method ?? "GET").toUpperCase();
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }

  const hasBody = method !== "GET" && method !== "HEAD";
  if (!hasBody) {
    return new Request(url, { method, headers, signal });
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const body = Buffer.concat(chunks);
  if (body.length === 0) {
    return new Request(url, { method, headers, signal });
  }
  return new Request(url, {
    method,
    headers,
    signal,
    body: new Uint8Array(body),
    // Node fetch requires duplex when a body is present on Request init.
    duplex: "half",
  } as RequestInit);
}

async function writeWebResponseToNode(
  webResponse: Response,
  res: ServerResponse,
  signal: AbortSignal,
): Promise<void> {
  res.statusCode = webResponse.status;
  webResponse.headers.forEach((value, key) => {
    if (key.toLowerCase() === "transfer-encoding") {
      return;
    }
    res.setHeader(key, value);
  });

  if (!webResponse.body) {
    res.end();
    return;
  }

  const reader = webResponse.body.getReader();
  const cancel = () => void reader.cancel(signal.reason).catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) return;
      if (done) {
        break;
      }
      if (value) {
        const canContinue = res.write(Buffer.from(value));
        if (!canContinue) {
          await once(res, "drain", { signal });
        }
      }
    }
    res.end();
  } catch (error) {
    if (!signal.aborted) {
      cancel();
      res.destroy(error instanceof Error ? error : undefined);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
