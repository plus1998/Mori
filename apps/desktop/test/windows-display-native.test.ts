import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { describe, expect, test } from "bun:test";
import {
  createWindowsActivityAssertion,
  createWindowsBrightnessApi,
  WindowsDisplayWorker,
  type DisplayWorker,
  type SpawnDisplayWorkerProcess,
} from "../src/main/windows-display-native";
import { WINDOWS_DISPLAY_SCRIPT } from "../src/main/windows-display-worker";

describe("Windows idle activity", () => {
  for (const arch of ["x64", "arm64", "ia32"]) {
    test(`uses correctly aligned zero-displacement input on ${arch}`, () => {
      let execution = 0;
      const inputs: Buffer[] = [];
      const activity = createWindowsActivityAssertion(
        {
          executionState(flags) {
            execution = flags;
            return 1;
          },
          sendInput(count, input, size) {
            expect(count).toBe(1);
            expect(size).toBe(arch === "ia32" ? 28 : 40);
            inputs.push(Buffer.from(input));
            return 1;
          },
        },
        arch,
      );
      activity.refresh();
      activity.refresh();
      activity.release();
      expect(execution).toBe(3); // no continuous thread assertion
      expect(inputs).toHaveLength(2);
      const input = inputs[0]!;
      expect(input.readUInt32LE(0)).toBe(0); // INPUT_MOUSE
      const offset = arch === "ia32" ? 4 : 8;
      expect(input.readInt32LE(offset)).toBe(0);
      expect(input.readInt32LE(offset + 4)).toBe(0);
      expect(input.readUInt32LE(offset + 12)).toBe(1); // MOUSEEVENTF_MOVE
    });
  }

  test("reports blocked input and power API failure", () => {
    const blocked = createWindowsActivityAssertion({ executionState: () => 1, sendInput: () => 0 });
    expect(() => blocked.refresh()).toThrow("rejected idle activity");
    const failed = createWindowsActivityAssertion({
      executionState: () => 0,
      sendInput: () => {
        throw new Error("must not send");
      },
    });
    expect(() => failed.refresh()).toThrow("SetThreadExecutionState failed");
  });
});

test("Windows brightness keeps PnP identities through reordered enumeration and reports driver errors", async () => {
  const first = {
    key: "wmi:DISPLAY\\internal_0",
    name: "Internal",
    internalDisplay: true,
    value: 0.6,
    error: null as string | null,
  };
  const second = {
    key: "ddc:external:0",
    name: "External",
    internalDisplay: false,
    value: 0.4,
    error: null as string | null,
  };
  let monitors = [first, second];
  let closed = false;
  const writes: unknown[] = [];
  const worker: DisplayWorker = {
    async request(operation, key, value) {
      if (operation === "list") return monitors;
      const monitor = monitors.find((entry) => entry.key === key);
      if (!monitor) throw new Error("disconnected");
      if (operation === "get") return monitor;
      writes.push([key, value]);
    },
    dispose() {
      closed = true;
    },
  };
  const api = createWindowsBrightnessApi(worker);
  try {
    const initial = await api.displays();
    monitors = [second, first];
    const reordered = await api.displays();
    expect(reordered.map((entry) => entry.id)).toEqual([initial[1]!.id, initial[0]!.id]);
    expect(await api.get(initial[0]!.id)).toEqual({ method: "backlight", value: 0.6 });
    await api.set(initial[1]!.id, { method: "backlight", value: 0 });
    expect(writes).toEqual([[second.key, 0]]);
    second.error = "DDC/CI disabled";
    await expect(api.get(initial[1]!.id)).rejects.toThrow("DDC/CI disabled");
    await expect(api.get(initial[0]!.id, "software")).rejects.toThrow("not supported");
    first.value = NaN;
    await expect(api.get(initial[0]!.id)).rejects.toThrow("invalid Windows brightness");
    monitors = [second];
    await expect(api.get(initial[0]!.id)).rejects.toThrow("disconnected");
  } finally {
    api.dispose?.();
  }
  expect(closed).toBe(true);
});

test("Windows power control delegates setEnabled/isOnline and supports persisted keys across restart", async () => {
  const first = {
    key: "wmi:DISPLAY\\LGD06A1\\4&1&0&UID256_0",
    name: "Internal",
    internalDisplay: true,
    value: 0.8,
    error: null as string | null,
  };
  const second = {
    key: "ddc:\\\\?\\DISPLAY#DELA1B2#5&2&0&UID4352#{guid}:0",
    name: "External",
    internalDisplay: false,
    value: 0.5,
    error: null as string | null,
  };
  let online = [first, second];
  const ops: unknown[] = [];
  const worker: DisplayWorker = {
    async request(operation, key, value) {
      ops.push([operation, key, value]);
      if (operation === "list") return online;
      if (operation === "isOnline") return online.some((entry) => entry.key === key);
      if (operation === "setEnabled") {
        if (value === false) online = online.filter((entry) => entry.key !== key);
        else if (key === second.key && !online.includes(second)) online = [first, second];
        return null;
      }
      throw new Error(`unexpected op: ${operation}`);
    },
    dispose() {},
  };

  const api = createWindowsBrightnessApi(worker);
  const list = await api.displays();
  expect(await api.isDisplayOnline?.(list[1]!.id)).toBe(true);
  await api.setDisplayEnabled?.(list[1]!.id, false);
  expect(await api.isDisplayOnline?.(list[1]!.id)).toBe(false);

  // Fresh API instance (simulating restart) has never enumerated the disabled screen,
  // so numeric id lookup would fail unless the persisted key is passed explicitly.
  const restartedApi = createWindowsBrightnessApi(worker);
  await restartedApi.displays();
  await expect(restartedApi.setDisplayEnabled?.(99, true)).rejects.toThrow("Unknown Windows display");
  await restartedApi.setDisplayEnabled?.(99, true, second.key);
  expect(await restartedApi.isDisplayOnline?.(99, second.key)).toBe(true);
  expect(ops).toContainEqual(["setEnabled", second.key, false]);
  expect(ops).toContainEqual(["setEnabled", second.key, true]);
});

test("Windows worker script wires session-scoped CCD power APIs", () => {
  const codeWithoutComments = WINDOWS_DISPLAY_SCRIPT.replace(/\/\/[^\n]*/g, "");
  expect(codeWithoutComments).toContain("QueryDisplayConfig");
  expect(codeWithoutComments).toContain("SetDisplayConfig");
  expect(codeWithoutComments).toContain("DisplayConfigGetDeviceInfo");
  expect(codeWithoutComments).toContain("'setEnabled'");
  expect(codeWithoutComments).toContain("'isOnline'");
  expect(codeWithoutComments).not.toContain("SDC_SAVE_TO_DATABASE");
  expect(codeWithoutComments).not.toContain("0x00000200");
  expect(codeWithoutComments).toContain("[Console]::InputEncoding.CodePage -ne 65001");
});

test("WindowsDisplayWorker stays under Windows command-line limit and streams the worker script via stdin", async () => {
  let spawnedArgs: readonly string[] = [];
  let spawnCount = 0;
  let stdinBuffer = "";
  const stdinLines: string[] = [];
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdin = new PassThrough();
  const child = Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    stderr,
    kill() {
      return true;
    },
  }) as unknown as ChildProcessWithoutNullStreams;

  stdin.setEncoding("utf8").on("data", (chunk: string) => {
    stdinBuffer += chunk;
    let end: number;
    while ((end = stdinBuffer.indexOf("\n")) >= 0) {
      const line = stdinBuffer.slice(0, end);
      stdinBuffer = stdinBuffer.slice(end + 1);
      stdinLines.push(line);
      if (stdinLines.length >= 2) {
        const request = JSON.parse(line) as { operation: string };
        stdout.write(`${JSON.stringify({ result: request.operation === "list" ? [] : true })}\n`);
      }
    }
  });

  const mockSpawn = ((_command: string, args: readonly string[] = []) => {
    spawnCount += 1;
    spawnedArgs = args;
    return child;
  }) as unknown as SpawnDisplayWorkerProcess;

  const worker = new WindowsDisplayWorker(mockSpawn);
  try {
    expect(await worker.request("list")).toEqual([]);
    expect(await worker.request("isOnline", "ddc:test:0")).toBe(true);
  } finally {
    worker.dispose();
  }

  expect(spawnCount).toBe(1);
  // Windows CreateProcessW rejects command lines above 32,767 characters with ENAMETOOLONG.
  const totalArgLength = spawnedArgs.reduce((sum, arg) => sum + arg.length + 1, 0);
  expect(totalArgLength).toBeLessThan(2048);
  expect(stdinLines).toHaveLength(3);
  expect(Buffer.from(stdinLines[0]!, "base64").toString("utf8")).toBe(WINDOWS_DISPLAY_SCRIPT);
  expect(JSON.parse(stdinLines[1]!)).toEqual({ operation: "list" });
  expect(JSON.parse(stdinLines[2]!)).toEqual({ operation: "isOnline", key: "ddc:test:0" });
});
