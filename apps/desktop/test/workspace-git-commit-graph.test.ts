import { expect, test } from "bun:test";
import { i18nCatalogs } from "../src/shared/i18n-catalogs";
import type { GitCommitRecord } from "../src/shared/ipc";
import { pickCompactRefSummary } from "../src/renderer/WorkspaceGitCommitGraph";

const base: GitCommitRecord = {
  sha: "abc123",
  shortSha: "abc123",
  subject: "test",
  author: "A",
  relativeDate: "now",
  decorations: [],
  tags: [],
  parents: [],
};

test("HEAD branch wins over other refs", () => {
  const r = pickCompactRefSummary({ ...base, isHead: true, branches: ["main", "dev"], tags: ["v1"], remoteBranches: ["origin/main"], decorations: ["HEAD -> main"] });
  expect(r.primary).toEqual({ label: "main", kind: "head" });
  expect(r.overflowCount).toBe(2); // dev + v1
});

test("local branch beats tag/remote/decoration", () => {
  const r = pickCompactRefSummary({ ...base, branches: ["dev"], tags: ["v1"], remoteBranches: ["origin/dev"], decorations: ["dev"] });
  expect(r.primary).toEqual({ label: "dev", kind: "branch" });
  expect(r.overflowCount).toBe(1);
});

test("tag beats remote and decoration", () => {
  const r = pickCompactRefSummary({ ...base, tags: ["v1", "v2"], remoteBranches: ["origin/main"], decorations: ["v1"] });
  expect(r.primary).toEqual({ label: "v1", kind: "tag" });
  expect(r.overflowCount).toBe(1);
});

test("remote beats decoration; branches+tags all overflow", () => {
  const r = pickCompactRefSummary({ ...base, remoteBranches: ["origin/main"], decorations: ["origin/main"] });
  expect(r.primary).toEqual({ label: "origin/main", kind: "remote" });
  expect(r.overflowCount).toBe(0);
});

test("decoration fallback and empty", () => {
  expect(pickCompactRefSummary({ ...base, decorations: ["HEAD"] }).primary).toEqual({ label: "HEAD", kind: "decoration" });
  expect(pickCompactRefSummary(base)).toEqual({ primary: undefined, overflowCount: 0 });
});

test("i18n keys present and non-empty in both locales", () => {
  const keys = ["expandGraph","graphModalTitle","scopeAll","scopeCurrent","templateMetro","templateBlackarrow","densityCompact","densityStandard","densityRelaxed","searchPlaceholder","commitCount_one","commitCount_other","commitCountFiltered_one","commitCountFiltered_other","loadMore","refreshGraph","copySha","copied","detailTitle","detailLoading","detailLoadFailed","detailParents","detailAuthor","detailDate","detailFiles","detailNoFiles","detailBinary","detailNoMatch","mergeCommit"];
  for (const lang of ["zh-CN", "en-US"] as const) {
    for (const k of keys) {
      const v = i18nCatalogs[lang].translation[`workspaceGit.${k}` as keyof typeof i18nCatalogs["zh-CN"]["translation"]];
      expect(typeof v).toBe("string");
      expect(String(v).trim().length).toBeGreaterThan(0);
    }
  }
});
