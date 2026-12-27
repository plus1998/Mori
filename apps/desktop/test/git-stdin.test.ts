import { expect, test } from "bun:test";
import type { ChildProcess } from "node:child_process";
import { PassThrough } from "node:stream";
import { sendGitInput } from "../src/main/git-stdin";

test("Git patch input observes asynchronous failure even during shutdown", () => {
  const stdin = new PassThrough();
  let stops = 0;
  const child = { stdin, exitCode: null, signalCode: null, kill: () => ++stops } as unknown as ChildProcess;
  const failure = sendGitInput(child, "patch contents", "git.apply");
  expect(failure()).toBeUndefined();
  expect(stdin.read().toString()).toBe("patch contents");
  stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
  stdin.emit("error", new Error("late error"));
  expect(failure()?.message).toBe("git.apply stdin: write EPIPE");
  expect(stops).toBe(1);
});
