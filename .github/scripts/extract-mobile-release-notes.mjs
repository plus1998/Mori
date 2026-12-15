#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

async function runCli() {
  const tag = process.env.MOBILE_RELEASE_TAG?.trim();
  const version = process.env.MOBILE_RELEASE_VERSION?.trim();
  if (!tag || !version) {
    throw new Error("MOBILE_RELEASE_TAG and MOBILE_RELEASE_VERSION are required.");
  }

  const changelogPath = process.env.CHANGELOG_PATH?.trim() || "CHANGELOG.md";
  const outputPath = process.env.RELEASE_NOTES_OUTPUT?.trim() || "mobile-release-notes.md";

  let notes = "";
  try {
    const changelog = await readFile(changelogPath, "utf8");
    notes =
      extractSection(changelog, tag) ||
      extractSection(changelog, `mobile-v${version}`) ||
      extractSection(changelog, `v${version}`) ||
      extractSection(changelog, version);
  } catch {
    // CHANGELOG.md may not contain a mobile section yet.
  }

  if (!notes) {
    notes = readTagAnnotation(tag);
  }

  if (!notes) {
    notes = buildCommitSummary(tag);
  }

  if (!notes) {
    notes = `- Mori Mobile ${tag}`;
  }

  await writeFile(outputPath, `${notes.trim()}\n`, "utf8");
  console.log(`Wrote mobile release notes for ${tag} to ${outputPath} (${notes.length} characters).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli();
}

export function extractSection(markdown, target) {
  const normalizedTarget = target.trim();
  const lines = markdown.split(/\r?\n/);
  let start = -1;

  for (let index = 0; index < lines.length; index += 1) {
    const heading = /^##\s+([\w.+-]+)\s*$/.exec(lines[index]);
    if (!heading) {
      continue;
    }

    const sectionHeading = heading[1].trim();
    if (start === -1) {
      if (sectionHeading === normalizedTarget) {
        start = index + 1;
      }
      continue;
    }

    return lines.slice(start, index).join("\n").trim();
  }

  return start === -1 ? "" : lines.slice(start).join("\n").trim();
}

function readTagAnnotation(tagName) {
  try {
    const content = execFileSync(
      "git",
      ["for-each-ref", "--format=%(contents)", `refs/tags/${tagName}`],
      { encoding: "utf8" },
    ).trim();
    return content;
  } catch {
    return "";
  }
}

function buildCommitSummary(currentTag) {
  try {
    const allTags = execFileSync(
      "git",
      ["tag", "--list", "mobile-v*", "--sort=-creatordate"],
      { encoding: "utf8" },
    )
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const previousTag = allTags.find((candidate) => candidate !== currentTag);
    const range = previousTag ? `${previousTag}..${currentTag}` : `${currentTag}~20..${currentTag}`;
    const log = execFileSync(
      "git",
      ["log", range, "--no-merges", "--pretty=format:- %s", "--", "apps/mobile"],
      { encoding: "utf8" },
    ).trim();
    return log;
  } catch {
    return "";
  }
}
