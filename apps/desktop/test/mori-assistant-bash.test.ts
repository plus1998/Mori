import { expect, test } from "bun:test";
import { runProjectBash } from "../src/main/mori-assistant-bash";

test("host Bash drains large output, bounds both streams and avoids partial vault values", async () => {
  const signal = new AbortController().signal;
  const command = 'printf "%100000s" x; printf "%100000s" y >&2; exit 4';
  const result = await runProjectBash(process.cwd(), command, signal);
  expect(result.exitCode).toBe(4);
  for (const output of [result.stdout, result.stderr]) {
    expect(output).toContain("已截断");
    expect(output.length).toBeLessThan(33_000);
  }
  const sensitive = await runProjectBash(process.cwd(), 'printf "%32765s%s" x "$MORI_VAULT_TEST"', signal, {
    MORI_VAULT_TEST: "private",
  });
  expect(sensitive.stdout).toContain("已省略");
  expect(sensitive.stdout).not.toContain("pri");
});

test("host Bash rejects cancelled, timed out and unstartable commands", async () => {
  const controller = new AbortController();
  const { signal } = controller;
  const running = runProjectBash(process.cwd(), "sleep 30 | cat", signal);
  controller.abort(new Error("cancelled by test"));
  await expect(running).rejects.toThrow("cancelled by test");
  await expect(runProjectBash(process.cwd(), "exit 0", signal)).rejects.toThrow("cancelled by test");
  const active = new AbortController().signal;
  await expect(runProjectBash(process.cwd(), "sleep 30", active, undefined, 50)).rejects.toThrow("超时");
  await expect(runProjectBash(import.meta.path, "exit 0", active)).rejects.toThrow();
});
