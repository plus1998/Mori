import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_CHECK_TIMEOUT_MS,
  PACKAGE_RUNNER_CHECK_TIMEOUT_MS,
  checkMcpServerConnection,
  isPackageRunnerMcpCommand,
  resolveCheckTimeoutMs,
} from "../src/main/mcp-checker";
import type { McpServerConfigInput } from "../src/shared/ipc";

test("checks stdio MCP server by initializing and listing tools", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "eco-mcp-check-"));
  try {
    const serverPath = path.join(tempDir, "server.js");
    await writeFile(
      serverPath,
      `
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (;;) {
    const newline = buffer.indexOf("\\n");
    if (newline < 0) break;
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.method === "initialize") {
      write({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "fake-mcp", version: "1.0.0" }
        }
      });
    } else if (message.method === "tools/list") {
      write({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          tools: [
            { name: "echo", description: "Echo input", inputSchema: { type: "object" } }
          ]
        }
      });
    }
  }
});
function write(message) {
  process.stdout.write(JSON.stringify(message) + "\\n");
}
`,
    );

    const result = await checkMcpServerConnection(serverInput(serverPath), { timeoutMs: 2_000 });

    expect(result.ok).toBe(true);
    expect(result.protocolVersion).toBe("2025-06-18");
    expect(result.capabilities).toEqual(["tools"]);
    expect(result.toolsCount).toBe(1);
    expect(result.toolNames).toEqual(["echo"]);
    expect(result.serverInfo?.name).toBe("fake-mcp");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("fails stdio MCP check when stdout is not JSON-RPC", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "eco-mcp-check-"));
  try {
    const serverPath = path.join(tempDir, "bad-server.js");
    await writeFile(
      serverPath,
      `
process.stdout.write("ordinary log on stdout\\n");
setTimeout(() => {}, 10_000);
`,
    );

    const result = await checkMcpServerConnection(serverInput(serverPath), { timeoutMs: 2_000 });

    expect(result.ok).toBe(false);
    expect(result.message).toContain("stdout");
    expect(result.message).toContain("JSON-RPC");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

function serverInput(serverPath: string): McpServerConfigInput {
  return {
    name: "fake",
    transport: "stdio",
    enabled: true,
    command: process.execPath,
    argsJson: JSON.stringify([serverPath]),
    envJson: "{}",
    headersJson: "{}",
    allowedTools: "",
  };
}

test("honors input.timeoutSec when checking stdio MCP server", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "eco-mcp-check-timeout-"));
  try {
    const serverPath = path.join(tempDir, "hanging-server.js");
    await writeFile(serverPath, "setTimeout(() => {}, 10_000);\n");

    const result = await checkMcpServerConnection({ ...serverInput(serverPath), timeoutSec: 1 });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("1000ms");
    expect(result.durationMs).toBeGreaterThanOrEqual(900);
    expect(result.durationMs).toBeLessThan(5_000);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("recognizes package-runner MCP commands and widens default check timeout to 60s", () => {
  expect(isPackageRunnerMcpCommand("npx", ["-y", "@modelcontextprotocol/server-github"])).toBe(true);
  expect(isPackageRunnerMcpCommand("/opt/homebrew/bin/uvx", ["alibaba-cloud-ops-mcp-server"])).toBe(true);
  expect(isPackageRunnerMcpCommand("C:\\Program Files\\nodejs\\npx.cmd", ["-y", "foo"])).toBe(true);
  expect(isPackageRunnerMcpCommand("npm", ["exec", "--", "foo"])).toBe(true);
  expect(isPackageRunnerMcpCommand("pnpm", ["dlx", "foo"])).toBe(true);
  expect(isPackageRunnerMcpCommand("uv", ["tool", "run", "foo"])).toBe(true);
  expect(isPackageRunnerMcpCommand("node", ["server.js"])).toBe(false);

  expect(
    resolveCheckTimeoutMs({
      name: "oss",
      transport: "stdio",
      enabled: true,
      command: "npx",
      argsJson: '["-y","oss-mcp"]',
    }),
  ).toBe(PACKAGE_RUNNER_CHECK_TIMEOUT_MS);
  expect(
    resolveCheckTimeoutMs({
      name: "oss",
      transport: "stdio",
      enabled: true,
      command: "npx",
      argsJson: '["-y","oss-mcp"]',
      timeoutSec: 180,
    }),
  ).toBe(180_000);
  expect(
    resolveCheckTimeoutMs({
      name: "local",
      transport: "stdio",
      enabled: true,
      command: "node",
      argsJson: '["server.js"]',
    }),
  ).toBe(DEFAULT_CHECK_TIMEOUT_MS);
});

test("emits stderr progress and supports cancelling an in-flight stdio check", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "eco-mcp-check-cancel-"));
  try {
    const serverPath = path.join(tempDir, "slow-install.js");
    await writeFile(
      serverPath,
      `
process.stderr.write("Downloading package metadata...\\n");
setTimeout(() => {}, 10_000);
`,
    );

    const controller = new AbortController();
    const events: Array<{ phase: string; detail?: string | undefined }> = [];
    const result = await checkMcpServerConnection(serverInput(serverPath), {
      timeoutMs: 5_000,
      signal: controller.signal,
      onProgress: (event) => {
        events.push({ phase: event.phase, detail: event.detail });
        if (event.detail?.includes("Downloading package metadata")) {
          controller.abort();
        }
      },
    });

    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
    expect(events.some((event) => event.detail?.includes("Downloading package metadata"))).toBe(true);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
