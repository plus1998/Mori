import { randomUUID } from "node:crypto";
import { IMAGE_GENERATION_REQUEST_TIMEOUT_MS, ImageGenerationError } from "../shared/image-generation";
import type { OpenAIAccountDetails } from "../shared/openai-account";
import type { CloakAccountCdpLease, CloakAccountLaunchContext, CloakBrowserRuntime } from "./cloakbrowser-runtime";
import type { CodexImageConnection } from "./codex-image-service";

const CHATGPT_ORIGIN = "https://chatgpt.com";
const DEFAULT_PAGE_LOAD_TIMEOUT_MS = 30_000;
const MAX_BINARY_RESPONSE_BYTES = 64 * 1024 * 1024;
const MAX_TEXT_RESPONSE_CHARS = 100_000_000;
const FORBIDDEN_BROWSER_FETCH_HEADERS = new Set([
  "user-agent",
  "origin",
  "referer",
  "host",
  "content-length",
  "connection",
]);

interface InPageFetchPayload {
  ok?: boolean;
  error?: string;
  status?: number;
  statusText?: string;
  headers?: Array<[string, string]>;
  encoding?: "utf8" | "base64";
  body?: string;
}

export interface ConnectCodexImageCloakOptions {
  account: OpenAIAccountDetails;
  launchContext: CloakAccountLaunchContext;
  runtime: Pick<CloakBrowserRuntime, "openAccountCdpLease">;
  connectExternal: (account: OpenAIAccountDetails) => Promise<CodexImageConnection>;
  pageLoadTimeoutMs?: number;
  fetchTimeoutMs?: number;
}

function validateAndClassifyUrl(
  requestPath: string,
  headers: Headers,
): { url: string; sameOrigin: boolean } {
  const remote = requestPath.startsWith("https://") ? new URL(requestPath) : undefined;
  if (remote) {
    const allowedHost =
      ["chatgpt.com", "files.oaiusercontent.com"].includes(remote.hostname) ||
      remote.hostname.endsWith(".oaiusercontent.com") ||
      remote.hostname.endsWith(".blob.core.windows.net");
    const sameOrigin = remote.origin === CHATGPT_ORIGIN;
    if (!allowedHost || (!sameOrigin && headers.has("authorization"))) {
      throw new Error("图片下载地址无效或带有不允许的账号凭证。");
    }
    return { url: remote.toString(), sameOrigin };
  }
  if (requestPath !== "/" && !requestPath.startsWith("/backend-api/")) {
    throw new Error("Codex 图片请求路径无效。");
  }
  return { url: `${CHATGPT_ORIGIN}${requestPath}`, sameOrigin: true };
}

function serializeHeadersForBrowserFetch(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of headers) {
    if (FORBIDDEN_BROWSER_FETCH_HEADERS.has(name.toLowerCase())) continue;
    result[name] = value;
  }
  return result;
}

function buildInPageFetchExpression(input: {
  requestId: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyText?: string;
  bodyBase64?: string;
}): string {
  return `(async () => {
    const requestId = ${JSON.stringify(input.requestId)};
    const map = (globalThis.__moriCloakFetchAborts ||= Object.create(null));
    const controller = new AbortController();
    map[requestId] = controller;
    try {
      if (location.origin !== ${JSON.stringify(CHATGPT_ORIGIN)}) {
        return { ok: false, error: "ChatGPT Web 页面已离开 chatgpt.com，请重新登录 CloakBrowser。" };
      }
      const init = {
        method: ${JSON.stringify(input.method)},
        headers: ${JSON.stringify(input.headers)},
        credentials: "include",
        mode: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      };
      ${
        input.bodyText !== undefined
          ? `init.body = ${JSON.stringify(input.bodyText)};`
          : input.bodyBase64 !== undefined
            ? `const raw = atob(${JSON.stringify(input.bodyBase64)});
               const bytes = new Uint8Array(raw.length);
               for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
               init.body = bytes;`
            : ""
      }
      const response = await fetch(${JSON.stringify(input.url)}, init);
      const headers = Array.from(response.headers.entries());
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      const acceptHeader = (${JSON.stringify(input.headers["accept"] ?? input.headers["Accept"] ?? "")}).toLowerCase();
      const isBinary =
        contentType.startsWith("image/") ||
        contentType.startsWith("application/octet-stream") ||
        (acceptHeader.startsWith("image/") && !contentType.startsWith("text/") && !contentType.includes("json"));
      if (response.status === 204 || response.status === 304) {
        return { ok: true, status: response.status, statusText: response.statusText, headers, encoding: "utf8", body: "" };
      }
      if (isBinary) {
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > ${MAX_BINARY_RESPONSE_BYTES}) {
          return { ok: false, error: "网页图片超过 64 MB。" };
        }
        const bytes = new Uint8Array(buffer);
        let binary = "";
        const chunkSize = 0x8000;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
        }
        return {
          ok: true,
          status: response.status,
          statusText: response.statusText,
          headers,
          encoding: "base64",
          body: btoa(binary),
        };
      }
      const text = await response.text();
      if (text.length > ${MAX_TEXT_RESPONSE_CHARS}) {
        return { ok: false, error: "网页生图响应内容过大。" };
      }
      return {
        ok: true,
        status: response.status,
        statusText: response.statusText,
        headers,
        encoding: "utf8",
        body: text,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      delete map[requestId];
    }
  })()`;
}

/**
 * Executes same-origin ChatGPT Web requests inside the account's CloakBrowser page
 * context so TLS fingerprint, User-Agent, Cloudflare clearance, cookies and proxy stay aligned.
 * Cross-origin blob uploads/downloads (without Authorization) use the account proxy transport.
 */
export async function connectCodexImageCloakAccount(
  options: ConnectCodexImageCloakOptions,
): Promise<CodexImageConnection> {
  const pageLoadTimeoutMs = options.pageLoadTimeoutMs ?? DEFAULT_PAGE_LOAD_TIMEOUT_MS;
  const fetchTimeoutMs = options.fetchTimeoutMs ?? IMAGE_GENERATION_REQUEST_TIMEOUT_MS + 15_000;
  const lease: CloakAccountCdpLease = await options.runtime.openAccountCdpLease(options.launchContext);

  let targetId: string | undefined;
  let sessionId: string | undefined;
  let externalConnection: CodexImageConnection | undefined;
  let closePromise: Promise<void> | undefined;

  const close = (): Promise<void> => {
    if (!closePromise) {
      closePromise = (async () => {
        try {
          if (targetId) {
            await lease.client.send("Target.closeTarget", { targetId }, undefined, 5_000).catch(() => {});
          }
        } finally {
          try {
            await externalConnection?.close();
          } finally {
            await lease.close();
          }
        }
      })();
    }
    return closePromise;
  };

  try {
    const created = await lease.client.send<{ targetId: string }>(
      "Target.createTarget",
      { url: "about:blank", background: true },
      undefined,
      10_000,
    );
    targetId = created.targetId;
    const attached = await lease.client.send<{ sessionId: string }>(
      "Target.attachToTarget",
      { targetId, flatten: true },
      undefined,
      10_000,
    );
    sessionId = attached.sessionId;
    await lease.client.send("Page.enable", {}, sessionId, 10_000);
    await lease.client.send("Runtime.enable", {}, sessionId, 10_000);

    const loadPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error("CloakBrowser 加载 chatgpt.com 超时，请检查代理或网络。"));
      }, pageLoadTimeoutMs);
      const off = lease.client.on("Page.loadEventFired", (_params, evtSessionId) => {
        if (evtSessionId !== sessionId) return;
        clearTimeout(timer);
        off();
        resolve();
      });
    });

    await lease.client.send("Page.navigate", { url: `${CHATGPT_ORIGIN}/` }, sessionId, pageLoadTimeoutMs);
    await loadPromise;

    const meta = await lease.client.send<{
      result?: { value?: { origin?: string; userAgent?: string } };
      exceptionDetails?: { text?: string };
    }>(
      "Runtime.evaluate",
      {
        expression: "({ origin: location.origin, userAgent: navigator.userAgent })",
        returnByValue: true,
      },
      sessionId,
      10_000,
    );

    if (meta.exceptionDetails) {
      throw new Error(meta.exceptionDetails.text ?? "读取 CloakBrowser 页面上下文失败。");
    }
    const origin = meta.result?.value?.origin;
    const userAgent = meta.result?.value?.userAgent;
    if (origin !== CHATGPT_ORIGIN) {
      throw new ImageGenerationError(
        "account_expired",
        "ChatGPT Web 会话已失效或被重定向，请打开 CloakBrowser 重新登录 ChatGPT。",
      );
    }

    const activeSessionId = sessionId;

    return {
      ...(typeof userAgent === "string" && userAgent.trim() ? { userAgent } : {}),
      close,
      fetch: async (requestPath, init) => {
        const reqHeaders = new Headers(init.headers);
        const { url, sameOrigin } = validateAndClassifyUrl(requestPath, reqHeaders);
        init.signal?.throwIfAborted();

        if (!sameOrigin) {
          externalConnection ??= await options.connectExternal(options.account);
          return externalConnection.fetch(requestPath, init);
        }

        let bodyText: string | undefined;
        let bodyBase64: string | undefined;
        if (init.body !== undefined && init.body !== null) {
          if (typeof init.body === "string") {
            bodyText = init.body;
          } else if (init.body instanceof Uint8Array) {
            bodyBase64 = Buffer.from(init.body).toString("base64");
          } else {
            throw new Error("图片请求体必须为 JSON 或图片二进制。");
          }
        }

        const requestId = randomUUID();
        const expression = buildInPageFetchExpression({
          requestId,
          url,
          method: init.method ?? "GET",
          headers: serializeHeadersForBrowserFetch(reqHeaders),
          ...(bodyText !== undefined ? { bodyText } : {}),
          ...(bodyBase64 !== undefined ? { bodyBase64 } : {}),
        });

        let aborted = false;
        const onAbort = () => {
          aborted = true;
          void lease.client
            .send(
              "Runtime.evaluate",
              { expression: `globalThis.__moriCloakFetchAborts?.[${JSON.stringify(requestId)}]?.abort()` },
              activeSessionId,
              3_000,
            )
            .catch(() => {});
        };
        init.signal?.addEventListener("abort", onAbort, { once: true });

        try {
          const evaluated = await new Promise<{
            result?: { value?: InPageFetchPayload };
            exceptionDetails?: { text?: string };
          }>((resolve, reject) => {
            const abortReject = () => reject(init.signal?.reason ?? new Error("请求已取消"));
            if (init.signal?.aborted) {
              abortReject();
              return;
            }
            init.signal?.addEventListener("abort", abortReject, { once: true });
            void lease.client
              .send<{
                result?: { value?: InPageFetchPayload };
                exceptionDetails?: { text?: string };
              }>(
                "Runtime.evaluate",
                {
                  expression,
                  awaitPromise: true,
                  returnByValue: true,
                },
                activeSessionId,
                fetchTimeoutMs,
              )
              .then(
                (value) => {
                  init.signal?.removeEventListener("abort", abortReject);
                  resolve(value);
                },
                (error) => {
                  init.signal?.removeEventListener("abort", abortReject);
                  reject(error);
                },
              );
          });

          if (aborted || init.signal?.aborted) {
            throw init.signal?.reason ?? new Error("请求已取消");
          }
          if (evaluated.exceptionDetails) {
            throw new Error(evaluated.exceptionDetails.text ?? "CloakBrowser 页面内请求执行失败。");
          }
          const payload = evaluated.result?.value;
          if (!payload) {
            throw new Error("CloakBrowser 未返回有效响应。");
          }
          if (!payload.ok) {
            throw new Error(payload.error || "CloakBrowser 页面内请求失败。");
          }

          const responseHeaders = new Headers();
          for (const [name, value] of payload.headers ?? []) {
            responseHeaders.append(name, value);
          }
          const status = payload.status ?? 200;
          const statusText = payload.statusText ?? "";
          if (status === 204 || status === 304) {
            return new Response(null, { status, statusText, headers: responseHeaders });
          }
          const body =
            payload.encoding === "base64"
              ? Buffer.from(payload.body ?? "", "base64")
              : (payload.body ?? "");
          return new Response(body, { status, statusText, headers: responseHeaders });
        } finally {
          init.signal?.removeEventListener("abort", onAbort);
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
