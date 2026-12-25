import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, test } from "bun:test";
import { buildAccountBrowserUserAgent } from "../src/main/account-login-locale";
import {
  buildAcceptLanguageHeader,
  CloakGeoResolver,
  parseElectronSystemHttpProxy,
} from "../src/main/cloakbrowser-geoip";
import { CloakBrowserManager, type CloakBrowserSecretCodec } from "../src/main/cloakbrowser-manager";
import { getCloakBrowserFreeReleaseGuide } from "../src/shared/cloakbrowser";
import {
  CloakBrowserRuntime,
  type SimpleCdpClient,
  classifyCloakBrowserStartupError,
  hasChatGptWebSessionCookies,
  hasClaudeWebSessionCookies,
  hasGeminiWebSessionCookies,
} from "../src/main/cloakbrowser-runtime";
import { prepareBrowserProxyBridge, startHttpAuthProxyBridge } from "../src/main/local-proxy-bridge";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const testCodec: CloakBrowserSecretCodec = {
  encrypt: (plain) => `enc:${Buffer.from(plain, "utf8").toString("base64")}`,
  decrypt: (encoded) => {
    if (!encoded.startsWith("enc:")) throw new Error("bad format");
    return Buffer.from(encoded.slice(4), "base64").toString("utf8");
  },
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("local-proxy-bridge", () => {
  test("forwards HTTP requests and CONNECT tunnels to an authenticated upstream HTTP proxy", async () => {
    const expectedAuth = `Basic ${Buffer.from("alice:s3cr@t", "utf8").toString("base64")}`;

    // Target origin HTTP server
    const targetServer = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, path: req.url }));
    });
    await new Promise<void>((resolve) => targetServer.listen(0, "127.0.0.1", resolve));
    const targetPort = (targetServer.address() as net.AddressInfo).port;

    // Mock upstream proxy requiring Basic Proxy-Authorization
    let seenHttpAuth = "";
    let seenConnectAuth = "";
    const upstreamProxy = http.createServer((req, res) => {
      seenHttpAuth = req.headers["proxy-authorization"] ?? "";
      if (seenHttpAuth !== expectedAuth) {
        res.writeHead(407).end("Proxy Auth Required");
        return;
      }
      const targetUrl = new URL(req.url ?? "");
      const proxyReq = http.request(
        {
          hostname: targetUrl.hostname,
          port: targetUrl.port,
          path: targetUrl.pathname + targetUrl.search,
          method: req.method,
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
          proxyRes.pipe(res);
        },
      );
      req.pipe(proxyReq);
    });
    upstreamProxy.on("connect", (req, clientSocket, head) => {
      seenConnectAuth = req.headers["proxy-authorization"] ?? "";
      if (seenConnectAuth !== expectedAuth) {
        clientSocket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
        return;
      }
      const [host, portStr] = (req.url ?? "").split(":");
      const serverSocket = net.connect(Number(portStr), host, () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) serverSocket.write(head);
        serverSocket.pipe(clientSocket);
        clientSocket.pipe(serverSocket);
      });
    });
    await new Promise<void>((resolve) => upstreamProxy.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstreamProxy.address() as net.AddressInfo).port;

    const bridge = await startHttpAuthProxyBridge(
      `http://alice:${encodeURIComponent("s3cr@t")}@127.0.0.1:${upstreamPort}`,
    );
    try {
      const bridgeUrl = new URL(bridge.proxyServerArg);
      const bridgePort = Number(bridgeUrl.port);

      // 1. Plain HTTP via bridge (no auth sent by client)
      const httpBody = await new Promise<string>((resolve, reject) => {
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port: bridgePort,
            path: `http://127.0.0.1:${targetPort}/quota`,
            method: "GET",
          },
          (res) => {
            let data = "";
            res.on("data", (chunk) => {
              data += chunk.toString("utf8");
            });
            res.on("end", () => resolve(data));
          },
        );
        req.on("error", reject);
        req.end();
      });
      expect(JSON.parse(httpBody)).toEqual({ ok: true, path: "/quota" });
      expect(seenHttpAuth).toBe(expectedAuth);

      // 2. CONNECT tunnel via bridge
      const connectResponse = await new Promise<string>((resolve, reject) => {
        const socket = net.connect(bridgePort, "127.0.0.1", () => {
          socket.write(`CONNECT 127.0.0.1:${targetPort} HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\n\r\n`);
        });
        let phase = 0;
        let buf = "";
        socket.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          if (phase === 0 && buf.includes("\r\n\r\n")) {
            phase = 1;
            buf = "";
            socket.write(`GET /tunnel HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\nConnection: close\r\n\r\n`);
          }
        });
        socket.on("end", () => resolve(buf));
        socket.on("error", reject);
      });
      expect(connectResponse).toContain('{"ok":true,"path":"/tunnel"}');
      expect(seenConnectAuth).toBe(expectedAuth);
    } finally {
      bridge.close();
      upstreamProxy.close();
      targetServer.close();
    }
  });

  test("prepareBrowserProxyBridge handles direct, system, and plain HTTP without spawning bridge", async () => {
    expect(await prepareBrowserProxyBridge("direct")).toBeUndefined();
    expect(await prepareBrowserProxyBridge("system")).toBeUndefined();
    const plain = await prepareBrowserProxyBridge("manual", "http://127.0.0.1:8080");
    expect(plain?.proxyServerArg).toBe("http://127.0.0.1:8080");
    expect(plain?.isLocalBridge).toBe(false);
    plain?.close();
  });
});

describe("CloakBrowserManager", () => {
  test("installs binary, encrypts global & account license keys, remembers engine, and uninstalls cleanly", async () => {
    const userDataDir = await makeTempDir("mori-cloak-userdata-");
    const homeDir = await makeTempDir("mori-cloak-home-");

    const manager = new CloakBrowserManager({
      userDataDir,
      homeDir,
      platform: "win32",
      arch: "x64",
      secretCodec: testCodec,
      resolveReleaseAsset: async () => ({
        version: "158.0.8127.36.1",
        platformTag: "windows-x64",
        assetName: "cloakbrowser-windows-x64.zip",
        downloadUrl: "https://example.invalid/cloakbrowser-windows-x64.zip",
        skipSignatureCheck: true,
      }),
      fetchImpl: (async () =>
        new Response(Buffer.from("fake-zip-bytes"), {
          status: 200,
          headers: { "content-length": "14" },
        })) as unknown as typeof fetch,
      extractArchive: async (_archivePath, destinationDir) => {
        const inner = path.join(destinationDir, "cloakbrowser");
        await fsp.mkdir(inner, { recursive: true });
        await fsp.writeFile(path.join(inner, "chrome.exe"), "fake-binary");
      },
      probeBinary: async () => ({ ok: true, version: "158.0.8127.36.1" }),
    });

    expect((await manager.getStatus()).phase).toBe("not_installed");

    const installed = await manager.install();
    expect(installed.phase).toBe("installed");
    expect(installed.source).toBe("managed");
    expect(installed.version).toBe("158.0.8127.36.1");
    expect(installed.binaryPath?.endsWith("chrome.exe")).toBe(true);

    // Keys stored encrypted, never plaintext on disk
    await manager.setGlobalLicenseKey("cb_global_secret_12345");
    await manager.setAccountLicenseKey("codex", "acc-1", "cb_account_secret_99999");
    await manager.setAccountEngine("codex", "acc-1", "cloakbrowser");

    const rawConfig = await fsp.readFile(path.join(manager.rootDir, "config.json"), "utf8");
    expect(rawConfig).not.toContain("cb_global_secret_12345");
    expect(rawConfig).not.toContain("cb_account_secret_99999");

    expect(manager.resolveGlobalLicenseKey()).toBe("cb_global_secret_12345");
    expect(manager.resolveAccountLicenseKey("codex", "acc-1")).toBe("cb_account_secret_99999");
    expect(manager.resolveAccountLicenseKey("grok", "acc-2")).toBe("cb_global_secret_12345");
    expect(manager.getAccountEngine("codex", "acc-1")).toBe("cloakbrowser");
    expect(manager.getAccountEngine("grok", "acc-2")).toBe("builtin");

    const runtime = new CloakBrowserRuntime({ userDataDir, manager });
    const events: string[] = [];
    const input = {
      provider: "codex" as const, accountId: "acc-1",
      clearBuiltin: async () => { events.push("builtin"); },
      onCleared: () => { events.push("auth"); },
    };
    const dir = runtime.profileDirFor("codex", "acc-1");
    await fsp.mkdir(dir, { recursive: true });
    await runtime.switchAccountBrowser({ ...input, current: "cloakbrowser", next: "cloakbrowser" });
    expect(events).toEqual([]);
    expect(fs.existsSync(dir)).toBe(true);
    await runtime.switchAccountBrowser({ ...input, current: "cloakbrowser", next: "builtin" });
    expect(events).toEqual(["auth"]);
    expect(fs.existsSync(dir)).toBe(false);
    expect(manager.getAccountEngine("codex", "acc-1")).toBe("builtin");
    await expect(runtime.switchAccountBrowser({
      ...input, current: "builtin", next: "cloakbrowser",
      clearBuiltin: async () => { throw new Error("clear failed"); },
    })).rejects.toThrow("clear failed");
    expect(manager.getAccountEngine("codex", "acc-1")).toBe("builtin");
    expect(events).toEqual(["auth"]);
    await runtime.switchAccountBrowser({ ...input, current: "builtin", next: "cloakbrowser" });
    expect(events).toEqual(["auth", "builtin", "auth"]);
    expect(manager.getAccountEngine("codex", "acc-1")).toBe("cloakbrowser");
    expect(manager.resolveAccountLicenseKey("codex", "acc-1")).toBe("cb_account_secret_99999");

    // Uninstall removes managed files
    const afterUninstall = await manager.uninstallManaged();
    expect(afterUninstall.phase).toBe("not_installed");
    // A legacy preference can disagree with the browser that owns the login.
    await expect(runtime.switchAccountBrowser({
      ...input, current: "builtin", next: "cloakbrowser",
    })).rejects.toThrow();
    expect(events).toEqual(["auth", "builtin", "auth"]);
  });

  test("auto-detects existing ~/.cloakbrowser cache binary and prefers newest version", async () => {
    const userDataDir = await makeTempDir("mori-cloak-cache-ud-");
    const homeDir = await makeTempDir("mori-cloak-cache-home-");

    const oldBin = path.join(homeDir, ".cloakbrowser", "chromium-146.0.1.1", "chrome");
    const newBin = path.join(homeDir, ".cloakbrowser", "chromium-158.0.8127.36", "chrome");
    await fsp.mkdir(path.dirname(oldBin), { recursive: true });
    await fsp.mkdir(path.dirname(newBin), { recursive: true });
    await fsp.writeFile(oldBin, "old");
    await fsp.writeFile(newBin, "new");

    const manager = new CloakBrowserManager({
      userDataDir,
      homeDir,
      platform: "linux",
      arch: "x64",
      secretCodec: testCodec,
      probeBinary: async (binPath) => ({
        ok: true,
        version: binPath.includes("158") ? "158.0.8127.36" : "146.0.1.1",
      }),
    });

    const status = await manager.getStatus();
    expect(status.phase).toBe("installed");
    expect(status.source).toBe("cache");
    expect(status.version).toBe("158.0.8127.36");
    expect(status.binaryPath).toBe(newBin);
  });

  test("resolves a custom macOS app and reports a broken custom path even when a cache exists", async () => {
    const homeDir = await makeTempDir("mori-cloak-custom-home-");
    const userDataDir = await makeTempDir("mori-cloak-custom-ud-");
    const appPath = path.join(homeDir, "Chromium.app");
    const executable = path.join(appPath, "Contents", "MacOS", "Chromium");
    const cachedExecutable = path.join(homeDir, ".cloakbrowser", "chromium-145.0.7632.109", "Chromium.app", "Contents", "MacOS", "Chromium");
    for (const file of [executable, cachedExecutable]) {
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, "bin");
    }
    const manager = new CloakBrowserManager({
      userDataDir,
      homeDir,
      platform: "darwin",
      arch: "arm64",
      secretCodec: testCodec,
      probeBinary: async () => ({ ok: true, version: "145.0.7632.109" }),
    });

    const status = await manager.setCustomBinaryPath(`${appPath}/`);
    expect(status).toMatchObject({ phase: "installed", source: "custom", binaryPath: executable });

    await fsp.unlink(executable);
    expect(await manager.getStatus(true)).toMatchObject({ phase: "broken", source: "custom", binaryPath: executable });
    expect(await manager.setCustomBinaryPath()).toMatchObject({ phase: "installed", source: "cache", binaryPath: cachedExecutable });
  });

  test("exposes platformTag in status and maps each platform to its last keyless GitHub release", async () => {
    const cases = [
      {
        platform: "darwin" as const,
        arch: "arm64",
        platformTag: "darwin-arm64" as const,
        tag: "chromium-v145.0.7632.109.2",
        assetName: "cloakbrowser-darwin-arm64.tar.gz",
      },
      {
        platform: "darwin" as const,
        arch: "x64",
        platformTag: "darwin-x64" as const,
        tag: "chromium-v145.0.7632.109.2",
        assetName: "cloakbrowser-darwin-x64.tar.gz",
      },
      {
        platform: "win32" as const,
        arch: "x64",
        platformTag: "windows-x64" as const,
        tag: "chromium-v146.0.7680.177.5",
        assetName: "cloakbrowser-windows-x64.zip",
      },
      {
        platform: "linux" as const,
        arch: "x64",
        platformTag: "linux-x64" as const,
        tag: "chromium-v146.0.7680.177.5",
        assetName: "cloakbrowser-linux-x64.tar.gz",
      },
      {
        platform: "linux" as const,
        arch: "arm64",
        platformTag: "linux-arm64" as const,
        tag: "chromium-v146.0.7680.177.4",
        assetName: "cloakbrowser-linux-arm64.tar.gz",
      },
    ];

    for (const item of cases) {
      const userDataDir = await makeTempDir("mori-cloak-plat-ud-");
      const homeDir = await makeTempDir("mori-cloak-plat-home-");
      const manager = new CloakBrowserManager({
        userDataDir,
        homeDir,
        platform: item.platform,
        arch: item.arch,
        secretCodec: testCodec,
      });
      const status = await manager.getStatus();
      expect(status.platformTag).toBe(item.platformTag);
      const guide = getCloakBrowserFreeReleaseGuide(status.platformTag);
      expect(guide?.tag).toBe(item.tag);
      expect(guide?.assetName).toBe(item.assetName);
      expect(guide?.releaseUrl).toBe(`https://github.com/CloakHQ/CloakBrowser/releases/tag/${item.tag}`);
    }
  });
});

describe("CloakBrowserRuntime", () => {
  test("serializes headless CDP tasks sharing the same license key and persists stable fingerprint seed", async () => {
    const userDataDir = await makeTempDir("mori-cloak-rt-ud-");
    const homeDir = await makeTempDir("mori-cloak-rt-home-");
    const fakeBin = path.join(homeDir, "chrome.exe");
    await fsp.writeFile(fakeBin, "bin");

    const manager = new CloakBrowserManager({
      userDataDir,
      homeDir,
      platform: "win32",
      arch: "x64",
      secretCodec: testCodec,
      probeBinary: async () => ({ ok: true, version: "158.0.0.1" }),
    });
    await manager.setCustomBinaryPath(fakeBin);
    await manager.setGlobalLicenseKey("cb_shared_free_key");

    let activeSpawns = 0;
    let maxConcurrentSpawns = 0;
    let gracefulBrowserCloseCalls = 0;
    const seenFingerprints = new Map<string, string[]>();
    const activeChildren: Array<EventEmitter & { exitCode: number | null; kill: () => boolean }> = [];

    const fakeSpawn = ((_cmd: string, args: readonly string[]) => {
      activeSpawns += 1;
      maxConcurrentSpawns = Math.max(maxConcurrentSpawns, activeSpawns);
      const userDataArg = args.find((a) => a.startsWith("--user-data-dir=")) ?? "";
      const fpArg = args.find((a) => a.startsWith("--fingerprint=")) ?? "";
      const list = seenFingerprints.get(userDataArg) ?? [];
      list.push(fpArg);
      seenFingerprints.set(userDataArg, list);

      const child = new EventEmitter() as EventEmitter & {
        stderr: PassThrough;
        exitCode: number | null;
        signalCode: NodeJS.Signals | null;
        kill: () => boolean;
      };
      child.stderr = new PassThrough();
      child.exitCode = null;
      child.signalCode = null;
      child.kill = () => {
        if (child.exitCode === null) {
          child.exitCode = 0;
          activeSpawns -= 1;
          queueMicrotask(() => child.emit("exit", 0, null));
        }
        return true;
      };
      activeChildren.push(child);
      queueMicrotask(() => {
        child.stderr.write("DevTools listening on ws://127.0.0.1:41234/devtools/browser/fake\n");
      });
      return child;
    }) as unknown as typeof import("node:child_process").spawn;

    const fakeConnectCdp = async () => {
      const targetChild = activeChildren[activeChildren.length - 1];
      const client = {
        send: async (method: string) => {
          if (method === "Browser.close") {
            gracefulBrowserCloseCalls += 1;
            targetChild?.kill();
          }
          return {};
        },
        on: () => () => {},
        close: () => {},
      } as unknown as SimpleCdpClient;
      return client;
    };

    const runtime = new CloakBrowserRuntime({
      userDataDir,
      manager,
      spawnProcess: fakeSpawn,
      connectCdp: fakeConnectCdp,
    });

    const ctx1 = { provider: "grok" as const, accountId: "c1", accountName: "Grok 1", proxyMode: "direct" };
    const ctx2 = { provider: "grok" as const, accountId: "c2", accountName: "Grok 2", proxyMode: "direct" };

    // Fire 3 headless CDP jobs concurrently under the same free key
    await Promise.all([
      runtime.withAccountCdp(ctx1, async () => {
        await new Promise((r) => setTimeout(r, 30));
      }),
      runtime.withAccountCdp(ctx2, async () => {
        await new Promise((r) => setTimeout(r, 30));
      }),
      runtime.withAccountCdp(ctx1, async () => {
        await new Promise((r) => setTimeout(r, 20));
      }),
    ]);

    expect(maxConcurrentSpawns).toBe(1);
    expect(gracefulBrowserCloseCalls).toBe(3);

    // Account c1 ran twice and must have reused the exact same fingerprint seed
    const c1ProfileDir = runtime.profileDirFor("grok", "c1");
    const c1Seeds = seenFingerprints.get(`--user-data-dir=${c1ProfileDir}`);
    expect(c1Seeds?.length).toBe(2);
    expect(c1Seeds?.[0]).toBe(c1Seeds?.[1]);
    expect(fs.existsSync(path.join(c1ProfileDir, ".cloakbrowser-seed"))).toBe(true);

    // Clearing profile removes isolated directory
    await runtime.clearProfile("grok", "c1");
    expect(fs.existsSync(c1ProfileDir)).toBe(false);
  });

  test("classifies concurrency limit, exit codes 76/77/78/79, and invalid license errors with clear Chinese messages", () => {
    const code76 = classifyCloakBrowserStartupError("", 76, {
      provider: "codex",
      accountId: "a1",
      accountName: "账号A",
    });
    expect(code76).toContain("退出码 76");
    expect(code76).toContain("账号A");

    expect(classifyCloakBrowserStartupError("", 77)).toContain("退出码 77");
    expect(classifyCloakBrowserStartupError("", 78)).toContain("退出码 78");
    expect(classifyCloakBrowserStartupError("", 79)).toContain("退出码 79");

    const concurrentMsg = classifyCloakBrowserStartupError("Error: max sessions concurrent limit reached (429)", 1, {
      provider: "codex",
      accountId: "a1",
      accountName: "账号A",
    });
    expect(concurrentMsg).toContain("1 个并发窗口");
    expect(concurrentMsg).toContain("账号A");

    const licenseMsg = classifyCloakBrowserStartupError("Error: invalid license key (401)", 1);
    expect(licenseMsg).toContain("密钥无效或未生效");
  });

  test("buildAccountBrowserUserAgent matches real OS and Chromium version without hardcoding macOS/157", () => {
    const winUa = buildAccountBrowserUserAgent("win32", "136.0.7103.49");
    expect(winUa).toContain("Windows NT 10.0; Win64; x64");
    expect(winUa).toContain("Chrome/136.0.7103.49");
    expect(winUa).not.toContain("Macintosh");
    expect(winUa).not.toContain("Electron");

    const macUa = buildAccountBrowserUserAgent("darwin", "136.0.7103.49");
    expect(macUa).toContain("Macintosh; Intel Mac OS X 10_15_7");
    expect(macUa).toContain("Chrome/136.0.7103.49");
  });

  test("CloakGeoResolver resolves timezone, locale, and WebRTC IP through proxy and caches result", async () => {
    let calls = 0;
    const resolver = new CloakGeoResolver({
      fetchJson: async (_url, proxyUrl) => {
        calls += 1;
        expect(proxyUrl).toBe("http://127.0.0.1:18888");
        return {
          success: true,
          ip: "203.0.113.42",
          country_code: "JP",
          timezone: { id: "Asia/Tokyo" },
        };
      },
    });

    const first = await resolver.resolve({
      proxyMode: "manual",
      proxyCacheKey: "manual:jp",
      httpProxyUrl: "http://127.0.0.1:18888",
    });
    const second = await resolver.resolve({
      proxyMode: "manual",
      proxyCacheKey: "manual:jp",
      httpProxyUrl: "http://127.0.0.1:18888",
    });

    expect(first).toEqual({
      exitIp: "203.0.113.42",
      timezone: "Asia/Tokyo",
      locale: "ja-JP",
      countryCode: "JP",
    });
    expect(second).toEqual(first);
    expect(calls).toBe(1);
    expect(parseElectronSystemHttpProxy("PROXY 127.0.0.1:7890; DIRECT")).toBe("http://127.0.0.1:7890");
    expect(parseElectronSystemHttpProxy("DIRECT")).toBeUndefined();
    expect(buildAcceptLanguageHeader("en-US")).toBe("en-US,en;q=0.9");
    expect(buildAcceptLanguageHeader("ja-JP")).toBe("ja-JP,ja;q=0.9,en-US;q=0.8,en;q=0.7");
    expect(buildAcceptLanguageHeader("en-GB")).toBe("en-GB,en;q=0.9");
  });

  test("detects Gemini and Claude web session cookies and rejects expired or empty values", () => {
    const future = Math.floor(Date.now() / 1_000) + 3_600;
    const past = Math.floor(Date.now() / 1_000) - 60;

    expect(
      hasGeminiWebSessionCookies([
        { name: "__Secure-1PSID", value: "token-123", domain: ".google.com", expires: future },
      ]),
    ).toBe(true);
    expect(
      hasGeminiWebSessionCookies([
        { name: "SID", value: "token-session", domain: "google.com", expires: -1 },
      ]),
    ).toBe(true);
    expect(
      hasGeminiWebSessionCookies([
        { name: "SID", value: "", domain: ".google.com", expires: future },
        { name: "__Secure-3PSID", value: "expired", domain: ".google.com", expires: past },
        { name: "SID", value: "wrong-host", domain: ".evilgoogle.com", expires: future },
      ]),
    ).toBe(false);

    expect(
      hasClaudeWebSessionCookies([
        { name: "sessionKey", value: "sk-ant-sid01-abc", domain: ".claude.ai", expires: future },
      ]),
    ).toBe(true);
    expect(
      hasClaudeWebSessionCookies([
        { name: "sessionKey", value: "sk-ant-sid01-abc", domain: ".claude.ai", expires: past },
      ]),
    ).toBe(false);

    expect(
      hasChatGptWebSessionCookies([
        { name: "__Secure-next-auth.session-token", value: "jwt-token", domain: ".chatgpt.com", expires: future },
      ]),
    ).toBe(true);
    expect(
      hasChatGptWebSessionCookies([
        { name: "__Secure-next-auth.session-token.0", value: "chunk-0", domain: "chatgpt.com", expires: future },
      ]),
    ).toBe(true);
    expect(
      hasChatGptWebSessionCookies([
        { name: "__Secure-next-auth.session-token", value: "", domain: ".chatgpt.com", expires: future },
        { name: "__Secure-next-auth.session-token", value: "expired", domain: ".chatgpt.com", expires: past },
        { name: "__Secure-next-auth.session-token", value: "wrong-host", domain: ".evilchatgpt.com", expires: future },
      ]),
    ).toBe(false);
  });

  test("observes and persists Gemini web session via running headed CDP without creating tabs", async () => {
    const userDataDir = await makeTempDir("mori-cloak-web-session-ud-");
    const homeDir = await makeTempDir("mori-cloak-web-session-home-");
    const fakeBin = path.join(homeDir, "chrome");
    await fsp.writeFile(fakeBin, "bin");

    const manager = new CloakBrowserManager({
      userDataDir,
      homeDir,
      platform: "darwin",
      arch: "arm64",
      secretCodec: testCodec,
      probeBinary: async () => ({ ok: true, version: "158.0.0.1" }),
    });
    await manager.setCustomBinaryPath(fakeBin);

    let cookiesState: Array<{ name: string; value: string; domain: string; path: string; expires: number }> = [];
    let createTargetCalls = 0;
    const observedChanges: boolean[] = [];
    let currentChild: (EventEmitter & {
      stderr: PassThrough;
      exitCode: number | null;
      signalCode: NodeJS.Signals | null;
      kill: () => boolean;
    }) | undefined;

    const fakeSpawn = (() => {
      const child = new EventEmitter() as EventEmitter & {
        stderr: PassThrough;
        exitCode: number | null;
        signalCode: NodeJS.Signals | null;
        kill: () => boolean;
      };
      child.stderr = new PassThrough();
      child.exitCode = null;
      child.signalCode = null;
      child.kill = () => {
        if (child.exitCode === null) {
          child.exitCode = 0;
          queueMicrotask(() => child.emit("exit", 0, null));
        }
        return true;
      };
      currentChild = child;
      queueMicrotask(() => {
        child.stderr.write("DevTools listening on ws://127.0.0.1:42222/devtools/browser/headed\n");
      });
      return child;
    }) as unknown as typeof import("node:child_process").spawn;

    const fakeConnectCdp = async () => {
      return {
        send: async (method: string) => {
          if (method === "Storage.getCookies") {
            return { cookies: cookiesState };
          }
          if (method === "Target.createTarget") {
            createTargetCalls += 1;
            return { targetId: "t1" };
          }
          if (method === "Browser.close") {
            currentChild?.kill();
            return {};
          }
          return {};
        },
        on: () => () => {},
        close: () => {},
      } as unknown as SimpleCdpClient;
    };

    const runtime = new CloakBrowserRuntime({
      userDataDir,
      manager,
      spawnProcess: fakeSpawn,
      connectCdp: fakeConnectCdp,
    });

    const ctx = {
      provider: "antigravity" as const,
      accountId: "agy_00000000-0000-4000-8000-000000000001",
      accountName: "Google Test",
      proxyMode: "direct",
    };

    await runtime.openHeaded(
      ctx,
      "https://gemini.google.com/app",
      undefined,
      {
        urls: ["https://gemini.google.com/app"],
        checkCookies: hasGeminiWebSessionCookies,
        intervalMs: 500,
        onChanged: (value) => observedChanges.push(value),
      },
    );

    // Initially signed out -> observed false.
    await new Promise((r) => setTimeout(r, 80));
    expect(runtime.getCachedWebSessionFlag("antigravity", ctx.accountId)).toBe(false);
    expect(observedChanges).toEqual([false]);

    // Simulate user signing into Gemini inside the running CloakBrowser window.
    cookiesState = [
      {
        name: "__Secure-1PSID",
        value: "valid-google-cookie",
        domain: ".google.com",
        path: "/",
        expires: Math.floor(Date.now() / 1_000) + 3_600,
      },
    ];

    const synced = await runtime.syncRunningWebSessionFlag(
      "antigravity",
      ctx.accountId,
      ["https://gemini.google.com/app"],
      hasGeminiWebSessionCookies,
    );
    expect(synced).toBe(true);
    expect(createTargetCalls).toBe(0);

    // A fresh runtime instance (simulating app restart) reads the persisted state from disk.
    const restartedRuntime = new CloakBrowserRuntime({
      userDataDir,
      manager,
      spawnProcess: fakeSpawn,
      connectCdp: fakeConnectCdp,
    });
    expect(restartedRuntime.getCachedWebSessionFlag("antigravity", ctx.accountId)).toBe(true);

    // OAuth can reuse an already open account window. Finishing the attempt leaves that
    // window open, but closing the browser while authorizing must still cancel the attempt.
    let closedAuthorizations = 0;
    const onClosed = () => { closedAuthorizations += 1; };
    const firstAuthorization = await runtime.openAuthorizationSession(ctx, "https://example.com/authorize", { onClosed });
    await firstAuthorization.close();
    expect(runtime.getActiveWindows()).toHaveLength(1);
    const secondAuthorization = await runtime.openAuthorizationSession(ctx, "https://example.com/authorize", { onClosed });
    await runtime.closeAccount(ctx.provider, ctx.accountId);
    await secondAuthorization.close();
    expect(closedAuthorizations).toBe(1);

    // Clearing the profile removes both memory and disk session flags.
    await runtime.clearProfile("antigravity", ctx.accountId);
    expect(runtime.getCachedWebSessionFlag("antigravity", ctx.accountId)).toBeUndefined();
    expect(restartedRuntime.getCachedWebSessionFlag("antigravity", ctx.accountId)).toBe(true);
    // A clean runtime after profile deletion sees no persisted state.
    const cleanRuntime = new CloakBrowserRuntime({ userDataDir, manager });
    expect(cleanRuntime.getCachedWebSessionFlag("antigravity", ctx.accountId)).toBeUndefined();
  });

  test("openAccountCdpLease holds license queue until close() and fetchJsonFromRunningOrigin reuses open ChatGPT tab", async () => {
    const userDataDir = await makeTempDir("mori-cloak-lease-ud-");
    const homeDir = await makeTempDir("mori-cloak-lease-home-");
    const fakeBin = path.join(homeDir, "chrome");
    await fsp.writeFile(fakeBin, "bin");

    const manager = new CloakBrowserManager({
      userDataDir,
      homeDir,
      platform: "darwin",
      arch: "arm64",
      secretCodec: testCodec,
      probeBinary: async () => ({ ok: true, version: "158.0.0.1" }),
    });
    await manager.setCustomBinaryPath(fakeBin);
    await manager.setGlobalLicenseKey("cb_shared_key");

    const events: string[] = [];
    let createTargetCalls = 0;
    const activeChildren: Array<EventEmitter & { exitCode: number | null; kill: () => boolean }> = [];

    const fakeSpawn = ((_cmd: string, args: readonly string[]) => {
      const headless = args.includes("--headless=new");
      events.push(headless ? "spawn:headless" : "spawn:headed");
      const child = new EventEmitter() as EventEmitter & {
        stderr: PassThrough;
        exitCode: number | null;
        signalCode: NodeJS.Signals | null;
        kill: () => boolean;
      };
      child.stderr = new PassThrough();
      child.exitCode = null;
      child.signalCode = null;
      child.kill = () => {
        if (child.exitCode === null) {
          child.exitCode = 0;
          events.push(headless ? "exit:headless" : "exit:headed");
          queueMicrotask(() => child.emit("exit", 0, null));
        }
        return true;
      };
      activeChildren.push(child);
      queueMicrotask(() => {
        child.stderr.write(`DevTools listening on ws://127.0.0.1:${43000 + activeChildren.length}/devtools/browser/fake\n`);
      });
      return child;
    }) as unknown as typeof import("node:child_process").spawn;

    const fakeConnectCdp = async () => {
      const targetChild = activeChildren[activeChildren.length - 1];
      return {
        send: async (method: string) => {
          if (method === "Target.getTargets") {
            return {
              targetInfos: [
                { targetId: "chatgpt-tab-1", type: "page", url: "https://chatgpt.com/c/abc" },
              ],
            };
          }
          if (method === "Target.createTarget") {
            createTargetCalls += 1;
            return { targetId: "temp-tab" };
          }
          if (method === "Target.attachToTarget") {
            return { sessionId: "sess-1" };
          }
          if (method === "Runtime.evaluate") {
            return {
              result: {
                value: {
                  status: 200,
                  contentType: "application/json",
                  json: true,
                  body: { accessToken: "web-tok" },
                  finalUrl: "https://chatgpt.com/c/abc",
                },
              },
            };
          }
          if (method === "Browser.close") {
            targetChild?.kill();
            return {};
          }
          return {};
        },
        on: () => () => {},
        close: () => {},
      } as unknown as SimpleCdpClient;
    };

    const runtime = new CloakBrowserRuntime({
      userDataDir,
      manager,
      spawnProcess: fakeSpawn,
      connectCdp: fakeConnectCdp,
    });

    const ctx1 = { provider: "codex" as const, accountId: "oa_1", accountName: "Codex 1", proxyMode: "direct" };
    const ctx2 = { provider: "codex" as const, accountId: "oa_2", accountName: "Codex 2", proxyMode: "direct" };

    // Hold lease1 while lease2 waits in the per-license-key queue
    const lease1 = await runtime.openAccountCdpLease(ctx1);
    expect(lease1.isHeaded).toBe(false);
    let lease2Acquired = false;
    const lease2Promise = runtime.openAccountCdpLease(ctx2).then((lease) => {
      lease2Acquired = true;
      return lease;
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(lease2Acquired).toBe(false);

    await lease1.close();
    const lease2 = await lease2Promise;
    expect(lease2Acquired).toBe(true);
    await lease2.close();
    expect(events).toEqual(["spawn:headless", "exit:headless", "spawn:headless", "exit:headless"]);

    // When a headed ChatGPT window is open, fetchJsonFromRunningOrigin reuses its tab without creating new ones
    await runtime.openHeaded(ctx1, "https://chatgpt.com/");
    const runningResult = await runtime.fetchJsonFromRunningOrigin("codex", "oa_1", {
      originUrl: "https://chatgpt.com/",
      apiUrl: "https://chatgpt.com/api/auth/session",
    });
    expect(runningResult?.status).toBe(200);
    expect(runningResult?.body).toEqual({ accessToken: "web-tok" });
    expect(createTargetCalls).toBe(0);

    await runtime.closeAccount("codex", "oa_1");
  });

  test("supports per-account local/licensed build selection without silent fallback", async () => {
    const userDataDir = await makeTempDir("mori-cloak-builds-ud-");
    const homeDir = await makeTempDir("mori-cloak-builds-home-");
    const localBin = path.join(homeDir, "local-chromium");
    const cacheDir = path.join(homeDir, ".cloakbrowser", "chromium-159.0.8154.58.4");
    const licensedBin = path.join(cacheDir, "chrome");
    await fsp.writeFile(localBin, "local");
    await fsp.mkdir(cacheDir, { recursive: true });
    await fsp.writeFile(licensedBin, "licensed");

    const manager = new CloakBrowserManager({
      userDataDir,
      homeDir,
      platform: "linux",
      arch: "x64",
      secretCodec: testCodec,
      probeBinary: async (bin) => ({
        ok: true,
        version: bin === localBin ? "145.0.7632.109" : "159.0.8154.58.4",
      }),
    });

    await manager.setCustomBinaryPath(localBin);
    const status = await manager.getStatus(true);
    // Both builds are reported even when customBinaryPath is configured.
    expect(status.localBuild).toMatchObject({ phase: "installed", source: "custom", version: "145.0.7632.109" });
    expect(status.licensedBuild).toMatchObject({ phase: "installed", source: "cache", version: "159.0.8154.58.4" });

    // Local build does not require or send a license key.
    await manager.setAccountEngine("codex", "acc_local", "cloakbrowser");
    await manager.setAccountBuild("codex", "acc_local", "local");
    await manager.setAccountLicenseKey("codex", "acc_local", "cb_unused_for_local");
    expect(await manager.resolveBinaryForAccount("codex", "acc_local")).toMatchObject({
      build: "local",
      binaryPath: localBin,
      version: "145.0.7632.109",
      licenseKey: undefined,
    });

    // Licensed build requires a key and ignores customBinaryPath.
    await manager.setAccountBuild("codex", "acc_licensed", "licensed");
    await expect(manager.resolveBinaryForAccount("codex", "acc_licensed")).rejects.toThrow("密钥");
    await manager.setGlobalLicenseKey("cb_global_licensed");
    expect(await manager.resolveBinaryForAccount("codex", "acc_licensed")).toMatchObject({
      build: "licensed",
      binaryPath: licensedBin,
      version: "159.0.8154.58.4",
      licenseKey: "cb_global_licensed",
    });

    // Removing customBinaryPath makes explicit "local" fail instead of falling back to licensed.
    await manager.setCustomBinaryPath(undefined);
    await expect(manager.resolveBinaryForAccount("codex", "acc_local")).rejects.toThrow("本地路径");

    // Restoring customBinaryPath preserves per-account build choice across reads.
    await manager.setCustomBinaryPath(localBin);
    expect(manager.getAccountPreferences()["codex:acc_local"]?.build).toBe("local");
    expect(manager.getAccountPreferences()["codex:acc_licensed"]?.build).toBe("licensed");
  });

  test("blocks cross-major profile launches and allows explicit backupAndResetProfile", async () => {
    const userDataDir = await makeTempDir("mori-cloak-ver-ud-");
    const homeDir = await makeTempDir("mori-cloak-ver-home-");
    const localBin = path.join(homeDir, "local-chromium");
    const cacheDir = path.join(homeDir, ".cloakbrowser", "chromium-159.0.8154.58.4");
    const licensedBin = path.join(cacheDir, "chrome");
    await fsp.writeFile(localBin, "local");
    await fsp.mkdir(cacheDir, { recursive: true });
    await fsp.writeFile(licensedBin, "licensed");

    const manager = new CloakBrowserManager({
      userDataDir,
      homeDir,
      platform: "linux",
      arch: "x64",
      secretCodec: testCodec,
      probeBinary: async (bin) => ({
        ok: true,
        version: bin === localBin ? "145.0.7632.109" : "159.0.8154.58.4",
      }),
    });
    await manager.setCustomBinaryPath(localBin);
    await manager.setGlobalLicenseKey("cb_key");
    await manager.setAccountBuild("codex", "acc_1", "licensed");

    const spawned: string[] = [];
    const fakeSpawn = ((cmd: string) => {
      spawned.push(cmd);
      const child = new EventEmitter() as EventEmitter & {
        stderr: PassThrough;
        exitCode: number | null;
        signalCode: NodeJS.Signals | null;
        kill: () => boolean;
      };
      child.stderr = new PassThrough();
      child.exitCode = null;
      child.signalCode = null;
      child.kill = () => {
        child.exitCode = 0;
        queueMicrotask(() => child.emit("exit", 0, null));
        return true;
      };
      queueMicrotask(() => {
        child.stderr.write("DevTools listening on ws://127.0.0.1:43111/devtools/browser/fake\n");
      });
      return child;
    }) as unknown as typeof import("node:child_process").spawn;

    const runtime = new CloakBrowserRuntime({
      userDataDir,
      manager,
      spawnProcess: fakeSpawn,
    });
    const ctx = { provider: "codex" as const, accountId: "acc_1", accountName: "Codex 1", proxyMode: "direct" };

    // Seed an existing Chromium 145 profile.
    const profileDir = runtime.profileDirFor("codex", "acc_1");
    await fsp.mkdir(path.join(profileDir, "Default"), { recursive: true });
    await fsp.writeFile(
      path.join(profileDir, "Default", "Preferences"),
      JSON.stringify({ extensions: { last_chrome_version: "145.0.7632.109" } }),
    );
    await fsp.writeFile(path.join(profileDir, "Default", "Cookies"), "dummy");

    // Upgrade 145 -> 159 is blocked.
    await expect(runtime.openHeaded(ctx, "https://chatgpt.com/")).rejects.toThrow("145");
    expect(spawned).toHaveLength(0);

    // Downgrade 159 -> 145 is blocked too.
    await fsp.writeFile(
      path.join(profileDir, "Default", "Preferences"),
      JSON.stringify({ extensions: { last_chrome_version: "159.0.8154.58" } }),
    );
    await manager.setAccountBuild("codex", "acc_1", "local");
    await expect(runtime.openHeaded(ctx, "https://chatgpt.com/")).rejects.toThrow("159");
    expect(spawned).toHaveLength(0);

    // Explicit backup & reset moves the old profile aside and permits launching v145 cleanly.
    const reset = await runtime.backupAndResetProfile("codex", "acc_1");
    expect(reset.backupPath).toBeTruthy();
    expect(fs.existsSync(profileDir)).toBe(false);
    expect(fs.existsSync(reset.backupPath!)).toBe(true);

    await runtime.openHeaded(ctx, "https://chatgpt.com/");
    expect(spawned).toEqual([localBin]);
    await runtime.closeAccount("codex", "acc_1");
  });
});
