import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const indexSource = readFileSync(fileURLToPath(new URL("../src/main/index.ts", import.meta.url)), "utf8");
const devScriptSource = readFileSync(fileURLToPath(new URL("../scripts/dev.mjs", import.meta.url)), "utf8");

function identityRun(packaged: boolean, suffix = "", platform = process.platform) {
  // An isolated mock keeps Electron's process-only module out of other tests.
  const result = Bun.spawnSync({
    cmd: [
      process.execPath,
      "-e",
      `
      import { mock } from "bun:test";
      const paths = {};
      let name = "@eco/desktop";
      let aboutPanelOptions;
      let appUserModelId;
      const defaults = {
        userData: "/legacy/@eco/desktop",
        sessionData: "/legacy/@eco/desktop",
        logs: "/legacy/logs/@eco/desktop",
      };
      const application = {
        isPackaged: ${packaged},
        getPath(key) { return paths[key] ?? (name === "@eco/desktop" ? defaults[key] : "/unexpected/" + name); },
        setPath(key, value) { paths[key] = value; },
        setAppLogsPath(value) { paths.logs = value; },
        setName(value) { name = value; },
        setAppUserModelId(value) { appUserModelId = value; },
        setAboutPanelOptions(value) { aboutPanelOptions = value; },
      };
      mock.module(Bun.resolveSync("electron", ${JSON.stringify(fileURLToPath(new URL("../src/main", import.meta.url)))}), () => ({ app: application }));
      const { configureDesktopIdentity, applyDesktopDisplayName } = await import(${JSON.stringify(fileURLToPath(new URL("../src/main/desktop-app-identity.ts", import.meta.url)))});
      Object.defineProperty(process, "platform", { value: ${JSON.stringify(platform)} });
      configureDesktopIdentity();
      const keychainName = name;
      applyDesktopDisplayName();
      console.log(JSON.stringify({ name, paths, keychainName, aboutPanelOptions, appUserModelId }));
    `,
    ],
    env: { ...process.env, ECO_DEV_USER_DATA_SUFFIX: suffix },
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

test("packaged rebrand keeps existing data, browser sessions and logs", () => {
  expect(identityRun(true)).toEqual({
    name: "Mori",
    aboutPanelOptions: { applicationName: "Mori" },
    keychainName: "@eco/desktop",
    ...(process.platform === "win32" ? { appUserModelId: "com.eco.coding" } : {}),
    paths: {
      userData: "/legacy/@eco/desktop",
      sessionData: "/legacy/@eco/desktop",
      logs: "/legacy/logs/@eco/desktop",
    },
  });
});

test("Windows release uses the NSIS shortcut application ID", () => {
  expect(identityRun(true, "", "win32").appUserModelId).toBe("com.eco.coding");
  expect(identityRun(false, "", "win32").appUserModelId).toBeUndefined();
});

test("dev rebrand keeps suffix isolation and old storage paths", () => {
  for (const suffix of ["", "Preview"]) {
    const resolved = suffix || "Dev";
    expect(identityRun(false, suffix)).toEqual({
      name: "Mori Dev",
      aboutPanelOptions: { applicationName: "Mori Dev" },
      keychainName: "Eco Coding Dev",
      paths: {
        userData: `/legacy/@eco/desktop${resolved}`,
        sessionData: `/legacy/@eco/desktop${resolved}`,
        logs:
          process.platform === "darwin"
            ? `/legacy/logs/@eco/desktop${resolved}`
            : `/legacy/@eco/desktop${resolved}/logs`,
      },
    });
  }
});

test("main process configures dev identity before single-instance lock", () => {
  const identityImports = indexSource.match(/import\s*\{([^{}]*)\}\s*from "\.\/desktop-app-identity"/)?.[1]
    ?.split(",")
    .map((name) => name.trim());
  expect(identityImports).toContain("applyDesktopDisplayName");
  expect(identityImports).toContain("configureDesktopIdentity");
  expect(indexSource).toMatch(/\.whenReady\(\)\s*\.then\(async \(\) => \{\s*applyDesktopDisplayName\(\);/);
  const identityIndex = indexSource.indexOf("configureDesktopIdentity();");
  const lockIndex = indexSource.indexOf("app.requestSingleInstanceLock()");
  expect(identityIndex).toBeGreaterThanOrEqual(0);
  expect(lockIndex).toBeGreaterThan(identityIndex);
  expect(indexSource).toContain('const e2eMode = process.env.ECO_E2E === "1";');
  expect(indexSource).toContain("const hasSingleInstanceLock = e2eMode ? true : app.requestSingleInstanceLock();");
  expect(devScriptSource).toContain("ECO_DEV_USER_DATA_SUFFIX");
});
