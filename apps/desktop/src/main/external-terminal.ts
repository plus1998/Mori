import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  ExternalTerminalId,
  ExternalTerminalApp,
} from "../shared/ipc";
import { pathDirectories } from "./resolve-command-executable";

const execFileAsync = promisify(execFile);

const SCRIPT_CLEANUP_DELAY_MS = 60_000;

interface DetectedMacTerminal {
  id: ExternalTerminalId;
  name: string;
  targetPath: string;
  launchKind: "open-command" | "ghostty-open" | "wezterm-cli" | "kitty-cli" | "alacritty-cli";
}

export interface ExternalTerminalDeps {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  tmpDir?: string;
  exists?: (targetPath: string) => boolean;
  isExecutable?: (targetPath: string) => boolean;
  execOpen?: (args: readonly string[]) => Promise<void>;
  spawnDetached?: (command: string, args: readonly string[]) => Promise<void>;
  cleanupDelayMs?: number;
}

export function isExternalTerminalId(value: unknown): value is ExternalTerminalId {
  return (
    value === "terminal" ||
    value === "iterm" ||
    value === "ghostty" ||
    value === "wezterm" ||
    value === "kitty" ||
    value === "alacritty"
  );
}

export function assertSafeShellValue(value: string, label: string): string {
  if (value.includes("\0")) {
    throw new Error(`${label} contains an unsupported null byte.`);
  }
  return value;
}

export function posixSingleQuote(value: string): string {
  assertSafeShellValue(value, "Shell argument");
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function defaultIsExecutable(targetPath: string): boolean {
  try {
    accessSync(targetPath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findFirstExisting(candidates: readonly string[], check: (targetPath: string) => boolean): string | undefined {
  for (const candidate of candidates) {
    if (candidate && check(candidate)) return candidate;
  }
  return undefined;
}

function detectMacTerminalsInternal(deps: ExternalTerminalDeps = {}): DetectedMacTerminal[] {
  const platform = deps.platform ?? process.platform;
  if (platform !== "darwin") return [];

  const home = deps.homeDir ?? os.homedir();
  const env = deps.env ?? process.env;
  const exists = deps.exists ?? existsSync;
  const isExecutable = deps.isExecutable ?? defaultIsExecutable;
  const pathDirs = pathDirectories(env);

  const detected: DetectedMacTerminal[] = [];

  const itermApp = findFirstExisting(
    ["/Applications/iTerm.app", path.join(home, "Applications", "iTerm.app")],
    exists,
  );
  if (itermApp) {
    detected.push({ id: "iterm", name: "iTerm2", targetPath: itermApp, launchKind: "open-command" });
  }

  const terminalApp = findFirstExisting(
    ["/System/Applications/Utilities/Terminal.app", "/Applications/Utilities/Terminal.app"],
    exists,
  );
  if (terminalApp) {
    detected.push({ id: "terminal", name: "Terminal", targetPath: terminalApp, launchKind: "open-command" });
  }

  const ghosttyApp = findFirstExisting(
    ["/Applications/Ghostty.app", path.join(home, "Applications", "Ghostty.app")],
    exists,
  );
  if (ghosttyApp) {
    detected.push({ id: "ghostty", name: "Ghostty", targetPath: ghosttyApp, launchKind: "ghostty-open" });
  }

  const weztermBin = findFirstExisting(
    [
      "/Applications/WezTerm.app/Contents/MacOS/wezterm",
      path.join(home, "Applications", "WezTerm.app", "Contents", "MacOS", "wezterm"),
      ...pathDirs.map((dir) => path.join(dir, "wezterm")),
    ],
    isExecutable,
  );
  if (weztermBin) {
    detected.push({ id: "wezterm", name: "WezTerm", targetPath: weztermBin, launchKind: "wezterm-cli" });
  }

  const kittyBin = findFirstExisting(
    [
      "/Applications/kitty.app/Contents/MacOS/kitty",
      path.join(home, "Applications", "kitty.app", "Contents", "MacOS", "kitty"),
      ...pathDirs.map((dir) => path.join(dir, "kitty")),
    ],
    isExecutable,
  );
  if (kittyBin) {
    detected.push({ id: "kitty", name: "kitty", targetPath: kittyBin, launchKind: "kitty-cli" });
  }

  const alacrittyBin = findFirstExisting(
    [
      "/Applications/Alacritty.app/Contents/MacOS/alacritty",
      path.join(home, "Applications", "Alacritty.app", "Contents", "MacOS", "alacritty"),
      ...pathDirs.map((dir) => path.join(dir, "alacritty")),
    ],
    isExecutable,
  );
  if (alacrittyBin) {
    detected.push({ id: "alacritty", name: "Alacritty", targetPath: alacrittyBin, launchKind: "alacritty-cli" });
  }

  return detected;
}

export function listInstalledExternalTerminals(deps: ExternalTerminalDeps = {}): ExternalTerminalApp[] {
  return detectMacTerminalsInternal(deps).map(({ id, name }) => ({ id, name }));
}

async function defaultExecOpen(args: readonly string[]): Promise<void> {
  await execFileAsync("/usr/bin/open", [...args], { timeout: 15_000 });
}

async function defaultSpawnDetached(command: string, args: readonly string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, [...args], {
      detached: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export async function assertValidWorkspaceDirectory(workspacePath: unknown): Promise<string> {
  if (typeof workspacePath !== "string" || !workspacePath.trim()) {
    throw new Error("Select a workspace directory.");
  }
  const normalized = path.resolve(workspacePath.trim());
  assertSafeShellValue(normalized, "Workspace path");
  let stat;
  try {
    stat = await fs.stat(normalized);
  } catch {
    throw new Error(`Workspace directory does not exist: ${normalized}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Workspace path is not a directory: ${normalized}`);
  }
  return normalized;
}

export async function launchMacExternalTerminal(
  input: {
    terminalId: ExternalTerminalId;
    workspacePath: string;
    scriptContent: string;
    scriptDirectory: string;
  },
  deps: ExternalTerminalDeps = {},
): Promise<void> {
  const terminal = detectMacTerminalsInternal(deps).find((item) => item.id === input.terminalId);
  if (!terminal) {
    throw new Error(`Terminal app "${input.terminalId}" is not installed on this Mac.`);
  }
  const { workspacePath, scriptContent } = input;
  const tmpRoot = path.join(deps.tmpDir ?? os.tmpdir(), input.scriptDirectory);
  await fs.mkdir(tmpRoot, { recursive: true, mode: 0o700 });
  await fs.chmod(tmpRoot, 0o700);
  const scriptPath = path.join(tmpRoot, `launch-${randomUUID()}.command`);
  await fs.writeFile(scriptPath, scriptContent, { flag: "wx", mode: 0o700 });

  const execOpen = deps.execOpen ?? defaultExecOpen;
  const spawnDetached = deps.spawnDetached ?? defaultSpawnDetached;

  try {
    switch (terminal.launchKind) {
      case "open-command":
        await execOpen(["-a", terminal.targetPath, scriptPath]);
        break;
      case "ghostty-open":
        await execOpen(["-na", terminal.targetPath, "--args", "-e", scriptPath]);
        break;
      case "wezterm-cli":
        await spawnDetached(terminal.targetPath, ["start", "--cwd", workspacePath, "--", scriptPath]);
        break;
      case "kitty-cli":
        await spawnDetached(terminal.targetPath, ["--directory", workspacePath, scriptPath]);
        break;
      case "alacritty-cli":
        await spawnDetached(terminal.targetPath, ["--working-directory", workspacePath, "-e", scriptPath]);
        break;
    }
  } catch (error) {
    await fs.rm(scriptPath, { force: true }).catch(() => {});
    throw error;
  }

  const cleanupDelayMs = deps.cleanupDelayMs ?? SCRIPT_CLEANUP_DELAY_MS;
  if (cleanupDelayMs > 0) {
    const timer = setTimeout(() => {
      void fs.rm(scriptPath, { force: true }).catch(() => {});
    }, cleanupDelayMs);
    timer.unref();
  }
}
