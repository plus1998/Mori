import { expect, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

const binary = process.env.ECO_AGY_NATIVE_BIN;
const expectedVersion = process.env.ECO_AGY_NATIVE_VERSION ?? "1.5.31";

test.skipIf(!binary || process.platform !== "darwin")(
  `Agy ${expectedVersion} ACP handshakes offline; role execution requires authentication`,
  async () => {
    const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "eco-agy-offline-")));
    const home = path.join(dir, "home");
    const roles = path.join(dir, ".agents", "agents");
    mkdirSync(home);
    mkdirSync(roles, { recursive: true });
    writeFileSync(path.join(roles, "fixture_reader.md"), [
      "---", "name: fixture_reader", "description: Synthetic fixture role", "---", "Read a local fixture.", "",
    ].join("\n"));
    const profile = path.join(dir, "loopback.sb");
    const actualHome = os.userInfo().homedir;
    writeFileSync(profile, [
      "(version 1)",
      "(allow default)",
      "(deny network-outbound)",
      '(allow network-outbound (remote ip "localhost:*"))',
      `(deny file-read* file-write* ${[".config", ".gemini", ".agents", "Library/Keychains", "Library/Application Support"].map(
        directory => `(subpath ${JSON.stringify(path.join(actualHome, directory))})`,
      ).join(" ")})`,
    ].join("\n"));
    const args = ["-f", profile, binary!];
    const env = { HOME: home, TMPDIR: dir, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home,
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin", NO_PROXY: "localhost,127.0.0.1" };
    try {
      const opts = { cwd: dir, env, encoding: "utf8" as const, timeout: 5000 };
      expect(execFileSync("/usr/bin/sandbox-exec", [...args, "--version"], opts).trim()).toBe(expectedVersion);
      // This CLI command lists available top-level agents; no fixture output is not proof
      // that a project SubAgent would be undiscoverable in an authenticated session.
      expect(execFileSync("/usr/bin/sandbox-exec", [...args, "agents"], opts).trim()).toBe("");

      const process = spawn("/usr/bin/sandbox-exec", [...args, "acp"], { cwd: dir, env,
        stdio: ["pipe", "pipe", "ignore"] });
      const lines = createInterface({ input: process.stdout });
      const replies = lines[Symbol.asyncIterator]();
      async function rpc(id: number, method: string, params: Record<string, unknown>) {
        process.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          while (true) {
            const response = await Promise.race([replies.next(), new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error(`Timed out awaiting Agy ${method}`)), 5000);
            })]);
            if (response.done) throw new Error(`Agy closed before ${method}`);
            const message = JSON.parse(response.value);
            if (message.id === id) return message;
            clearTimeout(timer);
          }
        } finally {
          clearTimeout(timer);
        }
      }
      try {
        const initialization = await rpc(1, "initialize", { protocolVersion: 1,
          clientInfo: { name: "Mori fixture", version: "1.0.0" }, clientCapabilities: { subagents: {} } });
        expect(initialization.result).toMatchObject({
          agentInfo: { name: "Antigravity ACP Server", version: expectedVersion }, protocolVersion: 1,
        });
        expect(initialization.result.agentCapabilities).not.toHaveProperty("subagents");
        expect(await rpc(2, "session/new", { cwd: dir, mcpServers: [] })).toMatchObject({
          error: { code: -32000, message: "Authentication required" },
        });
      } finally {
        lines.close();
        process.stdin.end();
        process.kill();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000,
);
