import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CodexQuotaClient } from "../src/main/codex-account-quota";
import {
  buildAccessOnlyCodexAuthJson,
  describeCredentialsStoreIssue,
  inspectOfficialCodexCredentialsStore,
  needsProactiveDesktopRefresh,
  parseCodexCredentialsStoreFromToml,
  resolveOfficialCodexHomeDir,
  restartOfficialCodexDesktopApp,
} from "../src/main/codex-desktop-sync";
import { OpenAIAccountService } from "../src/main/openai-account-service";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

function makeAuthJson(options: {
  exp?: number;
  refreshToken?: string;
  idToken?: string | null;
  accountId?: string;
  email?: string;
  lastRefresh?: string | null;
} = {}): string {
  const exp = options.exp ?? Math.floor(Date.now() / 1_000) + 86_400 * 9;
  const email = options.email ?? "alice@example.com";
  const accountId = options.accountId ?? "acct_desktop_1";
  const accessToken = makeJwt({
    exp,
    "https://api.openai.com/auth": {
      chatgpt_account_id: accountId,
      chatgpt_plan_type: "plus",
      chatgpt_user_id: "user_1",
    },
    "https://api.openai.com/profile": { email },
  });
  const idToken = options.idToken === undefined
    ? makeJwt({
        exp,
        email,
        "https://api.openai.com/auth": {
          chatgpt_account_id: accountId,
          chatgpt_plan_type: "plus",
          chatgpt_user_id: "user_1",
        },
      })
    : options.idToken;
  const tokens: Record<string, unknown> = {
    access_token: accessToken,
    account_id: accountId,
  };
  if (idToken !== null) tokens.id_token = idToken;
  if (options.refreshToken !== undefined) tokens.refresh_token = options.refreshToken;
  else tokens.refresh_token = "rt_secret_mori_only";

  const payload: Record<string, unknown> = {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens,
  };
  if (options.lastRefresh !== null) {
    payload.last_refresh = options.lastRefresh ?? new Date().toISOString();
  }
  return JSON.stringify(payload);
}

test("buildAccessOnlyCodexAuthJson strips refresh_token to empty string while keeping required fields", () => {
  const source = makeAuthJson({
    refreshToken: "rt_never_leak_me",
    lastRefresh: "2026-12-20T10:00:00.000Z",
  });
  const output = buildAccessOnlyCodexAuthJson(source);
  expect(output).not.toContain("rt_never_leak_me");
  const parsed = JSON.parse(output) as {
    auth_mode: string;
    OPENAI_API_KEY: null;
    tokens: { id_token: string; access_token: string; refresh_token: string; account_id: string };
    last_refresh: string;
  };
  expect(parsed.auth_mode).toBe("chatgpt");
  expect(parsed.OPENAI_API_KEY).toBeNull();
  expect(parsed.tokens.refresh_token).toBe("");
  expect(parsed.tokens.account_id).toBe("acct_desktop_1");
  expect(parsed.tokens.id_token.split(".")).toHaveLength(3);
  expect(parsed.tokens.access_token.split(".")).toHaveLength(3);
  expect(parsed.last_refresh).toBe("2026-12-20T10:00:00.000Z");
});

test("buildAccessOnlyCodexAuthJson rejects credentials missing valid id_token", () => {
  expect(() => buildAccessOnlyCodexAuthJson(makeAuthJson({ idToken: null }))).toThrow("id_token");
  expect(() => buildAccessOnlyCodexAuthJson(makeAuthJson({ idToken: "not-a-jwt" }))).toThrow("id_token");
});

test("config.toml credentials store detection flags keyring/ephemeral as blocking and auto as warning", async () => {
  expect(parseCodexCredentialsStoreFromToml('cli_auth_credentials_store = "file" # comment')).toBe("file");
  expect(parseCodexCredentialsStoreFromToml("[section]\ncli_auth_credentials_store = \"keyring\"")).toBeUndefined();

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-codex-store-"));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));

  expect(describeCredentialsStoreIssue(await inspectOfficialCodexCredentialsStore(dir))).toEqual({});

  await fs.writeFile(path.join(dir, "config.toml"), 'cli_auth_credentials_store = "keyring"\n', "utf8");
  expect(describeCredentialsStoreIssue(await inspectOfficialCodexCredentialsStore(dir)).blockingError).toContain("keyring");

  await fs.writeFile(path.join(dir, "config.toml"), "cli_auth_credentials_store = 'auto'\n", "utf8");
  const autoIssue = describeCredentialsStoreIssue(await inspectOfficialCodexCredentialsStore(dir));
  expect(autoIssue.blockingError).toBeUndefined();
  expect(autoIssue.warning).toContain("auto");
});

test("needsProactiveDesktopRefresh triggers before official 8-day refresh window or 24h before expiry", () => {
  const now = Date.parse("2026-12-24T12:00:00.000Z");
  const freshAuth = makeAuthJson({
    exp: Math.floor(now / 1_000) + 86_400 * 5,
    lastRefresh: new Date(now - 2 * 86_400_000).toISOString(),
  });
  expect(needsProactiveDesktopRefresh(freshAuth, now)).toBe(false);

  const staleLastRefresh = makeAuthJson({
    exp: Math.floor(now / 1_000) + 86_400 * 5,
    lastRefresh: new Date(now - 6.5 * 86_400_000).toISOString(),
  });
  expect(needsProactiveDesktopRefresh(staleLastRefresh, now)).toBe(true);

  const nearExpiry = makeAuthJson({
    exp: Math.floor(now / 1_000) + 12 * 3_600,
    lastRefresh: new Date(now - 1 * 86_400_000).toISOString(),
  });
  expect(needsProactiveDesktopRefresh(nearExpiry, now)).toBe(true);

  const withoutRefreshToken = makeAuthJson({
    exp: Math.floor(now / 1_000) + 12 * 3_600,
    refreshToken: "",
  });
  expect(needsProactiveDesktopRefresh(withoutRefreshToken, now)).toBe(false);
});

test("resolveOfficialCodexHomeDir avoids Mori userDataDir and defaults to ~/.codex", () => {
  const moriDir = "/tmp/mori-user-data";
  expect(resolveOfficialCodexHomeDir({}, "/Users/tester", moriDir)).toBe("/Users/tester/.codex");
  expect(resolveOfficialCodexHomeDir({ CODEX_HOME: "/tmp/mori-user-data/codex" }, "/Users/tester", moriDir)).toBe(
    "/Users/tester/.codex",
  );
  expect(resolveOfficialCodexHomeDir({ CODEX_HOME: "/Users/tester/custom-codex" }, "/Users/tester", moriDir)).toBe(
    "/Users/tester/custom-codex",
  );
});

test("OpenAIAccountService binds desktop account without refresh_token, refreshes proactively, and auto-syncs updates", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-desktop-sync-user-"));
  const officialCodexHome = await fs.mkdtemp(path.join(os.tmpdir(), "mori-official-codex-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  cleanups.push(() => fs.rm(officialCodexHome, { recursive: true, force: true }));

  let refreshCount = 0;
  const nextRefreshedAuth = makeAuthJson({
    refreshToken: "rt_rotated_v2",
    lastRefresh: new Date().toISOString(),
  });

  const service = new OpenAIAccountService(
    root,
    "unused",
    undefined,
    undefined,
    undefined,
    async (input, operation) => {
      const client: CodexQuotaClient = {
        request: async <T>(method: string) => {
          if (method === "account/read") {
            refreshCount += 1;
            await fs.writeFile(path.join(input.codexHomeDir, "auth.json"), nextRefreshedAuth);
            return { account: { type: "chatgpt" } } as T;
          }
          throw new Error(`Unexpected RPC: ${method}`);
        },
      };
      return operation(client);
    },
    undefined,
    { codexHomeDir: officialCodexHome },
  );
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());

  const account = await service.createAccount("Desktop Primary");
  // Seed an account whose last_refresh is 7 days old -> binding should proactively refresh via Mori.
  const staleAuth = makeAuthJson({
    refreshToken: "rt_initial_v1",
    lastRefresh: new Date(Date.now() - 7 * 86_400_000).toISOString(),
  });
  await service.setAuthJson(account.id, staleAuth);

  const result = await service.setCodexDesktopAccount(account.id);
  expect(refreshCount).toBe(1);
  expect(result.accountId).toBe(account.id);
  expect(result.accountName).toBe("Desktop Primary");
  expect(result.authPath).toBe(path.join(officialCodexHome, "auth.json"));

  const writtenRaw = await fs.readFile(result.authPath, "utf8");
  expect(writtenRaw).not.toContain("rt_rotated_v2");
  const written = JSON.parse(writtenRaw) as { tokens: { access_token: string; refresh_token: string } };
  expect(written.tokens.refresh_token).toBe("");
  expect(written.tokens.access_token).toBe(JSON.parse(nextRefreshedAuth).tokens.access_token);

  // Mori still owns the real rotated refresh token in SQLite.
  const storedRaw = await service.getAuthJsonContent(account.id);
  expect(storedRaw).toContain("rt_rotated_v2");

  // Updating credentials in Mori automatically re-syncs the desktop auth.json without refresh_token.
  const manuallyUpdated = makeAuthJson({
    refreshToken: "rt_manual_v3",
    lastRefresh: new Date().toISOString(),
  });
  await service.setAuthJson(account.id, manuallyUpdated);
  // Wait briefly for queued background sync triggered by saveCredentialsAfterLogin.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const syncedAfterUpdate = JSON.parse(await fs.readFile(result.authPath, "utf8")) as {
    tokens: { access_token: string; refresh_token: string };
  };
  expect(syncedAfterUpdate.tokens.refresh_token).toBe("");
  expect(syncedAfterUpdate.tokens.access_token).toBe(JSON.parse(manuallyUpdated).tokens.access_token);

  // Clearing binding keeps the file untouched and clears stored accountId.
  const cleared = await service.setCodexDesktopAccount(null);
  expect(cleared.accountId).toBeNull();
  expect((await service.getCodexDesktopSyncState()).accountId).toBeNull();

  // Re-bind then verify deleting account clears the binding.
  await service.setCodexDesktopAccount(account.id);
  expect((await service.getCodexDesktopSyncState()).accountId).toBe(account.id);
  await service.deleteAccount(account.id);
  expect((await service.getCodexDesktopSyncState()).accountId).toBeNull();
});

test("OpenAIAccountService refuses desktop binding when config.toml forces keyring", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-desktop-sync-keyring-"));
  const officialCodexHome = await fs.mkdtemp(path.join(os.tmpdir(), "mori-official-keyring-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  cleanups.push(() => fs.rm(officialCodexHome, { recursive: true, force: true }));

  await fs.writeFile(path.join(officialCodexHome, "config.toml"), 'cli_auth_credentials_store = "keyring"\n', "utf8");

  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, undefined, undefined, {
    codexHomeDir: officialCodexHome,
  });
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());

  const account = await service.createAccount("Blocked By Keyring");
  await service.setAuthJson(account.id, makeAuthJson());

  await expect(service.setCodexDesktopAccount(account.id)).rejects.toThrow("keyring");
  expect((await service.getCodexDesktopSyncState()).accountId).toBeNull();
});

test("OpenAIAccountService backs up original auth.json once, never overwrites it on subsequent switches, and restores it verbatim", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-desktop-backup-user-"));
  const officialCodexHome = await fs.mkdtemp(path.join(os.tmpdir(), "mori-official-backup-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  cleanups.push(() => fs.rm(officialCodexHome, { recursive: true, force: true }));

  const originalAuth = `${makeAuthJson({
    email: "original-owner@example.com",
    accountId: "acct_original_0",
    refreshToken: "rt_original_desktop_secret",
  })}\n`;
  const authPath = path.join(officialCodexHome, "auth.json");
  await fs.writeFile(authPath, originalAuth, { mode: 0o600 });

  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, undefined, undefined, {
    codexHomeDir: officialCodexHome,
  });
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());

  const accA = await service.createAccount("Mori Account A");
  await service.setAuthJson(accA.id, makeAuthJson({ email: "a@example.com", accountId: "acct_a" }));
  const accB = await service.createAccount("Mori Account B");
  await service.setAuthJson(accB.id, makeAuthJson({ email: "b@example.com", accountId: "acct_b" }));

  // First takeover backs up the existing official auth.json.
  const firstSwitch = await service.setCodexDesktopAccount(accA.id);
  expect(firstSwitch.backedUpOriginal).toBe(true);
  const stateAfterA = await service.getCodexDesktopSyncState();
  expect(stateAfterA.accountId).toBe(accA.id);
  expect(stateAfterA.backup?.email).toBe("original-owner@example.com");
  expect(stateAfterA.backup?.accountId).toBe("acct_original_0");
  expect(await fs.readFile(authPath, "utf8")).not.toContain("rt_original_desktop_secret");

  // Switching to a second Mori account preserves the original backup instead of overwriting it with account A.
  const secondSwitch = await service.setCodexDesktopAccount(accB.id);
  expect(secondSwitch.backedUpOriginal).toBeUndefined();
  const stateAfterB = await service.getCodexDesktopSyncState();
  expect(stateAfterB.backup?.email).toBe("original-owner@example.com");

  // Deleting the currently bound Mori account clears the binding but keeps the original backup recoverable.
  await service.deleteAccount(accB.id);
  const stateAfterDelete = await service.getCodexDesktopSyncState();
  expect(stateAfterDelete.accountId).toBeNull();
  expect(stateAfterDelete.backup?.email).toBe("original-owner@example.com");

  // Restoring writes back the exact original auth.json (including its original refresh_token) and clears backup.
  const restored = await service.restoreCodexDesktopAuthBackup();
  expect(restored.accountId).toBeNull();
  expect(restored.restoredBackup).toBe(true);
  expect(await fs.readFile(authPath, "utf8")).toBe(originalAuth);
  expect((await service.getCodexDesktopSyncState()).backup).toBeUndefined();

  // Restoring when no backup exists fails explicitly.
  await expect(service.restoreCodexDesktopAuthBackup()).rejects.toThrow("没有可恢复的原有 auth.json 备份");
});

test("OpenAIAccountService never reads or backs up auth.json when the selector has never been used", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-desktop-unused-user-"));
  const officialCodexHome = await fs.mkdtemp(path.join(os.tmpdir(), "mori-official-unused-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  cleanups.push(() => fs.rm(officialCodexHome, { recursive: true, force: true }));

  const originalAuth = makeAuthJson({ email: "untouched@example.com", refreshToken: "rt_untouched" });
  const authPath = path.join(officialCodexHome, "auth.json");
  await fs.writeFile(authPath, originalAuth, { mode: 0o600 });

  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, undefined, undefined, {
    codexHomeDir: officialCodexHome,
  });
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());

  const state = await service.getCodexDesktopSyncState();
  expect(state.accountId).toBeNull();
  expect(state.backup).toBeUndefined();
  expect(state.externalChange).toBeUndefined();
  await service.maintainBoundCodexDesktopAccount();
  expect(await fs.readFile(authPath, "utf8")).toBe(originalAuth);
});

test("external auth.json modification pauses automatic overwrite and updates backup on explicit re-takeover", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-desktop-ext-user-"));
  const officialCodexHome = await fs.mkdtemp(path.join(os.tmpdir(), "mori-official-ext-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  cleanups.push(() => fs.rm(officialCodexHome, { recursive: true, force: true }));

  const authPath = path.join(officialCodexHome, "auth.json");
  const initialOfficialAuth = makeAuthJson({
    email: "first-official@example.com",
    accountId: "acct_off_1",
    refreshToken: "rt_off_1",
  });
  await fs.writeFile(authPath, initialOfficialAuth, { mode: 0o600 });

  let refreshCalls = 0;
  const service = new OpenAIAccountService(
    root,
    "unused",
    undefined,
    undefined,
    undefined,
    async (input, operation) => {
      const client: CodexQuotaClient = {
        request: async <T>(method: string) => {
          if (method === "account/read") {
            refreshCalls += 1;
            const refreshed = makeAuthJson({ email: "mori@example.com", accountId: "acct_mori", refreshToken: "rt_mori_2" });
            await fs.writeFile(path.join(input.codexHomeDir, "auth.json"), refreshed);
            return { account: { type: "chatgpt" } } as T;
          }
          throw new Error(`Unexpected RPC: ${method}`);
        },
      };
      return operation(client);
    },
    undefined,
    { codexHomeDir: officialCodexHome },
  );
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());

  const acc = await service.createAccount("Mori Account");
  await service.setAuthJson(acc.id, makeAuthJson({ email: "mori@example.com", accountId: "acct_mori", refreshToken: "rt_mori_1" }));
  await service.setCodexDesktopAccount(acc.id);
  expect((await service.getCodexDesktopSyncState()).backup?.email).toBe("first-official@example.com");

  // User signs into a brand-new account directly inside official Codex desktop.
  const externalReloginAuth = `${makeAuthJson({
    email: "external-relogin@example.com",
    accountId: "acct_off_2",
    refreshToken: "rt_off_2_must_not_be_overwritten",
  })}\n`;
  await fs.writeFile(authPath, externalReloginAuth, { mode: 0o600 });

  const stateWithExternal = await service.getCodexDesktopSyncState();
  expect(stateWithExternal.externalChange).toMatchObject({
    kind: "modified",
    email: "external-relogin@example.com",
    accountId: "acct_off_2",
  });

  // Automatic sync after Mori account update and background maintenance MUST NOT overwrite external auth.json.
  await service.setAuthJson(
    acc.id,
    makeAuthJson({
      email: "mori@example.com",
      accountId: "acct_mori",
      refreshToken: "rt_mori_stale",
      lastRefresh: new Date(Date.now() - 7 * 86_400_000).toISOString(),
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  await service.maintainBoundCodexDesktopAccount();
  expect(refreshCalls).toBe(0);
  expect(await fs.readFile(authPath, "utf8")).toBe(externalReloginAuth);

  // Explicit re-takeover updates the single backup to the latest external auth.json and resumes management.
  const reTakeover = await service.setCodexDesktopAccount(acc.id);
  expect(reTakeover.backedUpOriginal).toBe(true);
  const stateAfterRetakeover = await service.getCodexDesktopSyncState();
  expect(stateAfterRetakeover.externalChange).toBeUndefined();
  expect(stateAfterRetakeover.backup?.email).toBe("external-relogin@example.com");
  expect(await fs.readFile(authPath, "utf8")).not.toContain("rt_off_2_must_not_be_overwritten");

  // External deletion pauses sync and re-takeover does NOT wipe the valid backup.
  await fs.rm(authPath);
  expect((await service.getCodexDesktopSyncState()).externalChange).toEqual({ kind: "deleted" });
  const retakeoverAfterDelete = await service.setCodexDesktopAccount(acc.id);
  expect(retakeoverAfterDelete.backedUpOriginal).toBeUndefined();
  expect((await service.getCodexDesktopSyncState()).backup?.email).toBe("external-relogin@example.com");

  // Restoring writes back the latest external auth.json verbatim.
  await service.restoreCodexDesktopAuthBackup();
  expect(await fs.readFile(authPath, "utf8")).toBe(externalReloginAuth);
});

test("keeping official sign-in after external modification clears Mori binding without touching auth.json", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-desktop-keep-ext-"));
  const officialCodexHome = await fs.mkdtemp(path.join(os.tmpdir(), "mori-official-keep-ext-"));
  cleanups.push(() => fs.rm(root, { recursive: true, force: true }));
  cleanups.push(() => fs.rm(officialCodexHome, { recursive: true, force: true }));

  const authPath = path.join(officialCodexHome, "auth.json");
  const service = new OpenAIAccountService(root, "unused", undefined, undefined, undefined, undefined, undefined, {
    codexHomeDir: officialCodexHome,
  });
  await service.initialize({ startBackground: false });
  cleanups.push(() => service.dispose());

  const acc = await service.createAccount("Mori Account");
  await service.setAuthJson(acc.id, makeAuthJson({ email: "mori@example.com", accountId: "acct_mori" }));
  await service.setCodexDesktopAccount(acc.id);

  const externalAuth = makeAuthJson({ email: "official-new@example.com", accountId: "acct_official_new", refreshToken: "rt_keep" });
  await fs.writeFile(authPath, externalAuth, { mode: 0o600 });
  expect((await service.getCodexDesktopSyncState()).externalChange?.kind).toBe("modified");

  await service.setCodexDesktopAccount(null);
  const state = await service.getCodexDesktopSyncState();
  expect(state.accountId).toBeNull();
  expect(state.externalChange).toBeUndefined();
  expect(await fs.readFile(authPath, "utf8")).toBe(externalAuth);
});

test("restartOfficialCodexDesktopApp handles macOS running, macOS cold start, missing app, Windows MSIX, and unsupported OS", async () => {
  // macOS running -> quit -> poll until stopped -> open
  const macCalls: string[] = [];
  let runningChecks = 0;
  const macRes = await restartOfficialCodexDesktopApp({
    platform: "darwin",
    homeDir: "/Users/tester",
    pathExists: async (p) => p === "/Applications/Codex.app",
    sleep: async () => undefined,
    execCommand: async (file, args) => {
      macCalls.push(`${file} ${args.join(" ")}`);
      if (file === "osascript" && args[1]?.includes("is running")) {
        runningChecks += 1;
        return { stdout: runningChecks === 1 ? "true\n" : "false\n", stderr: "" };
      }
      return { stdout: "", stderr: "" };
    },
  });
  expect(macRes).toEqual({ restarted: true, wasRunning: true, appPath: "/Applications/Codex.app" });
  expect(macCalls.some((c) => c.includes("to quit"))).toBe(true);
  expect(macCalls.at(-1)).toBe("open -a /Applications/Codex.app");

  // macOS not installed -> explicit error
  await expect(
    restartOfficialCodexDesktopApp({
      platform: "darwin",
      homeDir: "/Users/tester",
      pathExists: async () => false,
      sleep: async () => undefined,
      execCommand: async () => ({ stdout: "", stderr: "" }),
    }),
  ).rejects.toThrow("未检测到官方 Codex 桌面端");

  // Windows MSIX -> stop Codex -> explorer shell:AppsFolder
  const winCalls: string[] = [];
  let winRunningChecks = 0;
  const winRes = await restartOfficialCodexDesktopApp({
    platform: "win32",
    env: {},
    pathExists: async () => false,
    sleep: async () => undefined,
    execCommand: async (file, args) => {
      winCalls.push(`${file} ${args.join(" ")}`);
      const cmd = args.at(-1) ?? "";
      if (cmd.includes("Get-AppxPackage")) {
        return { stdout: "OpenAI.Codex_2p2nqsd0c76g0\r\n", stderr: "" };
      }
      if (cmd.includes("Get-Process")) {
        winRunningChecks += 1;
        return { stdout: winRunningChecks === 1 ? "true\r\n" : "false\r\n", stderr: "" };
      }
      return { stdout: "", stderr: "" };
    },
  });
  expect(winRes).toEqual({
    restarted: true,
    wasRunning: true,
    appPath: "shell:AppsFolder\\OpenAI.Codex_2p2nqsd0c76g0!App",
  });
  expect(winCalls.at(-1)).toBe("explorer.exe shell:AppsFolder\\OpenAI.Codex_2p2nqsd0c76g0!App");

  // Linux -> explicit unsupported error
  await expect(restartOfficialCodexDesktopApp({ platform: "linux" })).rejects.toThrow("暂不支持自动重启");
});

test("real bundled codex binary accepts generated access-only auth.json", async () => {
  const candidate = path.resolve(
    import.meta.dir,
    "../../../node_modules/.bun/@openai+codex@0.179.0-darwin-arm64/node_modules/@openai/codex/vendor/aarch64-apple-darwin/bin/codex",
  );
  const exists = await fs.access(candidate).then(() => true, () => false);
  if (!exists) return;

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-codex-real-bin-"));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "auth.json"), buildAccessOnlyCodexAuthJson(makeAuthJson()), { mode: 0o600 });

  const env = { ...process.env, CODEX_HOME: dir };
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;
  delete env.CODEX_ACCESS_TOKEN;

  const res = spawnSync(candidate, ["login", "status", "-c", 'cli_auth_credentials_store="file"'], {
    env,
    encoding: "utf8",
  });
  expect(res.status).toBe(0);
  expect(`${res.stdout}\n${res.stderr}`).toContain("Logged in using ChatGPT");
});
