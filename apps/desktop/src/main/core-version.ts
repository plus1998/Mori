import { resolveCursorAgentExecutable } from "@eco/runtime";
import { resolveCodexExecutable } from "./codex-runtime-run";
import { readCliVersionOutput } from "./packaged-runtime-executables";

export function getCodexVersion(): string | undefined {
  const executable = resolveCodexExecutable();
  if (!executable) return undefined;
  return readCliVersionOutput(executable);
}

export function getClaudeVersion(executable: string | undefined): string | undefined {
  return executable ? readCliVersionOutput(executable) : undefined;
}

export function getCursorVersion(): string | undefined {
  try {
    const executable = resolveCursorAgentExecutable();
    return readCliVersionOutput(executable);
  } catch {
    return undefined;
  }
}
