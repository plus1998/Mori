import { execFile } from "node:child_process";
import { resolveCursorAgentExecutable } from "@eco/runtime";
import { resolveCodexExecutable } from "./codex-runtime-run";
import { readCliVersionOutput, readCliVersionOutputAsync } from "./packaged-runtime-executables";

export function getCodexVersion(): string | undefined {
  const executable = resolveCodexExecutable();
  if (!executable) return undefined;
  return readCliVersionOutput(executable);
}

export function getClaudeVersion(executable: string | undefined): string | undefined {
  return executable ? readCliVersionOutput(executable) : undefined;
}

export async function getClaudeVersionAsync(executable: string | undefined): Promise<string | undefined> {
  if (!executable) return undefined;
  const result = await readCliVersionOutputAsync(executable);
  return result.ok ? result.version : undefined;
}

export async function getAntigravityVersionAsync(executable: string | undefined): Promise<string | undefined> {
  if (!executable) return undefined;
  const result = await readCliVersionOutputAsync(executable);
  return result.ok ? result.version : undefined;
}

function whichAsync(name: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const command = process.platform === "win32" ? "where.exe" : "which";
  return new Promise((resolve) => {
    try {
      execFile(
        command,
        [name],
        { encoding: "utf8", env, timeout: 5_000, windowsHide: true },
        (error, stdout) => {
          if (error) {
            resolve(undefined);
            return;
          }
          const first = String(stdout ?? "")
            .split(/\r?\n/)
            .map((line) => line.trim())
            .find(Boolean);
          resolve(first || undefined);
        },
      );
    } catch {
      resolve(undefined);
    }
  });
}

export function getCursorVersion(): string | undefined {
  try {
    const executable = resolveCursorAgentExecutable();
    return readCliVersionOutput(executable);
  } catch {
    return undefined;
  }
}

export async function getCursorVersionAsync(): Promise<string | undefined> {
  try {
    let executable = resolveCursorAgentExecutable(undefined, { which: () => undefined });
    if (executable === "agent") {
      executable = (await whichAsync("agent", process.env)) ?? "agent";
    }
    const result = await readCliVersionOutputAsync(executable);
    return result.ok ? result.version : undefined;
  } catch {
    return undefined;
  }
}
