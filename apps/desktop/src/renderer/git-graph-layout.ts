export interface GitGraphCommitInput {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  relativeDate: string;
  decorations: string[];
  tags: string[];
  parents?: readonly string[];
  authorEmail?: string;
  authoredAt?: string;
  isHead?: boolean;
  branches?: readonly string[];
  remoteBranches?: readonly string[];
}

export type GitGraphTemplateId = "metro" | "blackarrow";
export type GitGraphDensity = "compact" | "standard" | "relaxed";

export interface GitGraphTemplateConfig {
  id: GitGraphTemplateId;
  colors: readonly string[];
  lineWidth: number;
  dotRadius: number;
  mergeDotInnerRadius: number;
  laneSpacing: number;
  rowHeight: number;
  paddingLeft: number;
  curveStyle: "bezier" | "arrow";
  arrowSize: number;
  useNeutralLines: boolean;
}

export const GIT_GRAPH_TEMPLATES: Record<GitGraphTemplateId, GitGraphTemplateConfig> = {
  metro: {
    id: "metro",
    colors: ["#008fb5", "#e09f00", "#2f9e44", "#d9480f", "#7048e8", "#c2255c", "#1971c2", "#6c757d"],
    lineWidth: 2.5,
    dotRadius: 5,
    mergeDotInnerRadius: 2.5,
    laneSpacing: 18,
    rowHeight: 38,
    paddingLeft: 18,
    curveStyle: "bezier",
    arrowSize: 6,
    useNeutralLines: false,
  },
  blackarrow: {
    id: "blackarrow",
    colors: ["#008fb5", "#e09f00", "#2f9e44", "#d9480f", "#7048e8", "#c2255c", "#1971c2", "#6c757d"],
    lineWidth: 2.5,
    dotRadius: 5,
    mergeDotInnerRadius: 2.5,
    laneSpacing: 18,
    rowHeight: 38,
    paddingLeft: 18,
    curveStyle: "arrow",
    arrowSize: 7,
    useNeutralLines: true,
  },
};

export function extendGitGraphTemplate(
  base: GitGraphTemplateId | GitGraphTemplateConfig,
  overrides: Partial<GitGraphTemplateConfig> = {},
): GitGraphTemplateConfig {
  const source = typeof base === "string" ? GIT_GRAPH_TEMPLATES[base] : base;
  const merged: GitGraphTemplateConfig = {
    ...source,
    colors: [...source.colors],
    ...overrides,
  };
  if (overrides.colors) {
    merged.colors = [...overrides.colors];
  }
  return merged;
}

const DENSITY_METRICS: Record<
  GitGraphDensity,
  Pick<GitGraphTemplateConfig, "rowHeight" | "laneSpacing" | "dotRadius" | "lineWidth" | "paddingLeft" | "mergeDotInnerRadius">
> = {
  compact: { rowHeight: 26, laneSpacing: 12, dotRadius: 3.5, lineWidth: 2, paddingLeft: 8, mergeDotInnerRadius: 1.8 },
  standard: { rowHeight: 38, laneSpacing: 18, dotRadius: 5, lineWidth: 2.5, paddingLeft: 16, mergeDotInnerRadius: 2.5 },
  relaxed: { rowHeight: 48, laneSpacing: 22, dotRadius: 6, lineWidth: 3, paddingLeft: 20, mergeDotInnerRadius: 3 },
};

export function resolveGitGraphMetrics(
  templateId: GitGraphTemplateId,
  density: GitGraphDensity,
): GitGraphTemplateConfig {
  return extendGitGraphTemplate(templateId, { ...DENSITY_METRICS[density] });
}

export interface GitGraphLaneSegment {
  lane: number;
  colorIndex: number;
}

export interface GitGraphCurveSegment {
  fromLane: number;
  toLane: number;
  colorIndex: number;
  isMerge: boolean;
}

export interface GitGraphRowLayout<T extends GitGraphCommitInput = GitGraphCommitInput> {
  rowIndex: number;
  commit: T;
  lane: number;
  colorIndex: number;
  isMergeCommit: boolean;
  isRootCommit: boolean;
  isHead: boolean;
  hasIncomingStraight: boolean;
  topCurves: GitGraphCurveSegment[];
  hasOutgoingStraight: boolean;
  bottomCurves: GitGraphCurveSegment[];
  passThroughLanes: GitGraphLaneSegment[];
  laneCount: number;
}

export interface GitGraphLayout<T extends GitGraphCommitInput = GitGraphCommitInput> {
  rows: GitGraphRowLayout<T>[];
  maxLanes: number;
  shaToRowIndex: Map<string, number>;
}

interface ActiveLane {
  sha: string;
  colorIndex: number;
}

const DEFAULT_PALETTE_SIZE = GIT_GRAPH_TEMPLATES.metro.colors.length;

function allocateColor(activeLanes: readonly (ActiveLane | null)[], nextColorIndex: number): number {
  const usedSlots = new Set<number>();
  for (const entry of activeLanes) {
    if (entry !== null) {
      usedSlots.add(entry.colorIndex % DEFAULT_PALETTE_SIZE);
    }
  }
  for (let offset = 0; offset < DEFAULT_PALETTE_SIZE; offset += 1) {
    const candidate = nextColorIndex + offset;
    if (!usedSlots.has(candidate % DEFAULT_PALETTE_SIZE)) {
      return candidate;
    }
  }
  return nextColorIndex;
}

export function computeGitGraphLayout<T extends GitGraphCommitInput>(
  commits: readonly T[],
): GitGraphLayout<T> {
  const activeLanes: (ActiveLane | null)[] = [];
  let nextColorIndex = 0;
  let maxLanes = 0;
  const rows: GitGraphRowLayout<T>[] = [];
  const shaToRowIndex = new Map<string, number>();

  for (let rowIndex = 0; rowIndex < commits.length; rowIndex += 1) {
    const commit = commits[rowIndex]!;
    shaToRowIndex.set(commit.sha, rowIndex);

    const matchingLanes: number[] = [];
    for (let i = 0; i < activeLanes.length; i += 1) {
      if (activeLanes[i]?.sha === commit.sha) {
        matchingLanes.push(i);
      }
    }

    let commitLane: number;
    let colorIndex: number;
    let hasIncomingStraight: boolean;
    if (matchingLanes.length > 0) {
      commitLane = matchingLanes[0]!;
      colorIndex = activeLanes[commitLane]!.colorIndex;
      hasIncomingStraight = true;
    } else {
      const freeIdx = activeLanes.findIndex((entry) => entry === null);
      if (freeIdx >= 0) {
        commitLane = freeIdx;
      } else {
        commitLane = activeLanes.length;
        activeLanes.push(null);
      }
      if ((rowIndex === 0 || commit.isHead) && commitLane === 0) {
        colorIndex = 0;
        if (nextColorIndex === 0) {
          nextColorIndex = 1;
        }
      } else {
        colorIndex = allocateColor(activeLanes, nextColorIndex);
        nextColorIndex = colorIndex + 1;
      }
      hasIncomingStraight = false;
    }

    const topCurves: GitGraphCurveSegment[] = [];
    for (const otherLane of matchingLanes.slice(1)) {
      const entry = activeLanes[otherLane]!;
      topCurves.push({
        fromLane: otherLane,
        toLane: commitLane,
        colorIndex: entry.colorIndex,
        isMerge: false,
      });
      activeLanes[otherLane] = null;
    }

    const passThroughLanes: GitGraphLaneSegment[] = [];
    for (let i = 0; i < activeLanes.length; i += 1) {
      const entry = activeLanes[i];
      if (i !== commitLane && entry != null && !matchingLanes.includes(i)) {
        passThroughLanes.push({ lane: i, colorIndex: entry.colorIndex });
      }
    }

    const parents: readonly string[] =
      commit.parents !== undefined
        ? commit.parents
        : rowIndex + 1 < commits.length
          ? [commits[rowIndex + 1]!.sha]
          : [];

    const bottomCurves: GitGraphCurveSegment[] = [];
    let hasOutgoingStraight = false;
    const firstParent = parents[0];
    if (firstParent !== undefined) {
      const existingIdx = activeLanes.findIndex(
        (entry, idx) => idx !== commitLane && entry?.sha === firstParent,
      );
      if (existingIdx >= 0) {
        bottomCurves.push({
          fromLane: commitLane,
          toLane: existingIdx,
          colorIndex,
          isMerge: false,
        });
        hasOutgoingStraight = false;
        activeLanes[commitLane] = null;
      } else {
        activeLanes[commitLane] = { sha: firstParent, colorIndex };
        hasOutgoingStraight = true;
      }
    } else {
      hasOutgoingStraight = false;
      activeLanes[commitLane] = null;
    }

    for (const parentSha of parents.slice(1)) {
      const targetIdx = activeLanes.findIndex((entry) => entry?.sha === parentSha);
      if (targetIdx >= 0) {
        bottomCurves.push({
          fromLane: commitLane,
          toLane: targetIdx,
          colorIndex: activeLanes[targetIdx]!.colorIndex,
          isMerge: true,
        });
      } else {
        let mergeLane = -1;
        for (let i = 0; i < activeLanes.length; i += 1) {
          if (i !== commitLane && activeLanes[i] === null) {
            mergeLane = i;
            break;
          }
        }
        if (mergeLane < 0) {
          mergeLane = activeLanes.length;
          activeLanes.push(null);
        }
        const mergeColor = allocateColor(activeLanes, nextColorIndex);
        nextColorIndex = mergeColor + 1;
        activeLanes[mergeLane] = { sha: parentSha, colorIndex: mergeColor };
        bottomCurves.push({
          fromLane: commitLane,
          toLane: mergeLane,
          colorIndex: mergeColor,
          isMerge: true,
        });
      }
    }

    while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop();
    }

    let laneCount = commitLane + 1;
    for (const seg of passThroughLanes) {
      laneCount = Math.max(laneCount, seg.lane + 1);
    }
    for (const curve of [...topCurves, ...bottomCurves]) {
      laneCount = Math.max(laneCount, curve.fromLane + 1, curve.toLane + 1);
    }
    maxLanes = Math.max(maxLanes, laneCount);

    rows.push({
      rowIndex,
      commit,
      lane: commitLane,
      colorIndex,
      isMergeCommit: parents.length > 1,
      isRootCommit: parents.length === 0,
      isHead: Boolean(commit.isHead),
      hasIncomingStraight,
      topCurves,
      hasOutgoingStraight,
      bottomCurves,
      passThroughLanes,
      laneCount,
    });
  }

  return { rows, maxLanes, shaToRowIndex };
}

export interface GitGraphStraightLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth: number;
  isPassThrough: boolean;
}

export interface GitGraphCurvePath {
  d: string;
  color: string;
  strokeWidth: number;
  isMerge: boolean;
  arrowPoints?: string;
}

export interface GitGraphRowGeometry {
  width: number;
  height: number;
  cx: number;
  cy: number;
  straightLines: GitGraphStraightLine[];
  curves: GitGraphCurvePath[];
  dot: {
    cx: number;
    cy: number;
    r: number;
    fill: string;
    stroke: string;
    strokeWidth: number;
    innerR?: number;
    isHead: boolean;
    isMerge: boolean;
  };
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

function arrowPointsFor(x1: number, y1: number, x2: number, y2: number, size: number): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const tipX = x1 + dx * 0.72;
  const tipY = y1 + dy * 0.72;
  const bx = tipX - ux * size;
  const by = tipY - uy * size;
  return `${fmt(tipX)},${fmt(tipY)} ${fmt(bx + px * size * 0.48)},${fmt(by + py * size * 0.48)} ${fmt(bx - px * size * 0.48)},${fmt(by - py * size * 0.48)}`;
}

export function resolveGitGraphRailWidth(
  laneCount: number,
  config: GitGraphTemplateConfig,
  maxVisibleLanes?: number,
): number {
  const safeLanes = Math.max(laneCount, 1);
  const visibleLaneCount =
    maxVisibleLanes !== undefined && maxVisibleLanes > 0
      ? Math.min(maxVisibleLanes, safeLanes)
      : safeLanes;
  const paddingRight = Math.max(6, Math.ceil(config.dotRadius + 3));
  return config.paddingLeft + (visibleLaneCount - 1) * config.laneSpacing + paddingRight;
}

export function buildGitGraphRowGeometry(
  row: GitGraphRowLayout,
  config: GitGraphTemplateConfig,
  maxVisibleLanes?: number,
  totalLanes?: number,
): GitGraphRowGeometry {
  const clampLane = (lane: number): number =>
    maxVisibleLanes !== undefined && maxVisibleLanes > 0 ? Math.min(lane, maxVisibleLanes - 1) : lane;
  const x = (lane: number): number => config.paddingLeft + clampLane(lane) * config.laneSpacing;
  const colorFor = (colorIndex: number): string =>
    config.useNeutralLines
      ? "currentColor"
      : (config.colors[colorIndex % config.colors.length] ?? "#888888");
  const width = resolveGitGraphRailWidth(
    totalLanes !== undefined ? Math.max(totalLanes, row.laneCount) : row.laneCount,
    config,
    maxVisibleLanes,
  );
  const height = config.rowHeight;
  const cx = x(row.lane);
  const cy = config.rowHeight / 2;

  const straightLines: GitGraphStraightLine[] = [];
  if (row.hasIncomingStraight) {
    straightLines.push({
      x1: cx,
      y1: 0,
      x2: cx,
      y2: cy,
      color: colorFor(row.colorIndex),
      strokeWidth: config.lineWidth,
      isPassThrough: false,
    });
  }
  if (row.hasOutgoingStraight) {
    straightLines.push({
      x1: cx,
      y1: cy,
      x2: cx,
      y2: height,
      color: colorFor(row.colorIndex),
      strokeWidth: config.lineWidth,
      isPassThrough: false,
    });
  }
  for (const seg of row.passThroughLanes) {
    straightLines.push({
      x1: x(seg.lane),
      y1: 0,
      x2: x(seg.lane),
      y2: height,
      color: colorFor(seg.colorIndex),
      strokeWidth: config.lineWidth,
      isPassThrough: true,
    });
  }

  const curves: GitGraphCurvePath[] = [];
  const pushCurve = (seg: GitGraphCurveSegment, fromY: number, toY: number): void => {
    const x1 = x(seg.fromLane);
    const x2 = x(seg.toLane);
    if (config.curveStyle === "bezier") {
      const midY = (fromY + toY) / 2;
      curves.push({
        d: `M ${fmt(x1)} ${fmt(fromY)} C ${fmt(x1)} ${fmt(midY)} ${fmt(x2)} ${fmt(midY)} ${fmt(x2)} ${fmt(toY)}`,
        color: colorFor(seg.colorIndex),
        strokeWidth: config.lineWidth,
        isMerge: seg.isMerge,
      });
    } else {
      curves.push({
        d: `M ${fmt(x1)} ${fmt(fromY)} L ${fmt(x2)} ${fmt(toY)}`,
        color: colorFor(seg.colorIndex),
        strokeWidth: config.lineWidth,
        isMerge: seg.isMerge,
        arrowPoints: arrowPointsFor(x1, fromY, x2, toY, config.arrowSize),
      });
    }
  };
  for (const seg of row.topCurves) pushCurve(seg, 0, cy);
  for (const seg of row.bottomCurves) pushCurve(seg, cy, height);

  const dot: GitGraphRowGeometry["dot"] = {
    cx,
    cy,
    r: config.dotRadius,
    fill: config.colors[row.colorIndex % config.colors.length] ?? "#888888",
    stroke: config.useNeutralLines ? "currentColor" : "none",
    strokeWidth: config.useNeutralLines ? 1.8 : 0,
    isHead: row.isHead,
    isMerge: row.isMergeCommit,
  };
  if (row.isMergeCommit) {
    dot.innerR = config.mergeDotInnerRadius;
  }

  return { width, height, cx, cy, straightLines, curves, dot };
}

export function filterGitGraphCommits<T extends GitGraphCommitInput>(
  commits: readonly T[],
  query: string,
): T[] {
  const trimmed = query.trim();
  if (trimmed === "") return commits as T[];
  const needle = trimmed.toLowerCase();
  const matches = (value: string | undefined): boolean =>
    value !== undefined && value.toLowerCase().includes(needle);
  const matchesAny = (values: readonly string[] | undefined): boolean =>
    values?.some((v) => v.toLowerCase().includes(needle)) ?? false;
  return commits.filter(
    (c) =>
      matches(c.sha) ||
      matches(c.shortSha) ||
      matches(c.subject) ||
      matches(c.author) ||
      matchesAny(c.decorations) ||
      matchesAny(c.branches) ||
      matchesAny(c.remoteBranches) ||
      matchesAny(c.tags),
  );
}
