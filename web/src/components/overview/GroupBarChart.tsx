import { useId, useMemo, useRef } from "react";
import type { GroupTotals } from "../../api/types";
import { useVegaEmbed } from "../../hooks/useVegaEmbed";
import { useTheme } from "../../theme/theme";
import { useScaled } from "../../hooks/useScaled";
import { useElementWidth } from "../../hooks/useElementWidth";
import { MIN_CHART_TEXT_PX, type Scaled } from "../../lib/uiScale";
import { formatCost, formatCount } from "../../lib/format";
import { Tooltip } from "../Tooltip";
import { capitalize, chartColors, FONT_STACK, groupNoun, type GroupLabel } from "./chartTheme";

const METRICS = ["Messages", "Cost"] as const;

interface Record_ {
  group: string;
  metric: (typeof METRICS)[number];
  pct: number;
  formatted: string;
}

function records(groups: GroupTotals[]): Record_[] {
  const rows: Record_[] = [];
  for (const row of groups) {
    rows.push({ group: row.group, metric: "Messages", pct: row.messages_pct, formatted: formatCount(row.messages) });
    rows.push({ group: row.group, metric: "Cost", pct: row.cost_pct, formatted: formatCost(row.cost) });
  }
  return rows;
}

const DEFAULT_HATCH_ID = "cost-hatch";
const LABEL_MAX_CHARS = 12;
const LABEL_MAX_LINES = 3;
// Keys of the label lookup get this prefix so a group named "constructor" never hits Object.prototype.
const LABEL_KEY_PREFIX = "g:";
/** Characters after which a group name may break onto a new line (a space at a line end is trimmed). */
const BREAK_AFTER = new Set([" ", "/", "-", "_"]);

/** Wraps a group name into at most LABEL_MAX_LINES lines of maxChars: breaks after spaces, "/", "-"
 *  and "_", hard-cuts a token longer than a line, and ends the last line with "…" when text is cut. */
export function wrapLabel(text: string, maxChars: number = LABEL_MAX_CHARS): string[] {
  const tokens: string[] = [];
  let current = "";
  for (const char of text) {
    current += char;
    if (BREAK_AFTER.has(char)) {
      tokens.push(current);
      current = "";
    }
  }
  if (current) tokens.push(current);

  const lines: string[] = [];
  let line = "";
  for (let token of tokens) {
    while (token.trimEnd().length > maxChars) {
      if (line) lines.push(line.trimEnd());
      lines.push(token.slice(0, maxChars));
      line = "";
      token = token.slice(maxChars);
    }
    if (line && (line + token).trimEnd().length > maxChars) {
      lines.push(line.trimEnd());
      line = "";
    }
    line += token;
  }
  if (line.trim()) lines.push(line.trimEnd());

  if (lines.length <= LABEL_MAX_LINES) return lines;
  const kept = lines.slice(0, LABEL_MAX_LINES);
  const last = kept[LABEL_MAX_LINES - 1];
  kept[LABEL_MAX_LINES - 1] = `${last.length >= maxChars ? last.slice(0, maxChars - 1) : last}…`;
  return kept;
}

/** Fewer pixels per group than this and a horizontal label wraps to a few letters per line. */
export const MIN_HORIZONTAL_LABEL_PX_PER_GROUP = 90;
const TILTED_LABEL_ANGLE = -40;
/** Longest a tilted label gets (px along its own length) before it ends in an ellipsis. */
const TILTED_LABEL_LIMIT_PX = 80;

export type LabelLayout = "horizontal" | "tilted";

/** Horizontal wrapped labels while each group has room for them, tilted ones once it does not.
 *  An unmeasured chart (`null` width) or an empty one keeps the horizontal layout. */
export function chooseLabelLayout(chartWidth: number | null, groupCount: number): LabelLayout {
  if (chartWidth === null || groupCount === 0) return "horizontal";
  return chartWidth / groupCount < MIN_HORIZONTAL_LABEL_PX_PER_GROUP ? "tilted" : "horizontal";
}

/** Axis label settings for a layout; a tilted label keeps the whole name and is cut by `labelLimit`. */
function labelAxis(layout: LabelLayout, labelLines: Record<string, string[]>, fontPx: number, scaled: Scaled) {
  if (layout === "tilted") {
    return {
      labelAngle: TILTED_LABEL_ANGLE,
      labelAlign: "right",
      labelBaseline: "middle",
      labelLimit: scaled(TILTED_LABEL_LIMIT_PX),
    };
  }
  return {
    labelAngle: 0,
    labelLimit: { expr: "bandwidth('x')" },
    labelLineHeight: fontPx + 2,
    labelExpr: `${JSON.stringify(labelLines)}['${LABEL_KEY_PREFIX}' + datum.value] || datum.value`,
  };
}

export function buildSpec(
  groups: GroupTotals[],
  order: string[],
  groupLabel: GroupLabel,
  scaled: Scaled,
  hatchId: string = DEFAULT_HATCH_ID,
  labelLayout: LabelLayout = "horizontal",
) {
  const { hues, text2, grid } = chartColors();
  // "Messages" stays on categorical slot 0 everywhere it appears on this page (also the hourly
  // chart below), so that measure's color is consistent across both charts. Cost is hatched (a
  // pattern defined by CostHatchDefs) so the two measures differ without relying on color.
  const colors = [hues[0], `url(#${hatchId})`];
  const labelLines = Object.fromEntries(order.map((group) => [`${LABEL_KEY_PREFIX}${group}`, wrapLabel(group)]));

  return {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    background: null,
    width: "container",
    height: scaled(280),
    view: { stroke: null },
    config: { font: FONT_STACK, legend: { labelColor: text2, labelFontSize: Math.max(scaled(12), MIN_CHART_TEXT_PX) } },
    data: { values: records(groups) },
    // A per-bar value label has nowhere to go without
    // overlapping its neighbor once more than a couple of groups are on screen - the
    // axis plus the tooltip (which does carry the exact formatted value) cover that instead.
    mark: { type: "bar", cornerRadiusTopLeft: scaled(3), cornerRadiusTopRight: scaled(3) },
    encoding: {
      x: {
        field: "group",
        type: "nominal",
        sort: order,
        title: null,
        axis: {
          domain: false,
          ticks: false,
          labelColor: text2,
          labelFontSize: Math.max(scaled(11), MIN_CHART_TEXT_PX),
          labelPadding: scaled(6),
          ...labelAxis(labelLayout, labelLines, Math.max(scaled(11), MIN_CHART_TEXT_PX), scaled),
        },
      },
      xOffset: { field: "metric", sort: METRICS },
      y: {
        field: "pct",
        type: "quantitative",
        title: null,
        scale: { domain: [0, 115] },
        axis: {
          domain: false,
          gridColor: grid,
          labelColor: text2,
          labelFontSize: Math.max(scaled(10), MIN_CHART_TEXT_PX),
          values: [0, 50, 100],
          labelExpr: "datum.value === 0 ? '0' : datum.value + '%'",
        },
      },
      color: {
        field: "metric",
        type: "nominal",
        scale: { domain: METRICS, range: colors },
        legend: { title: null, orient: "top" },
      },
      // Cost's hatch has no solid colour of its own, so its outline carries the Cost hue.
      stroke: {
        field: "metric",
        type: "nominal",
        scale: { domain: METRICS, range: [hues[0], hues[1]] },
        legend: { title: null, orient: "top" },
      },
      tooltip: [
        { field: "group", type: "nominal", title: capitalize(groupNoun(groupLabel)) },
        { field: "metric", type: "nominal", title: "Metric" },
        { field: "formatted", type: "nominal", title: "Value" },
      ],
    },
  };
}

export interface GroupBarChartProps {
  groups: GroupTotals[];
  groupOrder: string[];
  /** What a row is: words the heading, caption, aria label and tooltip. */
  groupLabel: GroupLabel;
  /** Heading tag for the chart title: h2 on a page, h3 when nested under another h2. */
  headingLevel?: 2 | 3;
}

/** Hidden SVG that defines the diagonal-line pattern the Cost bars and legend swatch are filled with. */
function CostHatchDefs({ id }: { id: string }) {
  return (
    <svg className="chart-pattern-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="1.5" y1="0" x2="1.5" y2="6" strokeWidth="3" style={{ stroke: "var(--cat-1)" }} />
        </pattern>
      </defs>
    </svg>
  );
}

/** Messages and cost per group (a project, or a git branch / worktree) as grouped bars, each normalized to %
 *  of its own top group so the two independently-scaled measures can share one axis instead of a
 *  dual-axis chart. */
export function GroupBarChart({ groups, groupOrder, groupLabel, headingLevel = 2 }: GroupBarChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const scaled = useScaled();
  const noun = groupNoun(groupLabel);
  // useId contains colons, which a url(#...) reference cannot carry.
  const hatchId = `cost-hatch-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const chartWidth = useElementWidth(containerRef);
  const labelLayout = chooseLabelLayout(chartWidth, groups.length);
  const spec = useMemo(
    () => buildSpec(groups, groupOrder, groupLabel, scaled, hatchId, labelLayout),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme drives a rebuild for new colors
    [groups, groupOrder, groupLabel, theme, scaled, hatchId, labelLayout],
  );
  useVegaEmbed(containerRef, spec);

  if (groups.length === 0) return null;

  const Heading = headingLevel === 3 ? "h3" : "h2";

  return (
    <div className="overview-chart">
      <Heading className="chart-heading">
        Messages &amp; Cost by {capitalize(noun)}
        <Tooltip
          label={`messages and cost by ${noun}`}
          tooltip={`Each metric is shown as a % of its own top ${noun} (e.g. a Cost bar at 50% means that ${noun} cost half as much as the priciest ${noun}). Messages and Cost are scaled independently.`}
        />
      </Heading>
      <p className="chart-caption">Each metric is a % of its own top {noun}.</p>
      <CostHatchDefs id={hatchId} />
      {/* The label sits on a wrapper vega-embed does not own: it overwrites role and aria-label on its target. */}
      <div className="bar-chart" role="img" aria-label={`Messages and cost by ${noun}`}>
        <div ref={containerRef} aria-hidden="true" />
      </div>
    </div>
  );
}
