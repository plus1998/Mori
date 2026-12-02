import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildAntigravityTerminalCopyCommand,
  buildAntigravityTerminalLaunchScript,
  isSocksProxyUrl,
  launchAntigravityExternalTerminal,
  listInstalledAntigravityTerminals,
  prepareAntigravityTerminalCommand,
} from "../src/main/antigravity-terminal";

const execFileAsync = promisify(execFile);

test("detects supported macOS terminals and returns empty on non-darwin", () => {
  expect(listInstalledAntigravityTerminals({ platform: "linux" })).toEqual([]);
  expect(listInstalledAntigravityTerminals({ platform: "win32" })).toEqual([]);

  const existingApps = new Set([
    "/Applications/iTerm.app",
    "/System/Applications/Utilities/Terminal.app",
    "/Applications/Ghostty.app",
  ]);
  const existingBins = new Set(["/opt/homebrew/bin/wezterm", "/Users/tester/Applications/kitty.app/Contents/MacOS/kitty"]);

  const detected = listInstalledAntigravityTerminals({
    platform: "darwin",
    homeDir: "/Users/tester",
    env: { PATH: "/opt/homebrew/bin:/usr/bin:/bin" },
    exists: (target) => existingApps.has(target),
    isExecutable: (target) => existingBins.has(target),
  });

  expect(detected).toEqual([
    { id: "iterm", name: "iTerm2" },
    { id: "terminal", name: "Terminal" },
    { id: "ghostty", name: "Ghostty" },
    { id: "wezterm", name: "WezTerm" },
    { id: "kitty", name: "kitty" },
  ]);
});

test("identifies SOCKS proxy URLs without false-positiving on local HTTP proxies", () => {
  expect(isSocksProxyUrl("socks5://127.0.0.1:1080")).toBe(true);
  expect(isSocksProxyUrl("socks5h://user:pass@proxy.example.com:1080")).toBe(true);
  expect(isSocksProxyUrl("socks4://127.0.0.1:1080")).toBe(true);
  expect(isSocksProxyUrl("http://127.0.0.1:7890")).toBe(false);
  expect(isSocksProxyUrl("https://proxy.example.com:8443")).toBe(false);
  expect(isSocksProxyUrl(undefined)).toBe(false);
  expect(isSocksProxyUrl("not-a-url")).toBe(false);
});

test("builds safe launch script and copyable command with spaces, quotes, and proxy overrides", () => {
  const script = buildAntigravityTerminalLaunchScript({
    executable: "/Users/plus/.local/bin/agy",
    accountDir: "/Users/plus/Library/Application Support/@eco/desktop/antigravity-accounts/agy_1",
    workspacePath: "/Users/plus/My 'Test' Project",
    pathEnv: "/opt/homebrew/bin:/usr/bin:/bin",
    proxyEnv: {
      HTTP_PROXY: "http://127.0.0.1:49781",
      HTTPS_PROXY: "http://127.0.0.1:49781",
      http_proxy: "http://127.0.0.1:49781",
      https_proxy: "http://127.0.0.1:49781",
      NO_PROXY: "127.0.0.1,localhost,::1",
      no_proxy: "127.0.0.1,localhost,::1",
    },
  });

  expect(script).toStartWith("#!/bin/sh\nrm -f \"$0\"\n");
  expect(script).toContain("cd '/Users/plus/My '\\''Test'\\'' Project' || exit 1");
  expect(script).toContain("export AGY_CLI_FORCE_FILE_TOKEN_STORAGE='1'");
  expect(script).toContain("unset HTTP_PROXY HTTPS_PROXY ALL_PROXY WS_PROXY WSS_PROXY http_proxy https_proxy all_proxy ws_proxy wss_proxy NO_PROXY no_proxy");
  expect(script).toContain("export https_proxy='http://127.0.0.1:49781'");
  expect(script).toContain(
    "exec '/Users/plus/.local/bin/agy' --gemini_dir '/Users/plus/Library/Application Support/@eco/desktop/antigravity-accounts/agy_1' --app_data_dir 'antigravity-cli'",
  );

  const directCopy = buildAntigravityTerminalCopyCommand({
    executable: "/Users/plus/.local/bin/agy",
    accountDir: "/Users/plus/Library/Application Support/@eco/desktop/antigravity-accounts/agy_1",
    workspacePath: "/Users/plus/Desktop/project",
    proxyEnv: {
      HTTP_PROXY: "",
      HTTPS_PROXY: "",
      NO_PROXY: "*",
      no_proxy: "*",
    },
  });

  expect(directCopy).toContain("env -u HTTP_PROXY -u HTTPS_PROXY");
  expect(directCopy).toContain("AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1");
  expect(directCopy).toContain("NO_PROXY='*' no_proxy='*'");
  expect(directCopy).not.toContain("HTTPS_PROXY=''");

  const windowsCopy = buildAntigravityTerminalCopyCommand({
    platform: "win32",
    executable: "C:\\Users\\Alice\\AppData\\Local\\agy\\bin\\agy.exe",
    accountDir: "C:\\Users\\Alice\\AppData\\Roaming\\@eco\\desktop\\antigravity-accounts\\agy_1",
    workspacePath: "C:\\Users\\Alice\\My 'Test' Project",
    proxyEnv: {
      HTTPS_PROXY: "http://127.0.0.1:7890",
      NO_PROXY: "127.0.0.1,localhost",
    },
  });

  expect(windowsCopy).toContain("Set-Location -LiteralPath 'C:\\Users\\Alice\\My ''Test'' Project'");
  expect(windowsCopy).toContain("Remove-Item Env:HTTP_PROXY,Env:HTTPS_PROXY");
  expect(windowsCopy).toContain("$env:AGY_CLI_FORCE_FILE_TOKEN_STORAGE='1'");
  expect(windowsCopy).toContain("$env:HTTPS_PROXY='http://127.0.0.1:7890'");
  expect(windowsCopy).toContain(
    "& 'C:\\Users\\Alice\\AppData\\Local\\agy\\bin\\agy.exe' --gemini_dir 'C:\\Users\\Alice\\AppData\\Roaming\\@eco\\desktop\\antigravity-accounts\\agy_1' --app_data_dir 'antigravity-cli'",
  );
});

test("generated launch script self-deletes, preserves HOME, clears stale proxies, and passes exact agy flags", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-term-test-"));
  const workspaceDir = path.join(root, "workspace dir");
  const accountDir = path.join(root, "Application Support", "agy_test");
  const fakeAgy = path.join(root, "fake-agy");
  const dumpFile = path.join(root, "dump.json");
  await fs.mkdir(workspaceDir, { recursive: true });
  await fs.mkdir(accountDir, { recursive: true });
  await fs.writeFile(
    fakeAgy,
    [
      "#!/bin/sh",
      `python3 -c 'import json, os, sys; open(sys.argv[1], "w").write(json.dumps({"cwd": os.getcwd(), "home": os.environ.get("HOME"), "storage": os.environ.get("AGY_CLI_FORCE_FILE_TOKEN_STORAGE"), "https_proxy": os.environ.get("https_proxy"), "HTTPS_PROXY": os.environ.get("HTTPS_PROXY"), "NO_PROXY": os.environ.get("NO_PROXY"), "argv": sys.argv[2:]}))' '${dumpFile}' "$@"`,
      "",
    ].join("\n"),
    { mode: 0o700 },
  );

  let capturedOpenArgs: readonly string[] | undefined;
  try {
    const result = await launchAntigravityExternalTerminal(
      {
        terminalId: "iterm",
        executable: fakeAgy,
        accountDir,
        workspacePath: workspaceDir,
        proxyEnv: {
          HTTP_PROXY: "",
          HTTPS_PROXY: "",
          NO_PROXY: "*",
          no_proxy: "*",
        },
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
    expect(capturedOpenArgs?.[0]).toBe("-a");
    expect(capturedOpenArgs?.[1]).toBe("/Applications/iTerm.app");
    const scriptPath = capturedOpenArgs?.[2]!;
    expect(scriptPath).toEndWith(".command");

    const scriptStat = await fs.stat(scriptPath);
    expect(scriptStat.mode & 0o777).toBe(0o700);

    // Run the generated script with a polluted lowercase https_proxy to prove direct mode overrides it.
    await execFileAsync("/bin/sh", [scriptPath], {
      env: {
        HOME: "/Users/real-home",
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        https_proxy: "http://127.0.0.1:9999",
        HTTPS_PROXY: "http://127.0.0.1:9999",
      },
    });

    // Script self-deleted on execution.
    expect(await fs.stat(scriptPath).then(() => true, () => false)).toBe(false);

    const dump = JSON.parse(await fs.readFile(dumpFile, "utf8")) as {
      cwd: string;
      home: string;
      storage: string;
      https_proxy: string | null;
      HTTPS_PROXY: string | null;
      NO_PROXY: string | null;
      argv: string[];
    };
    expect(await fs.realpath(dump.cwd)).toBe(await fs.realpath(workspaceDir));
    expect(dump.home).toBe("/Users/real-home");
    expect(dump.storage).toBe("1");
    expect(dump.https_proxy).toBeNull();
    expect(dump.HTTPS_PROXY).toBeNull();
    expect(dump.NO_PROXY).toBe("*");
    expect(dump.argv).toEqual(["--gemini_dir", accountDir, "--app_data_dir", "antigravity-cli"]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("cleans up launch script when terminal open fails and validates workspace directory", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mori-agy-term-err-"));
  const workspaceDir = path.join(root, "ws");
  await fs.mkdir(workspaceDir, { recursive: true });
  let writtenScript: string | undefined;

  try {
    await expect(
      launchAntigravityExternalTerminal(
        {
          terminalId: "ghostty",
          executable: "/Users/plus/.local/bin/agy",
          accountDir: "/tmp/agy_1",
          workspacePath: workspaceDir,
          proxyEnv: { NO_PROXY: "*" },
          usesMoriProxyBridge: true,
        },
        {
          platform: "darwin",
          tmpDir: root,
          exists: (target) => target === "/Applications/Ghostty.app",
          execOpen: async (args) => {
            expect(args.slice(0, 4)).toEqual(["-na", "/Applications/Ghostty.app", "--args", "-e"]);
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
      prepareAntigravityTerminalCommand({
        executable: "/Users/plus/.local/bin/agy",
        accountDir: "/tmp/agy_1",
        workspacePath: path.join(root, "does-not-exist"),
        proxyEnv: { NO_PROXY: "*" },
        usesMoriProxyBridge: false,
      }),
    ).rejects.toThrow("Workspace directory does not exist");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
