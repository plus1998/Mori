import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildGrokTerminalCopyCommand,
  buildGrokTerminalLaunchScript,
  launchGrokExternalTerminal,
  prepareGrokTerminalCommand,
  writeGrokTerminalOAuthHome,
} from "../src/main/grok-terminal";

const execFileAsync = promisify(execFile);

test("builds isolated OAuth launch script and copyable commands without leaking JWT tokens", () => {
  const grokHome = "/Users/plus/Library/Application Support/@eco/desktop/grok-accounts/cursor-oauth-1";
  const script = buildGrokTerminalLaunchScript({
    executable: "/Users/plus/.local/bin/grok",
    auth: { kind: "oauth", grokHome },
    workspacePath: "/Users/plus/My 'Test' Project",
    pathEnv: "/opt/homebrew/bin:/usr/bin:/bin",
    proxyEnv: {
      HTTP_PROXY: "http://127.0.0.1:49781",
      HTTPS_PROXY: "http://127.0.0.1:49781",
      NO_PROXY: "127.0.0.1,localhost",
    },
  });

  expect(script).toStartWith('#!/bin/sh\nrm -f "$0"\n');
  expect(script).toContain("cd '/Users/plus/My '\\''Test'\\'' Project' || exit 1");
  expect(script).toContain("unset HTTP_PROXY HTTPS_PROXY");
  expect(script).toContain("XAI_API_KEY CURSOR_API_KEY CURSOR_AUTH_TOKEN GROK_BUILD_API_KEY GROK_AUTH GROK_AUTH_PATH");
  expect(script).toContain(`export GROK_HOME='${grokHome}'`);
  expect(script).toContain("export GROK_SHARED_DAEMON='0'");
  expect(script).toContain("export AGENT_CLI_CREDENTIAL_STORE='file'");
  expect(script).toContain("export HTTPS_PROXY='http://127.0.0.1:49781'");
  expect(script).toContain("exec '/Users/plus/.local/bin/grok'");

  const posixCopy = buildGrokTerminalCopyCommand({
    platform: "darwin",
    executable: "/Users/plus/.local/bin/grok",
    auth: { kind: "oauth", grokHome },
    workspacePath: "/Users/plus/Desktop/project",
    proxyEnv: { NO_PROXY: "*" },
  });
  expect(posixCopy).toContain("env -u HTTP_PROXY");
  expect(posixCopy).toContain("-u CURSOR_AUTH_TOKEN -u GROK_BUILD_API_KEY -u GROK_AUTH -u GROK_AUTH_PATH");
  expect(posixCopy).toContain(`GROK_HOME='${grokHome}' GROK_SHARED_DAEMON='0' AGENT_CLI_CREDENTIAL_STORE='file'`);
  expect(posixCopy).toEndWith("'/Users/plus/.local/bin/grok'");

  const winCopy = buildGrokTerminalCopyCommand({
    platform: "win32",
    executable: "C:\\Users\\Alice\\.grok\\bin\\grok.exe",
    auth: {
      kind: "apiKey",
      grokHome: "C:\\Users\\Alice\\AppData\\Roaming\\@eco\\desktop\\grok-accounts\\k1",
      isolatedNoAuthPath: "C:\\Users\\Alice\\AppData\\Roaming\\@eco\\desktop\\grok-accounts\\k1\\.mori-noauth.json",
      apiKey: "xai-secret-key",
    },
    workspacePath: "C:\\Users\\Alice\\My 'Test' Project",
    proxyEnv: { HTTPS_PROXY: "http://127.0.0.1:7890" },
  });
  expect(winCopy).toContain("Set-Location -LiteralPath 'C:\\Users\\Alice\\My ''Test'' Project'");
  expect(winCopy).toContain("Env:XAI_API_KEY,Env:CURSOR_API_KEY,Env:CURSOR_AUTH_TOKEN");
  expect(winCopy).toContain("$env:AGENT_CLI_CREDENTIAL_STORE='memory'");
  expect(winCopy).toContain("$env:XAI_API_KEY='xai-secret-key'");
  expect(winCopy).not.toContain("$env:CURSOR_API_KEY=");
  expect(winCopy).toContain("& 'C:\\Users\\Alice\\.grok\\bin\\grok.exe'");

  const cursorKeyCopy = buildGrokTerminalCopyCommand({
    platform: "darwin",
    executable: "/Users/plus/.local/bin/grok",
    auth: {
      kind: "apiKey",
      grokHome,
      isolatedNoAuthPath: `${grokHome}/.mori-noauth.json`,
      apiKey: "key_cursor_123",
    },
    workspacePath: "/Users/plus/Desktop/project",
    proxyEnv: {},
  });
  expect(cursorKeyCopy).toContain("AGENT_CLI_CREDENTIAL_STORE='memory' CURSOR_API_KEY='key_cursor_123'");
  expect(cursorKeyCopy).not.toContain("XAI_API_KEY='");
});

test("writeGrokTerminalOAuthHome writes 0600 cursor::session auth.json and sign-in-page.json", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-grok-oauth-home-"));
  const grokHome = path.join(root, "grok-home");
  const expiresAt = Date.parse("2027-02-13T08:48:14.000Z");
  const accessToken = `hdr.${Buffer.from(JSON.stringify({
    sub: "auth0|user_term",
    exp: Math.floor(expiresAt / 1000),
  })).toString("base64url")}.sig`;

  try {
    await writeGrokTerminalOAuthHome(grokHome, { accessToken, refreshToken: "ref-term" }, expiresAt);
    const authStat = await fs.stat(path.join(grokHome, "auth.json"));
    const signInStat = await fs.stat(path.join(grokHome, "sign-in-page.json"));
    if (process.platform !== "win32") {
      expect(authStat.mode & 0o777).toBe(0o600);
      expect(signInStat.mode & 0o777).toBe(0o600);
    }
    const auth = JSON.parse(await fs.readFile(path.join(grokHome, "auth.json"), "utf8")) as {
      "cursor::session": { key: string; refresh_token: string; user_id: string; expires_at: string };
    };
    expect(auth["cursor::session"]).toMatchObject({
      key: accessToken,
      refresh_token: "ref-term",
      user_id: "auth0|user_term",
      expires_at: "2027-02-13T08:48:14.000Z",
    });
    expect(JSON.parse(await fs.readFile(path.join(grokHome, "sign-in-page.json"), "utf8"))).toEqual({
      page: "cursor",
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("generated launch script self-deletes, preserves HOME, clears stale auth/proxy vars, and launches grok", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-grok-term-test-"));
  const workspaceDir = path.join(root, "workspace dir");
  const grokHome = path.join(root, "Application Support", "grok_test");
  const fakeGrok = path.join(root, "fake-grok");
  const dumpFile = path.join(root, "dump.json");
  await fs.mkdir(workspaceDir, { recursive: true });
  await fs.mkdir(grokHome, { recursive: true });
  await fs.writeFile(
    fakeGrok,
    [
      "#!/bin/sh",
      `python3 -c 'import json, os, sys; open(sys.argv[1], "w").write(json.dumps({"cwd": os.getcwd(), "home": os.environ.get("HOME"), "grokHome": os.environ.get("GROK_HOME"), "sharedDaemon": os.environ.get("GROK_SHARED_DAEMON"), "credStore": os.environ.get("AGENT_CLI_CREDENTIAL_STORE"), "token": os.environ.get("CURSOR_AUTH_TOKEN"), "xai": os.environ.get("XAI_API_KEY"), "https_proxy": os.environ.get("https_proxy"), "NO_PROXY": os.environ.get("NO_PROXY")}))' '${dumpFile}'`,
      "",
    ].join("\n"),
    { mode: 0o700 },
  );

  let capturedOpenArgs: readonly string[] | undefined;
  try {
    const result = await launchGrokExternalTerminal(
      {
        terminalId: "iterm",
        executable: fakeGrok,
        auth: { kind: "oauth", grokHome },
        workspacePath: workspaceDir,
        proxyEnv: { HTTP_PROXY: "", HTTPS_PROXY: "", NO_PROXY: "*", no_proxy: "*" },
        usesMoriProxyBridge: false,
      },
      {
        platform: "darwin",
        tmpDir: root,
        exists: (target) => target === "/Applications/iTerm.app",
        execOpen: async (args) => {
          capturedOpenArgs = args;
        },
        cleanupDelayMs: 0,
      },
    );

    expect(result).toEqual({ usesMoriProxyBridge: false });
    const scriptPath = capturedOpenArgs?.[2]!;
    expect(scriptPath).toEndWith(".command");

    await execFileAsync("/bin/sh", [scriptPath], {
      env: {
        HOME: "/Users/real-home",
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        CURSOR_AUTH_TOKEN: "leaked-token",
        XAI_API_KEY: "xai-leaked",
        https_proxy: "http://127.0.0.1:9999",
      },
    });

    expect(await fs.stat(scriptPath).then(() => true, () => false)).toBe(false);

    const dump = JSON.parse(await fs.readFile(dumpFile, "utf8")) as Record<string, string | null>;
    expect(await fs.realpath(dump.cwd!)).toBe(await fs.realpath(workspaceDir));
    expect(dump.home).toBe("/Users/real-home");
    expect(dump.grokHome).toBe(grokHome);
    expect(dump.sharedDaemon).toBe("0");
    expect(dump.credStore).toBe("file");
    expect(dump.token).toBeNull();
    expect(dump.xai).toBeNull();
    expect(dump.https_proxy).toBeNull();
    expect(dump.NO_PROXY).toBe("*");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("cleans up launch script on open failure and validates workspace directory", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-grok-term-err-"));
  const workspaceDir = path.join(root, "ws");
  await fs.mkdir(workspaceDir, { recursive: true });
  let writtenScript: string | undefined;

  try {
    await expect(
      launchGrokExternalTerminal(
        {
          terminalId: "ghostty",
          executable: "/Users/plus/.local/bin/grok",
          auth: { kind: "oauth", grokHome: "/tmp/grok-1" },
          workspacePath: workspaceDir,
          proxyEnv: { NO_PROXY: "*" },
          usesMoriProxyBridge: true,
        },
        {
          platform: "darwin",
          tmpDir: root,
          exists: (target) => target === "/Applications/Ghostty.app",
          execOpen: async (args) => {
            writtenScript = args[4];
            throw new Error("Simulated open failure");
          },
          cleanupDelayMs: 0,
        },
      ),
    ).rejects.toThrow("Simulated open failure");

    expect(writtenScript).toBeDefined();
    expect(await fs.stat(writtenScript!).then(() => true, () => false)).toBe(false);

    await expect(
      prepareGrokTerminalCommand({
        executable: "/Users/plus/.local/bin/grok",
        auth: { kind: "oauth", grokHome: "/tmp/grok-1" },
        workspacePath: path.join(root, "does-not-exist"),
        proxyEnv: { NO_PROXY: "*" },
        usesMoriProxyBridge: false,
      }),
    ).rejects.toThrow("Workspace directory does not exist");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
