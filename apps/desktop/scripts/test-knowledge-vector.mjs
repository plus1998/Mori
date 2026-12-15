import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const dir = mkdtempSync(path.join(process.platform === "win32" ? tmpdir() : "/tmp", "mori-kb-native-"));
try {
  symlinkSync(realpathSync(path.join(cwd, "node_modules")), path.join(dir, "node_modules"), "junction");
  execFileSync(
    "bun",
    [
      "build",
      "test/knowledge-vector.electron.ts",
      "src/main/knowledge-vector-worker.ts",
      "--target=node",
      "--external",
      "sqlite-vec",
      "--external",
      "mem0ai",
      "--entry-naming=[name].[ext]",
      "--outdir",
      dir,
    ],
    { cwd, stdio: "inherit" },
  );
  execFileSync(electron, [path.join(dir, "knowledge-vector.electron.js")], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
