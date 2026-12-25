import { memo, useMemo } from "react";
import {
  buildGitGraphRowGeometry,
  type GitGraphCommitInput,
  type GitGraphRowLayout,
  type GitGraphTemplateConfig,
} from "./git-graph-layout";

export interface GitGraphRowSvgProps {
  row: GitGraphRowLayout<GitGraphCommitInput>;
  config: GitGraphTemplateConfig;
  totalLanes: number;
  maxVisibleLanes?: number;
}

export const GitGraphRowSvg = memo(function GitGraphRowSvg({
  row,
  config,
  totalLanes,
  maxVisibleLanes,
}: GitGraphRowSvgProps) {
  const geo = useMemo(
    () => buildGitGraphRowGeometry(row, config, maxVisibleLanes, totalLanes),
    [row, config, maxVisibleLanes, totalLanes],
  );

  return (
    <svg
      className="git-graph-row-svg"
      width={geo.width}
      height={geo.height}
      viewBox={`0 0 ${geo.width} ${geo.height}`}
      aria-hidden="true"
    >
      {geo.straightLines.map((line, idx) => (
        <line
          key={`l-${idx}`}
          x1={line.x1}
          y1={line.y1}
          x2={line.x2}
          y2={line.y2}
          stroke={line.color}
          strokeWidth={line.strokeWidth}
          strokeLinecap="butt"
        />
      ))}

      {geo.curves.map((curve, idx) => (
        <g key={`c-${idx}`}>
          <path
            d={curve.d}
            fill="none"
            stroke={curve.color}
            strokeWidth={curve.strokeWidth}
            strokeLinecap="butt"
          />
          {curve.arrowPoints ? <polygon points={curve.arrowPoints} fill={curve.color} /> : null}
        </g>
      ))}

      {geo.dot.isHead ? (
        <circle
          cx={geo.dot.cx}
          cy={geo.dot.cy}
          r={geo.dot.r + 2.4}
          fill="none"
          stroke={geo.dot.fill}
          strokeOpacity={0.38}
          strokeWidth={1.5}
        />
      ) : null}

      <circle
        cx={geo.dot.cx}
        cy={geo.dot.cy}
        r={geo.dot.r}
        fill={geo.dot.fill}
        stroke={geo.dot.strokeWidth > 0 ? geo.dot.stroke : undefined}
        strokeWidth={geo.dot.strokeWidth}
      />

      {geo.dot.innerR !== undefined ? (
        <circle
          cx={geo.dot.cx}
          cy={geo.dot.cy}
          r={geo.dot.innerR}
          fill="var(--bg-elevated, #ffffff)"
        />
      ) : null}
    </svg>
  );
});
