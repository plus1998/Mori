import { describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CodexEventAdapter, type CodexThreadRunEventInput } from "@eco/runtime";
import {
  buildCodexAppServerEnv,
  CodexRuntimeLifecycle,
  ensureCodexAccountRuntimeLifecycle,
  getCodexRuntimeProcesses,
  parseElectronProxyResolution,
  retainCodexRuntimeClient,
  revokeCodexAccountRuntimeLifecycle,
  resolveCodexProxyUrl,
  setCodexAccountProxyConfigGetter,
  setCodexExternalAuthProvider,
  stopGlobalCodexRuntimeLifecycle,
} from "../src/main/codex-runtime-lifecycle";

describe("Codex app-server environment", () => {
  test("structured stderr exposes a hidden first retry through the runtime before any native error", async () => {
    const ecoDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-first-retry-"));
    const executable = path.join(ecoDataDir, "fake-codex");
    const log = JSON.stringify({
      target: "codex_core::responses_retry",
      fields: {
        message: "stream disconnected - retrying sampling request (1/5 in 314.998382375s)...",
        retries: 1,
        max_retries: 5,
        turn_id: "turn-a",
        sampling_error: "Selected model is at capacity. Please try a different model.",
      },
      spans: [{ name: "session_loop", thread_id: "codex-a" }],
    });
    await fs.writeFile(
      executable,
      `#!/usr/bin/env node
const readline = require('node:readline');
readline.createInterface({input:process.stdin}).on('line', line => {
 const msg=JSON.parse(line);
 if(msg.method==='initialized')return;
 if(msg.method==='test/retry'){
  process.stdout.write(JSON.stringify({method:'turn/started',params:{threadId:'codex-a',turn:{id:'turn-a'}}})+'\\n');
  const log=${JSON.stringify(log)}+'\\n';
  process.stderr.write(log.slice(0,40));
  setTimeout(()=>{process.stderr.write(log.slice(40));process.stdout.write(JSON.stringify({id:msg.id,result:{}})+'\\n');},10);
  return;
 }
 process.stdout.write(JSON.stringify({id:msg.id,result:{}})+'\\n');
});`,
      { mode: 0o755 },
    );
    const events: CodexThreadRunEventInput[] = [];
    const adapter = new CodexEventAdapter({
      resolveEcoThreadId: () => "mori-a",
      recordThreadRunEvent: (event) => events.push(event),
    });
    const lifecycle = new CodexRuntimeLifecycle({
      ecoDataDir,
      codexExecutable: executable,
      onRetryNotice: (notice) => adapter.observeRetryLog(notice),
    });
    try {
      const client = await lifecycle.start();
      await client.request("test/retry");
      await Bun.sleep(20);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        threadId: "mori-a",
        eventType: "diagnostic",
        metadata: { turnId: "turn-a", retry: { attempt: 1, delayMs: 314998.382375 } },
      });
      expect(events[0]?.message).toContain(
        "Selected model is at capacity. Please try a different model.",
      );
    } finally {
      await lifecycle.stop();
      await fs.rm(ecoDataDir, { recursive: true, force: true });
    }
  });

  test("retry logs use JSON and remain enabled alongside existing Rust log filters", () => {
    const env = buildCodexAppServerEnv(
      { RUST_LOG: "error,codex_core=info", LOG_FORMAT: "text" },
      "/tmp/codex",
    );
    expect(env.LOG_FORMAT).toBe("json");
    expect(env.RUST_LOG).toBe("error,codex_core=info,codex_core::responses_retry=warn");
  });

  test("task runtime receives external access tokens and delegates refresh to the bound account", async () => {
    const ecoDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-runtime-auth-"));
    const executable = path.join(ecoDataDir, "fake-codex");
    await fs.writeFile(executable, `#!/usr/bin/env node
const readline=require('node:readline');const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');let pending;
readline.createInterface({input:process.stdin}).on('line',line=>{
 const msg=JSON.parse(line);
 if(!msg.method){send({id:pending,result:msg.result});return;}
 if(msg.method==='initialized')return;
 if(msg.method==='test/quota'){send({method:'account/rateLimits/updated',params:{rateLimits:{limitId:'codex',primary:{usedPercent:42}}}});send({id:msg.id,result:{}});return;}
 if(msg.method==='test/refresh'){pending=msg.id;send({id:'refresh',method:'account/chatgptAuthTokens/refresh',params:{previousAccountId:'chatgpt-a'}});return;}
 if(msg.method==='account/login/start' && (msg.params.type!=='chatgptAuthTokens'||Object.keys(msg.params).some(key=>key.includes('refresh')))){send({id:msg.id,error:{code:-1,message:'invalid credentials'}});return;}
 send({id:msg.id,result:{}});
});`, { mode: 0o755 });
    const requests: Array<{ accountId?: string; previous?: string }> = [];
    setCodexExternalAuthProvider(async (accountId, previous) => {
      requests.push({ ...(accountId ? { accountId } : {}), ...(previous ? { previous } : {}) });
      return { accountId: "a", accessToken: previous ? "new-access" : "old-access", chatgptAccountId: "chatgpt-a" };
    });
    setCodexAccountProxyConfigGetter(() => ({ mode: "direct" }));
    const updates: unknown[] = [];
    const lifecycle = new CodexRuntimeLifecycle({ ecoDataDir, codexExecutable: executable, accountId: "a",
      onAccountRateLimitsUpdated: (accountId, chatgptAccountId, params) => updates.push({ accountId, chatgptAccountId, params }),
    });
    try {
      const client = await lifecycle.start();
      expect(await client.request("test/refresh")).toEqual({ accessToken: "new-access", chatgptAccountId: "chatgpt-a" });
      expect(requests).toEqual([{ accountId: "a" }, { accountId: "a", previous: "old-access" }]);
      await client.request("test/quota");
      expect(updates).toEqual([{ accountId: "a", chatgptAccountId: "chatgpt-a",
        params: { rateLimits: { limitId: "codex", primary: { usedPercent: 42 } } },
      }]);
    } finally {
      await lifecycle.stop();
      setCodexExternalAuthProvider(undefined);
      setCodexAccountProxyConfigGetter(undefined);
      await fs.rm(ecoDataDir, { recursive: true, force: true });
    }
  });
  test("revoking a shared account stops both current and retired runtimes even while reserved", async () => {
    const ecoDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-revoked-runtime-"));
    const executable = path.join(ecoDataDir, "fake-codex");
    await fs.writeFile(executable, `#!/usr/bin/env node
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const msg=JSON.parse(line);if(msg.method==='initialized')return;
 process.stdout.write(JSON.stringify({id:msg.id,result:{}})+'\\n');
});`, { mode: 0o755 });
    const id = "oa_shared_30000000000040008000000000000001";
    setCodexExternalAuthProvider(async () => ({ accountId: id, accessToken: "only-access", chatgptAccountId: "chatgpt-work" }));
    const releases: Array<() => void> = [];
    try {
      const first = await ensureCodexAccountRuntimeLifecycle(id, { ecoDataDir, codexExecutable: executable }, 1);
      releases.push(retainCodexRuntimeClient(first));
      const current = await ensureCodexAccountRuntimeLifecycle(id, { ecoDataDir, codexExecutable: executable }, 2);
      releases.push(retainCodexRuntimeClient(current));
      expect(getCodexRuntimeProcesses().filter(p => p.account?.id === id)).toHaveLength(2);
      await revokeCodexAccountRuntimeLifecycle(id);
      expect(getCodexRuntimeProcesses().filter(p => p.account?.id === id)).toHaveLength(0);
      await expect(first.request("test/after-revoke")).rejects.toThrow();
      await expect(current.request("test/after-revoke")).rejects.toThrow();
    } finally {
      for (const release of releases) release();
      await stopGlobalCodexRuntimeLifecycle();
      setCodexExternalAuthProvider(undefined);
      await fs.rm(ecoDataDir, { recursive: true, force: true });
    }
  });

  test("bypasses proxies for the local Eco gateway", () => {
    const env = buildCodexAppServerEnv(
      {
        HTTP_PROXY: "http://proxy.example.test:8080",
        HTTPS_PROXY: "http://proxy.example.test:8080",
      },
      "C:\\eco\\codex",
    );

    expect(env.CODEX_HOME).toBe("C:\\eco\\codex");
    expect(env.NO_PROXY).toBe("127.0.0.1,localhost,::1");
    expect(env.no_proxy).toBe(env.NO_PROXY);
    expect(env.HTTP_PROXY).toBe("http://proxy.example.test:8080");
  });

  test("direct mode removes inherited proxy variables", () => {
    const env = buildCodexAppServerEnv(
      {
        HTTP_PROXY: "http://proxy.example.test:8080",
        HTTPS_PROXY: "http://proxy.example.test:8080",
        ALL_PROXY: "socks5://proxy.example.test:1080",
        http_proxy: "http://proxy.example.test:8080",
        https_proxy: "http://proxy.example.test:8080",
        all_proxy: "socks5://proxy.example.test:1080",
      },
      "/tmp/eco/codex",
      { mode: "direct" },
    );

    expect(env.HTTP_PROXY).toBeUndefined();
    expect(env.HTTPS_PROXY).toBeUndefined();
    expect(env.ALL_PROXY).toBeUndefined();
    expect(env.http_proxy).toBeUndefined();
    expect(env.https_proxy).toBeUndefined();
    expect(env.all_proxy).toBeUndefined();
    expect(env.NO_PROXY).toBe("*");
  });

  test("proxy mode injects only the resolved proxy endpoint", () => {
    const env = buildCodexAppServerEnv(
      {
        ALL_PROXY: "socks5://ambient.example.test:1080",
        NO_PROXY: "internal.example.test",
      },
      "/tmp/eco/codex",
      { mode: "proxy", url: "http://127.0.0.1:7890" },
    );

    expect(env.HTTP_PROXY).toBe("http://127.0.0.1:7890");
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7890");
    expect(env.ALL_PROXY).toBe("http://127.0.0.1:7890");
    expect(env.NO_PROXY).toBe("127.0.0.1,localhost,::1");
  });

  test("preserves and deduplicates existing proxy bypass entries", () => {
    const env = buildCodexAppServerEnv(
      {
        NO_PROXY: "internal.example.test,LOCALHOST",
        no_proxy: "metadata.google.internal,127.0.0.1",
      },
      "/tmp/eco/codex",
    );

    expect(env.NO_PROXY).toBe("internal.example.test,LOCALHOST,metadata.google.internal,127.0.0.1,::1");
    expect(env.no_proxy).toBe(env.NO_PROXY);
  });

  test("parses Chromium system proxy results and honors direct resolution", () => {
    expect(parseElectronProxyResolution("PROXY 127.0.0.1:7890")).toBe("http://127.0.0.1:7890");
    expect(parseElectronProxyResolution("SOCKS5 127.0.0.1:7890")).toBe("socks5://127.0.0.1:7890");
    expect(parseElectronProxyResolution("PROXY proxy.example.test:8080; DIRECT")).toBe(
      "http://proxy.example.test:8080",
    );
    expect(parseElectronProxyResolution("DIRECT")).toBeUndefined();
    expect(parseElectronProxyResolution("QUIC proxy.example.test:443")).toBeUndefined();
  });

  test("system mode uses the OS resolver while manual mode takes precedence", async () => {
    await expect(resolveCodexProxyUrl(
      { mode: "system" },
      () => Promise.resolve("PROXY 127.0.0.1:7890"),
    )).resolves.toBe("http://127.0.0.1:7890");
    await expect(resolveCodexProxyUrl(
      { mode: "manual", proxyUrl: "http://manual.example.test:8080" },
      () => Promise.resolve("PROXY 127.0.0.1:7890"),
    )).resolves.toBe("http://manual.example.test:8080");
    await expect(resolveCodexProxyUrl({ mode: "direct" }, () => {
      throw new Error("system proxy must not be queried in direct mode");
    })).resolves.toBeUndefined();
  });

  test("fails closed when the configured account proxy is invalid", async () => {
    const ecoDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "eco-codex-proxy-"));
    setCodexAccountProxyConfigGetter(() => ({
      mode: "manual",
      proxyUrl: "ftp://user:secret@proxy.example.test:21",
    }));
    try {
      const lifecycle = new CodexRuntimeLifecycle({ ecoDataDir, codexExecutable: "unused", accountId: "a" });
      await expect(lifecycle.start()).rejects.toThrow(
        "Configured OpenAI account proxy could not be initialized",
      );
    } finally {
      setCodexAccountProxyConfigGetter(undefined);
      await fs.rm(ecoDataDir, { recursive: true, force: true });
    }
  });

  test("negotiates experimentalApi and requiredHumanApproval during initialize", async () => {
    const ecoDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-codex-init-caps-"));
    const executable = path.join(ecoDataDir, "fake-codex");
    await fs.writeFile(
      executable,
      `#!/usr/bin/env node
const readline = require('node:readline');
let initParams = null;
readline.createInterface({input:process.stdin}).on('line', line => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialized') return;
  if (msg.method === 'initialize') {
    initParams = msg.params;
    process.stdout.write(JSON.stringify({ id: msg.id, result: {} }) + '\\n');
    return;
  }
  if (msg.method === 'test/init-params') {
    process.stdout.write(JSON.stringify({ id: msg.id, result: initParams }) + '\\n');
    return;
  }
  process.stdout.write(JSON.stringify({ id: msg.id, result: {} }) + '\\n');
});`,
      { mode: 0o755 },
    );
    const lifecycle = new CodexRuntimeLifecycle({ ecoDataDir, codexExecutable: executable });
    try {
      const client = await lifecycle.start();
      const negotiated = await client.request<{ capabilities?: Record<string, unknown> }>("test/init-params");
      expect(negotiated.capabilities).toEqual({
        experimentalApi: true,
        requiredHumanApproval: true,
      });
    } finally {
      await lifecycle.stop();
      await fs.rm(ecoDataDir, { recursive: true, force: true });
    }
  });
});
