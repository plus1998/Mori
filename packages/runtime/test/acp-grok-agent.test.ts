import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  grokAcpSpawnError,
  getGrokAcpDiagnostics,
  isWindowsShellScript,
  killProcessTree,
  killTrackedGrokAcpProcesses,
  redactGrokAcpStderr,
  resetTrackedGrokAcpPidsForTests,
  resolveGrokAgentExecutable,
  spawnGrokAcpProcess,
  wrapForWindowsShellScript,
} from "../src/acp-grok-agent.js";

const TEST_TMP = path.join(path.dirname(fileURLToPath(import.meta.url)), ".tmp-acp-agent");

describe("resolveGrokAgentExecutable", () => {
  let tempRoot: string | undefined;

  afterEach(() => {
    if (tempRoot) {
      rmSync(tempRoot, { recursive: true, force: true });
      tempRoot = undefined;
    }
    mock.restore();
  });

  test("prefers explicit path over env and HOME candidates", () => {
    expect(
      resolveGrokAgentExecutable("/explicit/agent", {
        env: { GROK_AGENT_EXECUTABLE: "/from/env/agent", HOME: "/home/x" },
      }),
    ).toBe("/explicit/agent");
  });

  test("uses GROK_EXECUTABLE over GROK_AGENT_EXECUTABLE when set", () => {
    expect(
      resolveGrokAgentExecutable(undefined, {
        env: { GROK_EXECUTABLE: "/from/env/grok", GROK_AGENT_EXECUTABLE: "/from/env/agent" },
      }),
    ).toBe("/from/env/grok");
  });

  test("resolves ~/.grok/bin/grok then ~/.local/bin/grok before bare grok", () => {
    mkdirSync(TEST_TMP, { recursive: true });
    tempRoot = mkdtempSync(path.join(TEST_TMP, "home-"));
    const env = { HOME: tempRoot } as NodeJS.ProcessEnv;

    const grokBin = path.join(tempRoot, ".grok", "bin", "grok");
    expect(
      resolveGrokAgentExecutable(undefined, {
        env,
        existsSync: (p) => p === grokBin,
      }),
    ).toBe(grokBin);

    const localGrok = path.join(tempRoot, ".local", "bin", "grok");
    expect(
      resolveGrokAgentExecutable(undefined, {
        env,
        existsSync: (p) => p === localGrok,
      }),
    ).toBe(localGrok);

    const localAgent = path.join(tempRoot, ".local", "bin", "agent");
    mkdirSync(path.dirname(localAgent), { recursive: true });
    writeFileSync(localAgent, "#!/bin/sh\n");
    expect(resolveGrokAgentExecutable(undefined, {
      env,
      which: (name) => name === "agent" ? localAgent : undefined,
    })).toBe("grok");
  });

  test("resolves only the grok binary on PATH", () => {
    expect(resolveGrokAgentExecutable(undefined, {
      env: {}, which: name => "/bin/" + name,
    })).toBe("/bin/grok");
  });
});

describe("Windows launch", () => {
  test("flags .cmd/.bat/.com as shell scripts, plain executables not", () => {
    expect(isWindowsShellScript("C:\\x\\agent.cmd")).toBe(process.platform === "win32");
    expect(isWindowsShellScript("C:\\x\\agent.bat")).toBe(process.platform === "win32");
    expect(isWindowsShellScript("C:\\x\\agent.exe")).toBe(false);
    expect(isWindowsShellScript("/usr/local/bin/agent")).toBe(false);
  });
});

describe("wrapForWindowsShellScript", () => {
  test("passes plain executables through unchanged", () => {
    expect(wrapForWindowsShellScript("/usr/local/bin/agent", ["acp"])).toEqual({
      command: "/usr/local/bin/agent",
      args: ["acp"],
      windowsVerbatimArguments: false,
    });
  });

  test("wraps Windows .cmd shims via cmd.exe /d /s /c with verbatim args", () => {
    const shim = path.win32.join("C:", "x", "agent.cmd");
    const onWin = process.platform === "win32";
    const result = wrapForWindowsShellScript(shim, ["acp"]);
    if (onWin) {
      expect(result).toEqual({
        command: "cmd.exe",
        args: ["/d", "/s", "/c", `"${shim}" acp`],
        windowsVerbatimArguments: true,
      });
    } else {
      expect(result).toEqual({
        command: shim,
        args: ["acp"],
        windowsVerbatimArguments: false,
      });
    }
  });
});

describe("spawnGrokAcpProcess", () => {
  afterEach(() => {
    resetTrackedGrokAcpPidsForTests();
    mock.restore();
  });

  test('spawns with args ["acp"] and never --print', () => {
    const calls: Array<{ file: string; args: string[]; options: import("node:child_process").SpawnOptions }> =
      [];
    const fakeChild = new EventEmitter() as ChildProcess;
    fakeChild.stdin = null;
    fakeChild.stdout = null;
    fakeChild.stderr = null;

    const spawnFn = ((file: string, args: string[], options: import("node:child_process").SpawnOptions) => {
      calls.push({ file, args: [...args], options });
      return fakeChild;
    }) as typeof import("node:child_process").spawn;

    const child = spawnGrokAcpProcess({
      executable: "/bin/eco-fake-agent",
      cwd: "/tmp/ws",
      spawnFn,
      managed: { platform: "linux", createJob: () => null, posixGraceMs: 0 },
    });

    expect(child).toBe(fakeChild);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.file).toBe("/bin/eco-fake-agent");
    expect(calls[0]?.args).toEqual(["acp"]);
    expect(calls[0]?.args).not.toContain("--print");
    expect(calls[0]?.args.some((a) => a.includes("stream-json"))).toBe(false);
    expect(calls[0]?.options.stdio).toEqual(["pipe", "pipe", "pipe"]);
    expect(calls[0]?.options.detached).toBe(true);
  });

  test("captures bounded redacted stderr and process exit diagnostics", () => {
    const fakeChild = new EventEmitter() as ChildProcess;
    const stderr = new PassThrough();
    fakeChild.stdin = null;
    fakeChild.stdout = null;
    fakeChild.stderr = stderr as unknown as ChildProcess["stderr"];
    const spawnFn = (() => fakeChild) as typeof import("node:child_process").spawn;

    const child = spawnGrokAcpProcess({
      executable: "/bin/eco-fake-agent",
      spawnFn,
      managed: { platform: "linux", createJob: () => null, posixGraceMs: 0 },
    });
    stderr.write(
      'provider failed authorization: Bearer secret-bearer api_key="sk-secret-1234567890" url=https://example.test/?token=url-secret',
    );
    fakeChild.emit("exit", 17, null);

    expect(getGrokAcpDiagnostics(child)).toEqual({
      stderr:
        "provider failed authorization=[REDACTED] api_key=[REDACTED] url=https://example.test/?token=[REDACTED]",
      exitCode: 17,
    });
    expect(JSON.stringify(getGrokAcpDiagnostics(child))).not.toContain("secret");
  });

  test("redacts JWT, bearer, common key, and named secret values", () => {
    const redacted = redactGrokAcpStderr(
      "Authorization=Bearer opaque-token password: hunter2 jwt=eyJabc.def.ghi ck-abcdefghijklmnop",
    );
    expect(redacted).not.toContain("opaque-token");
    expect(redacted).not.toContain("hunter2");
    expect(redacted).not.toContain("eyJabc.def.ghi");
    expect(redacted).not.toContain("ck-abcdefghijklmnop");
  });

  test("spawns Windows .cmd shims via cmd.exe with verbatim args, not shell: true", () => {
    const calls: Array<{ file: string; args: string[]; options: import("node:child_process").SpawnOptions }> =
      [];
    const fakeChild = new EventEmitter() as ChildProcess;
    fakeChild.stdin = null;
    fakeChild.stdout = null;
    fakeChild.stderr = null;

    const spawnFn = ((file: string, args: string[], options: import("node:child_process").SpawnOptions) => {
      calls.push({ file, args: [...args], options });
      return fakeChild;
    }) as typeof import("node:child_process").spawn;

    const shim = path.win32.join("C:", "Users", "x", "AppData", "Local", "grok-agent", "agent.cmd");
    spawnGrokAcpProcess({
      executable: shim,
      spawnFn,
      managed: { platform: process.platform, createJob: () => null, posixGraceMs: 0 },
    });

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    if (process.platform === "win32") {
      expect(call.file).toBe("cmd.exe");
      expect(call.args).toEqual(["/d", "/s", "/c", `"${shim}" acp`]);
      expect(call.options.windowsVerbatimArguments).toBe(true);
      expect(call.options.shell).toBeUndefined();
    } else {
      expect(call.file).toBe(shim);
      expect(call.args).toEqual(["acp"]);
    }
  });

  test("spawn ENOENT surfaces as child error event, not an uncaught exception", async () => {
    const fakeChild = new EventEmitter() as ChildProcess;
    const spawnFn = (() => fakeChild) as typeof import("node:child_process").spawn;

    const child = spawnGrokAcpProcess({
      executable: "agent",
      spawnFn,
      managed: { platform: "linux", createJob: () => null, posixGraceMs: 0 },
    });

    const enoent = Object.assign(new Error("spawn agent ENOENT"), {
      code: "ENOENT",
      errno: -4058,
    });
    // Async delivery, like real child_process.
    setImmediate(() => {
      fakeChild.emit("error", enoent);
    });

    const failed = await grokAcpSpawnError(child).then(
      () => "settled" as const,
      (error: Error) => error,
    );
    expect(failed).toBe(enoent);
  });
});

describe("grokAcpSpawnError", () => {
  test("does not settle when the child exits without error", async () => {
    const fakeChild = new EventEmitter() as ChildProcess;
    const pending = grokAcpSpawnError(fakeChild);
    fakeChild.emit("exit", 0, null);

    // Must remain pending (Promise<never>) and never produce an unhandled rejection.
    const outcome = await Promise.race([
      pending.then(
        () => "resolved" as const,
        () => "rejected" as const,
      ),
      new Promise<"no-settle">((resolve) => {
        setTimeout(() => resolve("no-settle"), 25);
      }),
    ]);
    expect(outcome).toBe("no-settle");
  });
});

describe("killProcessTree / tracked ACP cleanup", () => {
  afterEach(() => {
    resetTrackedGrokAcpPidsForTests();
    mock.restore();
  });

  test("killProcessTree uses taskkill /T /F on Windows", () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    killProcessTree(4242, {
      platform: "win32",
      execFileSyncFn: ((command: string, args: readonly string[]) => {
        calls.push({ command, args: [...args] });
        return Buffer.from("");
      }) as typeof import("node:child_process").execFileSync,
    });
    expect(calls).toEqual([{ command: "taskkill", args: ["/PID", "4242", "/T", "/F"] }]);
  });

  test("killProcessTree prefers process-group SIGKILL on POSIX", () => {
    const killed: Array<{ pid: number; signal?: NodeJS.Signals | number }> = [];
    killProcessTree(99, {
      platform: "linux",
      killFn: (pid, signal) => {
        killed.push({ pid, signal });
        return true;
      },
    });
    expect(killed).toEqual([{ pid: -99, signal: "SIGKILL" }]);
  });

  test("killTrackedGrokAcpProcesses disposes spawn-tracked managed processes", () => {
    const killed: Array<{ pid: number; signal?: NodeJS.Signals | number }> = [];
    const child = {
      pid: 777,
      killed: false,
      kill() {
        this.killed = true;
        return true;
      },
      on() {
        return this;
      },
      once() {
        return this;
      },
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    } as unknown as ChildProcess;
    const spawnFn = mock(() => child);
    spawnGrokAcpProcess({
      spawnFn,
      executable: "/fake/agent",
      managed: {
        platform: "linux",
        createJob: () => null,
        posixGraceMs: 0,
        killFn: (pid, signal) => {
          killed.push({ pid, signal });
          return true;
        },
      },
    });
    const count = killTrackedGrokAcpProcesses();
    expect(count).toBe(1);
    expect(killed).toEqual([{ pid: -777, signal: "SIGKILL" }]);
    expect(killTrackedGrokAcpProcesses()).toBe(0);
  });
});
