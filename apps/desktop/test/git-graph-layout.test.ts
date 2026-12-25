import { expect, test } from "bun:test";
import {
  GIT_GRAPH_TEMPLATES,
  buildGitGraphRowGeometry,
  computeGitGraphLayout,
  extendGitGraphTemplate,
  filterGitGraphCommits,
  resolveGitGraphMetrics,
  resolveGitGraphRailWidth,
  type GitGraphCommitInput,
} from "../src/renderer/git-graph-layout";

function c(
  sha: string,
  parents: string[] | undefined,
  extra: Partial<GitGraphCommitInput> = {},
): GitGraphCommitInput {
  return {
    sha,
    shortSha: sha.slice(0, 7),
    subject: `commit ${sha}`,
    author: "Alice",
    relativeDate: "1 hour ago",
    decorations: [],
    tags: [],
    ...(parents !== undefined ? { parents } : {}),
    ...extra,
  };
}

test("linear history: single lane, consistent color, root has no outgoing", () => {
  const layout = computeGitGraphLayout([c("c3", ["c2"]), c("c2", ["c1"]), c("c1", [])]);
  expect(layout.maxLanes).toBe(1);
  expect(layout.rows.map((r) => r.lane)).toEqual([0, 0, 0]);
  expect(layout.rows.map((r) => r.colorIndex)).toEqual([0, 0, 0]);
  expect(layout.rows[0]!.hasIncomingStraight).toBe(false);
  expect(layout.rows[0]!.hasOutgoingStraight).toBe(true);
  expect(layout.rows[2]!.isRootCommit).toBe(true);
  expect(layout.rows[2]!.hasOutgoingStraight).toBe(false);
  expect(layout.rows[2]!.bottomCurves).toEqual([]);
  expect(layout.shaToRowIndex.get("c2")).toBe(1);
});

test("undefined parents falls back to linear next commit; explicit [] is root", () => {
  const layout = computeGitGraphLayout([c("a", undefined), c("b", undefined)]);
  expect(layout.rows[0]!.hasOutgoingStraight).toBe(true);
  expect(layout.rows[1]!.isRootCommit).toBe(true);
  expect(layout.rows[1]!.hasOutgoingStraight).toBe(false);
});

test("branch fork and merge: top/bottom curves, merge flag, lane reuse", () => {
  const layout = computeGitGraphLayout([
    c("m3", ["m2", "f2"]),
    c("m2", ["m1"]),
    c("f2", ["f1"]),
    c("f1", ["m1"]),
    c("m1", []),
  ]);
  const merge = layout.rows[0]!;
  expect(merge.isMergeCommit).toBe(true);
  expect(merge.bottomCurves).toHaveLength(1);
  expect(merge.bottomCurves[0]!.isMerge).toBe(true);
  expect(merge.bottomCurves[0]!.fromLane).toBe(0);
  expect(merge.bottomCurves[0]!.toLane).toBe(1);
  const f1 = layout.rows[3]!;
  expect(f1.bottomCurves).toHaveLength(1);
  expect(f1.bottomCurves[0]!.toLane).toBe(0);
  expect(f1.hasOutgoingStraight).toBe(false);
  const m1 = layout.rows[4]!;
  expect(m1.topCurves).toHaveLength(0);
  expect(m1.hasIncomingStraight).toBe(true);
  expect(layout.maxLanes).toBe(2);
  expect(layout.rows[1]!.lane).not.toBe(layout.rows[2]!.lane);
});

test("octopus merge with 3 parents", () => {
  const layout = computeGitGraphLayout([
    c("oct", ["a1", "b1", "c1"]),
    c("a1", ["root"]),
    c("b1", ["root"]),
    c("c1", ["root"]),
    c("root", []),
  ]);
  expect(layout.rows[0]!.isMergeCommit).toBe(true);
  expect(layout.rows[0]!.bottomCurves).toHaveLength(2);
  expect(layout.rows[0]!.bottomCurves.every((s) => s.isMerge)).toBe(true);
  expect(layout.maxLanes).toBe(3);
  for (const idx of [2, 3]) {
    expect(layout.rows[idx]!.bottomCurves).toHaveLength(1);
    expect(layout.rows[idx]!.bottomCurves[0]!.toLane).toBe(0);
  }
});

test("pagination truncation: parent not loaded still extends downward", () => {
  const layout = computeGitGraphLayout([c("head", ["missing-parent"]), c("other", ["head"])]);
  expect(layout.rows[0]!.hasOutgoingStraight).toBe(true);
  expect(layout.rows[0]!.bottomCurves).toHaveLength(0);
});

test("templates, density metrics, extend", () => {
  expect(GIT_GRAPH_TEMPLATES.metro.curveStyle).toBe("bezier");
  expect(GIT_GRAPH_TEMPLATES.metro.useNeutralLines).toBe(false);
  expect(GIT_GRAPH_TEMPLATES.blackarrow.curveStyle).toBe("arrow");
  expect(GIT_GRAPH_TEMPLATES.blackarrow.useNeutralLines).toBe(true);
  expect(GIT_GRAPH_TEMPLATES.metro.colors.length).toBeGreaterThanOrEqual(8);

  expect(resolveGitGraphMetrics("metro", "compact")).toMatchObject({
    rowHeight: 26,
    laneSpacing: 12,
    dotRadius: 3.5,
    lineWidth: 2,
  });
  expect(resolveGitGraphMetrics("metro", "standard")).toMatchObject({
    rowHeight: 38,
    laneSpacing: 18,
    dotRadius: 5,
    lineWidth: 2.5,
  });
  expect(resolveGitGraphMetrics("metro", "relaxed")).toMatchObject({
    rowHeight: 48,
    laneSpacing: 22,
    dotRadius: 6,
    lineWidth: 3,
  });

  const ext = extendGitGraphTemplate("metro", { dotRadius: 9, colors: ["#111111"] });
  expect(ext.dotRadius).toBe(9);
  expect(ext.colors).toEqual(["#111111"]);
  expect(ext.id).toBe("metro");
  expect(GIT_GRAPH_TEMPLATES.metro.dotRadius).toBe(5);
  const ext2 = extendGitGraphTemplate(GIT_GRAPH_TEMPLATES.blackarrow, { lineWidth: 4 });
  expect(ext2.lineWidth).toBe(4);
  expect(ext2.curveStyle).toBe("arrow");
});

test("geometry: bezier paths, aligned totalLanes width, maxVisibleLanes clamping", () => {
  const layout = computeGitGraphLayout([
    c("m3", ["m2", "f2"]),
    c("m2", ["m1"]),
    c("f2", ["f1"]),
    c("f1", ["m1"]),
    c("m1", []),
  ]);
  const cfg = resolveGitGraphMetrics("metro", "standard");
  const geo = buildGitGraphRowGeometry(layout.rows[0]!, cfg, undefined, layout.maxLanes);
  const rootGeo = buildGitGraphRowGeometry(layout.rows[4]!, cfg, undefined, layout.maxLanes);
  expect(geo.width).toBe(rootGeo.width);
  expect(geo.width).toBe(resolveGitGraphRailWidth(layout.maxLanes, cfg));
  expect(geo.height).toBe(38);
  expect(geo.cy).toBe(19);
  expect(geo.cx).toBe(cfg.paddingLeft);
  expect(geo.curves).toHaveLength(1);
  expect(geo.curves[0]!.d).toMatch(/^M \d+ 19 C \d+ 28\.5 \d+ 28\.5 \d+ 38$/);
  expect(geo.dot.r).toBe(5);
  expect(geo.dot.innerR).toBe(cfg.mergeDotInnerRadius);
  expect(geo.dot.isMerge).toBe(true);

  const clamped = buildGitGraphRowGeometry(layout.rows[2]!, cfg, 1, layout.maxLanes);
  expect(clamped.cx).toBe(cfg.paddingLeft);
  expect(clamped.width).toBe(resolveGitGraphRailWidth(1, cfg));
});

test("geometry: blackarrow uses neutral lines and arrowPoints", () => {
  const layout = computeGitGraphLayout([
    c("m3", ["m2", "f2"]),
    c("m2", ["m1"]),
    c("f2", ["f1"]),
    c("f1", ["m1"]),
    c("m1", []),
  ]);
  const cfg = resolveGitGraphMetrics("blackarrow", "standard");
  const geo = buildGitGraphRowGeometry(layout.rows[0]!, cfg, undefined, layout.maxLanes);
  expect(geo.curves[0]!.d).toMatch(/^M \d+ 19 L \d+ 38$/);
  expect(geo.curves[0]!.arrowPoints).toBeDefined();
  expect(geo.curves[0]!.arrowPoints!.split(" ")).toHaveLength(3);
  expect(geo.curves[0]!.color).toBe("currentColor");
  expect(geo.dot.fill).toBe(cfg.colors[0]);
});

test("filterGitGraphCommits", () => {
  const commits = [
    c("abc1234", [], { subject: "Fix login bug", author: "Alice", tags: ["v1.0"], branches: ["main"] }),
    c("def5678", [], { subject: "Add feature", author: "Bob", remoteBranches: ["origin/dev"] }),
  ];
  expect(filterGitGraphCommits(commits, "")).toBe(commits);
  expect(filterGitGraphCommits(commits, "  ")).toBe(commits);
  expect(filterGitGraphCommits(commits, "LOGIN").map((x) => x.sha)).toEqual(["abc1234"]);
  expect(filterGitGraphCommits(commits, "bob").map((x) => x.sha)).toEqual(["def5678"]);
  expect(filterGitGraphCommits(commits, "v1.0").map((x) => x.sha)).toEqual(["abc1234"]);
  expect(filterGitGraphCommits(commits, "origin/dev").map((x) => x.sha)).toEqual(["def5678"]);
  expect(filterGitGraphCommits(commits, "def").map((x) => x.sha)).toEqual(["def5678"]);
  expect(filterGitGraphCommits(commits, "nope")).toEqual([]);
});

test("performance: 2000 commits with frequent forks/merges < 100ms", () => {
  const commits: GitGraphCommitInput[] = [];
  for (let i = 1999; i >= 0; i -= 1) {
    const sha = `m${i}`;
    if (i % 5 === 4 && i >= 2) {
      const side = `s${i}`;
      commits.push(c(sha, [`m${i - 1}`, side]));
      commits.push(c(side, [`m${i - 2}`]));
    } else {
      commits.push(c(sha, i > 0 ? [`m${i - 1}`] : []));
    }
  }
  expect(commits.length).toBeGreaterThanOrEqual(2000);
  const start = performance.now();
  const layout = computeGitGraphLayout(commits);
  const elapsed = performance.now() - start;
  expect(layout.rows.length).toBe(commits.length);
  expect(elapsed).toBeLessThan(100);
});
