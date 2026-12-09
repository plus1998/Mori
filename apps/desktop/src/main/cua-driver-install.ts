import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  CuaDriverDownloadProgress,
  CuaDriverInstallStatus,
} from "../shared/computer-use";
import {
  CUA_DRIVER_APP_NAME,
  cuaDriverBinaryFromAppBundle,
  defaultCuaDriverInstallRoot,
  installedCuaDriverAppPath,
  installedCuaDriverBinaryPath,
  resolveCuaDriverBinary,
} from "./cua-driver-resolve";

export { defaultCuaDriverInstallRoot, installedCuaDriverAppPath, installedCuaDriverBinaryPath };

const execFileAsync = promisify(execFile);

export const CUA_DRIVER_VERSION = "0.73.7";
export const CUA_DRIVER_RELEASE_TAG = `cua-driver-rs-v${CUA_DRIVER_VERSION}`;
export const CUA_DRIVER_RELEASE_PAGE_URL = `https://github.com/trycua/cua/releases/tag/${CUA_DRIVER_RELEASE_TAG}`;
const CUA_DRIVER_DOWNLOAD_BASE_URL = `https://github.com/trycua/cua/releases/download/${CUA_DRIVER_RELEASE_TAG}`;

export interface CuaDriverReleaseArtifact {
  target: string;
  archive: string;
  url: string;
  sha256: string;
  binaryName: string;
  /** macOS ships the notarized CuaDriver.app bundle so TCC binds to com.trycua.driver. */
  appBundleName?: string;
  format: "tar.gz" | "zip";
  downloadSizeMb: number;
}

const TARGET_ARTIFACTS: Record<string, Omit<CuaDriverReleaseArtifact, "target" | "url">> = {
  "darwin-arm64": {
    archive: `cua-driver-rs-${CUA_DRIVER_VERSION}-darwin-arm64.tar.gz`,
    sha256: "6606a4c3fc9915f704f72d930ec4282851ebf0478a9ae786371d180e96e3f417",
    binaryName: "cua-driver",
    appBundleName: CUA_DRIVER_APP_NAME,
    format: "tar.gz",
    downloadSizeMb: 69,
  },
  "darwin-x64": {
    archive: `cua-driver-rs-${CUA_DRIVER_VERSION}-darwin-x86_64.tar.gz`,
    sha256: "636ba400da679d391abb5434bb58381e179b5829a493b4ee56834f70b275eb2e",
    binaryName: "cua-driver",
    appBundleName: CUA_DRIVER_APP_NAME,
    format: "tar.gz",
    downloadSizeMb: 69,
  },
  "linux-x64": {
    archive: `cua-driver-rs-${CUA_DRIVER_VERSION}-linux-x86_64-binary.tar.gz`,
    sha256: "dd1fe766084961b7b13117b87321d7fc501ace870eb2d50330ef94921ba1081e",
    binaryName: "cua-driver",
    format: "tar.gz",
    downloadSizeMb: 30,
  },
  "linux-arm64": {
    archive: `cua-driver-rs-${CUA_DRIVER_VERSION}-linux-arm64-binary.tar.gz`,
    sha256: "78fb9aa5808d9957a5d2fa1f6d65bd490ca1a724806760a71d38c51afd26d680",
    binaryName: "cua-driver",
    format: "tar.gz",
    downloadSizeMb: 28,
  },
  "win32-x64": {
    archive: `cua-driver-rs-${CUA_DRIVER_VERSION}-windows-x86_64-binary.zip`,
    sha256: "6c631eabe1504c613d16567a2df245c441a7f37f11ca7818416e5085f9b2d8c3",
    binaryName: "cua-driver.exe",
    format: "zip",
    downloadSizeMb: 32,
  },
  "win32-arm64": {
    archive: `cua-driver-rs-${CUA_DRIVER_VERSION}-windows-arm64-binary.zip`,
    sha256: "61699be20963de8b535d60717da7c5205e416656da2d4e112dd13ccf46590190",
    binaryName: "cua-driver.exe",
    format: "zip",
    downloadSizeMb: 30,
  },
};

export function cuaDriverReleaseArtifactForTarget(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): CuaDriverReleaseArtifact | undefined {
  const normalizedArch = arch === "x86_64" ? "x64" : arch;
  const target = `${platform}-${normalizedArch}`;
  const entry = TARGET_ARTIFACTS[target];
  if (!entry) {
    return undefined;
  }
  return {
    target,
    ...entry,
    url: `${CUA_DRIVER_DOWNLOAD_BASE_URL}/${entry.archive}`,
  };
}

function readInstalledManifestVersion(installRoot: string): string | undefined {
  const manifestPath = path.join(installRoot, ".manifest.json");
  if (!fs.existsSync(manifestPath)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : undefined;
  } catch {
    return undefined;
  }
}

export function getCuaDriverInstallStatus(options?: {
  installRoot?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
}): CuaDriverInstallStatus {
  const platform = options?.platform ?? process.platform;
  const arch = options?.arch ?? process.arch;
  const installRoot = options?.installRoot ?? defaultCuaDriverInstallRoot();
  const artifact = cuaDriverReleaseArtifactForTarget(platform, arch);
  if (!artifact) {
    return {
      installed: false,
      supported: false,
      version: CUA_DRIVER_VERSION,
      releaseUrl: CUA_DRIVER_RELEASE_PAGE_URL,
      reason: `cua-driver 暂不支持当前平台 ${platform}/${arch}。`,
    };
  }
  const resolved = resolveCuaDriverBinary({
    platform,
    arch,
    ...(options?.env ? { env: options.env } : {}),
    installRoot,
  });
  if (resolved.available && resolved.binaryPath) {
    const installedVersion =
      resolved.source === "installed" ? readInstalledManifestVersion(installRoot) : undefined;
    return {
      installed: true,
      supported: true,
      version: CUA_DRIVER_VERSION,
      ...(installedVersion ? { installedVersion } : {}),
      binaryPath: resolved.binaryPath,
      ...(resolved.source ? { source: resolved.source } : {}),
      downloadSizeMb: artifact.downloadSizeMb,
      releaseUrl: CUA_DRIVER_RELEASE_PAGE_URL,
    };
  }
  return {
    installed: false,
    supported: true,
    version: CUA_DRIVER_VERSION,
    downloadSizeMb: artifact.downloadSizeMb,
    releaseUrl: CUA_DRIVER_RELEASE_PAGE_URL,
    ...(resolved.reason ? { reason: resolved.reason } : {}),
  };
}

function sha256File(filePath: string): string {
  const hash = createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function findExtractedEntry(
  dir: string,
  targetName: string,
  kind: "file" | "directory",
): string | undefined {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (kind === "directory" && entry.isDirectory() && entry.name === targetName) {
      return full;
    }
    if (kind === "file" && entry.isFile() && entry.name === targetName) {
      return full;
    }
    if (entry.isDirectory()) {
      const nested = findExtractedEntry(full, targetName, kind);
      if (nested) return nested;
    }
  }
  return undefined;
}

async function extractArchive(
  archivePath: string,
  format: "tar.gz" | "zip",
  destDir: string,
): Promise<void> {
  if (format === "tar.gz") {
    await execFileAsync("tar", ["-xzf", archivePath, "-C", destDir]);
    return;
  }
  if (process.platform === "win32") {
    try {
      await execFileAsync("tar", ["-xf", archivePath, "-C", destDir]);
      return;
    } catch {
      await execFileAsync("powershell", [
        "-NoProfile",
        "-Command",
        `Expand-Archive -LiteralPath '${archivePath.replaceAll("'", "''")}' -DestinationPath '${destDir.replaceAll("'", "''")}' -Force`,
      ]);
      return;
    }
  }
  await execFileAsync("unzip", ["-oq", archivePath, "-d", destDir]);
}

const inflightDownloads = new Map<
  string,
  {
    promise: Promise<CuaDriverInstallStatus>;
    listeners: Set<(progress: CuaDriverDownloadProgress) => void>;
  }
>();

export interface DownloadCuaDriverOptions {
  installRoot?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  signal?: AbortSignal;
  onProgress?: (progress: CuaDriverDownloadProgress) => void;
  fetchImpl?: typeof fetch;
  /** Optional custom archive URL (tests only). */
  archiveUrlOverride?: string;
  /** Optional expected SHA-256 override paired with archiveUrlOverride (tests only). */
  expectedSha256Override?: string;
}

export async function downloadAndInstallCuaDriver(
  options: DownloadCuaDriverOptions = {},
): Promise<CuaDriverInstallStatus> {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const installRoot = options.installRoot ?? defaultCuaDriverInstallRoot();
  const artifact = cuaDriverReleaseArtifactForTarget(platform, arch);
  if (!artifact) {
    throw new Error(`cua-driver 暂不支持当前平台 ${platform}/${arch}。`);
  }

  const key = `${installRoot}:${artifact.target}`;
  const existing = inflightDownloads.get(key);
  if (existing) {
    if (options.onProgress) {
      existing.listeners.add(options.onProgress);
    }
    return existing.promise;
  }

  const listeners = new Set<(progress: CuaDriverDownloadProgress) => void>();
  if (options.onProgress) {
    listeners.add(options.onProgress);
  }
  const emit = (progress: CuaDriverDownloadProgress) => {
    for (const listener of listeners) {
      try {
        listener(progress);
      } catch {
        // ignore listener errors
      }
    }
  };

  const promise = (async (): Promise<CuaDriverInstallStatus> => {
    const stagingDir = await fsp.mkdtemp(path.join(os.tmpdir(), "mori-cua-driver-"));
    const archivePath = path.join(stagingDir, artifact.archive);
    const downloadUrl = options.archiveUrlOverride ?? artifact.url;
    const expectedSha256 = options.expectedSha256Override ?? artifact.sha256;
    const fetcher = options.fetchImpl ?? fetch;

    try {
      emit({ phase: "downloading", receivedBytes: 0, percent: 0 });
      const response = await fetcher(downloadUrl, {
        redirect: "follow",
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!response.ok) {
        throw new Error(
          `从 GitHub Releases 下载 cua-driver 失败（HTTP ${response.status} ${response.statusText}）`,
        );
      }

      const contentLengthHeader = response.headers.get("content-length");
      const parsedTotal = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : NaN;
      const totalBytes = Number.isFinite(parsedTotal) && parsedTotal > 0 ? parsedTotal : undefined;

      const hash = createHash("sha256");
      const fileHandle = await fsp.open(archivePath, "w");
      let receivedBytes = 0;
      let lastEmitAt = 0;

      try {
        if (response.body) {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
            hash.update(buf);
            await fileHandle.write(buf);
            receivedBytes += buf.byteLength;
            const now = Date.now();
            if (now - lastEmitAt >= 120) {
              lastEmitAt = now;
              const percent = totalBytes
                ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100))
                : undefined;
              emit({
                phase: "downloading",
                receivedBytes,
                ...(totalBytes ? { totalBytes } : {}),
                ...(percent !== undefined ? { percent } : {}),
              });
            }
          }
        } else {
          const buf = Buffer.from(await response.arrayBuffer());
          hash.update(buf);
          await fileHandle.write(buf);
          receivedBytes = buf.byteLength;
        }
      } finally {
        await fileHandle.close();
      }

      emit({
        phase: "verifying",
        receivedBytes,
        ...(totalBytes ? { totalBytes } : {}),
        percent: 100,
      });

      const actualSha256 = hash.digest("hex");
      if (actualSha256 !== expectedSha256) {
        throw new Error(
          `cua-driver 完整性校验失败（SHA-256 不匹配）：期望 ${expectedSha256}，实际 ${actualSha256}`,
        );
      }

      emit({
        phase: "extracting",
        receivedBytes,
        ...(totalBytes ? { totalBytes } : {}),
        percent: 100,
      });

      const extractDir = path.join(stagingDir, "extract");
      await fsp.mkdir(extractDir, { recursive: true });
      await extractArchive(archivePath, artifact.format, extractDir);

      await fsp.mkdir(installRoot, { recursive: true, mode: 0o700 });
      let destBinary: string;

      if (artifact.appBundleName) {
        const extractedApp = findExtractedEntry(extractDir, artifact.appBundleName, "directory");
        if (!extractedApp) {
          throw new Error(`下载的压缩包 ${artifact.archive} 中未找到 ${artifact.appBundleName}`);
        }
        const destApp = installedCuaDriverAppPath(installRoot);
        const suffix = `${process.pid}-${Date.now()}`;
        const stagedApp = `${destApp}.installing-${suffix}`;
        const backupApp = `${destApp}.previous-${suffix}`;
        await fsp.rm(stagedApp, { recursive: true, force: true });
        await fsp.rm(backupApp, { recursive: true, force: true });
        try {
          // Preserve vendor Apple Developer ID signature & notarization ticket untouched.
          await fsp.cp(extractedApp, stagedApp, {
            recursive: true,
            preserveTimestamps: true,
            verbatimSymlinks: true,
          });
          const stagedExec = cuaDriverBinaryFromAppBundle(stagedApp);
          await fsp.chmod(stagedExec, 0o755);
          if (fs.existsSync(destApp)) {
            await fsp.rename(destApp, backupApp);
          }
          try {
            await fsp.rename(stagedApp, destApp);
          } catch (renameError) {
            if (fs.existsSync(backupApp) && !fs.existsSync(destApp)) {
              await fsp.rename(backupApp, destApp);
            }
            throw renameError;
          }
          await fsp.rm(backupApp, { recursive: true, force: true }).catch(() => undefined);
          // Clean up any legacy bare macOS binary from earlier versions.
          await fsp.rm(path.join(installRoot, "cua-driver"), { force: true }).catch(() => undefined);
        } finally {
          await fsp.rm(stagedApp, { recursive: true, force: true }).catch(() => undefined);
        }
        destBinary = cuaDriverBinaryFromAppBundle(destApp);
      } else {
        const extracted = findExtractedEntry(extractDir, artifact.binaryName, "file");
        if (!extracted) {
          throw new Error(`下载的压缩包 ${artifact.archive} 中未找到 ${artifact.binaryName}`);
        }
        destBinary = installedCuaDriverBinaryPath(installRoot, platform);
        const stagedDest = `${destBinary}.installing-${process.pid}-${Date.now()}`;
        await fsp.copyFile(extracted, stagedDest);
        if (platform !== "win32") {
          await fsp.chmod(stagedDest, 0o755);
        }
        await fsp.rename(stagedDest, destBinary);
      }

      const binarySha256 = sha256File(destBinary);
      const manifestPath = path.join(installRoot, ".manifest.json");
      await fsp.writeFile(
        manifestPath,
        `${JSON.stringify(
          {
            version: CUA_DRIVER_VERSION,
            target: artifact.target,
            archive: artifact.archive,
            archiveSha256: actualSha256,
            binarySha256,
            installedAt: new Date().toISOString(),
          },
          null,
          2,
        )}\n`,
        { mode: 0o600 },
      );

      emit({
        phase: "ready",
        receivedBytes,
        ...(totalBytes ? { totalBytes } : {}),
        percent: 100,
      });

      return getCuaDriverInstallStatus({ installRoot, platform, arch });
    } catch (error) {
      emit({
        phase: "error",
        receivedBytes: 0,
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      await fsp.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
      inflightDownloads.delete(key);
    }
  })();

  inflightDownloads.set(key, { promise, listeners });
  return promise;
}
