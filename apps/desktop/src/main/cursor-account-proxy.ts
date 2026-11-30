import type { OpenAIAccountProxyConfig } from "../shared/openai-account";
import { buildCodexProxyEnv, resolveCodexProxyUrl, type SystemProxyResolver } from "./codex-proxy";
import { startSocksToHttpBridge, type SocksHttpBridge } from "./socks-http-bridge";

/**
 * Resolved outbound route for one account.
 *
 * `env` is what the CLI child process receives; when the account's SOCKS proxy is
 * forwarded through a loopback HTTP bridge, that env holds the bridge URL, not the
 * account's proxy. `endpoint` therefore records the upstream the traffic really
 * traverses so UI never has to read the (bridge) env back. Credentials are never
 * included in either endpoint.
 */
export interface AccountProxyRoute {
  env: NodeJS.ProcessEnv;
  /** Sanitized upstream proxy: scheme + host + port only. */
  endpoint?: string;
  /** Loopback HTTP proxy Mori runs when the upstream is SOCKS. */
  bridgeEndpoint?: string;
}

/** Strip credentials and path so a proxy URL is safe to render in the UI. */
export function sanitizeProxyEndpoint(proxyUrl: string): string | undefined {
  try {
    const parsed = new URL(proxyUrl);
    if (!parsed.hostname) return undefined;
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
  } catch {
    return undefined;
  }
}

export class CursorAccountProxy {
  // ACP processes can survive a turn. Keep their original bridge alive until app shutdown.
  private readonly bridges = new Map<string, Promise<SocksHttpBridge>>();

  async route(config: OpenAIAccountProxyConfig, systemProxy: SystemProxyResolver): Promise<AccountProxyRoute> {
    const upstream = await resolveCodexProxyUrl(config, systemProxy);
    let envUrl = upstream;
    let bridgeEndpoint: string | undefined;
    if (upstream && new URL(upstream).protocol.startsWith("socks")) {
      let bridge = this.bridges.get(upstream);
      if (!bridge) {
        bridge = startSocksToHttpBridge(upstream).catch((error: unknown) => {
          this.bridges.delete(upstream);
          throw error;
        });
        this.bridges.set(upstream, bridge);
      }
      bridgeEndpoint = `http://127.0.0.1:${(await bridge).port}`;
      envUrl = bridgeEndpoint;
    }
    // Cursor's spawn helpers overlay these values on process.env.
    const env = buildCodexProxyEnv({}, { mode: "proxy", url: envUrl ?? "" });
    if (!upstream) env.NO_PROXY = env.no_proxy = "*";
    const endpoint = upstream ? sanitizeProxyEndpoint(upstream) : undefined;
    return {
      env,
      ...(endpoint ? { endpoint } : {}),
      ...(bridgeEndpoint ? { bridgeEndpoint } : {}),
    };
  }

  async env(config: OpenAIAccountProxyConfig, systemProxy: SystemProxyResolver): Promise<NodeJS.ProcessEnv> {
    return (await this.route(config, systemProxy)).env;
  }

  dispose(): void {
    for (const bridge of this.bridges.values()) {
      void bridge.then((value) => value.close(), () => {});
    }
    this.bridges.clear();
  }
}
