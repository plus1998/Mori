#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const EXPECTED_ABIS = ["arm64-v8a", "armeabi-v7a", "x86_64"];
// Matches Flutter Gradle Plugin's `--split-per-abi` versionCode offset formula.
const ABI_VERSION_CODE_OFFSETS = {
  "armeabi-v7a": 1000,
  "arm64-v8a": 2000,
  x86_64: 4000,
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const version = requiredArg(args, "version");
  const buildNumber = Number.parseInt(requiredArg(args, "build-number"), 10);
  if (!Number.isFinite(buildNumber) || buildNumber <= 0) {
    throw new Error(`Invalid --build-number: ${args["build-number"]}`);
  }
  const tag = requiredArg(args, "tag");
  const channel = requiredArg(args, "channel");
  const repository = requiredArg(args, "repository");
  const apkDir = requiredArg(args, "apk-dir");
  const outputDir = requiredArg(args, "output");
  const feedOutputDir = requiredArg(args, "feed-output");
  const releaseNotesPath = requiredArg(args, "release-notes");
  const previousFeedPath = args["previous-feed"] || "";
  const previousApkPath = args["previous-arm64-apk"] || "";
  const tempDir = args["temp-dir"] || path.join(outputDir, "..", "mobile-patch-verify");

  await mkdir(outputDir, { recursive: true });
  await mkdir(feedOutputDir, { recursive: true });

  const releaseNotes = (await readFile(releaseNotesPath, "utf8")).trim();
  const baseDownloadUrl = `https://github.com/${repository}/releases/download/${tag}`;

  const abis = {};
  const checksumEntries = [];
  let newArm64Path = "";
  let newArm64Sha256 = "";
  let newArm64Size = 0;

  for (const abi of EXPECTED_ABIS) {
    const sourcePath = path.join(apkDir, `app-${abi}-prod-release.apk`);
    const fileStat = await stat(sourcePath).catch(() => null);
    if (!fileStat || !fileStat.isFile()) {
      throw new Error(`Expected split APK not found: ${sourcePath}`);
    }

    const assetName = `mori-mobile-${version}-android-${abi}.apk`;
    const destPath = path.join(outputDir, assetName);
    await copyFile(sourcePath, destPath);

    const sha256 = await sha256File(destPath);
    const abiVersionCode = (ABI_VERSION_CODE_OFFSETS[abi] ?? 0) + buildNumber;
    abis[abi] = {
      versionCode: abiVersionCode,
      apkUrl: `${baseDownloadUrl}/${assetName}`,
      apkSize: fileStat.size,
      apkSha256: sha256,
    };
    checksumEntries.push({ sha256, filename: assetName });

    if (abi === "arm64-v8a") {
      newArm64Path = destPath;
      newArm64Sha256 = sha256;
      newArm64Size = fileStat.size;
    }
  }

  const patches = [];
  if (previousFeedPath && previousApkPath) {
    const previousFeed = await tryReadJson(previousFeedPath);
    const previousApkStat = await stat(previousApkPath).catch(() => null);
    const prevArm64 = previousFeed?.abis?.["arm64-v8a"];

    if (previousFeed && previousApkStat?.isFile() && prevArm64?.apkSha256) {
      const actualPrevSha256 = await sha256File(previousApkPath);
      if (actualPrevSha256 !== prevArm64.apkSha256.toLowerCase()) {
        throw new Error(
          `Previous arm64-v8a APK SHA-256 mismatch: expected ${prevArm64.apkSha256}, got ${actualPrevSha256}`,
        );
      }

      if (actualPrevSha256 === newArm64Sha256) {
        console.log("Skipping bsdiff patch generation because arm64-v8a APK SHA-256 is unchanged.");
      } else {
        const fromVersion = String(previousFeed.version || "").trim();
        const fromBuildNumber = Number.parseInt(String(previousFeed.buildNumber || 0), 10);
        if (!fromVersion || !Number.isFinite(fromBuildNumber) || fromBuildNumber <= 0) {
          console.log("Skipping bsdiff patch generation because previous feed lacks version/buildNumber.");
        } else {
          const patchFilename =
            fromVersion === version
              ? `mori-mobile-${version}-b${buildNumber}-from-${fromVersion}-b${fromBuildNumber}-arm64-v8a.patch`
              : `mori-mobile-${version}-from-${fromVersion}-arm64-v8a.patch`;
          const patchPath = path.join(outputDir, patchFilename);

          console.log(
            `Generating bsdiff patch ${patchFilename} from ${fromVersion} (${fromBuildNumber}) to ${version} (${buildNumber})...`,
          );
          execFileSync("bsdiff", [previousApkPath, newArm64Path, patchPath], {
            stdio: "inherit",
          });

          // Verify patch round-trip before publishing.
          await mkdir(tempDir, { recursive: true });
          const reconstructedPath = path.join(tempDir, "reconstructed-arm64-v8a.apk");
          try {
            execFileSync("bspatch", [previousApkPath, reconstructedPath, patchPath], {
              stdio: "inherit",
            });
            const reconstructedSha256 = await sha256File(reconstructedPath);
            if (reconstructedSha256 !== newArm64Sha256) {
              throw new Error(
                `bspatch verification failed: expected ${newArm64Sha256}, got ${reconstructedSha256}`,
              );
            }
          } finally {
            await rm(tempDir, { recursive: true, force: true });
          }

          const patchStat = await stat(patchPath);
          if (patchStat.size >= newArm64Size) {
            console.log(
              `Discarding patch (${patchStat.size} bytes) because it is not smaller than full APK (${newArm64Size} bytes).`,
            );
            await rm(patchPath, { force: true });
          } else {
            const patchSha256 = await sha256File(patchPath);
            checksumEntries.push({ sha256: patchSha256, filename: patchFilename });
            patches.push({
              abi: "arm64-v8a",
              fromVersion,
              fromBuildNumber,
              fromSha256: actualPrevSha256,
              patchUrl: `${baseDownloadUrl}/${patchFilename}`,
              patchSize: patchStat.size,
              patchSha256,
              targetSha256: newArm64Sha256,
            });
            console.log(
              `Verified bsdiff patch: ${patchFilename} (${patchStat.size} bytes vs full ${newArm64Size} bytes).`,
            );
          }
        }
      }
    } else {
      console.log("No previous arm64-v8a baseline found; publishing full split APKs only.");
    }
  } else {
    console.log("No previous baseline provided; publishing full split APKs only.");
  }

  checksumEntries.sort((a, b) => a.filename.localeCompare(b.filename));
  const checksumText = `${checksumEntries.map((entry) => `${entry.sha256}  ${entry.filename}`).join("\n")}\n`;
  await writeFile(path.join(outputDir, "SHA256SUMS"), checksumText, "utf8");

  const feed = {
    schemaVersion: 1,
    version,
    buildNumber,
    tag,
    channel,
    publishedAt: new Date().toISOString(),
    releaseNotes,
    abis,
    patches,
  };
  await writeFile(
    path.join(feedOutputDir, "mobile-update.json"),
    `${JSON.stringify(feed, null, 2)}\n`,
    "utf8",
  );

  console.log(
    `Assembled ${checksumEntries.length} mobile release asset(s) and wrote mobile-update.json (${patches.length} patch(es)).`,
  );
}

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const key = token.slice(2);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    result[key] = value;
    index += 1;
  }
  return result;
}

function requiredArg(args, key) {
  const value = args[key]?.trim();
  if (!value) {
    throw new Error(`--${key} is required.`);
  }
  return value;
}

async function tryReadJson(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", resolve);
  });
  return hash.digest("hex").toLowerCase();
}

await main();
