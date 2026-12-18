import { spawnManagedProcess } from "@eco/runtime";
import { toSpawnEnv } from "./resolve-command-executable";

const outputLimit = 32_768;

// Only pass shell essentials. Provider credentials and unrelated vault entries
// from the desktop process must not become part of the command environment.
function commandEnv(injected?: Record<string, string>) {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(HOME|USER|LOGNAME|SHELL|PATH|LANG|LC_\w+|TZ|TERM|TMPDIR|TMP|TEMP|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|COMSPEC|PATHEXT|PROGRAMFILES|WINDIR|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR)$/i.test(key)) {
      env[key] = value;
    }
  }
  return { ...toSpawnEnv(env), ...injected };
}

function capture(stream: NodeJS.ReadableStream, sensitive: boolean) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  stream.on("data", (chunk: Buffer) => {
    if (bytes < outputLimit) chunks.push(chunk.subarray(0, outputLimit - bytes));
    bytes += chunk.length;
  });
  return () => {
    if (bytes <= outputLimit) return Buffer.concat(chunks).toString();
    // A partial vault value at the cut would evade exact-match redaction.
    if (sensitive) return "[输出超过 32768 字节，已省略含密码箱数据的命令输出]";
    return Buffer.concat(chunks).toString() + "\n[输出已截断]";
  };
}

export async function runProjectBash(
  cwd: string,
  command: string,
  signal: AbortSignal,
  env?: Record<string, string>,
  timeoutMs = 120_000,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  signal.throwIfAborted();
  const managed = spawnManagedProcess({
    command: "bash",
    args: ["-c", command],
    cwd,
    env: commandEnv(env),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const { child } = managed;
  const stdout = capture(child.stdout!, !!env);
  const stderr = capture(child.stderr!, !!env);
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
    const stop = (error: unknown) => {
      finish();
      managed.dispose();
      child.stdout?.destroy();
      child.stderr?.destroy();
      reject(error);
    };
    const abort = () => stop(signal.reason);
    const timer = setTimeout(() => stop(new Error(`Bash 命令执行超时（${timeoutMs} ms）。`)), timeoutMs);
    signal.addEventListener("abort", abort, { once: true });
    child.once("error", stop);
    child.stdout?.once("error", stop);
    child.stderr?.once("error", stop);
    child.once("close", (code, killedBy) => {
      finish();
      if (code === null) reject(new Error(`Bash 命令被信号 ${killedBy} 终止。`));
      else resolve({ exitCode: code, stdout: stdout(), stderr: stderr() });
    });
  });
}
