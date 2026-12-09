import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CUA_DRIVER_VERSION,
  cuaDriverReleaseArtifactForTarget,
  downloadAndInstallCuaDriver,
  getCuaDriverInstallStatus,
} from "../src/main/cua-driver-install";
import {
  ComputerUseMcpGateway,
  ensureMacOsCuaDriverDaemon,
  stopMacOsCuaDriverDaemon,
} from "../src/main/computer-use-mcp-gateway";
import type { CuaDriverDownloadProgress } from "../src/shared/computer-use";

function makeFakeFetch(filePath: string): typeof fetch {
  return (async () => {
    const data = fs.readFileSync(filePath);
    const chunkSize = Math.max(1, Math.floor(data.byteLength / 4));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let offset = 0; offset < data.byteLength; offset += chunkSize) {
          controller.enqueue(data.subarray(offset, offset + chunkSize));
        }
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-length": String(data.byteLength) },
    });
  }) as unknown as typeof fetch;
}

test("cuaDriverReleaseArtifactForTarget maps supported platforms and rejects unsupported ones", () => {
  const mac = cuaDriverReleaseArtifactForTarget("darwin", "arm64");
  expect(mac?.url).toContain(`cua-driver-rs-v${CUA_DRIVER_VERSION}`);
  expect(mac?.appBundleName).toBe("CuaDriver.app");
  expect(mac?.format).toBe("tar.gz");
  expect(cuaDriverReleaseArtifactForTarget("win32", "x64")?.binaryName).toBe("cua-driver.exe");
  expect(cuaDriverReleaseArtifactForTarget("linux", "x64")?.binaryName).toBe("cua-driver");
  expect(cuaDriverReleaseArtifactForTarget("freebsd" as NodeJS.Platform, "x64")).toBeUndefined();
});

test("downloadAndInstallCuaDriver rejects SHA-256 mismatch without installing", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mori-cua-sha-fail-"));
  const fakeArchive = path.join(dir, "tampered.tar.gz");
  await writeFile(fakeArchive, "tampered-archive-bytes");
  const installRoot = path.join(dir, "install");
  try {
    await expect(
      downloadAndInstallCuaDriver({
        installRoot,
        fetchImpl: makeFakeFetch(fakeArchive),
        archiveUrlOverride: "https://example.test/tampered.tar.gz",
      }),
    ).rejects.toThrow("SHA-256");
    expect(
      getCuaDriverInstallStatus({ installRoot, env: { PATH: "" } }).installed,
    ).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("downloadAndInstallCuaDriver installs, verifies SHA-256, and reports progress from tar.gz archive", async () => {
  if (process.platform === "win32") {
    return;
  }
  const dir = await mkdtemp(path.join(tmpdir(), "mori-cua-install-"));
  const srcDir = path.join(dir, "src");
  const archivePath = path.join(dir, "fixture.tar.gz");
  const installRoot = path.join(dir, "install");
  if (process.platform === "darwin") {
    const appExecDir = path.join(srcDir, "CuaDriver.app", "Contents", "MacOS");
    fs.mkdirSync(appExecDir, { recursive: true });
    await writeFile(path.join(appExecDir, "cua-driver"), "#!/bin/sh\necho cua-fixture\n", { mode: 0o755 });
    execFileSync("tar", ["-czf", archivePath, "-C", srcDir, "CuaDriver.app"]);
  } else {
    fs.mkdirSync(srcDir, { recursive: true });
    await writeFile(path.join(srcDir, "cua-driver"), "#!/bin/sh\necho cua-fixture\n", { mode: 0o755 });
    execFileSync("tar", ["-czf", archivePath, "-C", srcDir, "cua-driver"]);
  }
  const sha = createHash("sha256").update(fs.readFileSync(archivePath)).digest("hex");
  const phases: CuaDriverDownloadProgress["phase"][] = [];

  try {
    const status = await downloadAndInstallCuaDriver({
      installRoot,
      fetchImpl: makeFakeFetch(archivePath),
      archiveUrlOverride: "https://example.test/fixture.tar.gz",
      expectedSha256Override: sha,
      onProgress: (progress) => phases.push(progress.phase),
    });
    expect(status.installed).toBe(true);
    expect(status.source).toBe("installed");
    expect(status.installedVersion).toBe(CUA_DRIVER_VERSION);
    expect(status.binaryPath).toBe(
      process.platform === "darwin"
        ? path.join(installRoot, "CuaDriver.app", "Contents", "MacOS", "cua-driver")
        : path.join(installRoot, "cua-driver"),
    );
    expect(phases).toContain("downloading");
    expect(phases).toContain("verifying");
    expect(phases).toContain("extracting");
    expect(phases.at(-1)).toBe("ready");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("real notarized macOS CuaDriver.app installs untouched, launches via LaunchServices, and filters tools via gateway", async () => {
  const realArchive = "/tmp/cua-inspect/cua-driver-darwin-arm64.tar.gz";
  if (process.platform !== "darwin" || process.arch !== "arm64" || !fs.existsSync(realArchive)) {
    return;
  }
  const dir = await mkdtemp(path.join(tmpdir(), "mori-cua-app-"));
  const installRoot = path.join(dir, "cua-driver");
  const screenshotDir = path.join(dir, "screenshots");
  const prevEnv = process.env.MORI_CUA_DRIVER_PATH;
  const testDaemonPaths = {
    socketPath: path.join(dir, "cua.sock"),
    pidFile: path.join(dir, "cua.pid"),
  };
  let installedBin: string | undefined;
  try {
    const installed = await downloadAndInstallCuaDriver({
      installRoot,
      fetchImpl: makeFakeFetch(realArchive),
    });
    expect(installed.installed).toBe(true);
    installedBin = installed.binaryPath!;
    const appPath = path.join(installRoot, "CuaDriver.app");
    expect(installedBin).toBe(path.join(appPath, "Contents", "MacOS", "cua-driver"));

    // Confirm vendor signature survived extraction untouched.
    const verify = execFileSync("codesign", ["--verify", "--deep", "--strict", appPath], {
      encoding: "utf8",
    });
    expect(verify).toBeDefined();

    // Launch via LaunchServices and verify it binds to its own socket.
    const daemon = await ensureMacOsCuaDriverDaemon(appPath, installedBin, {
      paths: testDaemonPaths,
      forceRestart: true,
    });
    expect(fs.existsSync(daemon.socketPath)).toBe(true);
    await stopMacOsCuaDriverDaemon(installedBin, testDaemonPaths);

    process.env.MORI_CUA_DRIVER_PATH = installedBin;
    const gateway = new ComputerUseMcpGateway(
      () => ({
        agentIntegrationEnabled: true,
        engine: "cua",
        actionApprovalMode: "always_ask",
      }),
      screenshotDir,
    );
    try {
      const listed = await gateway.listTools();
      const names = listed.tools.map((tool) => tool.name);
      expect(names).toContain("list_windows");
      expect(names).toContain("get_window_state");
      expect(names).toContain("click");
      expect(names).not.toContain("browser_navigate");
      expect(names).not.toContain("install_extension");
    } finally {
      await gateway.close();
    }
  } finally {
    if (installedBin) {
      await stopMacOsCuaDriverDaemon(installedBin, testDaemonPaths);
    }
    if (prevEnv === undefined) {
      delete process.env.MORI_CUA_DRIVER_PATH;
    } else {
      process.env.MORI_CUA_DRIVER_PATH = prevEnv;
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
