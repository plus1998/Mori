#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

function runCli() {
  const tag = process.env.GITHUB_REF_NAME?.trim();
  const eventName = process.env.GITHUB_EVENT_NAME?.trim();
  const headSha = git(["rev-parse", "HEAD"]);
  const sha = eventName === "workflow_dispatch" ? headSha : process.env.GITHUB_SHA?.trim();

  if (!tag || !sha) {
    throw new Error("GITHUB_REF_NAME and a resolvable commit SHA are required.");
  }

  const parsed = parseMobileReleaseTag(tag);
  const taggedSha = git(["rev-parse", `${tag}^{commit}`]);
  if (taggedSha !== sha) {
    throw new Error(`Tag ${tag} resolves to ${taggedSha}, but current commit is ${sha}.`);
  }

  const pubspecBuildNumber = readPubspecBuildNumber(
    process.env.MOBILE_PUBSPEC_PATH?.trim() || path.join("apps", "mobile", "pubspec.yaml"),
  );
  const runNumber = parsePositiveInt(process.env.GITHUB_RUN_NUMBER, 1);
  const previousBuildNumber = parseNonNegativeInt(process.env.PREVIOUS_MOBILE_BUILD_NUMBER, 0);
  const buildNumber = computeStrictBuildNumber({
    pubspecBuildNumber,
    runNumber,
    previousBuildNumber,
  });

  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    appendFileSync(
      output,
      [
        `tag=${tag}`,
        `version=${parsed.version}`,
        `channel=${parsed.channel}`,
        `build_number=${buildNumber}`,
        "",
      ].join("\n"),
      "utf8",
    );
  }

  console.log(
    `Validated mobile release ${tag}: version=${parsed.version}, channel=${parsed.channel}, buildNumber=${buildNumber} (pubspec=${pubspecBuildNumber}, run=${runNumber}, prev=${previousBuildNumber})`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}

export function parseMobileReleaseTag(rawTag) {
  const betaMatch = /^mobile-v(\d+\.\d+\.\d+)-beta\.(\d+)$/.exec(rawTag);
  if (betaMatch) {
    return {
      tag: rawTag,
      version: `${betaMatch[1]}-beta.${betaMatch[2]}`,
      channel: "beta",
    };
  }
  const stableMatch = /^mobile-v(\d+\.\d+\.\d+)$/.exec(rawTag);
  if (stableMatch) {
    return {
      tag: rawTag,
      version: stableMatch[1],
      channel: "latest",
    };
  }
  throw new Error(
    `Unsupported mobile release tag: ${rawTag}. Expected mobile-vX.Y.Z or mobile-vX.Y.Z-beta.N.`,
  );
}

export function readPubspecBuildNumber(pubspecPath) {
  const content = readFileSync(pubspecPath, "utf8");
  const match = /^\s*version:\s*[^+\s]+\+(\d+)\s*$/m.exec(content);
  if (!match) {
    return 1;
  }
  return parsePositiveInt(match[1], 1);
}

export function computeStrictBuildNumber({
  pubspecBuildNumber,
  runNumber,
  previousBuildNumber,
}) {
  const floor = Math.max(
    parsePositiveInt(pubspecBuildNumber, 1),
    parsePositiveInt(runNumber, 1),
  );
  const prev = parseNonNegativeInt(previousBuildNumber, 0);
  return Math.max(floor, prev + 1);
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}
