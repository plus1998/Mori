import { spawn, type SpawnOptions } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { UnsupportedIsolationError } from "./mori-assistant-session";

// Never inherit the desktop's environment. Grok's normal launcher merges process.env.
export function spawnColleagueAcp(home: string, grok: boolean, command: string, args: readonly string[], options: SpawnOptions) {
  if (process.platform !== "darwin" || !path.isAbsolute(command))
    throw new UnsupportedIsolationError("同事会话需要 macOS 进程沙箱和本地 CLI。");
  let executable = realpathSync(command);
  // The legacy CLI installs a bash shim beside its bundled Node runtime. Never allow a shell.
  const bundle = path.dirname(executable);
  const legacy = grok && path.basename(executable).endsWith("-agent") &&
    path.basename(path.dirname(bundle)) === "versions" && existsSync(path.join(bundle, "index.js"));
  if (legacy) {
    executable = realpathSync(path.join(bundle, "node"));
    args = ["--disable-sigusr1", path.join(bundle, "index.js"), ...args];
  }
  const env: NodeJS.ProcessEnv = {
    PATH: "/usr/bin:/bin", HOME: home, TMPDIR: home, LANG: "en_US.UTF-8",
    NO_PROXY: "localhost,127.0.0.1,::1", no_proxy: "localhost,127.0.0.1,::1",
  };
  const keys = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"];
  if (grok) {
    // These are protocol environment variables used by buildGrokIsolatedAccountEnv.
    keys.push("CURSOR_API_KEY", "CURSOR_AUTH_TOKEN", "XAI_API_KEY");
    env.GROK_HOME = path.join(home, ".grok");
    env.GROK_AUTH_PATH = path.join(home, "no-auth");
    env.GROK_SHARED_DAEMON = "0";
    env.AGENT_CLI_CREDENTIAL_STORE = "memory";
  } else {
    env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = "1";
    env.AGY_CLI_DISABLE_AUTO_UPDATE = "true";
  }
  for (const key of keys) if (options.env?.[key]) env[key] = options.env[key];
  // Only the installed CLI can execute. Its descendants inherit the same profile.
  const profile = `(version 1)
(deny default)
(allow file-read-metadata process-fork sysctl-read mach-lookup)
(allow network-outbound (remote ip "*:*"))
${grok ? "" : '(allow network-bind network-inbound (local ip "localhost:*"))'}
${legacy ? '(allow file-map-executable file-read* (subpath (param "BUNDLE")))' : ""}
(allow process-exec (literal (param "CLI")))
(allow file-map-executable file-read* (literal (param "CLI")) (literal "/")
  (subpath "/System/Library") (subpath "/usr/lib") (subpath "/usr/share")
  (subpath "/private/etc/grok") (literal "/private/etc/hosts")
  (literal "/dev/null") (literal "/dev/urandom"))
(allow file-read* file-write* (subpath (param "PROFILE")) (literal "/dev/null"))`;
  return spawn("/usr/bin/sandbox-exec", ["-D", "BUNDLE=" + bundle, "-D", "CLI=" + executable, "-D", "PROFILE=" + home,
    "-p", profile, executable, ...args], { ...options, env });
}
