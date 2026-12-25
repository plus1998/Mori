let accountHome = "";
import { afterEach, expect, spyOn, test } from "bun:test";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readCodexAccountQuota, type CodexQuotaClient } from "../src/main/codex-account-quota";
import { readCodexAccountResetCredits } from "../src/main/codex-account-reset-credits";
import { OpenAIAccountService } from "../src/main/openai-account-service";

const rateLimits = {
  rateLimits: { primary: { usedPercent: 99 } },
  rateLimitsByLimitId: {
    codex: {
      planType: "plus",
      primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 2_000_000_000 },
      secondary: { usedPercent: 100, windowDurationMins: 10_080, resetsAt: 2_000_600_000 },
    },
  },
  rateLimitResetCredits: {
    availableCount: 2,
    credits: [
      { id: "reset-expiring", resetType: "codexRateLimits", status: "available", expiresAt: 2_000_000_000 },
      { id: "reset-never", resetType: "codexRateLimits", status: "available", expiresAt: null },
    ],
  },
};
const accountResponse = { account: { type: "chatgpt", email: "demo@example.test", planType: "plus" } };

function quotaClient(handler: (method: string, params: unknown) => unknown): CodexQuotaClient {
  return { request: async <T>(method: string, params?: unknown) => await handler(method, params) as T };
}

test("Codex quota reads use the Codex bucket and preserve both windows", async () => {
  const calls: Array<[string, unknown]> = [];
  const quota = await readCodexAccountQuota(quotaClient((method, params) => {
    calls.push([method, params]);
    return method === "account/read" ? accountResponse : rateLimits;
  }));
  expect(calls).toEqual([
    ["account/read", { refreshToken: false }], ["account/rateLimits/read", { excludeResetCreditDetails: true }],
  ]);
  expect(quota.resetCreditsAvailable).toBeUndefined();
  expect(quota.resetCredits).toBeUndefined();
  expect(quota).toMatchObject({
    planType: "plus", email: "demo@example.test",
    rateLimit: {
      allowed: false, limitReached: true,
      primaryWindow: { usedPercent: 25, limitWindowSeconds: 18_000, resetAt: 2_000_000_000 },
      secondaryWindow: { usedPercent: 100, limitWindowSeconds: 604_800, resetAt: 2_000_600_000 },
    },
  });
});

test("dedicated reset-credit query keeps available Codex cards and validates their expiries", async () => {
  const credit = { id: "available", reset_type: "codex_rate_limits", status: "available", expires_at: "2030-01-01T00:00:00Z" };
  const read = (credits: unknown[]) => readCodexAccountResetCredits(
    async () => Response.json({ available_count: 2, credits }), "token", "account",
  );
  expect(await read([
    credit, { ...credit, id: "used", status: "redeemed" },
    { ...credit, id: "other", reset_type: "unknown" },
    { ...credit, id: "permanent", expires_at: null },
  ])).toEqual({ availableCount: 2, credits: [
    { id: credit.id, expiresAt: Date.parse(credit.expires_at) / 1_000 },
    { id: "permanent", expiresAt: null },
  ] });
  expect(await read([])).toEqual({ availableCount: 2, credits: [] });
  await expect(read([{ ...credit, expires_at: "broken" }])).rejects.toThrow("重置卡有效期无效");
  await expect(readCodexAccountResetCredits(
    async () => new Response(null, { status: 429 }), "token", "account",
  )).rejects.toThrow("HTTP 429");
});

test("a quota 401 refreshes the managed token once and retries without a model turn", async () => {
  const calls: Array<[string, unknown]> = [];
  let reads = 0;
  await readCodexAccountQuota(quotaClient((method, params) => {
    calls.push([method, params]);
    if (method === "account/read") return accountResponse;
    if (++reads === 1) throw new Error("401 Unauthorized");
    return rateLimits;
  }));
  expect(calls).toEqual([
    ["account/read", { refreshToken: false }], ["account/rateLimits/read", { excludeResetCreditDetails: true }],
    ["account/read", { refreshToken: true }], ["account/rateLimits/read", { excludeResetCreditDetails: true }],
  ]);
});

test("a gateway can hide account metadata while the quota RPC confirms the managed account", async () => {
  const quota = await readCodexAccountQuota(quotaClient((method) => method === "account/read"
    ? { account: null, requiresOpenaiAuth: false }
    : { ...rateLimits, accountId: "acct-quota" }), false, "acct-quota");
  expect(quota.planType).toBe("plus");
  expect(quota.rateLimit.primaryWindow?.usedPercent).toBe(25);
  expect(quota.email).toBe(""); // The gateway did not supply account metadata.
});

test("hidden gateway metadata requires an exact quota account identity", async () => {
  for (const accountId of [undefined, "acct-other"]) {
    await expect(readCodexAccountQuota(quotaClient((method) => method === "account/read"
      ? { account: null, requiresOpenaiAuth: false }
      : { ...rateLimits, accountId }), false, "acct-quota")).rejects.toThrow("未确认所查询的账号身份");
  }
  await expect(readCodexAccountQuota(quotaClient((method) => method === "account/read"
    ? { account: null, requiresOpenaiAuth: false }
    : { ...rateLimits, accountId: "acct-quota" }))).rejects.toThrow("未确认所查询的账号身份");
});

test("missing ChatGPT login and API key login remain authentication errors", async () => {
  for (const account of [null, { type: "apiKey" }]) {
    await expect(readCodexAccountQuota(quotaClient((method) => method === "account/read"
      ? { account, requiresOpenaiAuth: true }
      : { ...rateLimits, accountId: "acct-quota" }), false, "acct-quota")).rejects.toThrow("需要 ChatGPT 登录凭据");
  }
});

test("network failures do not rotate a token and repeated authentication errors are surfaced", async () => {
  for (const [message, expectedRefreshes] of [["503 unavailable", 0], ["401 Unauthorized", 1]] as const) {
    let refreshes = 0;
    await expect(readCodexAccountQuota(quotaClient((method, params) => {
      if (method === "account/read") {
        if ((params as { refreshToken: boolean }).refreshToken) refreshes++;
        return accountResponse;
      }
      throw new Error(message);
    }))).rejects.toThrow(message);
    expect(refreshes).toBe(expectedRefreshes);
  }
});

test("invalid quota percentages fail instead of displaying a fabricated zero", async () => {
  await expect(readCodexAccountQuota(quotaClient((method) => method === "account/read"
    ? accountResponse : { rateLimits: { primary: {} } }))).rejects.toThrow("使用比例无效");
});

test("missing Codex buckets and a different account's quota cannot be cached as this account", async () => {
  for (const response of [
    { ...rateLimits, rateLimitsByLimitId: { premium: rateLimits.rateLimitsByLimitId.codex } },
    { ...rateLimits, accountId: "acct-other" },
  ]) {
    await expect(readCodexAccountQuota(quotaClient((method) => method === "account/read"
      ? accountResponse : response), false, "acct-quota")).rejects.toThrow();
  }
});

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function auth(exp: number, refresh: string, stamp: string): string {
  const jwt = `e30.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.signature`;
  return JSON.stringify({
    auth_mode: "chatgpt", last_refresh: stamp,
    tokens: { access_token: jwt, id_token: jwt, refresh_token: refresh, account_id: "acct-quota" },
  });
}
const expiredAuth = auth(1, "old-refresh", "2026-01-01T00:00:00Z");
const freshAuth = auth(2_000_000_000, "new-refresh", "2026-10-22T00:00:00Z");

test("bridge failures retain the original quota error and rotated credentials without caching success", async () => {
  const root = await serviceRoot();
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const original = new Error("quota transport failed");
  const rotated = auth(2_000_000_000, "rotated-again", "2026-11-12T00:00:00Z");
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, async (input) => {
    if (input.proxy.mode !== "proxy") throw new Error("Expected isolated bridge route");
    const proxy = new URL(input.proxy.url);
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const request = http.request({ host: proxy.hostname, port: Number(proxy.port), method: "CONNECT", path: "example.test:443" });
      request.on("connect", (response, socket) => { socket.destroy(); resolve(response.statusCode); });
      request.on("error", reject);
      request.end();
    });
    expect(status).toBe(502);
    await fs.writeFile(path.join(input.codexHomeDir, "auth.json"), rotated);
    throw original;
  });
  await service.initialize();
  cleanups.push(() => service.dispose());
  const account = await service.createAccount({ name: "Broken proxy", proxyMode: "manual", proxyUrl: `socks5://demo:secret@127.0.0.1:${port}` });
  await service.setAuthJson(account.id, freshAuth);
  const error = await service.queryQuota(account.id).catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).cause).toBe(original);
  expect((error as Error).message).toContain("quota transport failed");
  expect((error as Error).message).toContain("tcp-connect，ECONNREFUSED");
  expect((error as Error).message).not.toContain("secret");
  expect(await service.getAuthJsonContent(account.id)).toBe(rotated);
  expect((await service.listAccounts())[0]?.quota).toBeUndefined();
});

test("a final quota 401 allows retry without declaring the login expired", async () => {
  const root = await serviceRoot();
  let fail = true;
  const client = quotaClient((method) => {
    if (method === "account/read") return accountResponse;
    if (fail) throw new Error("401 Unauthorized");
    return rateLimits;
  });
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, async (input, operation) => { accountHome = input.codexHomeDir; return operation(await (async () => client)()); });
  await service.initialize();
  cleanups.push(() => service.dispose());
  const account = await service.createAccount("Quota");
  await service.setAuthJson(account.id, freshAuth);
  await expect(service.queryQuota(account.id)).rejects.toThrow("额度查询未获授权，请稍后重试。（401 Unauthorized）");
  const listed = (await service.listAccounts())[0];
  expect(listed?.authState).toBe("configured");
  expect(listed?.quotaRefresh?.error).toContain("额度查询未获授权");
  expect(listed?.quotaRefresh?.authRequired).toBeFalsy();
  fail = false;
  expect((await service.queryQuota(account.id)).planType).toBe("plus");
  expect((await service.listAccounts())[0]?.quotaRefresh?.error).toBeUndefined();
});

test("a quota 401 with a permanent refresh rejection still requires login", async () => {
  const root = await serviceRoot();
  const client = quotaClient((method) => {
    if (method === "account/read") return accountResponse;
    throw new Error("401 refresh_token_expired");
  });
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined,
    async (_input, operation) => operation(client));
  await service.initialize();
  cleanups.push(() => service.dispose());
  const account = await service.createAccount("Quota");
  await service.setAuthJson(account.id, freshAuth);
  await expect(service.queryQuota(account.id)).rejects.toThrow("登录凭据已失效，请重新登录该账号。（401 refresh_token_expired）");
  const listed = (await service.listAccounts())[0];
  expect(listed?.authState).toBe("reauthorization_required");
  expect(listed?.quotaRefresh?.authRequired).toBe(true);
});

test("wake deduplicates hi, keeps the selected account and reports a post-reply quota failure separately", async () => {
  const root = await serviceRoot();
  let notify: ((method: string, params: unknown) => void) | undefined;
  let turns = 0;
  let reads = 0;
  const client = quotaClient((method, params) => {
    if (method === "account/read") return accountResponse;
    if (method === "account/rateLimits/read") {
      if (++reads > 1) throw new Error("quota offline after reply");
      return rateLimits;
    }
    if (method === "model/list") return { data: [{ model: "gpt-6-luna", isDefault: true }] };
    if (method === "thread/start") {
      expect(params).toMatchObject({ model: "gpt-5.6-luna" });
      return { thread: { id: "wake" } };
    }
    if (method === "turn/start") {
      turns++;
      notify?.("turn/completed", { threadId: "wake", turn: { id: "turn", status: "completed", items: [{ type: "agentMessage", text: "hi!" }] } });
      return { turn: { id: "turn" } };
    }
    return {};
  });
  client.addNotificationHandler = (handler) => { notify = handler; return () => { notify = undefined; }; };
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, async (input, operation) => { accountHome = input.codexHomeDir; return operation(await (async () => client)()); });
  await service.initialize();
  cleanups.push(() => service.dispose());
  const account = await service.createAccount("Wake");
  await service.setAuthJson(account.id, freshAuth);
  service.setWakeModel("gpt-5.6-luna");
  const first = service.wakeAccount(account.id);
  expect(service.wakeAccount(account.id)).toBe(first);
  expect(await first).toEqual({ reply: "hi!", quotaError: "quota offline after reply" });
  expect(turns).toBe(1);
  expect((await service.listAccounts())[0]?.quotaRefresh?.error).toBe("quota offline after reply");
});

for (const modelFailure of ["turn/start", "turn/completed"] as const) {
  for (const quotaFails of [false, true]) {
    test(`${modelFailure} model failure stays separate from quota state (quota fails: ${quotaFails})`, async () => {
      // Compare quota state at one instant: a fresh read may otherwise cross a
      // second boundary and legitimately decrease resetAfterSeconds.
      const now = Date.now();
      const clock = spyOn(Date, "now").mockReturnValue(now);
      cleanups.push(async () => { clock.mockRestore(); });
      const root = await serviceRoot();
      let notify: ((method: string, params: unknown) => void) | undefined;
      let reads = 0;
      const unsupported = new Error("model_not_found: selected model is not supported for this account");
      const client = quotaClient((method) => {
        if (method === "account/read") return accountResponse;
        if (method === "account/rateLimits/read") {
          if (++reads === 3 && quotaFails) throw new Error("quota endpoint offline");
          return rateLimits;
        }
        if (method === "thread/start") return { thread: { id: "wake" } };
        if (method === "turn/start") {
          if (modelFailure === "turn/start") throw unsupported;
          notify?.("turn/completed", {
            threadId: "wake", turn: { id: "turn", status: "failed", error: { message: unsupported.message } },
          });
          return { turn: { id: "turn" } };
        }
        return {};
      });
      client.addNotificationHandler = (handler) => { notify = handler; return () => { notify = undefined; }; };
      const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, async (input, operation) => { accountHome = input.codexHomeDir; return operation(await (async () => client)()); });
      await service.initialize();
      cleanups.push(() => service.dispose());
      const account = await service.createAccount("Model test");
      await service.setAuthJson(account.id, freshAuth);
      service.setWakeModel("unsupported-model");
      const cached = await service.queryQuota(account.id);
      await expect(service.wakeAccount(account.id)).rejects.toThrow(unsupported.message);
      expect(reads).toBe(3); // original cache, preflight, independent post-test read
      const updated = (await service.listAccounts()).find((entry) => entry.id === account.id);
      expect(updated?.quota?.rateLimit).toEqual(cached.rateLimit);
      expect(updated?.quotaRefresh?.error).toBe(quotaFails ? "quota endpoint offline" : undefined);
      if (quotaFails) {
        expect(updated?.quota).toEqual(cached);
        expect(updated?.quotaRefresh?.retryAt).toBeGreaterThan(Date.now());
      } else {
        expect(updated?.quotaRefresh?.retryAt).toBeUndefined();
        expect(updated?.quotaRefresh?.authRequired).toBeUndefined();
        expect(updated?.quota?.fetchedAt).toBeGreaterThanOrEqual(cached.fetchedAt);
      }
    });
  }
}

test("quota preflight failure prevents model testing and remains a quota error", async () => {
  const root = await serviceRoot();
  const calls: string[] = [];
  const client = quotaClient((method) => {
    calls.push(method);
    if (method === "account/read") return accountResponse;
    if (method === "account/rateLimits/read") throw new Error("quota preflight offline");
    return {};
  });
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, async (input, operation) => { accountHome = input.codexHomeDir; return operation(await (async () => client)()); });
  await service.initialize();
  cleanups.push(() => service.dispose());
  const account = await service.createAccount("Quota failure");
  await service.setAuthJson(account.id, freshAuth);
  await expect(service.wakeAccount(account.id)).rejects.toThrow("quota preflight offline");
  expect(calls).not.toContain("turn/start");
  expect((await service.listAccounts())[0]?.quotaRefresh?.error).toBe("quota preflight offline");
});

async function serviceRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "eco-quota-test-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test("an expired active account refreshes through the shared client and writes SQLite even when usage fails", async () => {
  const root = await serviceRoot();
  let failQuota = false;
  let refreshes = 0;
  const client = quotaClient(async (method, params) => {
    if (method === "account/read") {
      if ((params as { refreshToken: boolean }).refreshToken) {
        refreshes++;
        await fs.writeFile(path.join(accountHome, "auth.json"), freshAuth);
      }
      return accountResponse;
    }
    if (failQuota) throw new Error("503 unavailable");
    return rateLimits;
  });
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, async (input, operation) => { accountHome = input.codexHomeDir; return operation(await (async () => client)()); });
  await service.initialize();
  cleanups.push(() => service.dispose());
  const account = await service.createAccount("Active");
  await service.setAuthJson(account.id, expiredAuth);
  const quota = await service.queryQuota(account.id);
  expect(refreshes).toBe(1);
  expect(await service.getAuthJsonContent(account.id)).toBe(freshAuth);
  expect((await service.listAccounts())[0]?.quota).toEqual(quota);

  // Stage another expired credential so the failed read still has to refresh.
  await service.setAuthJson(account.id, expiredAuth);
  failQuota = true;
  await expect(service.queryQuota(account.id)).rejects.toThrow("503 unavailable");
  expect(await service.getAuthJsonContent(account.id)).toBe(freshAuth);
  expect((await service.listAccounts())[0]?.quota).toEqual(quota);
});

test("startup keeps reset-due cache without querying; opening details refreshes it", async () => {
  const root = await serviceRoot();
  const setup = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, async (input, operation) => { accountHome = input.codexHomeDir; return operation(await (async () => quotaClient((method) =>
    method === "account/read" ? accountResponse : rateLimits))()); });
  await setup.initialize();
  const account = await setup.createAccount("Reset while closed");
  await setup.setAuthJson(account.id, freshAuth);
  const cached = await setup.queryQuota(account.id);
  await setup.dispose();
  const now = Date.now();
  cached.fetchedAt = now - 6 * 60_000;
  if (!cached.rateLimit.primaryWindow) throw new Error("Missing primary test window");
  cached.rateLimit.primaryWindow.resetAt = Math.floor(now / 1_000) - 1;
  cached.rateLimit.primaryWindow.usedPercent = 100;
  const db = new DatabaseSync(path.join(root, "eco-coding.sqlite"));
  try {
    db.prepare("UPDATE openai_account_quotas SET quota_json = ?, fetched_at = ? WHERE account_id = ?")
      .run(JSON.stringify(cached), cached.fetchedAt, account.id);
  } finally {
    db.close();
  }
  let reads = 0;
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, async (input, operation) => { accountHome = input.codexHomeDir; return operation(await (async () => quotaClient((method) => {
    if (method === "account/read") return accountResponse;
    reads++;
    return rateLimits;
  }))()); });
  cleanups.push(() => service.dispose());
  await service.initialize();
  expect(reads).toBe(0);
  expect((await service.listAccounts())[0]?.quota).toEqual(cached);
  await service.queryQuota(account.id, "view");
  expect(reads).toBe(1);
  const updated = (await service.listAccounts()).find((entry) => entry.id === account.id)?.quota;
  expect(updated?.fetchedAt).toBeGreaterThan(cached.fetchedAt);
  expect(updated?.rateLimit.primaryWindow?.usedPercent).toBe(25);
});

test("opening details shares a one-minute cooldown without starting polling", async () => {
  const clock = spyOn(Date, "now").mockReturnValue(Date.now());
  cleanups.push(async () => { clock.mockRestore(); });
  const root = await serviceRoot();
  let reads = 0;
  const client = quotaClient((method) => {
    if (method === "account/read") return accountResponse;
    reads++;
    return rateLimits;
  });
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined,
    async (_input, operation) => operation(client));
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());
  const account = await service.createAccount("Events");
  await service.setAuthJson(account.id, freshAuth);
  const cached = await service.queryQuota(account.id);
  const interval = spyOn(globalThis, "setInterval");
  cleanups.push(async () => { interval.mockRestore(); });
  await service.queryQuota(account.id, "view");
  expect(reads).toBe(1);
  expect(interval).not.toHaveBeenCalled();
  clock.mockReturnValue(cached.fetchedAt + 59_999);
  await service.queryQuota(account.id, "view");
  expect(reads).toBe(1);
  clock.mockReturnValue(cached.fetchedAt + 60_000);
  await Promise.all([service.queryQuota(account.id, "view"), service.queryQuota(account.id, "view")]);
  expect(reads).toBe(2);
});

test("a live update initializes an empty quota and supersedes a failed read without another RPC", async () => {
  const root = await serviceRoot();
  let reads = 0;
  let changes = 0;
  const service = new OpenAIAccountService(root, "unused", () => { changes++; }, undefined, undefined,
    async () => { reads++; throw new Error("quota offline"); });
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());
  const account = await service.createAccount({ name: "Live", email: "live@example.test" });
  await service.setAuthJson(account.id, freshAuth);
  await expect(service.queryQuota(account.id)).rejects.toThrow("quota offline");
  const before = changes;
  const update = { rateLimits: { limitId: "codex", planType: "plus",
    primary: { usedPercent: 63, windowDurationMins: null, resetsAt: null }, secondary: null } };
  service.observeQuotaUpdate(account.id, "acct-other", update);
  expect((await service.listAccounts())[0]?.quota).toBeUndefined();
  service.observeQuotaUpdate(account.id, "acct-quota", update);
  expect(changes).toBe(before + 1);
  const updated = (await service.listAccounts())[0];
  expect(updated?.quotaRefresh?.error).toBeUndefined();
  expect(updated?.quota).toMatchObject({
    planType: "plus", email: "live@example.test",
    rateLimit: { primaryWindow: { usedPercent: 63, resetAt: 0, limitWindowSeconds: 0 }, secondaryWindow: null },
  });
  expect(await service.queryQuota(account.id, "view")).toEqual(updated!.quota!);
  expect(reads).toBe(1);
});

test("a slow full read fills missing windows without undoing newer runtime usage", async () => {
  const root = await serviceRoot();
  let push = () => {};
  const client = quotaClient((method) => {
    if (method === "account/read") return accountResponse;
    push();
    return rateLimits;
  });
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined,
    async (_input, operation) => operation(client));
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());
  const account = await service.createAccount("Concurrent quota");
  await service.setAuthJson(account.id, freshAuth);
  push = () => {
    for (const usedPercent of [40, 56]) {
      service.observeQuotaUpdate(account.id, "acct-quota", { rateLimits: { primary: { usedPercent } } });
    }
  };
  const quota = await service.queryQuota(account.id);
  expect(quota).toMatchObject({
    email: "demo@example.test", planType: "plus",
    rateLimit: { primaryWindow: { usedPercent: 56, limitWindowSeconds: 18_000 }, secondaryWindow: { usedPercent: 100 } },
  });
  expect((await service.listAccounts())[0]?.quota).toEqual(quota);
});

test("native quota updates refresh the bound account timestamp without RPCs or replacing full-read metadata", async () => {
  const root = await serviceRoot();
  let reads = 0;
  let changes = 0;
  const client = quotaClient((method) => {
    if (method === "account/read") return accountResponse;
    reads++;
    return rateLimits;
  });
  const service = new OpenAIAccountService(root, "unused", () => { changes++; }, undefined, undefined,
    async (_input, operation) => operation(client));
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());
  const account = await service.createAccount("Native quota");
  await service.setAuthJson(account.id, freshAuth);
  const cached = await service.queryQuota(account.id);
  const clock = spyOn(Date, "now").mockReturnValue(cached.fetchedAt + 30_000);
  cleanups.push(async () => { clock.mockRestore(); });
  const update = { rateLimits: { limitId: "codex", primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 2_000_000_000 } } };
  service.observeQuotaUpdate(account.id, "acct-other", update);
  service.observeQuotaUpdate(account.id, "acct-quota", { ...update, accountId: "acct-other" });
  service.observeQuotaUpdate(account.id, "acct-quota", { rateLimits: { ...update.rateLimits, limitId: "premium" } });
  expect((await service.listAccounts())[0]?.quota).toEqual(cached);
  service.observeQuotaUpdate(account.id, "acct-quota", update);
  const updated = (await service.listAccounts())[0]?.quota;
  expect(updated?.rateLimit.primaryWindow?.usedPercent).toBe(42);
  expect(updated?.rateLimit.secondaryWindow).toEqual(cached.rateLimit.secondaryWindow);
  expect(updated?.rateLimit.limitReached).toBe(true); // weekly window is still exhausted
  expect(updated?.resetCreditsAvailable).toBeUndefined();
  expect(updated?.fetchedAt).toBe(cached.fetchedAt + 30_000);
  const published = changes;
  service.observeQuotaUpdate(account.id, "acct-quota", update);
  expect(changes).toBe(published);
  clock.mockReturnValue(cached.fetchedAt + 60_000);
  service.observeQuotaUpdate(account.id, "acct-quota", update);
  expect(changes).toBe(published + 1);
  expect((await service.listAccounts())[0]?.quota?.fetchedAt).toBe(cached.fetchedAt + 60_000);
  expect(reads).toBe(1);
});

test.skipIf(process.platform === "win32")("inactive wake uses its own credentials and proxy home, refreshes quota and preserves the running account", async () => {
  const root = await serviceRoot();
  const executable = path.join(root, "fake-codex-wake");
  await fs.writeFile(executable, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const send = (id, result) => process.stdout.write(JSON.stringify({ id, result }) + '\\n');
const notify = (method, params) => process.stdout.write(JSON.stringify({ method, params }) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', line => {
  const req = JSON.parse(line);
  if (req.method === 'initialize') send(req.id, {});
  else if (req.method === 'account/read') {
    if (req.params.refreshToken) fs.writeFileSync(path.join(process.env.CODEX_HOME, 'auth.json'), ${JSON.stringify(freshAuth)});
    send(req.id, ${JSON.stringify(accountResponse)});
  } else if (req.method === 'account/rateLimits/read') send(req.id, ${JSON.stringify(rateLimits)});
  else if (req.method === 'model/list') send(req.id, {data:[{model:'gpt-6-luna',isDefault:true}]});
  else if (req.method === 'thread/start') {
    if (!req.params.ephemeral || req.params.modelProvider !== 'openai') process.exit(20);
    send(req.id, {thread:{id:'wake'}});
  } else if (req.method === 'turn/start') {
    if (req.params.input[0].text !== 'hi') process.exit(21);
    if (req.params.model === 'unsupported-model') {
      process.stdout.write(JSON.stringify({id:req.id,error:{code:-32600,message:'model_not_found'}})+'\\n');
      return;
    }
    send(req.id, {turn:{id:'turn',status:'inProgress'}});
    notify('turn/completed', {threadId:'wake',turn:{id:'turn',status:'completed',items:[{type:'agentMessage',text:'Hello!'}]}});
  } else if (req.method === 'thread/unsubscribe') send(req.id, {});
});
`, { mode: 0o755 });
  const service = new OpenAIAccountService(
    root,
    executable,
    undefined,
    undefined,
    undefined,
    undefined,
    async (modelId) => (modelId === "gpt-6-luna" ? { input: 0.5, output: 2 } : null),
  );
  await service.initialize();
  cleanups.push(() => service.dispose());
  const active = await service.createAccount("Running");
  await service.setAuthJson(active.id, freshAuth.replaceAll("acct-quota", "acct-running"));
  const original = await service.getAuthJsonContent(active.id);
  const inactive = await service.createAccount("Wake inactive");
  await service.setAuthJson(inactive.id, expiredAuth);
  expect(await service.wakeAccount(inactive.id)).toEqual({ reply: "Hello!" });
  expect(await service.getAuthJsonContent(active.id)).toBe(original);
  expect(await service.getAuthJsonContent(inactive.id)).toBe(freshAuth);
  expect((await service.listAccounts()).find((entry) => entry.id === inactive.id)?.quota?.rateLimit.primaryWindow?.usedPercent).toBe(25);
  expect((await service.listAccounts()).find((entry) => entry.id === inactive.id)?.resetCredits).toBeUndefined();
  service.setWakeModel("unsupported-model");
  await expect(service.wakeAccount(inactive.id)).rejects.toThrow("model_not_found");
  expect((await service.listAccounts()).find((entry) => entry.id === inactive.id)?.quotaRefresh?.error).toBeUndefined();
  expect(await service.getAuthJsonContent(active.id)).toBe(original);
  expect((await fs.readdir(path.join(root, "codex-accounts"))).some((name) => name.startsWith("quota-"))).toBe(false);
});

test.skipIf(process.platform === "win32")("inactive account query rotates its own auth, deduplicates requests, and preserves the running account", async () => {
  const root = await serviceRoot();
  const executable = path.join(root, "fake-codex");
  await fs.writeFile(executable, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const send = (id, result) => process.stdout.write(JSON.stringify({ id, result }) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', line => {
  const req = JSON.parse(line);
  if (req.method === 'initialize') send(req.id, {});
  else if (req.method === 'account/read') {
    if (req.params.refreshToken) fs.writeFileSync(path.join(process.env.CODEX_HOME, 'auth.json'), ${JSON.stringify(freshAuth)});
    send(req.id, ${JSON.stringify(accountResponse)});
  } else if (req.method === 'account/rateLimits/read') send(req.id, ${JSON.stringify(rateLimits)});
});
`, { mode: 0o755 });
  const service = new OpenAIAccountService(root, executable);
  await service.initialize();
  cleanups.push(() => service.dispose());
  const active = await service.createAccount("Running");
  await service.setAuthJson(active.id, freshAuth.replaceAll("acct-quota", "acct-running"));
  const original = await service.getAuthJsonContent(active.id);
  const inactive = await service.createAccount("Inactive");
  await service.setAuthJson(inactive.id, expiredAuth);
  const first = service.queryQuota(inactive.id);
  expect(service.queryQuota(inactive.id)).toBe(first);
  await first;
  expect(await service.getAuthJsonContent(inactive.id)).toBe(freshAuth);
  expect(await service.getAuthJsonContent(active.id)).toBe(original);
  expect((await fs.readdir(path.join(root, "codex-accounts"))).some((name) => name.startsWith("quota-"))).toBe(false);
});

test("dispatch pairs the persisted non-renewal date with the current account quota and refreshes at expiry", async () => {
  const clock = spyOn(Date, "now").mockReturnValue(Date.now());
  cleanups.push(async () => { clock.mockRestore(); });
  const root = await serviceRoot();
  let reads = 0;
  const client = quotaClient(method => {
    if (method === "account/read") return accountResponse;
    reads++;
    return rateLimits;
  });
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined,
    async (_input, operation) => operation(client));
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());
  const account = await service.createAccount("Subscription");
  await service.setAuthJson(account.id, freshAuth);
  const cached = await service.queryQuota(account.id);
  const end = cached.fetchedAt + 1_000;
  const subscription = { status: "available" as const, activeUntil: new Date(end).toISOString(), willRenew: false };
  await service.refreshAccountMetadata(account.id, async () => ({ subscription }));
  expect(await service.queryDispatchQuota(account.id)).toEqual({ quota: cached, subscription });
  expect(reads).toBe(1);
  clock.mockReturnValue(end);
  const refreshed = await service.queryDispatchQuota(account.id);
  expect(refreshed.quota.fetchedAt).toBe(end);
  expect(await service.queryDispatchQuota(account.id)).toEqual(refreshed);
  expect(reads).toBe(2);
  await service.setAuthJson(account.id, freshAuth.replace("acct-quota", "acct-other"));
  expect((await service.getAccountDetails(account.id)).subscription).toBeUndefined();
});

test("first dispatch waits for the missing subscription, shares the read and keeps the result across launches", async () => {
  const root = await serviceRoot();
  const client = quotaClient(method => method === "account/read" ? accountResponse : rateLimits);
  const subscription = { status: "available" as const, activeUntil: new Date(Date.now() + 60_000).toISOString(), willRenew: false };
  const requests: string[] = [];
  const readSubscription = async (_account: unknown, token: string, identity: string) => {
    requests.push(`${identity}:${token}`);
    return subscription;
  };
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined,
    async (_input, operation) => operation(client));
  await service.initialize({ startBackground: false, readSubscription });
  cleanups.push(() => service.dispose());
  const { id } = await service.createAccount("First dispatch");
  await service.setAuthJson(id, freshAuth);
  const quota = await service.queryQuota(id);
  expect(requests).toEqual([]);
  const results = await Promise.all([service.queryDispatchQuota(id), service.queryDispatchQuota(id)]);
  expect(results).toEqual([{ quota, subscription }, { quota, subscription }]);
  await service.dispose();
  await service.initialize({ readSubscription });
  expect(await service.queryDispatchQuota(id)).toEqual({ quota, subscription });
  expect(requests).toEqual([`acct-quota:${JSON.parse(freshAuth).tokens.access_token}`]);
});

test("startup and login fill missing subscriptions by identity without rechecking unavailable results", async () => {
  const root = await serviceRoot();
  const service = new OpenAIAccountService(root);
  const requests: string[] = [];
  await service.initialize({
    startBackground: false,
    readSubscription: async (_account, _token, identity) => {
      requests.push(identity);
      return { status: "unavailable" };
    },
  });
  cleanups.push(() => service.dispose());
  const { id } = await service.createAccount("Existing login");
  await service.setAuthJson(id, freshAuth);
  const other = await service.createAccount("No login yet");
  const expired = await service.createAccount("Expired without refresh token");
  await service.setAuthJson(expired.id, auth(1, "", "2026-01-01T00:00:00Z"));
  service.startBackgroundWork();
  await service.ensureAccountCredentials(id);
  expect((await service.listAccounts()).find(account => account.id === id)?.subscription).toEqual({ status: "unavailable" });
  await service.setAuthJson(id, freshAuth);
  await service.ensureAccountCredentials(id);
  expect(requests).toEqual(["acct-quota"]);
  await service.setAuthJson(id, freshAuth.replace("acct-quota", "acct-new"));
  await service.ensureAccountCredentials(id);
  await service.setAuthJson(other.id, freshAuth.replace("acct-quota", "acct-other"));
  await service.ensureAccountCredentials(other.id);
  expect(requests).toEqual(["acct-quota", "acct-new", "acct-other"]);
  await service.refreshAccountSubscription(id);
  expect(requests.at(-1)).toBe("acct-new");
  expect(requests).toHaveLength(4);
});

test("transport errors remain visible, do not block quota or repeat every dispatch, and retry at startup", async () => {
  const root = await serviceRoot();
  const client = quotaClient(method => method === "account/read" ? accountResponse : rateLimits);
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined,
    async (_input, operation) => operation(client));
  let reads = 0;
  const readSubscription = async () => {
    if (++reads === 1) throw new Error("offline");
    return { status: "available" as const, activeUntil: "2030-01-01T00:00:00Z", willRenew: true };
  };
  await service.initialize({ readSubscription });
  cleanups.push(() => service.dispose());
  const { id } = await service.createAccount("Offline");
  await service.setAuthJson(id, freshAuth);
  const first = await service.queryDispatchQuota(id);
  expect(first.subscription).toEqual({ status: "error" });
  expect(first.quota.planType).toBe("plus");
  expect(await service.queryDispatchQuota(id)).toEqual(first);
  expect(reads).toBe(1);
  await service.dispose();
  await service.initialize({ readSubscription });
  await service.ensureAccountCredentials(id);
  expect((await service.getAccountDetails(id)).subscription?.status).toBe("available");
  expect(reads).toBe(2);
});
