import { spawn } from "node:child_process";
import { createHash, createPublicKey, randomUUID, verify as cryptoVerify } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ensureNativeBinaryExecutable } from "./agent-browser-resolve";
import {
  type AccountWebBrowserEngine,
  type AccountWebBrowserPreference,
  type AccountWebBrowserPreferencesMap,
  type CloakBrowserActiveWindow,
  type CloakBrowserBuildSelection,
  type CloakBrowserBuildStatus,
  type CloakBrowserInstallProgress,
  type CloakBrowserPlatformTag,
  type CloakBrowserStatus,
  accountWebBrowserPreferenceKey,
  isAccountWebBrowserEngine,
  isCloakBrowserBuildSelection,
  maskLicenseKey,
} from "../shared/cloakbrowser";
import type { AccountBrowserProvider } from "../shared/ipc";

const CLOAKBROWSER_BASE_URL = "https://cloakbrowser.dev";
const CLOAKBROWSER_VERSION_API = `${CLOAKBROWSER_BASE_URL}/api/download/version`;
const CLOAKBROWSER_SIGNING_PUBKEYS = ["MKFKwIhUcKWq5xTuNA0Ovg99njcDEcEJvmWYYhApvaU="];
const VERSION_PROBE_TIMEOUT_MS = 5_000;
const TRANSIENT_RENAME_ATTEMPTS = 10;
const TRANSIENT_RENAME_DELAY_MS = 250;

export interface CloakBrowserSecretCodec {
  encrypt(plain: string): string;
  decrypt(encoded: string): string;
}

interface ManagedManifest {
  version: string;
  executableRelPath: string;
  installedAt: string;
  assetName?: string;
  sha256?: string;
}

interface StoredAccountEntry {
  engine: AccountWebBrowserEngine;
  build?: CloakBrowserBuildSelection;
  encryptedLicenseKey?: string;
  licenseKeyPreview?: string;
}

interface StoredConfig {
  customBinaryPath?: string;
  encryptedGlobalLicenseKey?: string;
  globalLicenseKeyPreview?: string;
  accounts: Record<string, StoredAccountEntry>;
}

interface ResolvedBinaryCandidate {
  binaryPath: string;
  source: "managed" | "cache" | "custom";
  manifestVersion?: string;
}

interface VersionProbeCacheEntry {
  mtimeMs: number;
  size: number;
  ok: boolean;
  version?: string;
  reason?: string;
}

export interface CloakBrowserReleaseAsset {
  version: string;
  platformTag: string;
  assetName: string;
  downloadUrl: string;
  headers?: Record<string, string>;
  skipSignatureCheck?: boolean;
}

export interface CloakBrowserManagerDeps {
  userDataDir: string;
  homeDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  secretCodec: CloakBrowserSecretCodec;
  fetchImpl?: typeof fetch;
  resolveReleaseAsset?: (
    platform: NodeJS.Platform,
    arch: string,
    signal: AbortSignal,
    licenseKey?: string,
  ) => Promise<CloakBrowserReleaseAsset>;
  extractArchive?: (archivePath: string, destinationDir: string, platform: NodeJS.Platform) => Promise<void>;
  probeBinary?: (binaryPath: string, platform: NodeJS.Platform) => Promise<{ ok: boolean; version?: string; reason?: string }>;
  getActiveWindows?: () => CloakBrowserActiveWindow[];
  onStatusChanged?: (status: CloakBrowserStatus) => void;
}

export function resolveCloakPlatformTag(
  platform: NodeJS.Platform,
  arch: string,
): CloakBrowserPlatformTag | undefined {
  if (platform === "win32" && (arch === "x64" || arch === "x86_64")) return "windows-x64";
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64";
  if (platform === "darwin" && (arch === "x64" || arch === "x86_64")) return "darwin-x64";
  if (platform === "linux" && arch === "arm64") return "linux-arm64";
  if (platform === "linux" && (arch === "x64" || arch === "x86_64")) return "linux-x64";
  return undefined;
}

function verifyManifestSignature(manifestBytes: Uint8Array, sigB64Bytes: Uint8Array): void {
  const sigText = new TextDecoder().decode(sigB64Bytes).trim();
  const signature = Buffer.from(sigText, "base64");
  if (signature.toString("base64") !== sigText) {
    throw new Error("CloakBrowser 校验签名格式无效。");
  }
  for (const pubkeyB64 of CLOAKBROWSER_SIGNING_PUBKEYS) {
    try {
      const x = Buffer.from(pubkeyB64, "base64").toString("base64url");
      const keyObject = createPublicKey({
        key: { kty: "OKP", crv: "Ed25519", x },
        format: "jwk",
      });
      if (cryptoVerify(null, manifestBytes, keyObject, signature)) {
        return;
      }
    } catch {
      // try next pubkey
    }
  }
  throw new Error("CloakBrowser 安装包签名校验失败，已中止安装。");
}

function parseSha256Sums(text: string): { version?: string; hashes: Map<string, string> } {
  let version: string | undefined;
  const hashes = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("version=")) {
      version = line.slice("version=".length).trim();
      continue;
    }
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/iu.exec(line);
    if (match?.[1] && match[2]) {
      hashes.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return { ...(version ? { version } : {}), hashes };
}

async function renameDirWithRetry(source: string, destination: string, platform: NodeJS.Platform): Promise<void> {
  for (let attempt = 1; attempt <= TRANSIENT_RENAME_ATTEMPTS; attempt += 1) {
    try {
      await fsp.rename(source, destination);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (
        platform !== "win32" ||
        !(code === "EPERM" || code === "EACCES" || code === "EBUSY") ||
        attempt === TRANSIENT_RENAME_ATTEMPTS ||
        fs.existsSync(destination)
      ) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, TRANSIENT_RENAME_DELAY_MS));
    }
  }
}

function compareSemverLikeDesc(a: string, b: string): number {
  const pa = a.split(/[^0-9]+/u).filter(Boolean).map(Number);
  const pb = b.split(/[^0-9]+/u).filter(Boolean).map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function extractVersionFromText(text: string): string | undefined {
  const match = /\b(\d+\.\d+\.\d+\.\d+(?:\.\d+)?)\b/u.exec(text);
  return match?.[1];
}

function defaultProbeBinary(
  binaryPath: string,
  platform: NodeJS.Platform,
): Promise<{ ok: boolean; version?: string; reason?: string }> {
  return new Promise((resolve) => {
    if (!ensureNativeBinaryExecutable(binaryPath, platform)) {
      resolve({ ok: false, reason: "可执行文件不存在或无执行权限。" });
      return;
    }
    let settled = false;
    let stdout = "";
    let stderr = "";
    const finish = (result: { ok: boolean; version?: string; reason?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const child = spawn(binaryPath, ["--version"], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      // On Windows, chrome.exe --version sometimes exits silently or blocks on GUI subsystem;
      // treat an existing signed/readable executable as usable if --version times out.
      if (platform === "win32") {
        finish({ ok: true });
      } else {
        finish({ ok: false, reason: "检测 CloakBrowser 版本超时。" });
      }
    }, VERSION_PROBE_TIMEOUT_MS);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = (stdout + chunk.toString("utf8")).slice(0, 4096);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(0, 4096);
    });
    child.once("error", (error) => {
      finish({ ok: false, reason: `无法运行 CloakBrowser：${error.message}` });
    });
    child.once("close", (code, signal) => {
      const combined = `${stdout}\n${stderr}`.trim();
      const version = extractVersionFromText(combined);
      if (code === 0 || (platform === "win32" && code !== null)) {
        finish({ ok: true, ...(version ? { version } : {}) });
        return;
      }
      finish({
        ok: false,
        reason: combined || `CloakBrowser 检测退出（${signal ?? `code=${code ?? "unknown"}`}）`,
      });
    });
  });
}

function runSubprocess(
  command: string,
  args: string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      ...(options?.cwd ? { cwd: options.cwd } : {}),
      ...(options?.env ? { env: options.env } : {}),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-4096);
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `${command} 解压失败（code=${code ?? "unknown"}）`));
    });
  });
}

async function defaultExtractArchive(
  archivePath: string,
  destinationDir: string,
  platform: NodeJS.Platform,
): Promise<void> {
  await fsp.mkdir(destinationDir, { recursive: true });
  const lower = archivePath.toLowerCase();
  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
    await runSubprocess("tar", ["-xzf", archivePath, "-C", destinationDir]);
    return;
  }
  if (lower.endsWith(".zip")) {
    if (platform === "win32") {
      // Brief pause so OS/antivirus releases freshly-closed archive handle on Windows.
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        await runSubprocess(
          "powershell",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:CB_ARCHIVE, $env:CB_DEST)",
          ],
          { env: { ...process.env, CB_ARCHIVE: archivePath, CB_DEST: destinationDir } },
        );
        return;
      } catch {
        await runSubprocess("tar", ["-xf", archivePath, "-C", destinationDir]);
        return;
      }
    }
    await runSubprocess("unzip", ["-q", "-o", archivePath, "-d", destinationDir]);
    return;
  }
  throw new Error(`不支持的 CloakBrowser 安装包格式：${path.basename(archivePath)}`);
}

async function findExecutableInDir(rootDir: string, platform: NodeJS.Platform, maxDepth = 4): Promise<string | undefined> {
  const candidates: string[] = [];
  if (platform === "win32") {
    candidates.push(path.join(rootDir, "chrome.exe"));
    candidates.push(path.join(rootDir, "chromium.exe"));
  } else if (platform === "darwin") {
    candidates.push(path.join(rootDir, "Chromium.app", "Contents", "MacOS", "Chromium"));
    candidates.push(path.join(rootDir, "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"));
    candidates.push(path.join(rootDir, "Chrome.app", "Contents", "MacOS", "Chrome"));
  } else {
    candidates.push(path.join(rootDir, "chrome"));
    candidates.push(path.join(rootDir, "chromium"));
  }
  for (const candidate of candidates) {
    try {
      const stat = await fsp.stat(candidate);
      if (stat.isFile()) return candidate;
    } catch {
      // continue
    }
  }

  const walk = async (dir: string, depth: number): Promise<string | undefined> => {
    if (depth > maxDepth) return undefined;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return undefined;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (platform === "darwin" && entry.isDirectory() && entry.name.endsWith(".app")) {
        const macOsDir = path.join(fullPath, "Contents", "MacOS");
        const macEntries = await fsp.readdir(macOsDir, { withFileTypes: true }).catch(() => []);
        const appExec = macEntries.find(
          (item) => item.isFile() && /^(?:Chromium|Chrome|Google Chrome(?: for Testing)?)$/u.test(item.name),
        );
        if (appExec) return path.join(macOsDir, appExec.name);
      }
      if (entry.isFile()) {
        if (platform === "win32" && /^(?:chrome|chromium)\.exe$/iu.test(entry.name)) return fullPath;
        if (platform === "linux" && /^(?:chrome|chromium)$/u.test(entry.name)) return fullPath;
      }
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const found = await walk(path.join(dir, entry.name), depth + 1);
      if (found) return found;
    }
    return undefined;
  };

  return walk(rootDir, 0);
}

async function defaultResolveReleaseAsset(
  fetchImpl: typeof fetch,
  platform: NodeJS.Platform,
  arch: string,
  signal: AbortSignal,
  licenseKey?: string,
): Promise<CloakBrowserReleaseAsset> {
  const platformTag = resolveCloakPlatformTag(platform, arch);
  if (!platformTag) {
    throw new Error(`当前系统架构（${platform}/${arch}）暂不支持 CloakBrowser 自动安装。`);
  }
  if (!licenseKey?.trim()) {
    throw new Error("下载 CloakBrowser 安装包需要先配置密钥。请先免费领取并保存密钥，然后再点击一键安装。");
  }
  const response = await fetchImpl(CLOAKBROWSER_VERSION_API, {
    headers: {
      "X-Platform": platformTag,
      "User-Agent": "Mori-Desktop",
    },
    signal,
  });
  if (!response.ok) {
    throw new Error(`获取 CloakBrowser 最新版本失败（HTTP ${response.status}）。请检查网络或代理设置。`);
  }
  const data = (await response.json()) as { version?: unknown };
  const version = typeof data?.version === "string" ? data.version.trim() : "";
  if (!version) {
    throw new Error("CloakBrowser 版本接口未返回有效版本号。");
  }
  const ext = platform === "win32" ? ".zip" : ".tar.gz";
  const assetName = `cloakbrowser-${platformTag}${ext}`;
  return {
    version,
    platformTag,
    assetName,
    downloadUrl: `${CLOAKBROWSER_BASE_URL}/api/download/${version}`,
    headers: {
      Authorization: `Bearer ${licenseKey.trim()}`,
      "X-Platform": platformTag,
    },
  };
}

export class CloakBrowserManager {
  readonly rootDir: string;
  private readonly homeDir: string;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly fetchImpl: typeof fetch;
  private readonly extractArchive: (archivePath: string, destinationDir: string, platform: NodeJS.Platform) => Promise<void>;
  private readonly probeBinary: (binaryPath: string, platform: NodeJS.Platform) => Promise<{ ok: boolean; version?: string; reason?: string }>;
  private readonly probeCache = new Map<string, VersionProbeCacheEntry>();

  private installAbort: AbortController | undefined;
  private installPromise: Promise<CloakBrowserStatus> | undefined;
  private activeInstallPhase: "downloading" | "extracting" | undefined;
  private activeProgress: CloakBrowserInstallProgress | undefined;
  private lastInstallError: string | undefined;

  constructor(private readonly deps: CloakBrowserManagerDeps) {
    this.rootDir = path.join(deps.userDataDir, "browsers", "cloakbrowser");
    this.homeDir = deps.homeDir ?? os.homedir();
    this.platform = deps.platform ?? process.platform;
    this.arch = deps.arch ?? process.arch;
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch;
    this.extractArchive = deps.extractArchive ?? defaultExtractArchive;
    this.probeBinary = deps.probeBinary ?? defaultProbeBinary;
  }

  private get configFilePath(): string {
    return path.join(this.rootDir, "config.json");
  }

  private get manifestFilePath(): string {
    return path.join(this.rootDir, "manifest.json");
  }

  private get cacheDir(): string {
    const envDir = process.env.CLOAKBROWSER_CACHE_DIR?.trim();
    return envDir || path.join(this.homeDir, ".cloakbrowser");
  }

  private readConfigSync(): StoredConfig {
    try {
      const raw = fs.readFileSync(this.configFilePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredConfig>;
      const accounts: Record<string, StoredAccountEntry> = {};
      if (parsed.accounts && typeof parsed.accounts === "object") {
        for (const [key, value] of Object.entries(parsed.accounts)) {
          if (!value || typeof value !== "object") continue;
          const engine = isAccountWebBrowserEngine(value.engine) ? value.engine : "builtin";
          const build = isCloakBrowserBuildSelection(value.build) && value.build !== "default"
            ? value.build
            : undefined;
          accounts[key] = {
            engine,
            ...(build ? { build } : {}),
            ...(typeof value.encryptedLicenseKey === "string" ? { encryptedLicenseKey: value.encryptedLicenseKey } : {}),
            ...(typeof value.licenseKeyPreview === "string" ? { licenseKeyPreview: value.licenseKeyPreview } : {}),
          };
        }
      }
      return {
        ...(typeof parsed.customBinaryPath === "string" && parsed.customBinaryPath.trim()
          ? { customBinaryPath: parsed.customBinaryPath.trim() }
          : {}),
        ...(typeof parsed.encryptedGlobalLicenseKey === "string"
          ? { encryptedGlobalLicenseKey: parsed.encryptedGlobalLicenseKey }
          : {}),
        ...(typeof parsed.globalLicenseKeyPreview === "string"
          ? { globalLicenseKeyPreview: parsed.globalLicenseKeyPreview }
          : {}),
        accounts,
      };
    } catch {
      return { accounts: {} };
    }
  }

  private async writeConfig(config: StoredConfig): Promise<void> {
    await fsp.mkdir(this.rootDir, { recursive: true });
    const tmp = `${this.configFilePath}.${randomUUID()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
    await fsp.rename(tmp, this.configFilePath);
  }

  private readManifestSync(): ManagedManifest | undefined {
    try {
      const raw = fs.readFileSync(this.manifestFilePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<ManagedManifest>;
      if (typeof parsed.version === "string" && typeof parsed.executableRelPath === "string") {
        return {
          version: parsed.version,
          executableRelPath: parsed.executableRelPath,
          installedAt: typeof parsed.installedAt === "string" ? parsed.installedAt : new Date().toISOString(),
          ...(typeof parsed.assetName === "string" ? { assetName: parsed.assetName } : {}),
          ...(typeof parsed.sha256 === "string" ? { sha256: parsed.sha256 } : {}),
        };
      }
    } catch {
      // missing or unreadable
    }
    return undefined;
  }

  private async writeManifest(manifest: ManagedManifest): Promise<void> {
    await fsp.mkdir(this.rootDir, { recursive: true });
    const tmp = `${this.manifestFilePath}.${randomUUID()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(manifest, null, 2), "utf8");
    await fsp.rename(tmp, this.manifestFilePath);
  }

  private findLocalCandidate(config: StoredConfig): ResolvedBinaryCandidate | undefined {
    const custom = config.customBinaryPath || process.env.CLOAKBROWSER_BINARY_PATH?.trim();
    if (!custom) return undefined;
    const extension = path.extname(custom);
    const binaryPath = this.platform === "darwin" && extension.toLowerCase() === ".app"
      ? path.join(custom, "Contents", "MacOS", path.basename(custom, extension))
      : custom;
    return { binaryPath, source: "custom" };
  }

  private async findLicensedCandidates(): Promise<ResolvedBinaryCandidate[]> {
    const candidates: ResolvedBinaryCandidate[] = [];

    const manifest = this.readManifestSync();
    if (manifest) {
      const managedPath = path.resolve(this.rootDir, manifest.executableRelPath);
      if (managedPath.startsWith(path.resolve(this.rootDir) + path.sep)) {
        candidates.push({
          binaryPath: managedPath,
          source: "managed",
          manifestVersion: manifest.version,
        });
      }
    }

    // Discover official ~/.cloakbrowser/chromium-* cache directories.
    const cacheEntries = await fsp.readdir(this.cacheDir, { withFileTypes: true }).catch(() => []);
    const versionDirs = cacheEntries
      .filter((entry) => entry.isDirectory() && /^chromium-/iu.test(entry.name))
      .map((entry) => ({
        name: entry.name,
        version: entry.name.replace(/^chromium-/iu, ""),
      }))
      .sort((a, b) => compareSemverLikeDesc(a.version, b.version));

    for (const dir of versionDirs) {
      const found = await findExecutableInDir(path.join(this.cacheDir, dir.name), this.platform, 3);
      if (found) {
        candidates.push({
          binaryPath: found,
          source: "cache",
          manifestVersion: dir.version,
        });
      }
    }

    return candidates;
  }

  private async probeCandidates(candidates: readonly ResolvedBinaryCandidate[]): Promise<CloakBrowserBuildStatus> {
    let brokenCandidate: { candidate: ResolvedBinaryCandidate; reason?: string } | undefined;
    for (const candidate of candidates) {
      const verified = await this.verifyBinaryCached(candidate.binaryPath);
      if (verified.ok) {
        return {
          phase: "installed",
          binaryPath: candidate.binaryPath,
          source: candidate.source,
          ...(verified.version ?? candidate.manifestVersion
            ? { version: verified.version ?? candidate.manifestVersion }
            : {}),
        };
      }
      brokenCandidate ??= { candidate, ...(verified.reason ? { reason: verified.reason } : {}) };
    }
    if (brokenCandidate) {
      return {
        phase: "broken",
        binaryPath: brokenCandidate.candidate.binaryPath,
        source: brokenCandidate.candidate.source,
        error: brokenCandidate.reason ?? "CloakBrowser 安装文件已损坏，请重新安装。",
      };
    }
    return { phase: "not_installed" };
  }

  async resolveBinaryForAccount(
    provider: AccountBrowserProvider,
    accountId: string,
  ): Promise<{
    build: "local" | "licensed";
    binaryPath: string;
    source: "custom" | "managed" | "cache";
    version?: string | undefined;
    licenseKey: string | undefined;
  }> {
    const config = this.readConfigSync();
    const selection = this.getAccountBuild(provider, accountId);
    const localCandidate = this.findLocalCandidate(config);
    const effectiveBuild: "local" | "licensed" =
      selection === "local" || selection === "licensed"
        ? selection
        : localCandidate
          ? "local"
          : "licensed";

    if (effectiveBuild === "local") {
      if (!localCandidate) {
        throw new Error("该账号已指定使用 CloakBrowser 本地版，但尚未配置本地路径。");
      }
      const status = await this.probeCandidates([localCandidate]);
      if (status.phase !== "installed" || !status.binaryPath) {
        throw new Error(status.error ?? "CloakBrowser 本地版不可用，请检查自定义路径。");
      }
      // Explicit "local" is keyless and must not share the licensed seat queue.
      // "default" preserves legacy behavior for users pointing customBinaryPath at a Pro build.
      const licenseKey = selection === "default"
        ? this.resolveAccountLicenseKey(provider, accountId)
        : undefined;
      return {
        build: "local",
        binaryPath: status.binaryPath,
        source: "custom",
        ...(status.version ? { version: status.version } : {}),
        licenseKey,
      };
    }

    if (this.activeInstallPhase) {
      throw new Error("CloakBrowser 正在安装中，请等待安装完成后再打开。");
    }
    const candidates = await this.findLicensedCandidates();
    const status = await this.probeCandidates(candidates);
    if (status.phase !== "installed" || !status.binaryPath || !status.source || status.source === "custom") {
      throw new Error(status.error ?? "CloakBrowser 授权版尚未安装，请先在设置中下载安装。");
    }
    const licenseKey = this.resolveAccountLicenseKey(provider, accountId);
    if (!licenseKey) {
      throw new Error("尚未配置 CloakBrowser 密钥，请先填写全局密钥或该账号专属密钥。");
    }
    return {
      build: "licensed",
      binaryPath: status.binaryPath,
      source: status.source,
      ...(status.version ? { version: status.version } : {}),
      licenseKey,
    };
  }

  private async verifyBinaryCached(binaryPath: string): Promise<{ ok: boolean; version?: string; reason?: string }> {
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(binaryPath);
    } catch {
      return { ok: false, reason: "找不到 CloakBrowser 可执行文件。" };
    }
    if (!stat.isFile()) {
      return { ok: false, reason: "指定路径不是可执行文件。" };
    }
    const cached = this.probeCache.get(binaryPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return {
        ok: cached.ok,
        ...(cached.version ? { version: cached.version } : {}),
        ...(cached.reason ? { reason: cached.reason } : {}),
      };
    }
    const probed = await this.probeBinary(binaryPath, this.platform);
    this.probeCache.set(binaryPath, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      ...probed,
    });
    return probed;
  }

  async getStatus(forceReprobe = false): Promise<CloakBrowserStatus> {
    if (forceReprobe) this.probeCache.clear();
    const config = this.readConfigSync();
    const activeWindows = this.deps.getActiveWindows?.() ?? [];
    const globalKey = this.resolveGlobalLicenseKey();
    const platformTag = resolveCloakPlatformTag(this.platform, this.arch);
    const base = {
      ...(platformTag ? { platformTag } : {}),
      ...(config.customBinaryPath ? { customBinaryPath: config.customBinaryPath } : {}),
      hasGlobalLicenseKey: Boolean(globalKey),
      ...(config.globalLicenseKeyPreview
        ? { licenseKeyPreview: config.globalLicenseKeyPreview }
        : globalKey
          ? { licenseKeyPreview: maskLicenseKey(globalKey) }
          : {}),
      activeWindows,
    };

    const localCandidate = this.findLocalCandidate(config);
    const localBuild: CloakBrowserBuildStatus = localCandidate
      ? await this.probeCandidates([localCandidate])
      : { phase: "not_installed" };
    const licensedBuild: CloakBrowserBuildStatus = this.activeInstallPhase
      ? { phase: this.activeInstallPhase }
      : await this.probeCandidates(await this.findLicensedCandidates());

    if (this.activeInstallPhase) {
      return {
        ...base,
        phase: this.activeInstallPhase,
        localBuild,
        licensedBuild,
        ...(this.activeProgress ? { progress: this.activeProgress } : {}),
      };
    }

    const primary = localCandidate ? localBuild : licensedBuild;
    if (primary.phase === "installed") {
      return {
        ...base,
        phase: "installed",
        binaryPath: primary.binaryPath,
        source: primary.source,
        version: primary.version,
        localBuild,
        licensedBuild,
        ...(this.lastInstallError ? { error: this.lastInstallError } : {}),
      };
    }

    if (primary.phase === "broken") {
      return {
        ...base,
        phase: "broken",
        binaryPath: primary.binaryPath,
        source: primary.source,
        localBuild,
        licensedBuild,
        error: this.lastInstallError ?? primary.error ?? "CloakBrowser 安装文件已损坏，请重新安装。",
      };
    }

    return {
      ...base,
      phase: "not_installed",
      localBuild,
      licensedBuild,
      ...(this.lastInstallError ? { error: this.lastInstallError } : {}),
    };
  }

  async emitStatus(forceReprobe = false): Promise<CloakBrowserStatus> {
    const status = await this.getStatus(forceReprobe);
    this.deps.onStatusChanged?.(status);
    return status;
  }

  async install(context?: { provider?: AccountBrowserProvider; accountId?: string }): Promise<CloakBrowserStatus> {
    if (this.installPromise) return this.installPromise;
    this.lastInstallError = undefined;
    const controller = new AbortController();
    this.installAbort = controller;

    const licenseKey =
      context?.provider && context?.accountId
        ? this.resolveAccountLicenseKey(context.provider, context.accountId)
        : this.resolveGlobalLicenseKey();

    const run = (async (): Promise<CloakBrowserStatus> => {
      const tmpDir = path.join(this.rootDir, ".tmp", randomUUID());
      try {
        this.activeInstallPhase = "downloading";
        this.activeProgress = { percent: 0, downloadedBytes: 0, stage: "fetching-release" };
        await this.emitStatus();

        const release = this.deps.resolveReleaseAsset
          ? await this.deps.resolveReleaseAsset(this.platform, this.arch, controller.signal, licenseKey)
          : await defaultResolveReleaseAsset(this.fetchImpl, this.platform, this.arch, controller.signal, licenseKey);

        await fsp.mkdir(tmpDir, { recursive: true });
        const archivePath = path.join(tmpDir, release.assetName);

        const downloadResponse = await this.fetchImpl(release.downloadUrl, {
          headers: {
            "User-Agent": "Mori-Desktop",
            ...(release.headers ?? {}),
          },
          redirect: "follow",
          signal: controller.signal,
        });
        if (!downloadResponse.ok || !downloadResponse.body) {
          if (downloadResponse.status === 401 || downloadResponse.status === 403) {
            throw new Error("CloakBrowser 密钥无效或已过期，请检查密钥后重试。");
          }
          throw new Error(`下载 CloakBrowser 安装包失败（HTTP ${downloadResponse.status}）。`);
        }

        const totalHeader = downloadResponse.headers.get("content-length");
        const totalBytes = totalHeader && /^\d+$/u.test(totalHeader) ? Number(totalHeader) : undefined;
        let downloadedBytes = 0;
        let lastBroadcast = 0;
        const hash = createHash("sha256");
        const reader = downloadResponse.body.getReader();

        const self = this;
        const sourceStream = new Readable({
          async read() {
            try {
              const { done, value } = await reader.read();
              if (done) {
                this.push(null);
                return;
              }
              const buf = Buffer.from(value);
              downloadedBytes += buf.length;
              hash.update(buf);
              const now = Date.now();
              if (now - lastBroadcast >= 150) {
                lastBroadcast = now;
                const percent = totalBytes && totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
                self.activeProgress = {
                  percent,
                  downloadedBytes,
                  ...(totalBytes ? { totalBytes } : {}),
                  stage: "downloading",
                };
                void self.emitStatus();
              }
              this.push(buf);
            } catch (error) {
              this.destroy(error instanceof Error ? error : new Error(String(error)));
            }
          },
        });
        await pipeline(sourceStream, fs.createWriteStream(archivePath));

        controller.signal.throwIfAborted();
        const sha256 = hash.digest("hex").toLowerCase();

        if (!release.skipSignatureCheck) {
          this.activeProgress = {
            percent: 100,
            downloadedBytes,
            ...(totalBytes ? { totalBytes } : {}),
            stage: "verifying",
          };
          await this.emitStatus();
          const sumsBase = `${CLOAKBROWSER_BASE_URL}/releases/pro/chromium-v${release.version}`;
          const [manifestResp, sigResp] = await Promise.all([
            this.fetchImpl(`${sumsBase}/SHA256SUMS`, { redirect: "follow", signal: controller.signal }),
            this.fetchImpl(`${sumsBase}/SHA256SUMS.sig`, { redirect: "follow", signal: controller.signal }),
          ]);
          if (!manifestResp.ok || !sigResp.ok) {
            throw new Error(`获取 CloakBrowser 校验签名失败（HTTP ${manifestResp.status}/${sigResp.status}）。`);
          }
          const manifestBytes = new Uint8Array(await manifestResp.arrayBuffer());
          const sigBytes = new Uint8Array(await sigResp.arrayBuffer());
          verifyManifestSignature(manifestBytes, sigBytes);
          const parsedSums = parseSha256Sums(new TextDecoder().decode(manifestBytes));
          if (parsedSums.version && parsedSums.version !== release.version) {
            throw new Error(`CloakBrowser 校验版本不匹配（期望 ${release.version}，清单为 ${parsedSums.version}）。`);
          }
          const expectedHash = parsedSums.hashes.get(release.assetName);
          if (!expectedHash || expectedHash !== sha256) {
            throw new Error("CloakBrowser 安装包 SHA-256 校验失败，文件可能已损坏，请重试。");
          }
        }

        this.activeInstallPhase = "extracting";
        this.activeProgress = {
          percent: 100,
          downloadedBytes,
          ...(totalBytes ? { totalBytes } : {}),
          stage: "extracting",
        };
        await this.emitStatus();

        const extractDir = path.join(tmpDir, "extracted");
        await this.extractArchive(archivePath, extractDir, this.platform);
        controller.signal.throwIfAborted();

        const foundExec = await findExecutableInDir(extractDir, this.platform, 4);
        if (!foundExec) {
          throw new Error("安装包解压后未找到 CloakBrowser 可执行文件。");
        }

        // Normalize directory layout if the archive had a single top-level wrapper folder.
        let payloadDir = extractDir;
        const topEntries = await fsp.readdir(extractDir, { withFileTypes: true });
        if (topEntries.length === 1 && topEntries[0]?.isDirectory() && !topEntries[0].name.endsWith(".app")) {
          payloadDir = path.join(extractDir, topEntries[0].name);
        }

        const safeVersion = release.version.replace(/[^a-zA-Z0-9._-]+/gu, "_");
        const installDirName = `chromium-${safeVersion}`;
        const finalDir = path.join(this.rootDir, installDirName);
        const backupDir = `${finalDir}.bak-${randomUUID()}`;
        const hadExisting = fs.existsSync(finalDir);
        if (hadExisting) {
          await renameDirWithRetry(finalDir, backupDir, this.platform);
        }
        try {
          await renameDirWithRetry(payloadDir, finalDir, this.platform);
        } catch (error) {
          if (hadExisting && fs.existsSync(backupDir) && !fs.existsSync(finalDir)) {
            await renameDirWithRetry(backupDir, finalDir, this.platform).catch(() => {});
          }
          throw error;
        }
        if (hadExisting) {
          await fsp.rm(backupDir, { recursive: true, force: true }).catch(() => {});
        }

        const finalExec = await findExecutableInDir(finalDir, this.platform, 4);
        if (!finalExec) {
          throw new Error("安装目录中未找到 CloakBrowser 可执行文件。");
        }

        if (this.platform === "darwin") {
          await runSubprocess("xattr", ["-dr", "com.apple.quarantine", finalDir]).catch(() => {});
        }
        ensureNativeBinaryExecutable(finalExec, this.platform);

        this.activeProgress = {
          percent: 100,
          downloadedBytes,
          ...(totalBytes ? { totalBytes } : {}),
          stage: "verifying",
        };
        await this.emitStatus();

        this.probeCache.delete(finalExec);
        const probed = await this.verifyBinaryCached(finalExec);
        if (!probed.ok) {
          throw new Error(probed.reason ?? "CloakBrowser 安装校验失败。");
        }

        const executableRelPath = path.relative(this.rootDir, finalExec);
        await this.writeManifest({
          version: probed.version ?? release.version,
          executableRelPath,
          installedAt: new Date().toISOString(),
          assetName: release.assetName,
          sha256,
        });

        // Clean older managed chromium-* directories.
        const rootEntries = await fsp.readdir(this.rootDir, { withFileTypes: true }).catch(() => []);
        for (const entry of rootEntries) {
          if (entry.isDirectory() && /^chromium-/iu.test(entry.name) && entry.name !== installDirName) {
            await fsp.rm(path.join(this.rootDir, entry.name), { recursive: true, force: true }).catch(() => {});
          }
        }

        this.activeInstallPhase = undefined;
        this.activeProgress = undefined;
        this.lastInstallError = undefined;
        return await this.emitStatus(true);
      } catch (error) {
        this.activeInstallPhase = undefined;
        this.activeProgress = undefined;
        const aborted = controller.signal.aborted;
        this.lastInstallError = aborted
          ? undefined
          : error instanceof Error
            ? error.message
            : String(error);
        const status = await this.emitStatus();
        if (aborted) return status;
        throw error;
      } finally {
        this.installAbort = undefined;
        this.installPromise = undefined;
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    })();

    this.installPromise = run;
    return run;
  }

  cancelInstall(): void {
    this.installAbort?.abort();
  }

  async uninstallManaged(): Promise<CloakBrowserStatus> {
    this.cancelInstall();
    const manifest = this.readManifestSync();
    await fsp.unlink(this.manifestFilePath).catch(() => {});
    const entries = await fsp.readdir(this.rootDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory() && (/^chromium-/iu.test(entry.name) || entry.name === ".tmp")) {
        await fsp.rm(path.join(this.rootDir, entry.name), { recursive: true, force: true }).catch(() => {});
      }
    }
    if (manifest) {
      this.probeCache.delete(path.resolve(this.rootDir, manifest.executableRelPath));
    }
    this.lastInstallError = undefined;
    return this.emitStatus(true);
  }

  async setCustomBinaryPath(binaryPath?: string): Promise<CloakBrowserStatus> {
    const config = this.readConfigSync();
    const trimmed = binaryPath?.trim();
    if (trimmed) config.customBinaryPath = trimmed;
    else delete config.customBinaryPath;
    await this.writeConfig(config);
    this.lastInstallError = undefined;
    return this.emitStatus(true);
  }

  async setGlobalLicenseKey(licenseKey: string): Promise<CloakBrowserStatus> {
    const config = this.readConfigSync();
    const trimmed = licenseKey.trim();
    if (trimmed) {
      config.encryptedGlobalLicenseKey = this.deps.secretCodec.encrypt(trimmed);
      config.globalLicenseKeyPreview = maskLicenseKey(trimmed);
    } else {
      delete config.encryptedGlobalLicenseKey;
      delete config.globalLicenseKeyPreview;
    }
    await this.writeConfig(config);
    return this.emitStatus();
  }

  resolveGlobalLicenseKey(): string | undefined {
    const config = this.readConfigSync();
    if (config.encryptedGlobalLicenseKey) {
      try {
        const decrypted = this.deps.secretCodec.decrypt(config.encryptedGlobalLicenseKey).trim();
        if (decrypted) return decrypted;
      } catch {
        // fall through
      }
    }
    const envKey = process.env.CLOAKBROWSER_LICENSE_KEY?.trim();
    if (envKey) return envKey;
    try {
      const fileKey = fs.readFileSync(path.join(this.cacheDir, "license.key"), "utf8").trim();
      if (fileKey) return fileKey;
    } catch {
      // ignore
    }
    return undefined;
  }

  resolveAccountLicenseKey(provider: AccountBrowserProvider, accountId: string): string | undefined {
    const config = this.readConfigSync();
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    const entry = config.accounts[key];
    if (entry?.encryptedLicenseKey) {
      try {
        const decrypted = this.deps.secretCodec.decrypt(entry.encryptedLicenseKey).trim();
        if (decrypted) return decrypted;
      } catch {
        // fall through to global key
      }
    }
    return this.resolveGlobalLicenseKey();
  }

  private toPreference(entry: StoredAccountEntry | undefined): AccountWebBrowserPreference {
    return {
      engine: entry?.engine ?? "builtin",
      ...(entry?.build ? { build: entry.build } : {}),
      hasCustomLicenseKey: Boolean(entry?.encryptedLicenseKey),
      ...(entry?.licenseKeyPreview ? { customLicenseKeyPreview: entry.licenseKeyPreview } : {}),
    };
  }

  getAccountPreferences(): AccountWebBrowserPreferencesMap {
    const config = this.readConfigSync();
    const result: AccountWebBrowserPreferencesMap = {};
    for (const [key, entry] of Object.entries(config.accounts)) {
      result[key] = this.toPreference(entry);
    }
    return result;
  }

  getAccountEngine(provider: AccountBrowserProvider, accountId: string): AccountWebBrowserEngine {
    const config = this.readConfigSync();
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    return config.accounts[key]?.engine ?? "builtin";
  }

  getAccountBuild(provider: AccountBrowserProvider, accountId: string): CloakBrowserBuildSelection {
    const config = this.readConfigSync();
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    return config.accounts[key]?.build ?? "default";
  }

  async setAccountEngine(
    provider: AccountBrowserProvider,
    accountId: string,
    engine: AccountWebBrowserEngine,
  ): Promise<AccountWebBrowserPreference> {
    const config = this.readConfigSync();
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    const prev = config.accounts[key];
    const next: StoredAccountEntry = {
      ...(prev ?? {}),
      engine,
    };
    config.accounts[key] = next;
    await this.writeConfig(config);
    return this.toPreference(next);
  }

  async setAccountBuild(
    provider: AccountBrowserProvider,
    accountId: string,
    build: CloakBrowserBuildSelection,
  ): Promise<AccountWebBrowserPreference> {
    const config = this.readConfigSync();
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    const prev = config.accounts[key] ?? { engine: "builtin" as AccountWebBrowserEngine };
    const next: StoredAccountEntry = {
      engine: prev.engine,
      ...(build !== "default" ? { build } : {}),
      ...(prev.encryptedLicenseKey ? { encryptedLicenseKey: prev.encryptedLicenseKey } : {}),
      ...(prev.licenseKeyPreview ? { licenseKeyPreview: prev.licenseKeyPreview } : {}),
    };
    config.accounts[key] = next;
    await this.writeConfig(config);
    return this.toPreference(next);
  }

  async setAccountLicenseKey(
    provider: AccountBrowserProvider,
    accountId: string,
    licenseKey: string,
  ): Promise<AccountWebBrowserPreference> {
    const config = this.readConfigSync();
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    const prev = config.accounts[key] ?? { engine: "builtin" as AccountWebBrowserEngine };
    const trimmed = licenseKey.trim();
    const next: StoredAccountEntry = {
      engine: prev.engine,
      ...(prev.build ? { build: prev.build } : {}),
    };
    if (trimmed) {
      next.encryptedLicenseKey = this.deps.secretCodec.encrypt(trimmed);
      next.licenseKeyPreview = maskLicenseKey(trimmed);
    }
    config.accounts[key] = next;
    await this.writeConfig(config);
    return this.toPreference(next);
  }

  async removeAccountPreference(provider: AccountBrowserProvider, accountId: string): Promise<void> {
    const config = this.readConfigSync();
    const key = accountWebBrowserPreferenceKey(provider, accountId);
    if (!(key in config.accounts)) return;
    delete config.accounts[key];
    await this.writeConfig(config);
  }
}
