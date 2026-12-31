import { webChatProxyConfig } from "./web-chat-list";

export type OptionalCodexLoginProxy =
  | { proxyMode: "system" }
  | { proxyMode: "manual"; proxyUrl: string };

/** First-run uses the same proxy formats as the actual account browser, and
 * stores a manual override for the native Codex OAuth client. Do not include
 * the supplied address (which may contain credentials) in validation errors. */
export function parseOptionalCodexLoginProxy(value: string): OptionalCodexLoginProxy {
  const proxyUrl = value.trim();
  if (!proxyUrl) return { proxyMode: "system" };
  try {
    if (/\s|[\u0000-\u001f\u007f]/u.test(proxyUrl)
        || !/^(?:https?|socks[45]):\/\//iu.test(proxyUrl)
        || webChatProxyConfig(proxyUrl).mode !== "fixed_servers") {
      throw new Error();
    }
    return { proxyMode: "manual", proxyUrl };
  } catch {
    throw new Error("Enter a valid HTTP, HTTPS, SOCKS4, or SOCKS5 proxy URL.");
  }
}
