import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  checkMcpServerConnection,
  classifyPackageRunnerPhase,
  DEFAULT_CHECK_TIMEOUT_MS,
  detectPackageRunnerKind,
  isPackageRunnerMcpCommand,
  PACKAGE_RUNNER_CHECK_TIMEOUT_MS,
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

test("detects package runner kinds and classifies install vs handshake stderr lines", () => {
  expect(detectPackageRunnerKind("npx", ["-y", "foo"])).toBe("npm");
  expect(detectPackageRunnerKind("npm", ["exec", "--", "foo"])).toBe("npm");
  expect(detectPackageRunnerKind("/opt/homebrew/bin/uvx", ["foo"])).toBe("uv");
  expect(detectPackageRunnerKind("uv", ["tool", "run", "foo"])).toBe("uv");
  expect(detectPackageRunnerKind("bunx", ["foo"])).toBe("bun");
  expect(detectPackageRunnerKind("pnpx", ["foo"])).toBe("pnpm");
  expect(detectPackageRunnerKind("pnpm", ["dlx", "foo"])).toBe("pnpm");
  expect(detectPackageRunnerKind("yarn", ["dlx", "foo"])).toBe("yarn");
  expect(detectPackageRunnerKind("node", ["server.js"])).toBeUndefined();

  expect(
    classifyPackageRunnerPhase("npm", "npm notice Run npm install -g npm@latest to update", "handshaking"),
  ).toBe("handshaking");
  expect(
    classifyPackageRunnerPhase(
      "npm",
      "npm warn exec The following package was not found and will be installed: mcp-server-mysql@1.0.0",
      "handshaking",
    ),
  ).toBe("installing");
  expect(classifyPackageRunnerPhase("npm", "npm warn deprecated pkg@1.0.0: old", "installing")).toBe(
    "installing",
  );
  expect(classifyPackageRunnerPhase("npm", "added 12 packages in 2s", "installing")).toBe("handshaking");

  expect(classifyPackageRunnerPhase("uv", "Connecting to MySQL...", "handshaking")).toBe("handshaking");
  expect(classifyPackageRunnerPhase("uv", "Downloading pydantic-core (1.8MiB)", "handshaking")).toBe(
    "installing",
  );
  expect(classifyPackageRunnerPhase("uv", "Prepared 3 packages in 120ms", "installing")).toBe("installing");
  expect(classifyPackageRunnerPhase("uv", "Installed 3 packages in 20ms", "installing")).toBe("handshaking");

  expect(classifyPackageRunnerPhase("bun", "Resolving dependencies", "handshaking")).toBe("installing");
  expect(classifyPackageRunnerPhase("bun", "Saved lockfile", "installing")).toBe("handshaking");
  expect(
    classifyPackageRunnerPhase("pnpm", "Progress: resolved 10, reused 5, downloaded 5", "handshaking"),
  ).toBe("installing");
  expect(classifyPackageRunnerPhase("pnpm", "Done in 1.2s", "installing")).toBe("handshaking");
  expect(classifyPackageRunnerPhase("yarn", "➤ YN0000: ┌ Resolution step", "handshaking")).toBe("installing");
  expect(classifyPackageRunnerPhase("yarn", "➤ YN0000: └ Completed in 0s 500ms", "installing")).toBe(
    "handshaking",
  );
  expect(classifyPackageRunnerPhase("uv", "Downloading pydantic-core (1.8MiB)", "listing_tools")).toBe(
    "listing_tools",
  );
});

test("cached package-runner MCP check stays in handshaking instead of falsely showing installing", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "eco-mcp-check-cached-"));
  try {
    const fakeNpxPath = path.join(tempDir, "npx");
    await writeFile(
      fakeNpxPath,
      `#!${process.execPath}
process.stderr.write("MySQL MCP server running on stdio\\n");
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
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mysql" } }
      }) + "\\n");
    } else if (message.method === "tools/list") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { tools: [] } }) + "\\n");
    }
  }
});
`,
    );
    await chmod(fakeNpxPath, 0o755);

    const phases: string[] = [];
    const result = await checkMcpServerConnection(
      {
        name: "mysql",
        transport: "stdio",
        enabled: true,
        command: fakeNpxPath,
        argsJson: JSON.stringify(["-y", "mcp-server-mysql"]),
      },
      {
        timeoutMs: 2_000,
        onProgress: (event) => phases.push(event.phase),
      },
    );

    expect(result.ok).toBe(true);
    expect(phases[0]).toBe("handshaking");
    expect(phases).not.toContain("installing");
    expect(phases).toContain("listing_tools");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("uncached package-runner MCP check transitions to installing when runner emits install stderr", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "eco-mcp-check-install-"));
  try {
    const fakeUvxPath = path.join(tempDir, "uvx");
    await writeFile(
      fakeUvxPath,
      `#!${process.execPath}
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
      process.stderr.write("Downloading mcp-server-mysql (1.2MiB)\\n");
      setTimeout(() => {
        process.stderr.write("Installed 2 packages in 50ms\\n");
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mysql" } }
        }) + "\\n");
      }, 20);
    } else if (message.method === "tools/list") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { tools: [] } }) + "\\n");
    }
  }
});
`,
    );
    await chmod(fakeUvxPath, 0o755);

    const phases: string[] = [];
    const result = await checkMcpServerConnection(
      {
        name: "mysql",
        transport: "stdio",
        enabled: true,
        command: fakeUvxPath,
        argsJson: JSON.stringify(["mcp-server-mysql"]),
      },
      {
        timeoutMs: 2_000,
        onProgress: (event) => phases.push(event.phase),
      },
    );

    expect(result.ok).toBe(true);
    expect(phases).toEqual(["handshaking", "installing", "handshaking", "listing_tools"]);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
