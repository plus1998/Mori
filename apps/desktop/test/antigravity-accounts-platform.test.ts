import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AntigravityAccounts,
  buildAntigravityProcessEnv,
  extractAntigravityCallbackCode,
  findAntigravityExecutable,
  findAntigravityExecutableAsync,
  resolveAntigravityPosixBrowserOpener,
} from "../src/main/antigravity-accounts";

test("native session deletion requires a full ID and never targets another login generation", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-delete-test-"));
  const accounts = new AntigravityAccounts(
    root,
    async () => { throw new Error("The command must not resolve a proxy for a rejected deletion."); },
    async () => { throw new Error("Unexpected login."); },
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
