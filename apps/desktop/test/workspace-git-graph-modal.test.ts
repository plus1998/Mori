import { expect, test } from "bun:test";
import {
  buildCommitRefBadges,
  formatCommitTimestamp,
  formatFileStatusLetter,
} from "../src/renderer/WorkspaceGitGraphModal";

test("buildCommitRefBadges: HEAD branch badge uses first branch", () => {
  expect(
    buildCommitRefBadges({ isHead: true, branches: ["main", "dev"], remoteBranches: [], tags: [] }),
  ).toEqual([
    { kind: "head", label: "main" },
    { kind: "branch", label: "dev" },
  ]);
});

test("buildCommitRefBadges: detached HEAD shows HEAD", () => {
  expect(buildCommitRefBadges({ isHead: true, branches: [], remoteBranches: [], tags: [] })).toEqual([
    { kind: "head", label: "HEAD" },
  ]);
});

test("buildCommitRefBadges: local + remote + tags, de-duplicated", () => {
  expect(
    buildCommitRefBadges({
      isHead: false,
      branches: ["feature", "feature"],
      remoteBranches: ["origin/feature", "origin/feature"],
      tags: ["v1.0", "v1.0"],
    }),
  ).toEqual([
    { kind: "branch", label: "feature" },
    { kind: "remote", label: "origin/feature" },
    { kind: "tag", label: "v1.0" },
  ]);
});

test("buildCommitRefBadges: legacy decorations fallback only when no structured refs", () => {
  expect(
    buildCommitRefBadges({ branches: [], remoteBranches: [], tags: [], decorations: ["HEAD -> main", "v1"] }),
  ).toEqual([
    { kind: "decoration", label: "HEAD -> main" },
    { kind: "decoration", label: "v1" },
  ]);
  expect(
    buildCommitRefBadges({ branches: ["main"], remoteBranches: [], tags: [], decorations: ["ignored"] }),
  ).toEqual([{ kind: "branch", label: "main" }]);
});

test("buildCommitRefBadges: empty when no refs at all", () => {
  expect(buildCommitRefBadges({})).toEqual([]);
});

test("formatCommitTimestamp: valid ISO formats, invalid/empty falls back", () => {
  const formatted = formatCommitTimestamp("2024-01-02T03:04:05.000Z", "2 days ago");
  expect(formatted).not.toBe("2 days ago");
  expect(formatted.length).toBeGreaterThan(0);
  expect(formatCommitTimestamp(undefined, "2 days ago")).toBe("2 days ago");
  expect(formatCommitTimestamp("", "2 days ago")).toBe("2 days ago");
  expect(formatCommitTimestamp("not-a-date", "2 days ago")).toBe("2 days ago");
});

test("formatFileStatusLetter maps all statuses", () => {
  expect(formatFileStatusLetter("added")).toBe("A");
  expect(formatFileStatusLetter("modified")).toBe("M");
  expect(formatFileStatusLetter("deleted")).toBe("D");
  expect(formatFileStatusLetter("renamed")).toBe("R");
  expect(formatFileStatusLetter("copied")).toBe("C");
  expect(formatFileStatusLetter("other")).toBe("?");
});
