import { useMemo, useRef } from "react";
import type { GroupTotals } from "../../api/types";
import { useVegaEmbed } from "../../hooks/useVegaEmbed";
import { useTheme } from "../../theme/theme";
import { useScaled } from "../../hooks/useScaled";
import { humanizeTokens } from "../../lib/tokens";
import { MIN_CHART_TEXT_PX, type Scaled } from "../../lib/uiScale";
import { capitalize, chartColors, FONT_STACK, groupColorMap, groupColorScale, groupNoun, type GroupLabel } from "./chartTheme";

/** Which measure sizes the arcs and the center total: session count, or summed context tokens. */
export type DonutMetric = "sessions" | "tokens";

/** Each row's share (0-100) of the *chosen* metric, not the server's session-based `share`, so the
 *  tooltip's and legend's percentages always add up to 100 for whatever the arcs are sized by. */
export function groupShares(groups: GroupTotals[], metric: DonutMetric): number[] {
  const total = groups.reduce((sum, row) => sum + row[metric], 0);
  return groups.map((row) => (total ? (100 * row[metric]) / total : 0));
}

/** A share as a whole percent for the legend and aria label; a non-zero share under 0.5% reads "<1%". */
export function formatShare(share: number): string {
  if (share > 0 && share < 0.5) return "<1%";
  return `${Math.round(share)}%`;
}

export function buildSpec(
  groups: GroupTotals[],
  order: string[],
  groupLabel: GroupLabel,
  metric: DonutMetric,
  scaled: Scaled,
) {
  const { hues, muted, surface, text, text2, heading1Px } = chartColors();
  const { domain, range } = groupColorScale(order, hues, muted);
  const total = groups.reduce((sum, row) => sum + row[metric], 0);
  const totalLabel = metric === "tokens" ? humanizeTokens(total) : total.toLocaleString();
  const shares = groupShares(groups, metric);
  const values = groups.map((row, index) => ({ ...row, _share: shares[index] }));

  return {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    background: null,
    width: scaled(220),
    height: scaled(220),
    view: { stroke: null },
    config: { font: FONT_STACK },
    layer: [
      {
        data: { values },
        mark: { type: "arc", innerRadius: scaled(62), outerRadius: scaled(108), stroke: surface, strokeWidth: 2 },
        encoding: {
          theta: { field: metric, type: "quantitative" },
          order: { field: metric, sort: "descending" },
          // No `legend` here: the color key is drawn as plain HTML below instead (see
          // GroupLegend), which wraps long names cleanly at any container width
          // instead of a chart-internal legend grid clipping or overflowing its container.
          color: { field: "group", type: "nominal", scale: { domain, range }, legend: null },
          tooltip: [
            { field: "group", type: "nominal", title: capitalize(groupNoun(groupLabel)) },
            { field: metric, type: "quantitative", title: capitalize(metric), format: "," },
            { field: "_share", type: "quantitative", title: "Share %", format: ".1f" },
          ],
        },
      },
      {
        data: { values: [{ label: totalLabel }] },
        mark: { type: "text", fontSize: scaled(heading1Px), fontWeight: 600, color: text },
        encoding: { text: { field: "label", type: "nominal" } },
      },
      {
        data: { values: [{ label: metric }] },
        mark: { type: "text", dy: scaled(20), fontSize: Math.max(scaled(11), MIN_CHART_TEXT_PX), color: text2 },
        encoding: { text: { field: "label", type: "nominal" } },
      },
    ],
  };
}

function GroupLegend({
  groups,
  groupOrder,
  metric,
}: Pick<GroupDonutChartProps, "groups" | "groupOrder"> & { metric: DonutMetric }) {
  const { hues, muted } = chartColors();
  const colors = groupColorMap(groupOrder, hues, muted);
  const shares = groupShares(groups, metric);
  return (
    <ul className="donut-legend">
      {groups.map((row, index) => (
        <li key={row.group} className="donut-legend-item" title={row.group}>
          <span className="donut-legend-dot" style={{ background: colors.get(row.group) }} />
          <span className="donut-legend-label">{row.group}</span>
          <span className="donut-legend-value">{formatShare(shares[index])}</span>
        </li>
      ))}
    </ul>
  );
}

export interface GroupDonutChartProps {
  groups: GroupTotals[];
  groupOrder: string[];
  /** What a row is: words the tooltip and aria label. */
  groupLabel: GroupLabel;
  /** What sizes the arcs and the center total. Defaults to session count. */
  metric?: DonutMetric;
}

/** A group's share of some measure (session count, or context tokens) as a donut. A fixed pixel size
 *  (rather than "container" width) because an arc mark's radius doesn't itself track a fluid width;
 *  the color key is a plain HTML list underneath (GroupLegend) rather than a Vega-Lite legend, so
 *  long names wrap instead of being clipped to a couple of characters in a cramped multi-column
 *  legend grid. */
export function GroupDonutChart({ groups, groupOrder, groupLabel, metric = "sessions" }: GroupDonutChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const scaled = useScaled();
  const spec = useMemo(
    () => buildSpec(groups, groupOrder, groupLabel, metric, scaled),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme drives a rebuild for new colors
    [groups, groupOrder, groupLabel, metric, theme, scaled],
  );
  useVegaEmbed(containerRef, spec);

  if (groups.length === 0) return null;

  const shares = groupShares(groups, metric);
  const sliceList = groups.map((row, index) => `${row.group} ${formatShare(shares[index])}`).join(", ");

  return (
    <div className="donut-chart-wrap">
      {/* The label sits on a wrapper vega-embed does not own: it overwrites role and aria-label on its target. */}
      <div
        className="donut-chart"
        role="img"
        aria-label={`${capitalize(metric)} by ${groupNoun(groupLabel)}: ${sliceList}`}
      >
        <div ref={containerRef} aria-hidden="true" />
      </div>
      <GroupLegend groups={groups} groupOrder={groupOrder} metric={metric} />
    </div>
  );
}
