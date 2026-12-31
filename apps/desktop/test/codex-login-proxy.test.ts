import { describe, expect, test } from "bun:test";
import { parseOptionalCodexLoginProxy } from "../src/shared/codex-login-proxy";
import { webChatProxyConfig } from "../src/shared/web-chat-list";

describe("optional Codex account login proxy", () => {
  test("blank preserves the existing system-network choice", () => {
    expect(parseOptionalCodexLoginProxy("  ")).toEqual({ proxyMode: "system" });
  });
  test("accepts the formats supported by the actual account browser", () => {
    for (const url of ["http://127.0.0.1:7890", "https://proxy.example:443", "socks4://127.0.0.1:1080", "socks5://alice:p%40ss@[::1]:1080", "http://alice:p%40ss@proxy.example:8080"]) {
      expect(parseOptionalCodexLoginProxy(` ${url} `)).toEqual({ proxyMode: "manual", proxyUrl: url });
      expect(webChatProxyConfig(url).mode).toBe("fixed_servers");
    }
  });
  test("rejects unsupported, malformed, and resource URLs without echoing credentials", () => {
    for (const url of ["direct", "127.0.0.1:7890", "ftp://alice:private@proxy.example", "socks4://alice:private@proxy.example:1080", "http://alice:private@proxy.example/path", "https://proxy.example/?private=1", "http://alice:%zzprivate@proxy.example", "http://", "socks5h://host:1080", "http://proxy.example:650000", "http://alice:private@host\n:8080"]) {
      let error: unknown;
      try { parseOptionalCodexLoginProxy(url); } catch (cause) { error = cause; }
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("Enter a valid HTTP, HTTPS, SOCKS4, or SOCKS5 proxy URL.");
      expect((error as Error).message).not.toContain("private");
    }
  });
});
