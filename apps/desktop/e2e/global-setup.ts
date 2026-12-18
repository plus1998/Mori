import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = process.env.ECO_E2E_ENV_FILE ?? path.join(desktopRoot, ".e2e-env.json");

function stopExistingEcoDesktopProcesses(): void {
  spawnSync("pkill", ["-f", "Electron.app.*apps/desktop"], { stdio: "ignore" });
}

function readPort(raw: string, label: string): number {
  const port = Number.parseInt(raw, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    throw new Error(`Invalid ${label} port: ${raw}`);
  }
  return port;
}

async function allocateLoopbackPort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const bound = server.address();
      server.close(error => {
        if (error || !bound || typeof bound === "string") reject(error ?? new Error("No IPv4 loopback port"));
        else resolve(bound.port);
      });
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function isRendererReady(url: string): Promise<boolean> {
  try {
    const response = await fetch(url);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForRenderer(url: string, timeoutMs = 15_000): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await isRendererReady(url)) {
      return;
    }
    await delay(250);
  }
  throw new Error(`Renderer did not start at ${url}`);
}

function runBuild(script: string): void {
  const result = spawnSync("bun", ["run", script], {
    cwd: desktopRoot,
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`bun run ${script} exited with ${result.status ?? 1}`);
  }
}

export default async function globalSetup(): Promise<void> {
  // An upgrade fixture uses its own named profile. It must not stop a
  // developer's existing work or another test profile to make room for it.
  const isolated = /^LegacyRetirement-[a-z0-9]+$/i.test(process.env.ECO_DEV_USER_DATA_SUFFIX ?? "");
  if (!isolated) stopExistingEcoDesktopProcesses();
  runBuild("build:main");
  runBuild("build:preload");

  const rendererPort = process.env.ECO_RENDERER_PORT !== undefined
    ? readPort(process.env.ECO_RENDERER_PORT, "renderer") : isolated ? await allocateLoopbackPort() : 5173;
  const rendererUrl = `http://127.0.0.1:${rendererPort}/`;
  let viteProcess: ReturnType<typeof spawn> | null = null;
  const rendererAlreadyRunning = await isRendererReady(rendererUrl);
  if (isolated && rendererAlreadyRunning) throw new Error("Isolated upgrade test renderer port is already in use");
  if (!rendererAlreadyRunning) {
    viteProcess = spawn(
      "./node_modules/.bin/vite",
      ["--host", "127.0.0.1", "--strictPort", "--port", String(rendererPort)],
      {
        cwd: desktopRoot,
        env: process.env,
        stdio: "pipe",
      },
    );
    try {
      await waitForRenderer(rendererUrl);
    } catch (error) {
      viteProcess.kill();
      throw error;
    }
  }

  try {
    const gatewayPort = isolated && process.env.ECO_GATEWAY_PORT === undefined
      ? await allocateLoopbackPort() : undefined;
    writeFileSync(
      envFile,
      JSON.stringify({
        rendererUrl,
        rendererPort,
        ...(gatewayPort !== undefined && { gatewayPort }),
        vitePid: viteProcess?.pid ?? null,
        startedVite: viteProcess !== null,
      }),
    );
  } catch (error) {
    viteProcess?.kill();
    throw error;
  }
}
