import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { ensureNativeBinaryExecutable } from "./agent-browser-resolve";

export const CUA_DRIVER_APP_NAME = "CuaDriver.app";
export const CUA_DRIVER_MAC_EXECUTABLE = "cua-driver";

export interface CuaDriverResolveResult {
  available: boolean;
  binaryPath?: string;
  /** macOS notarized CuaDriver.app bundle path (owns com.trycua.driver TCC grants). */
  appBundlePath?: string;
  source?: "env" | "installed" | "local_install" | "path";
  reason?: string;
}

function tryGetElectronUserData(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const electron = require("electron") as { app?: { getPath?: (name: string) => string } };
    const dir = electron.app?.getPath?.("userData");
    return dir?.trim() || undefined;
  } catch {
    return undefined;
  }
}

export function cuaDriverBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "cua-driver.exe" : "cua-driver";
}

export function cuaDriverAppBundleFromBinary(binaryPath: string): string | undefined {
  const macosDir = path.dirname(binaryPath);
  if (path.basename(macosDir) !== "MacOS") {
    return undefined;
  }
  const contentsDir = path.dirname(macosDir);
  if (path.basename(contentsDir) !== "Contents") {
    return undefined;
  }
  const appPath = path.dirname(contentsDir);
  if (!appPath.endsWith(".app")) {
    return undefined;
  }
  return appPath;
}

export function cuaDriverBinaryFromAppBundle(appPath: string): string {
  return path.join(appPath, "Contents", "MacOS", CUA_DRIVER_MAC_EXECUTABLE);
}

export function defaultCuaDriverInstallRoot(userDataDir?: string): string {
  if (userDataDir?.trim()) {
    return path.join(userDataDir, "cua-driver");
  }
  const fromElectron = tryGetElectronUserData();
  if (fromElectron) {
    return path.join(fromElectron, "cua-driver");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Eco Coding", "cua-driver");
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA?.trim() || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "Eco Coding", "cua-driver");
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), ".config");
  return path.join(xdgConfig, "Eco Coding", "cua-driver");
}

export function installedCuaDriverAppPath(installRoot?: string): string {
  return path.join(installRoot ?? defaultCuaDriverInstallRoot(), CUA_DRIVER_APP_NAME);
}

export function installedCuaDriverBinaryPath(
  installRoot?: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const root = installRoot ?? defaultCuaDriverInstallRoot();
  if (platform === "darwin") {
    return cuaDriverBinaryFromAppBundle(installedCuaDriverAppPath(root));
  }
  return path.join(root, cuaDriverBinaryName(platform));
}

export function cuaDriverSupportedTarget(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): boolean {
  const normalizedArch = arch === "x86_64" ? "x64" : arch;
  const key = `${platform}-${normalizedArch}`;
  return (
    key === "darwin-arm64" ||
    key === "darwin-x64" ||
    key === "linux-x64" ||
    key === "linux-arm64" ||
    key === "win32-x64" ||
    key === "win32-arm64"
  );
}

function localInstallCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  const name = cuaDriverBinaryName(platform);
  const home = os.homedir();
  if (platform === "darwin") {
    return [
      cuaDriverBinaryFromAppBundle("/Applications/CuaDriver.app"),
      cuaDriverBinaryFromAppBundle(path.join(home, "Applications", CUA_DRIVER_APP_NAME)),
    ];
  }
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim() || path.join(home, "AppData", "Local");
    return [
      path.join(localAppData, "cua-driver", name),
      path.join(localAppData, "Programs", "cua-driver", name),
      path.join(home, ".cua", "bin", name),
    ];
  }
  return [
    path.join(home, ".local", "bin", name),
    path.join(home, ".cua", "bin", name),
    "/opt/homebrew/bin/cua-driver",
    "/usr/local/bin/cua-driver",
  ];
}

function pathLookupCandidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === "darwin") {
    // On macOS we require the notarized CuaDriver.app bundle so TCC binds to com.trycua.driver
    // rather than an unsigned/self-signed host app.
    return [];
  }
  const rawPath = env.PATH ?? env.Path ?? "";
  if (!rawPath.trim()) {
    return [];
  }
  const name = cuaDriverBinaryName(platform);
  const delimiter = platform === "win32" ? ";" : ":";
  const seen = new Set<string>();
  const results: string[] = [];
  for (const dir of rawPath.split(delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    results.push(path.join(trimmed, name));
  }
  return results;
}

function withAppBundle(result: CuaDriverResolveResult): CuaDriverResolveResult {
  if (!result.available || !result.binaryPath || result.appBundlePath) {
    return result;
  }
  const appBundlePath = cuaDriverAppBundleFromBinary(result.binaryPath);
  return appBundlePath ? { ...result, appBundlePath } : result;
}

export function resolveCuaDriverBinary(options?: {
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
  installRoot?: string;
  extraCandidates?: string[];
}): CuaDriverResolveResult {
  const platform = options?.platform ?? process.platform;
  const arch = options?.arch ?? process.arch;
  const env = options?.env ?? process.env;

  if (!cuaDriverSupportedTarget(platform, arch)) {
    return {
      available: false,
      reason: `cua-driver 暂不支持当前平台 ${platform}/${arch}。`,
    };
  }

  const explicit = env.MORI_CUA_DRIVER_PATH?.trim();
  if (explicit) {
    if (fs.existsSync(explicit) && ensureNativeBinaryExecutable(explicit, platform)) {
      return withAppBundle({ available: true, binaryPath: explicit, source: "env" });
    }
    return {
      available: false,
      reason: `环境变量 MORI_CUA_DRIVER_PATH 指定的 cua-driver 不可执行：${explicit}`,
    };
  }

  const managedBinary = installedCuaDriverBinaryPath(
    options?.installRoot ?? defaultCuaDriverInstallRoot(),
    platform,
  );

  const check = (
    candidates: string[],
    source: "installed" | "local_install" | "path",
  ): CuaDriverResolveResult | undefined => {
    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && ensureNativeBinaryExecutable(candidate, platform)) {
        return withAppBundle({ available: true, binaryPath: candidate, source });
      }
    }
    return undefined;
  };

  const groups: Array<{ candidates: string[]; source: "installed" | "local_install" | "path" }> = [
    ...(options?.extraCandidates?.length
      ? [{ candidates: options.extraCandidates, source: "installed" as const }]
      : []),
    { candidates: [managedBinary], source: "installed" },
    { candidates: localInstallCandidates(platform, env), source: "local_install" },
    { candidates: pathLookupCandidates(platform, env), source: "path" },
  ];

  for (const group of groups) {
    const hit = check(group.candidates, group.source);
    if (hit) {
      return hit;
    }
  }

  return {
    available: false,
    reason:
      platform === "darwin"
        ? "尚未下载官方公证版 CuaDriver.app，请在「设置 → 电脑操作」中从 GitHub Releases 下载后使用。"
        : "尚未下载 Cua Driver，请在「设置 → 电脑操作」中从 GitHub Releases 下载后使用。",
  };
}
