import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AntigravityAccounts,
  buildAntigravityProcessEnv,
  extractAntigravityCallbackCode,
  findAntigravityExecutable,
  findAntigravityExecutableAsync,
  isAntigravityAcpOnboardingUrl,
  resolveAntigravityPosixBrowserOpener,
} from "../src/main/antigravity-accounts";

test("native session deletion requires a full ID and never targets another login generation", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-delete-test-"));
  const accounts = new AntigravityAccounts(
    root,
    async () => { throw new Error("The command must not resolve a proxy for a rejected deletion."); },
  );
  const sessionId = "0f6f107f-c720-4c9a-8e12-7d4b1f9a2c08";
  try {
    const account = await accounts.save({ name: "Test", proxyMode: "direct" });
    const generationFile = path.join(root, account.id, "verified");
    await fs.writeFile(generationFile, "new-generation");
    await expect(accounts.deleteSession(account.id, "new-generation", sessionId.slice(0, 8)))
      .rejects.toThrow("A full Antigravity session ID is required.");
    await expect(accounts.deleteSession(account.id, "old-generation", sessionId))
      .rejects.toThrow("previous Antigravity CLI sign-in");
    // Storage cleanup may opt into retiring stale generation links without ever invoking `agy`
    // against the active login profile (verified by the proxy resolver still throwing if called).
    await expect(
      accounts.deleteSessionsBatch(account.id, "old-generation", [sessionId], {
        allowRetiredGeneration: true,
      }),
    ).resolves.toEqual({ deletedIds: [sessionId], skippedRetiredGeneration: true });
    await fs.mkdir(path.join(root, account.id, "antigravity-cli", "brain", sessionId), {
      recursive: true,
    });
    expect([...(await accounts.listNativeSessionIds(account.id))]).toEqual([sessionId]);
    await accounts.deleteAccount(account.id, async () => {});
    await expect(accounts.deleteSession(account.id, "new-generation", sessionId)).resolves.toBeUndefined();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("finds agy on Windows from PATH, LOCALAPPDATA default dir, and USERPROFILE fallback", async () => {
  const localAppDataAgy = path.win32.join("C:\\Users\\Alice\\AppData\\Local", "agy", "bin", "agy.exe");
  const fromLocalAppData = findAntigravityExecutable({
    platform: "win32",
    homeDir: "C:\\Users\\Alice",
    env: {
      Path: "C:\\Windows\\System32",
      LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
    },
    isExecutableFileSync: target => target === localAppDataAgy,
  });
  expect(fromLocalAppData).toBe(localAppDataAgy);

  const fromUserProfileFallback = await findAntigravityExecutableAsync({
    platform: "win32",
    env: {
      Path: "C:\\Windows\\System32",
      USERPROFILE: "C:\\Users\\Alice",
    },
    isExecutableFileAsync: async target => target === localAppDataAgy,
  });
  expect(fromUserProfileFallback).toBe(localAppDataAgy);

  // When both agy.cmd and agy.exe exist in the same directory, prefer native agy.exe.
  const customDir = "D:\\Tools\\agy";
  const exePath = path.win32.join(customDir, "agy.exe");
  const cmdPath = path.win32.join(customDir, "agy.cmd");
  const preferred = findAntigravityExecutable({
    platform: "win32",
    homeDir: "C:\\Users\\Alice",
    env: {
      Path: customDir,
      PATHEXT: ".CMD;.EXE;.BAT",
    },
    isExecutableFileSync: target => target === exePath || target === cmdPath,
  });
  expect(preferred).toBe(exePath);

  const cmdOnly = await findAntigravityExecutableAsync({
    platform: "win32",
    homeDir: "C:\\Users\\Alice",
    env: {
      Path: customDir,
      PATHEXT: ".COM;.EXE;.BAT;.CMD",
    },
    isExecutableFileAsync: async target => target === cmdPath,
  });
  expect(cmdOnly).toBe(cmdPath);
});

test("finds agy on Linux and macOS and rejects unsupported platforms", async () => {
  const linuxBin = "/home/bob/.local/bin/agy";
  expect(
    findAntigravityExecutable({
      platform: "linux",
      homeDir: "/home/bob",
      env: { PATH: "/usr/bin:/bin" },
      isExecutableFileSync: target => target === linuxBin,
    }),
  ).toBe(linuxBin);

  const linuxUsrLocal = "/usr/local/bin/agy";
  expect(
    await findAntigravityExecutableAsync({
      platform: "linux",
      homeDir: "/home/bob",
      env: { PATH: "/usr/bin:/bin" },
      isExecutableFileAsync: async target => target === linuxUsrLocal,
    }),
  ).toBe(linuxUsrLocal);

  const macHomebrew = "/opt/homebrew/bin/agy";
  expect(
    await findAntigravityExecutableAsync({
      platform: "darwin",
      homeDir: "/Users/alice",
      env: { PATH: "/usr/bin:/bin" },
      isExecutableFileAsync: async target => target === macHomebrew,
    }),
  ).toBe(macHomebrew);

  expect(
    await findAntigravityExecutableAsync({
      platform: "freebsd",
      homeDir: "/home/bob",
      env: { PATH: "/usr/bin" },
      isExecutableFileAsync: async () => true,
    }),
  ).toBeUndefined();
});

test("builds isolated Antigravity process env for Windows without leaking host proxies or API keys", () => {
  const isolatedHome = "C:\\Users\\Alice\\AppData\\Roaming\\@eco\\desktop\\antigravity-accounts\\agy_1";
  const env = buildAntigravityProcessEnv(
    isolatedHome,
    {
      HTTPS_PROXY: "http://127.0.0.1:7890",
      https_proxy: "http://127.0.0.1:7890",
      NO_PROXY: "127.0.0.1,localhost",
    },
    {
      platform: "win32",
      tmpDir: "C:\\Users\\Alice\\AppData\\Local\\Temp",
      baseEnv: {
        Path: "C:\\Windows\\System32;C:\\Users\\Alice\\AppData\\Local\\agy\\bin",
        PATHEXT: ".COM;.EXE;.BAT;.CMD",
        SystemRoot: "C:\\Windows",
        windir: "C:\\Windows",
        ComSpec: "C:\\Windows\\System32\\cmd.exe",
        LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local",
        APPDATA: "C:\\Users\\Alice\\AppData\\Roaming",
        HTTP_PROXY: "http://host-proxy.invalid:9999",
        GEMINI_API_KEY: "should-not-leak",
        GOOGLE_APPLICATION_CREDENTIALS: "C:\\secret.json",
      },
    },
  );

  expect(env.PATH).toBe("C:\\Windows\\System32;C:\\Users\\Alice\\AppData\\Local\\agy\\bin");
  expect(env.SYSTEMROOT).toBe("C:\\Windows");
  expect(env.WINDIR).toBe("C:\\Windows");
  expect(env.COMSPEC).toBe("C:\\Windows\\System32\\cmd.exe");
  expect(env.HOME).toBe(isolatedHome);
  expect(env.USERPROFILE).toBe(isolatedHome);
  expect(env.HOMEDRIVE).toBe("C:");
  expect(env.HOMEPATH).toBe("\\Users\\Alice\\AppData\\Roaming\\@eco\\desktop\\antigravity-accounts\\agy_1");
  expect(env.TEMP).toBe("C:\\Users\\Alice\\AppData\\Local\\Temp");
  expect(env.TMP).toBe("C:\\Users\\Alice\\AppData\\Local\\Temp");
  expect(env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1");
  expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7890");
  expect(env.HTTP_PROXY).toBeUndefined();
  expect(env.GEMINI_API_KEY).toBeUndefined();
  expect(env.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined();
});

test("builds isolated Antigravity process env for Linux without leaking XDG or host credentials", () => {
  const env = buildAntigravityProcessEnv(
    "/tmp/mori-agy-home",
    { NO_PROXY: "*" },
    {
      platform: "linux",
      tmpDir: "/tmp",
      baseEnv: {
        PATH: "/usr/local/bin:/usr/bin:/bin",
        USER: "bob",
        LANG: "en_US.UTF-8",
        LC_ALL: "en_US.UTF-8",
        XDG_CONFIG_HOME: "/home/bob/.config",
        HTTPS_PROXY: "http://host-proxy.invalid:8080",
        GEMINI_API_KEY: "secret",
      },
    },
  );

  expect(env.HOME).toBe("/tmp/mori-agy-home");
  expect(env.TMPDIR).toBe("/tmp");
  expect(env.LANG).toBe("en_US.UTF-8");
  expect(env.LC_ALL).toBe("en_US.UTF-8");
  expect(env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1");
  expect(env.NO_PROXY).toBe("*");
  expect(env.XDG_CONFIG_HOME).toBeUndefined();
  expect(env.HTTPS_PROXY).toBeUndefined();
  expect(env.GEMINI_API_KEY).toBeUndefined();
});

test("extracts and validates OAuth callback authorization code for browser/code sign-in", () => {
  const authUrl =
    "https://accounts.google.com/o/oauth2/auth?client_id=abc&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=state-123";

  expect(
    extractAntigravityCallbackCode(
      "https://antigravity.google/oauth-callback?state=state-123&code=auth-code-xyz",
      authUrl,
    ),
  ).toBe("auth-code-xyz");

  expect(() =>
    extractAntigravityCallbackCode(
      "https://antigravity.google/oauth-callback?state=wrong-state&code=auth-code-xyz",
      authUrl,
    ),
  ).toThrow("The returned URL does not match this Antigravity authorization.");

  expect(() =>
    extractAntigravityCallbackCode(
      "https://antigravity.google/oauth-callback?state=state-123&error=access_denied",
      authUrl,
    ),
  ).toThrow("The returned URL does not match this Antigravity authorization.");

  expect(() =>
    extractAntigravityCallbackCode(
      "https://evil.example/oauth-callback?state=state-123&code=auth-code-xyz",
      authUrl,
    ),
  ).toThrow("The returned URL does not match this Antigravity authorization.");
});

test("selects open on macOS and xdg-open on Linux", () => {
  expect(resolveAntigravityPosixBrowserOpener("darwin")).toBe("open");
  expect(resolveAntigravityPosixBrowserOpener("linux")).toBe("xdg-open");
});

test("rejects built-in browser sign-in mode for Antigravity", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-browser-reject-"));
  const accounts = new AntigravityAccounts(root, async () => ({ env: {} }));
  try {
    const account = await accounts.save({ name: "No Builtin", proxyMode: "system" });
    expect(() => accounts.start(account.id, "browser")).toThrow("CloakBrowser");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("encrypts email/password/2FA secrets on disk, masks list output, and supports partial update and clearing", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-profile-secrets-"));
  const codec = {
    encrypt: (plain: string) => `enc:${Buffer.from(plain, "utf8").toString("base64")}`,
    decrypt: (encoded: string) => Buffer.from(encoded.slice(4), "base64").toString("utf8"),
  };
  const accounts = new AntigravityAccounts(root, async () => ({ env: {} }), undefined, undefined, codec);
  try {
    const created = await accounts.save({
      name: "Work Google",
      proxyMode: "system",
      email: "  alice@gmail.com  ",
      password: " s3cr3t! ",
      twoFactorSecret: " GEZDGNBVGY3TQOJQ ",
    });

    expect(created.email).toBe("alice@gmail.com");
    expect(created.hasProfileData).toBe(true);
    expect(created.profileFields).toEqual({ email: true, password: true, twoFactorSecret: true });
    expect((created as Record<string, unknown>).password).toBeUndefined();
    expect((created as Record<string, unknown>).twoFactorSecret).toBeUndefined();

    // Disk file must never contain plaintext password or 2FA secret.
    const rawDisk = await fs.readFile(path.join(root, created.id, "profile.json"), "utf8");
    expect(rawDisk).not.toContain("s3cr3t!");
    expect(rawDisk).not.toContain("GEZDGNBVGY3TQOJQ");

    // List exposes flags without secrets.
    const listed = await accounts.list();
    expect(listed[0]?.email).toBe("alice@gmail.com");
    expect(listed[0]?.profileFields).toEqual({ email: true, password: true, twoFactorSecret: true });
    expect((listed[0] as unknown as Record<string, unknown>).password).toBeUndefined();

    // Details decrypts secrets accurately, preserving whitespace in password.
    const details = await accounts.details(created.id);
    expect(details).toEqual({
      id: created.id,
      name: "Work Google",
      proxyMode: "system",
      email: "alice@gmail.com",
      password: " s3cr3t! ",
      twoFactorSecret: "GEZDGNBVGY3TQOJQ",
    });

    // Updating only name preserves existing credentials.
    await accounts.save({ id: created.id, name: "Renamed Google", proxyMode: "direct" });
    const afterRename = await accounts.details(created.id);
    expect(afterRename.name).toBe("Renamed Google");
    expect(afterRename.password).toBe(" s3cr3t! ");
    expect(afterRename.twoFactorSecret).toBe("GEZDGNBVGY3TQOJQ");

    // Clearing password and 2FA explicitly with empty string removes them.
    await accounts.save({ id: created.id, name: "Renamed Google", proxyMode: "direct", password: "", twoFactorSecret: "" });
    const afterClear = await accounts.details(created.id);
    expect(afterClear.password).toBeUndefined();
    expect(afterClear.twoFactorSecret).toBeUndefined();
    expect(afterClear.email).toBe("alice@gmail.com");

    // Saving secrets without a codec must fail explicitly rather than falling back to plaintext.
    const noCodecAccounts = new AntigravityAccounts(root, async () => ({ env: {} }));
    await expect(
      noCodecAccounts.save({ name: "Unsafe", proxyMode: "system", password: "plain" }),
    ).rejects.toThrow("加密不可用");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("agy ACP browser handoff accepts only the local onboarding entry point", () => {
  const entry = "http://127.0.0.1:50478/onboarding?login=true&acpOnboarding=1";
  expect(isAntigravityAcpOnboardingUrl(new URL(entry))).toBe(true);
  for (const invalid of [
    entry.replace("127.0.0.1", "example.org"),
    entry.replace("127.0.0.1", "user@127.0.0.1"),
    entry.replace(":50478", ""),
    entry.replace("onboarding", "other"),
    entry.replace("login=true", "login=false"),
    entry + "&next=https://example.org",
  ]) {
    expect(isAntigravityAcpOnboardingUrl(new URL(invalid))).toBe(false);
  }
});

test("a Harness picker reads only the default model cache for the current login generation", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-harness-cache-test-"));
  class LocalAccounts extends AntigravityAccounts {
    override async assertReady() { return "fixture-generation"; }
  }
  const accounts = new LocalAccounts(root, async () => {
    throw new Error("A local catalog lookup must not launch the runtime or resolve a proxy.");
  });
  try {
    const { id } = await accounts.save({ name: "Fixture", proxyMode: "direct" });
    expect(await accounts.readCachedHarnessModels(id)).toBeNull();
    const targetDir = path.join(root, id, "antigravity-cli");
    await fs.mkdir(targetDir, { recursive: true });
    const hash = createHash("sha256").update(JSON.stringify(["fixture-generation", undefined])).digest("hex");
    const catalog = { modelId: "model-a", models: [{ id: "model-a", displayName: "Model A" }], thinkingLevels: [] };
    await fs.writeFile(path.join(targetDir, `mori-models-v1-${hash}.json`), JSON.stringify(catalog));
    expect(await accounts.readCachedHarnessModels(id, "another-generation")).toBeNull();
    expect(await accounts.readCachedHarnessModels(id, "fixture-generation")).toEqual(catalog);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("accountLabel and cachedAccountLabel track profile creation, rename, deletion, and missing IDs", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-label-cache-"));
  const accounts = new AntigravityAccounts(root, async () => ({ env: {} }));
  try {
    const created = await accounts.save({ name: "11-30-pro", proxyMode: "direct" });
    expect(accounts.cachedAccountLabel(created.id)).toBe("11-30-pro");
    expect(await accounts.accountLabel(created.id)).toBe("11-30-pro");

    // Cold instance reads from disk and populates the sync cache.
    const cold = new AntigravityAccounts(root, async () => ({ env: {} }));
    expect(cold.cachedAccountLabel(created.id)).toBeUndefined();
    expect(await cold.accountLabel(created.id)).toBe("11-30-pro");
    expect(cold.cachedAccountLabel(created.id)).toBe("11-30-pro");

    // Rename refreshes cached label immediately.
    await accounts.save({ id: created.id, name: "大号", proxyMode: "direct" });
    expect(accounts.cachedAccountLabel(created.id)).toBe("大号");
    expect(await cold.accountLabel(created.id)).toBe("大号");

    // Delete clears cached label and returns undefined instead of throwing.
    await accounts.deleteAccount(created.id, async () => {});
    expect(accounts.cachedAccountLabel(created.id)).toBeUndefined();
    expect(await accounts.accountLabel(created.id)).toBeUndefined();
    expect(await cold.accountLabel(created.id)).toBeUndefined();
    expect(cold.cachedAccountLabel(created.id)).toBeUndefined();

    // Invalid IDs return undefined.
    expect(accounts.cachedAccountLabel("invalid-id")).toBeUndefined();
    expect(await accounts.accountLabel("invalid-id")).toBeUndefined();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
