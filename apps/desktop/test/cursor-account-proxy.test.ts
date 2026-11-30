import { expect, test } from "bun:test";
import { CursorAccountProxy } from "../src/main/cursor-account-proxy";

test("uses only the selected Cursor account route and reuses its SOCKS bridge", async () => {
  const proxy = new CursorAccountProxy();
  const rejectSystemResolution = () => { throw new Error("System route should not be consulted"); };
  try {
    expect(await proxy.env({ mode: "direct" }, rejectSystemResolution)).toMatchObject({
      HTTP_PROXY: "", HTTPS_PROXY: "", https_proxy: "", NO_PROXY: "*",
    });
    expect(await proxy.env({ mode: "system" }, () => "PROXY proxy.example.test:8080")).toMatchObject({
      HTTP_PROXY: "http://proxy.example.test:8080", https_proxy: "http://proxy.example.test:8080",
    });
    const config = { mode: "manual", proxyUrl: "socks5://user:pass@proxy.example.test:1080" } as const;
    const routes = await Promise.all([
      proxy.route(config, rejectSystemResolution),
      proxy.route(config, rejectSystemResolution),
    ]);
    expect(routes[0]?.env.HTTPS_PROXY).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);
    expect(routes[1]).toEqual(routes[0]);
    // UI must show the account's real proxy host, never the loopback bridge alone.
    expect(routes[0]?.endpoint).toBe("socks5://proxy.example.test:1080");
    expect(routes[0]?.endpoint).not.toContain("user:pass");
    expect(routes[0]?.bridgeEndpoint).toBe(routes[0]?.env.HTTPS_PROXY);
    const http = await proxy.route({ mode: "manual", proxyUrl: "http://10.0.0.9:8888" }, rejectSystemResolution);
    expect(http.endpoint).toBe("http://10.0.0.9:8888");
    expect(http.bridgeEndpoint).toBeUndefined();
    expect(http.env.HTTPS_PROXY).toBe("http://10.0.0.9:8888");
  } finally {
    proxy.dispose();
  }
});
