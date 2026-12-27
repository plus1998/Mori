import { expect, test } from "bun:test";
import type { GitCommitRecord } from "../src/shared/ipc";
import {
  MODAL_PREFETCH_THRESHOLD_ROWS,
  appendUniqueGitCommits,
  buildCommitRefBadges,
  formatCommitTimestamp,
  formatFileStatusLetter,
  shouldPrefetchNextCommitPage,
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

function makeCommit(sha: string): GitCommitRecord {
  return {
    sha,
    shortSha: sha.slice(0, 7),
    subject: `commit ${sha}`,
    author: "dev",
    relativeDate: "1m ago",
    decorations: [],
    tags: [],
  };
}

test("appendUniqueGitCommits preserves existing order and skips overlapping shas", () => {
  const existing = [makeCommit("aaa1111"), makeCommit("bbb2222")];
  const next = appendUniqueGitCommits(existing, [
    makeCommit("bbb2222"),
    makeCommit("ccc3333"),
    makeCommit("ccc3333"),
  ]);
  expect(next.map((c) => c.sha)).toEqual(["aaa1111", "bbb2222", "ccc3333"]);

  const unchanged = appendUniqueGitCommits(existing, [makeCommit("aaa1111")]);
  expect(unchanged).toBe(existing);
});

test("shouldPrefetchNextCommitPage triggers ahead of the bottom and respects guards", () => {
  const base = {
    rowCount: 80,
    hasMore: true,
    loading: false,
    loadingMore: false,
    hasLoadMoreError: false,
    isFiltering: false,
    scrollTop: 0,
  };

  expect(
    shouldPrefetchNextCommitPage({
      ...base,
      lastVirtualIndex: 80 - MODAL_PREFETCH_THRESHOLD_ROWS - 1,
    }),
  ).toBe(false);

  expect(
    shouldPrefetchNextCommitPage({
      ...base,
      lastVirtualIndex: 80 - MODAL_PREFETCH_THRESHOLD_ROWS,
    }),
  ).toBe(true);

  expect(
    shouldPrefetchNextCommitPage({
      ...base,
      lastVirtualIndex: 79,
      hasMore: false,
    }),
  ).toBe(false);

  expect(
    shouldPrefetchNextCommitPage({
      ...base,
      lastVirtualIndex: 79,
      loadingMore: true,
    }),
  ).toBe(false);

  expect(
    shouldPrefetchNextCommitPage({
      ...base,
      lastVirtualIndex: 79,
      hasLoadMoreError: true,
    }),
  ).toBe(false);

  // In filtered mode, do not auto-fetch an unbounded number of pages while unscrolled.
  expect(
    shouldPrefetchNextCommitPage({
      ...base,
      rowCount: 3,
      lastVirtualIndex: 2,
      isFiltering: true,
      scrollTop: 0,
    }),
  ).toBe(false);

  expect(
    shouldPrefetchNextCommitPage({
      ...base,
      rowCount: 40,
      lastVirtualIndex: 30,
      isFiltering: true,
      scrollTop: 240,
    }),
  ).toBe(true);
});
