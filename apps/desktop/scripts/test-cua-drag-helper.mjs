import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  console.log("Skipping macOS CuaDriver drag icon integration");
  process.exit(0);
}

const { default: electron } = await import("electron");
const cwd = fileURLToPath(new URL("../", import.meta.url));
const dir = mkdtempSync("/tmp/mori-cua-drag-");
try {
  const testFile = path.join(dir, "probe.mjs");
  execFileSync(
    "bun",
    [
      "build",
      "test/cua-drag-helper.electron.ts",
      "--target=node",
      "--external=electron",
      "--outfile",
      testFile,
    ],
    { cwd, stdio: "inherit" },
  );
  const env = { ...process.env, HOME: dir, TMPDIR: dir, MORI_CUA_DRAG_FIXTURE: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(electron, ["--disable-background-networking", testFile], {
    cwd,
    env,
    stdio: "inherit",
    timeout: 20000,
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
