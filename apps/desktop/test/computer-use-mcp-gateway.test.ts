import { expect, test } from "bun:test";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  assessLinuxComputerUseSession,
  buildCuaDriverMcpLaunch,
  buildOpenComputerUseDoctorOpenArgs,
  ComputerUseMcpGateway,
  describeMacOsComputerUsePermissionGap,
  launchOpenComputerUseOnboarding,
  openComputerUseUsesMacOsPrivacyGate,
  probeOpenComputerUsePermissionStatus,
  resolveEcoScreenRecordingAppLabel,
} from "../src/main/computer-use-mcp-gateway";
import { resolveCuaDriverBinary } from "../src/main/cua-driver-resolve";

/** 跨平台的路径 fixture：POSIX 上保持原样，Windows 上是 `<当前盘>` 下的同一路径。 */
const APP_PATH = path.resolve(path.parse(process.cwd()).root, "tmp", "Open Computer Use.app");

test("the Mori computer-use MCP stdio script is resolved for debugging", () => {
  const packagingStdio = ComputerUseMcpGateway.packagingStdioScriptPath();
  expect(path.basename(packagingStdio)).toBe("mori-computer-use-mcp-stdio.mjs");
  expect(fs.existsSync(packagingStdio)).toBe(true);
  const src = fs.readFileSync(packagingStdio, "utf8");
  expect(src).toContain("/v1/tool-started");
  expect(src).toContain("ECO_OPEN_COMPUTER_USE_BINARY");
});

test("openComputerUseUsesMacOsPrivacyGate is darwin-only", () => {
  expect(openComputerUseUsesMacOsPrivacyGate("darwin")).toBe(true);
  expect(openComputerUseUsesMacOsPrivacyGate("win32")).toBe(false);
  expect(openComputerUseUsesMacOsPrivacyGate("linux")).toBe(false);
});

test("buildOpenComputerUseDoctorOpenArgs uses path form not -a", () => {
  const args = buildOpenComputerUseDoctorOpenArgs(
    APP_PATH,
  );
  expect(args).toEqual(["-n", APP_PATH, "--args", "doctor"]);
  expect(args).not.toContain("-a");
});

test("resolveEcoScreenRecordingAppLabel packaged uses Mori", () => {
  expect(resolveEcoScreenRecordingAppLabel(true)).toBe("Mori");
});

test("describeMacOsComputerUsePermissionGap uses provided screen host label", () => {
  const text = describeMacOsComputerUsePermissionGap(["screenRecording"], "Terminal");
  expect(text).toContain("Terminal");
  expect(text).not.toContain("Electron");
  expect(text).not.toContain("辅助功能");

  const cuaBoth = describeMacOsComputerUsePermissionGap(["accessibility", "screenRecording"], "Mori", "cua");
  expect(cuaBoth).toContain("CuaDriver");
  expect(cuaBoth).toContain("辅助功能");
  expect(cuaBoth).toContain("录屏");
  expect(cuaBoth).not.toContain("Open Computer Use");

  const cuaHost = describeMacOsComputerUsePermissionGap(["accessibility"], "Mori", "cua", false);
  expect(cuaHost).toContain("Mori");
});

test("resolveCuaDriverBinary fails explicitly when MORI_CUA_DRIVER_PATH is missing or not yet downloaded", () => {
  const missingEnv = resolveCuaDriverBinary({
    env: { MORI_CUA_DRIVER_PATH: "/nonexistent/cua-driver" },
  });
  expect(missingEnv.available).toBe(false);
  expect(missingEnv.reason).toContain("MORI_CUA_DRIVER_PATH");

  const notDownloaded = resolveCuaDriverBinary({
    env: { PATH: "" },
    installRoot: "/nonexistent/mori-cua-install-root",
  });
  expect(notDownloaded.available).toBe(false);
  expect(notDownloaded.reason).toContain("GitHub Releases");
});

test("buildCuaDriverMcpLaunch disables telemetry and supports daemon socket or embedded direct flags", () => {
  const daemonLaunch = buildCuaDriverMcpLaunch("/tmp/CuaDriver.app/Contents/MacOS/cua-driver", "darwin", "/tmp/mori-cua.sock");
  expect(daemonLaunch.args).toEqual(["mcp", "--socket", "/tmp/mori-cua.sock"]);
  expect(daemonLaunch.env).toEqual({ DO_NOT_TRACK: "1", CUA_TELEMETRY_ENABLED: "0" });

  const macLaunch = buildCuaDriverMcpLaunch("/tmp/cua-driver", "darwin");
  expect(macLaunch.args).toEqual(["mcp", "--direct", "--embedded", "--host-bundle-id", "com.eco.coding"]);
  expect(macLaunch.env).toEqual({ DO_NOT_TRACK: "1", CUA_TELEMETRY_ENABLED: "0" });

  const winLaunch = buildCuaDriverMcpLaunch("C:\\cua-driver.exe", "win32");
  expect(winLaunch.args).toEqual(["mcp", "--direct", "--embedded"]);
  expect(winLaunch.env.DO_NOT_TRACK).toBe("1");
});

test("assessLinuxComputerUseSession requires display or XDG_RUNTIME_DIR", () => {
  expect(assessLinuxComputerUseSession({}).ok).toBe(false);
  expect(assessLinuxComputerUseSession({}).missing).toContain("desktopSession");
  expect(assessLinuxComputerUseSession({ DISPLAY: ":0" }).ok).toBe(true);
  expect(assessLinuxComputerUseSession({ WAYLAND_DISPLAY: "wayland-0" }).ok).toBe(true);
  expect(assessLinuxComputerUseSession({ XDG_RUNTIME_DIR: "/run/user/1000" }).ok).toBe(true);
});

test("launchOpenComputerUseOnboarding refuses non-macOS hosts", () => {
  if (process.platform === "darwin") {
    return;
  }
  const result = launchOpenComputerUseOnboarding("/nonexistent/open-computer-use");
  expect(result.launched).toBe(false);
  expect(result.reason).toMatch(/macOS|授权窗口/);
});

test("probeOpenComputerUsePermissionStatus uses doctor notes on Windows", async () => {
  if (process.platform !== "win32") {
    return;
  }
  const binaryPath = path.join(
    process.cwd(),
    "node_modules/@qwen-code/open-computer-use/dist/windows/amd64/open-computer-use.exe",
  );
  if (!fs.existsSync(binaryPath)) {
    return;
  }
  const probe = await probeOpenComputerUsePermissionStatus(binaryPath);
  expect(probe.ok).toBe(true);
  expect(probe.missing).toEqual([]);
  expect(probe.output ?? "").toMatch(/UI Automation|Windows runtime/i);
});

test("resolveInjection uses shared HTTP MCP (no per-session Electron stdio)", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "eco-computer-use-"));
  const image = { type: "image", mimeType: "image/png", data: "aW1hZ2U=" };
  const gateway = new ComputerUseMcpGateway(
    () => ({
      agentIntegrationEnabled: true,
      engine: "cua",
      actionApprovalMode: "always_allow",
    }),
    directory,
    {
      pid: undefined,
      ensure: async () => {},
      listTools: async () => ({ tools: [] }),
      callTool: async () => ({ content: [image] }),
      close: async () => {},
    },
    threadId => threadId === "thr_presence" ? "inline" : "codex",
  );

  try {
    const first = await gateway.resolveInjection({
      threadId: "thr_presence",
      sessionEnabled: true,
    });
    const second = await gateway.resolveInjection({
      threadId: "thr_other",
      sessionEnabled: true,
    });
    if (!first.enabled || !first.sdkEntry || !second.enabled || !second.sdkEntry) {
      expect(first.enabled).toBe(false);
      return;
    }

    expect(first.sdkEntry.type).toBe("http");
    expect(String(first.sdkEntry.url)).toMatch(/\/mcp$/);
    expect(first.sdkEntry.url).toBe(second.sdkEntry.url);
    expect(first.codexServer?.transport).toBe("http");
    expect(first.sdkEntry).not.toHaveProperty("command");
    expect(first.sdkEntry.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();

    const screenshot = async (entry: Record<string, unknown>) => {
      const response = await fetch(String(entry.url), {
        method: "POST",
        headers: {
          ...(entry.headers as Record<string, string>),
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "screenshot",
          method: "tools/call",
          params: { name: "get_window_state", arguments: {} },
        }),
      });
      const payload = await response.json() as { result: { content: unknown[] } };
      return payload.result.content;
    };
    expect(first.promptAppend).not.toContain("mori_image_view");
    expect(first.promptAppend).toContain("get_window_state");
    expect(await screenshot(first.sdkEntry)).toEqual([image]);
    expect(second.promptAppend).toContain("native view_image");
    expect(second.promptAppend).not.toContain("mori_image_view");
    expect(await screenshot(second.sdkEntry)).toEqual([
      { type: "text", text: expect.stringContaining("截图已保存") },
    ]);

    const headers = first.sdkEntry.headers as Record<string, string>;
    const response = await fetch(`${String(first.sdkEntry.url).replace(/\/mcp$/, "")}/v1/tool-started`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Eco-Computer-Use-Control-Secret": headers["X-Eco-Computer-Use-Control-Secret"]!,
      },
      body: JSON.stringify({
        name: "click",
        arguments: { x: 10, y: 20 },
        threadId: "thr_presence",
      }),
    });
    expect(response.ok).toBe(true);
  } finally {
    await gateway.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("real cua-driver upstream filters out browser/admin tools over HTTP MCP and switches cleanly to open_computer_use", async () => {
  const cuaResolved = resolveCuaDriverBinary();
  if (!cuaResolved.available) {
    return;
  }
  const directory = await mkdtemp(path.join(tmpdir(), "eco-computer-use-cua-live-"));
  let engine: "cua" | "open_computer_use" = "cua";
  const gateway = new ComputerUseMcpGateway(
    () => ({
      agentIntegrationEnabled: true,
      engine,
      actionApprovalMode: "always_ask",
    }),
    directory,
  );
  try {
    const injection = await gateway.resolveInjection({
      threadId: "thr_cua_live",
      sessionEnabled: true,
    });
    expect(injection.enabled).toBe(true);
    expect(injection.sdkEntry).toBeDefined();

    const entry = injection.sdkEntry as { url: string; headers: Record<string, string> };
    const rpc = async (id: string, method: string, params: Record<string, unknown> = {}) => {
      const res = await fetch(entry.url, {
        method: "POST",
        headers: {
          ...entry.headers,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      return res.json() as Promise<Record<string, unknown>>;
    };

    const listed = (await rpc("list", "tools/list")) as {
      result: { tools: Array<{ name: string }> };
    };
    const names = listed.result.tools.map((tool) => tool.name);
    expect(names).toContain("list_windows");
    expect(names).toContain("get_window_state");
    expect(names).toContain("click");
    expect(names).toContain("run_steps");
    expect(names).not.toContain("browser_navigate");
    expect(names).not.toContain("install_extension");
    expect(names).not.toContain("set_config");
    expect(names).not.toContain("replay_trajectory");

    const blocked = (await rpc("blocked", "tools/call", {
      name: "browser_navigate",
      arguments: {},
    })) as { error?: { message?: string }; result?: { isError?: boolean; content?: Array<{ text?: string }> } };
    const blockedText =
      blocked.error?.message ?? blocked.result?.content?.[0]?.text ?? "";
    expect(blockedText).toContain("未知电脑操作工具");

    engine = "open_computer_use";
    await gateway.resetUpstream();
    expect(gateway.resolveBinary().engine).toBe("open_computer_use");
  } finally {
    await gateway.close();
    await rm(directory, { recursive: true, force: true });
  }
});
