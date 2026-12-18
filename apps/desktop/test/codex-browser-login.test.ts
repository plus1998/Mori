import { afterEach, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CODEX_BROWSER_LOGIN_TIMEOUT_MS, isCodexAuthCompletionPageText, startCodexBrowserLogin } from "../src/main/codex-browser-login";

const cleanup: Array<() => Promise<void>> = [];
// 下面每个用例都依赖 start() 写出的假 codex（`#!/usr/bin/env node` 的 POSIX 脚本，无扩展名）：
// Windows 的进程创建语义无法启动这种文件（真实的 Windows codex 是 `.bin/codex.exe`），所以整组
// 用例只在 POSIX 上跑 —— 不假装覆盖 Windows 的进程启动语义。
const posixOnly = test.skipIf(process.platform === "win32");
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

test("recognizes the provider page that is waiting for the local callback", () => {
  expect(isCodexAuthCompletionPageText("Signed in to Codex\n\nYou may now close this page")).toBe(true);
  expect(isCodexAuthCompletionPageText("Sign into Codex\n\nEnter your credentials")).toBe(false);
  expect(isCodexAuthCompletionPageText("Signed in to Codex")).toBe(false);
});

async function start(options: { shutdownMarker?: string; completed?: boolean; unrelated?: boolean; rpcError?: boolean; exit?: boolean; callback?: boolean; callbackStatus?: number; callbackHost?: string; redirectLocation?: string } = {}, onAuthenticated: (signal: AbortSignal) => Promise<void> = async () => {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "eco-browser-login-"));
  cleanup.push(() => fs.rm(root, { recursive: true, force: true }));
  const executable = path.join(root, "codex");
  await fs.writeFile(executable, `#!/usr/bin/env node
const readline = require('node:readline');
const options = ${JSON.stringify(options)};
if (options.shutdownMarker) {
  setInterval(() => {}, 1000);
  process.on('SIGTERM', () => setTimeout(() => {
    require('node:fs').writeFileSync(options.shutdownMarker, 'stopped');
    process.exit(0);
  }, 50));
}
if (process.argv[2] !== 'app-server' || !process.argv.includes('--stdio')) process.exit(9);
const send = (...messages) => process.stdout.write(messages.map(m => JSON.stringify(m)).join('\\n') + '\\n');
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  if (request.method === 'initialize') send({ id: request.id, result: {} });
  else if (request.method === 'account/login/start') {
    if (request.params.type !== 'chatgpt') process.exit(10);
    if (options.rpcError) return send({ id: request.id, error: { code: -32000, message: 'Login unavailable' } });
    if (options.callback) {
      let received = false;
      const server = require('node:http').createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname === '/success' && received) {
          res.writeHead(200); res.end('Signed in');
          send({ method: 'account/login/completed', params: { loginId: 'test-login', success: true } });
          return;
        }
        if (url.pathname !== '/auth/callback' || url.searchParams.get('code') !== 'test-code' || url.searchParams.get('state') !== 'test-state') {
          res.writeHead(400); res.end(); return;
        }
        received = true;
        res.writeHead(options.callbackStatus || 302, { Location: options.redirectLocation || '/success' }); res.end();
      });
      server.listen(0, '127.0.0.1', () => {
        const auth = new URL('https://auth.openai.com/oauth/authorize');
        auth.searchParams.set('redirect_uri', 'http://' + (options.callbackHost || '127.0.0.1') + ':' + server.address().port + '/auth/callback');
        auth.searchParams.set('state', 'test-state');
        send({ id: request.id, result: { type: 'chatgpt', loginId: 'test-login', authUrl: auth.href } });
      });
      return;
    }
    const response = { id: request.id, result: { type: 'chatgpt', loginId: 'test-login', authUrl: 'https://auth.openai.com/oauth/authorize?client_id=test' } };
    const notification = { method: 'account/login/completed', params: { loginId: 'test-login', success: true } };
    if (options.unrelated) {
      send(response, { ...notification, params: { loginId: 'another-login', success: false, error: 'Wrong account' } });
      setTimeout(() => send(notification), 20);
    } else if (options.completed) send(response, notification);
    else send(response);
    if (options.exit) setTimeout(() => process.exit(0), 20);
  }
});
`, { mode: 0o755 });
  const login = await startCodexBrowserLogin({ executable, codexHomeDir: path.join(root, "home"), onAuthenticated });
  cleanup.push(async () => { login.cancel(); await login.result; });
  return login;
}

posixOnly("batched login response and completion persist credentials before reporting success", async () => {
  let saved = false;
  const login = await start({ completed: true }, async () => { saved = true; });
  expect(login.authUrl).toStartWith("https://auth.openai.com/");
  expect(await login.result).toEqual({ success: true, message: "登录成功" });
  expect(saved).toBe(true);
});

posixOnly("login waits for the app-server to finish writing before releasing CODEX_HOME", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "eco-login-stop-"));
  cleanup.push(() => fs.rm(root, { recursive: true, force: true }));
  const shutdownMarker = path.join(root, "shutdown");
  const login = await start({ completed: true, shutdownMarker });
  expect((await login.result).success).toBe(true);
  expect(await fs.readFile(shutdownMarker, "utf8")).toBe("stopped");
});

posixOnly("login exposes a ten-minute expiry deadline", async () => {
  const login = await start();
  const remaining = login.expiresAt - Date.now();
  expect(remaining).toBeGreaterThan(CODEX_BROWSER_LOGIN_TIMEOUT_MS - 1_000);
  expect(remaining).toBeLessThanOrEqual(CODEX_BROWSER_LOGIN_TIMEOUT_MS);
});

posixOnly("completion for another login cannot settle this account's login", async () => {
  let calls = 0;
  const login = await start({ unrelated: true }, async () => { calls++; });
  expect((await login.result).success).toBe(true);
  expect(calls).toBe(1);
});

posixOnly("credential persistence failure is surfaced as a failed login", async () => {
  const login = await start({ completed: true }, async () => { throw new Error("SQLite write failed"); });
  expect(await login.result).toEqual({ success: false, message: "登录凭据保存失败：SQLite write failed" });
});

posixOnly("cancelling during credential persistence aborts its callback", async () => {
  let started!: () => void;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  let aborted = false;
  const login = await start({ completed: true }, async (signal) => {
    started();
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => { aborted = true; resolve(); }, { once: true }));
    signal.throwIfAborted();
  });
  await entered;
  login.cancel();
  expect(await login.result).toEqual({ success: false, message: "登录已取消" });
  expect(aborted).toBe(true);
});

posixOnly("RPC startup failures are explicit and do not start another login mechanism", async () => {
  await expect(start({ rpcError: true })).rejects.toThrow("Login unavailable");
});

posixOnly("an exit without a completion notification cannot be reported as success", async () => {
  const login = await start({ exit: true });
  const result = await login.result;
  expect(result.success).toBe(false);
  expect(result.message).toContain("登录进程提前退出");
});

function callbackFor(authUrl: string): URL {
  const callback = new URL(new URL(authUrl).searchParams.get("redirect_uri")!);
  callback.searchParams.set("state", "test-state");
  callback.searchParams.set("code", "test-code");
  return callback;
}

for (const host of ["localhost", "127.0.0.1"]) {
  posixOnly(`pasted ${host} callback visits CLI success page and saves credentials before success`, async () => {
    let saved = false;
    const login = await start({ callback: true, callbackHost: host }, async () => { saved = true; });
    expect(saved).toBe(false);
    await login.submitCallback(`  ${callbackFor(login.authUrl).href}  `);
    expect(await login.result).toEqual({ success: true, message: "登录成功" });
    expect(saved).toBe(true);
    await expect(login.submitCallback(callbackFor(login.authUrl).href)).rejects.toThrow("本次登录已结束");
  });
}

posixOnly("invalid callback destinations and OAuth parameters leave the login available for correction", async () => {
  const login = await start({ callback: true });
  const valid = callbackFor(login.authUrl);
  const invalid = [
    "not a url",
    valid.href.replace("127.0.0.1", "example.com"),
    valid.href.replace("http:", "https:"),
    valid.href.replace("/auth/callback", "/other"),
    valid.href.replace("test-state", "another-login"),
    valid.href.replace("code=test-code", "code="),
    valid.href + "&state=test-state",
    valid.href + "&code=other",
    valid.href + "#fragment",
    valid.href + "&error=access_denied",
    valid.href.replace("127.0.0.1:", "user:password@127.0.0.1:"),
  ];
  for (const callback of invalid) await expect(login.submitCallback(callback)).rejects.toThrow();
  await login.submitCallback(valid.href);
  expect((await login.result).success).toBe(true);
});

posixOnly("a rejected callback is surfaced without reporting login success", async () => {
  const login = await start({ callback: true, callbackStatus: 400 });
  await expect(login.submitCallback(callbackFor(login.authUrl).href)).rejects.toThrow("HTTP 400");
  login.cancel();
  expect((await login.result).success).toBe(false);
});

posixOnly("callback submission never follows redirects outside the CLI success page", async () => {
  const login = await start({ callback: true, redirectLocation: '/cancel' });
  await login.submitCallback(callbackFor(login.authUrl).href);
  login.cancel();
  expect((await login.result).success).toBe(false);
});

posixOnly("cancelled logins reject pasted callbacks", async () => {
  const login = await start({ callback: true });
  login.cancel();
  await expect(login.submitCallback(callbackFor(login.authUrl).href)).rejects.toThrow("本次登录已结束");
});
