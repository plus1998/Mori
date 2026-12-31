import { userFacingErrorTranslations } from "./user-facing-error-i18n";

export interface UserFacingErrorOptions {
  translate?: (key: string) => string;
  fallback?: string;
  /** Optional unpersisted form secrets; never retained or logged. */
  draftSecrets?: readonly string[];
}

export type UserErrorCategory =
  | "proxy" | "proxyAuth" | "network" | "offline" | "dns" | "tls" | "timeout"
  | "auth" | "permission" | "rateLimit" | "quota" | "overloaded" | "notFound" | "badRequest"
  | "cancelled" | "storage" | "disk" | "desktop" | "unknown" | "business";

export interface UserFacingError {
  message: string;
  category: UserErrorCategory;
  /** Redacted diagnostic text, safe for an explicit detail disclosure. */
  detail?: string;
}

/** Accept only actual error text, not arbitrary object serialization. */
function rawMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) {
    // Some HTTP/TLS failures expose their useful code only in Error.cause.
    const messages: string[] = [];
    const seen = new Set<unknown>();
    let current: unknown = error;
    while (current instanceof Error && !seen.has(current) && messages.length < 4) {
      seen.add(current);
      const code = (current as Error & { code?: unknown }).code;
      messages.push([current.name === "AbortError" ? "AbortError: " + current.message : current.message, typeof code === "string" && !current.message.includes(code) ? code : ""].filter(Boolean).join(" · "));
      current = current.cause;
    }
    return [...new Set(messages.filter(Boolean))].join(" · ");
  }
  return "";
}

/** Remove credentials before *any* rendered error, including diagnostic disclosures. */
export function redactErrorDetails(text: string, draftSecrets: readonly string[] = []): string {
  let safe = text;
  for (const secret of draftSecrets) {
    if (secret.trim()) safe = safe.replaceAll(secret.trim(), "••••");
  }
  return safe
    .replace(/((?:\bCookie|\bSet-Cookie)[\"']?\s*[:=]\s*)[^\n\r]*/gi, "$1••••")
    .replace(/\b(?:https?|wss?|socks5h?):\/\/[^\s"'<>]+/gi, (value) => {
      try {
        const url = new URL(value);
        // Even path segments may contain tokens. An origin is enough for troubleshooting.
        return url.origin === "null" ? `${url.protocol}//${url.host}` : url.origin;
      } catch {
        return "[URL]";
      }
    })
    .replace(/(\b(?:bearer|basic)\s+)[^\s,;"'<>]+/gi, "$1••••")
    .replace(/((?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|id[-_ ]?token|authorization|proxy[-_ ]?authorization|password|passwd|client[-_ ]?secret|session[-_ ]?token|cookie|set-cookie|secret|token)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}"'<>]+)/gi, "$1••••")
    .replace(/\b(?:sk-|xox[baprs]-|gh[pousr]_|github_pat_|AIza)[A-Za-z0-9_-]{6,}/g, "••••")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "••••")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

export function unwrapIpcErrorMessage(text: string): string {
  let result = text.trim();
  // String(Error) prepends an extra Error:, including nested IPC failures.
  for (let index = 0; index < 6; index++) {
    const next = result.replace(/^(?:Error(?: invoking remote method '[^']+')?|TypeError|RangeError|EvalError|ReferenceError|AbortError|NetworkError|DOMException):\s*/i, "").trim();
    if (next === result) break;
    result = next;
  }
  // Localized context may precede the IPC rejection. Remove method plumbing
  // while retaining the real business sentence or actual technical reason.
  return result.replace(/\bError invoking remote method '[^']+':\s*(?:Error:\s*)?/gi, "").trim();
}

function explicitBusinessGuidance(text: string): boolean {
  return /(?:请(?:先|勿|不要|选择|检查|确认|设置|添加|修改|重试|等待|重新)|无法安全|待核对|待确认|结果未知|不能确定|已撤销|已提交|正在确认|不应重新|\b(?:do not retry|verify (?:the|its) result|cannot safely|awaiting confirmation|result is unknown|please (?:select|choose|enter|provide|remove|check|confirm|wait|sign in))\b)/iu.test(text);
}

/** Ordered: prefer observed specific cause to a generic outer network/fetch wrapper.
 * Business-level uncertainty/permission instructions must not become a retry instruction. */
function classify(text: string): UserErrorCategory | undefined {
  if (/\b(?:ERR_PROXY_AUTH(?:_REQUESTED|_UNSUPPORTED)?|ERR_PROXY_CERTIFICATE_INVALID)\b|proxy authentication required|\bHTTP\s*407\b/i.test(text)) return "proxyAuth";
  if (/\b(?:ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_NO_SUPPORTED_PROXIES|ERR_SOCKS_CONNECTION_FAILED|ERR_MANDATORY_PROXY_CONFIGURATION_FAILED|PROXY_CONNECTION_FAILED)\b|proxy connection (?:failed|refused)|proxy connect(?:ion)? (?:error|timed out)|failed to connect to proxy/i.test(text)) return "proxy";
  if (/\b(?:ERR_INTERNET_DISCONNECTED|ENETDOWN|ENETUNREACH|EHOSTUNREACH)\b|network is unreachable|no internet connection/i.test(text)) return "offline";
  if (/\b(?:ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN|DNS_PROBE_FINISHED_NXDOMAIN|ERR_DNS_TIMED_OUT)\b|getaddrinfo\b|name resolution failed/i.test(text)) return "dns";
  if (/\b(?:ERR_CERT_[A-Z_]+|ERR_SSL_[A-Z_]+|CERT_HAS_EXPIRED|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT(?:_LOCALLY)?|ERR_TLS_[A-Z_]+)\b|certificate (?:has expired|verify failed|verification failed)|self.signed certificate|TLS handshake failed|before secure TLS connection was established/i.test(text)) return "tls";
  if (/\b(?:ERR_TIMED_OUT|ETIMEDOUT|ESOCKETTIMEDOUT|UND_ERR_(?:CONNECT|HEADERS|BODY)_TIMEOUT|DEADLINE_EXCEEDED)\b|^timeout(?:error)?\b|\b(?:request|connection|operation|response|login|authentication|fetch) (?:has )?(?:timed out|timeout)\b|\btimed out after\b/i.test(text)) return "timeout";
  if (/\b(?:insufficient_quota|quota_exceeded|usage_limit_reached|quota_exhausted)\b|\b(?:quota (?:is )?(?:exhausted|exceeded)|exceeded your current quota|insufficient quota)\b/i.test(text)) return "quota";
  if (/\b(?:rate_limit_exceeded|resource_exhausted|too many requests|rate limit (?:exceeded|reached))\b|\b(?:HTTP|status(?: code)?[=:]?|code)\s*429\b|^429(?:\s|:|$)/i.test(text)) return "rateLimit";
  if (/\b(?:invalid_api_key|auth_failed|invalid_grant|invalid_token|invalid (?:x[-_ ]?)?api[-_ ]?key|unauthenticated|authentication failed|unauthorized|not (?:logged|signed) in|not authenticated|credentials (?:expired|invalid)|token (?:has )?expired|HTTP\s*401)\b|\bstatus(?: code)?[=:]?\s*401\b|^401(?:\s|:|$)/i.test(text)) return "auth";
  if (/\b(?:permission_denied|access_denied|permission denied|access denied|forbidden|HTTP\s*403)\b|\bstatus(?: code)?[=:]?\s*403\b|^403(?:\s|:|$)/i.test(text)) return "permission";
  if (/\b(?:ERR_CONNECTION_(?:REFUSED|RESET|CLOSED|ABORTED)|ERR_NETWORK_CHANGED|ECONNREFUSED|ECONNRESET|ECONNABORTED|EPIPE|UND_ERR_SOCKET)\b|\bsocket hang up\b|\bfetch failed\b|\bfailed to fetch\b|\bnetwork ?error\b|\bnetwork request failed\b|\bconnection (?:was )?(?:reset|refused|closed)\b|\bclient network socket disconnected\b/i.test(text)) return "network";
  if (/\b(?:bad gateway|service unavailable|gateway timeout|server overloaded|overloaded_error)\b|\b(?:HTTP|status(?: code)?[=:]?)\s*50[0234]\b|^50[0234](?:\s|:|$)/i.test(text)) return "overloaded";
  if (/\b(?:model_not_found|resource_not_found|ERR_FILE_NOT_FOUND)\b|\b(?:HTTP|status(?: code)?[=:]?)\s*404\b|^404(?:\s|:|$)/i.test(text)) return "notFound";
  if (/\b(?:invalid_request_error|INVALID_ARGUMENT)\b|\b(?:HTTP|status(?: code)?[=:]?)\s*400\b|^400(?:\s|:|$)/i.test(text)) return "badRequest";
  if (/\b(?:ABORT_ERR|ERR_ABORTED|ERR_CANCELED|ERR_CANCELLED|AbortError)\b|^(?:the )?(?:operation|request|action|user) (?:was |has )?(?:aborted|cancelled|canceled)\.?$/i.test(text)) return "cancelled";
  if (/\bENOSPC\b|\bno space left on device\b/i.test(text)) return "disk";
  if (/\b(?:ENOENT|EACCES|EPERM|EISDIR|ENOTDIR|EROFS)\b/i.test(text)) return "storage";
  if (/\b(?:no handler registered|ipc (?:channel|connection|handler)|object has been destroyed|render frame was disposed|desktop API unavailable|desktop bridge (?:is )?unavailable|webcontents is destroyed|channel closed)\b/i.test(text)) return "desktop";
  return undefined;
}

function opaqueTechnicalError(raw: string, text: string): boolean {
  return /\b(?:TypeError|ReferenceError|RangeError|SyntaxError|DOMException):|\bnet::ERR_|\b(?:ERR|UND_ERR)_[A-Z0-9_]+\b|\bCannot (?:read properties|set properties|find module)\b|\bis not a function\b|\bUnexpected token\b|\bat \S+ \([^)]*:\d+:\d+\)|^\s*[\[{]/i.test(raw)
    || /^\s*[\[{]/.test(text)
    || /\bE[A-Z_]{3,}\b/.test(raw)
    || /^(?:spawn|execFile|unhandled(?:rejection| exception)|internal server error|unexpected error|unknown failure|failed to execute|failed to invoke)\b/i.test(text)
    || /^(?:unknown error|error|exception|null|undefined|\[object Object\])$/i.test(text);
}

/**
 * Interpret errors only at the presentation boundary, never in dispatch/retry
 * policy or persisted evidence. Business guidance remains unchanged, except
 * credential redaction. Unknown low-level exceptions are not shown as program errors.
 */
export function getUserFacingError(error: unknown, options: UserFacingErrorOptions = {}): UserFacingError {
  const t = options.translate ?? ((key: string) => userFacingErrorTranslations["en-US"][key as keyof typeof userFacingErrorTranslations["en-US"]] ?? key);
  const raw = rawMessage(error).trim();
  const text = redactErrorDetails(unwrapIpcErrorMessage(raw), options.draftSecrets).trim();
  // Whole provider JSON bodies can include inputs or unrecognized credential
  // fields. Keep them in the original run diagnostic, not an error popover.
  const detail = /^\s*[\[{]/.test(text) ? undefined : text.slice(0, 1800);
  const diagnostic = detail ? { detail } : {};
  if (!text) return { category: "unknown", message: options.fallback || t("userError.unknown") };

  // Legacy renderer call sites sometimes formatted an error while catching it.
  // Recognize our exact static phrasing when the user later changes language.
  for (const translations of Object.values(userFacingErrorTranslations)) {
    const pair = Object.entries(translations).find(([key, value]) => key !== "userError.details" && value === text);
    if (pair) return { category: pair[0].slice("userError.".length) as UserErrorCategory, message: t(pair[0]) };
  }

  const legacyMessages: Record<string, UserErrorCategory> = {
    "无法连接上游模型 API（网络错误或地址不可达）。请检查 Provider 的 Base URL、网络与 API Key。": "network",
    "连接上游模型 API 失败。请检查网络与 Provider 配置。": "network",
    "上游模型连接中断（流式响应未完成）。请检查 Provider 的 Base URL、API Key 与网络后重试。": "network",
    "上游模型暂时过载或连接中断，请稍后重试。": "overloaded",
    "上游模型服务暂时不可用，请稍后重试或切换 Provider。": "overloaded",
  };
  if (legacyMessages[text]) {
    const category = legacyMessages[text]!;
    // The original message and raw diagnostic still live in the actual run log.
    return { category, message: t(`userError.${category}`) };
  }

  // Preserve already actionable business messages (including exact conflict/stop
  // / pending-result text); never turn them into blanket retry instructions.
  if (detail && (/(?:待核对|待确认|结果未知|无法安全|已提交[^。]*请先|\b(?:do not retry|verify (?:the|its) result|cannot safely|awaiting confirmation|result is unknown)\b)/iu.test(text)
      || (explicitBusinessGuidance(text) && !opaqueTechnicalError(raw, text)))) {
    return { category: "business", message: text.slice(0, 1000) };
  }
  const category = classify(text);
  if (category) return { category, message: t(`userError.${category}`), ...diagnostic };
  if (/^AbortError:/i.test(raw)) return { category: "cancelled", message: t("userError.cancelled"), ...diagnostic };
  if (opaqueTechnicalError(raw, text)) {
    return { category: "unknown", message: options.fallback || t("userError.unknown"), ...diagnostic };
  }
  // Ordinary provider/business error strings may explain a real validation
  // conflict. Do not erase them, translate names, or guess what happened.
  return { category: "business", message: text.slice(0, 1000) };
}

export function formatUserFacingError(error: unknown, options?: UserFacingErrorOptions): string {
  return getUserFacingError(error, options).message;
}
