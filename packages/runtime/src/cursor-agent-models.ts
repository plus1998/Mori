import { type ChildProcess, type SpawnOptions, spawn } from "node:child_process";
import { resolveCursorAgentExecutable, wrapForWindowsShellScript } from "./acp-cursor-agent.js";

export interface CursorAgentModelOption {
  id: string;
  displayName: string;
  current: boolean;
  default: boolean;
}

export interface CursorAgentModelListOptions {
  executable?: string;
  /** Partial override (e.g. `{ CURSOR_API_KEY }`) merged over process.env. */
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** Test seam — defaults to `node:child_process.spawn`. */
  spawnFn?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
}

/** Builds the env for Cursor Agent CLI children (e.g. CURSOR_API_KEY). */
export function buildCursorAgentCliEnv(env?: NodeJS.ProcessEnv, apiKey?: string): NodeJS.ProcessEnv {
  const merged = { ...process.env, ...env };
  const key = apiKey?.trim();
  if (key) {
    merged.CURSOR_API_KEY = key;
  }
  return merged;
}

/** Reads Cursor's account-owned model catalog without involving Eco providers. */
export async function listCursorAgentModels(
  options: CursorAgentModelListOptions = {},
): Promise<CursorAgentModelOption[]> {
  // Merge the (partial) per-call env over process.env BEFORE resolution:
  // passing only e.g. { CURSOR_API_KEY } would hide HOME/LOCALAPPDATA/PATH
  // and make executable discovery fall back to the bare "agent" (ENOENT on
  // Windows, where CreateProcess only appends .exe).
  const resolvedEnv = buildCursorAgentCliEnv(options.env);
  const executable = resolveCursorAgentExecutable(options.executable, {
    env: resolvedEnv,
  });
  const target = wrapForWindowsShellScript(executable, ["models"]);
  const spawnFn = options.spawnFn ?? spawn;
  const child = spawnFn(target.command, target.args, {
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    env: resolvedEnv,
    stdio: ["ignore", "pipe", "pipe"],
    ...(target.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk) => {
    stdout += String(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    stderr += String(chunk);
  });
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        reject(
          new Error(
            `Grok CLI 未找到（尝试启动: "${executable}"）。请确认已安装 Grok Build CLI（https://x.ai/cli/unified/install.sh），或在 Mori 设置中配置 Grok 可执行文件路径 / GROK_EXECUTABLE 环境变量。`,
          ),
        );
      } else {
        reject(error);
      }
    });
    child.once("close", (code) => resolve(code ?? 1));
  });
  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `Grok CLI models exited with code ${exitCode}.`);
  }
  const models = parseCursorAgentModelsOutput(stdout);
  if (models.length === 0) {
    throw new Error("Grok CLI returned no models.");
  }
  return models;
}

export function parseCursorAgentModelsOutput(output: string): CursorAgentModelOption[] {
  const ansi = /\u001b\[[0-?]*[ -/]*[@-~]/g;
  const models: CursorAgentModelOption[] = [];
  for (const rawLine of output.replace(ansi, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line === "Available models" || line === "Available models:" || line.startsWith("Tip:") || line.startsWith("Default model:")) continue;
    const legacyMatch = /^(\S+)\s+-\s+(.+?)(?:\s+\(([^)]*)\))?$/.exec(line);
    if (legacyMatch) {
      const [, id, displayName, flags = ""] = legacyMatch;
      if (!id || !displayName) continue;
      const normalizedFlags = flags.toLowerCase();
      models.push({
        id,
        displayName: displayName.trim(),
        current: /(^|[ ,])current([ ,]|$)/.test(normalizedFlags),
        default: /(^|[ ,])default([ ,]|$)/.test(normalizedFlags),
      });
      continue;
    }
    const grokMatch = /^(\*\s+)?([A-Za-z0-9._:/-]+)(?:\s+\(([^)]*)\))?$/.exec(line);
    if (!grokMatch) continue;
    const [, star, id, flags = ""] = grokMatch;
    if (!id) continue;
    const normalizedFlags = flags.toLowerCase();
    models.push({
      id,
      displayName: id,
      current: Boolean(star) || /(^|[ ,])current([ ,]|$)/.test(normalizedFlags),
      default: /(^|[ ,])default([ ,]|$)/.test(normalizedFlags),
    });
  }
  return models;
}
