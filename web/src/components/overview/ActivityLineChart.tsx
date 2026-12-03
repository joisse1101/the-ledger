import { useMemo, useRef } from "react";
import type { ActivityBucket } from "../../api/types";
import { useVegaEmbed } from "../../hooks/useVegaEmbed";
import { useTheme } from "../../theme/theme";
import { useScaled } from "../../hooks/useScaled";
import { MIN_CHART_TEXT_PX, type Scaled } from "../../lib/uiScale";
import { activityTrend, TREND_WINDOW } from "../../lib/activityTrend";
import { Tooltip } from "../Tooltip";
import { chartColors, FONT_STACK } from "./chartTheme";

/** X-axis extent in minutes after midnight, widened when everything falls in one block. */
function xDomain(activity: ActivityBucket[]): [number, number] {
  const first = activity[0].minute;
  const last = activity[activity.length - 1].minute;
  return first === last ? [first - 60, last + 60] : [first, last];
}

/** Tick positions: every whole hour, or every 30 minutes when the span is under 3 hours (so a
 *  short span still gets labels). */
function axisTicks([first, last]: [number, number]): number[] {
  const step = last - first < 180 ? 30 : 60;
  const ticks: number[] = [];
  for (let minute = Math.ceil(first / step) * step; minute <= last; minute += step) ticks.push(minute);
  return ticks;
}

const MEASURES = ["Sessions", "Messages", "Activity trend"];

function withTrend(activity: ActivityBucket[]) {
  const trend = activityTrend(activity);
  return activity.map((bucket, i) => ({ ...bucket, trend: trend[i] }));
}

export function buildSpec(activity: ActivityBucket[], scaled: Scaled) {
  const { hues, text2, grid } = chartColors();
  const domain = xDomain(activity);
  // "Messages" keeps the hue it has in the project chart above (color follows the measure,
  // not the chart it happens to be drawn in).
  const sessionsColor = hues[1];
  const messagesColor = hues[0];

  // Every layer names its line in a constant `measure` field, and all three carry this same scale
  // and legend so they merge into one shared legend. (One layer saying `legend: null` would
  // disable it for all of them.) A field, not `datum`, because Vega-Lite only merges the colour
  // and dash legends when both encode the same field.
  const nameLine = (name: string) => [{ calculate: JSON.stringify(name), as: "measure" }];
  // Colour and dash share one legend config so they merge; the "stroke" symbols draw each
  // line's dash in the legend instead of a point circle.
  const legend = {
    title: null,
    orient: "top",
    labelColor: text2,
    labelFontSize: Math.max(scaled(12), MIN_CHART_TEXT_PX),
    symbolType: "stroke",
    symbolSize: scaled(600),
    symbolStrokeWidth: scaled(2),
  };
  const lineColor = () => ({
    field: "measure",
    type: "nominal",
    scale: { domain: MEASURES, range: [sessionsColor, messagesColor, text2] },
    legend,
  });
  // Dash patterns make each line identifiable without colour: Sessions dashed, Messages
  // solid, Activity trend dotted.
  const lineDash = () => ({
    field: "measure",
    type: "nominal",
    scale: { domain: MEASURES, range: [[scaled(6), scaled(4)], [1, 0], [1, scaled(3)]] },
    legend,
  });

  const axisBase = {
    domain: false,
    labelColor: text2,
    labelFontSize: Math.max(scaled(10), MIN_CHART_TEXT_PX),
    ticks: false,
    titleFontSize: Math.max(scaled(11), MIN_CHART_TEXT_PX),
    titleFontWeight: "bold",
  };

  // One layer per measure so each gets its own y scale: Sessions on the left, Messages on the
  // right. Only the left axis draws gridlines, since the two scales' ticks don't line up.
  const measureLayer = (field: "sessions" | "messages", title: string, color: string, orient: "left" | "right") => ({
    mark: { type: "line", interpolate: "monotone", strokeWidth: scaled(2), point: { filled: true, size: scaled(24) } },
    transform: nameLine(title),
    encoding: {
      color: lineColor(),
      strokeDash: lineDash(),
      y: {
        field,
        type: "quantitative",
        title,
        scale: { zero: true, nice: true },
        axis: {
          ...axisBase,
          orient,
          grid: orient === "left",
          gridColor: grid,
          titleColor: color,
          tickMinStep: 1,
        },
      },
      tooltip: [
        { field: "label", type: "nominal", title: "Time" },
        { field: "sessions", type: "quantitative", title: "Sessions", format: "," },
        { field: "messages", type: "quantitative", title: "Messages", format: "," },
        { field: "trend", type: "quantitative", title: "Activity trend", format: ".0f" },
      ],
    },
  });

  // The trend is its own 0-100 scale with no axis of its own (the two measure axes already
  // take both sides); its value is in the tooltip. Drawn first so the measure lines sit on top.
  // No `opacity` here: a mark's opacity is copied onto every swatch of the merged legend, which
  // washed out the Sessions and Messages swatches so they no longer matched their lines.
  const trendLayer = {
    mark: { type: "line", interpolate: "monotone", strokeWidth: scaled(2), strokeCap: "round" },
    transform: nameLine("Activity trend"),
    encoding: {
      color: lineColor(),
      strokeDash: lineDash(),
      y: { field: "trend", type: "quantitative", axis: null, scale: { domain: [0, 100] } },
    },
  };

  return {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    background: null,
    width: "container",
    height: scaled(260),
    view: { stroke: null },
    config: { font: FONT_STACK },
    data: { values: withTrend(activity) },
    encoding: {
      x: {
        field: "minute",
        type: "quantitative",
        title: null,
        scale: {
          domain,
          nice: false,
          padding: scaled(12),
        },
        axis: {
          ...axisBase,
          grid: false,
          values: axisTicks(domain),
          // Minutes after midnight -> "9am" (or "9:30am" off the hour).
          labelExpr:
            "(floor(datum.value / 60) % 12 || 12) + (datum.value % 60 ? ':' + (datum.value % 60 < 10 ? '0' : '') + datum.value % 60 : '') + (datum.value < 720 ? 'am' : 'pm')",
          labelFontSize: Math.max(scaled(9), MIN_CHART_TEXT_PX),
          labelOverlap: "parity",
        },
      },
    },
    layer: [
      trendLayer,
      measureLayer("sessions", "Sessions", sessionsColor, "left"),
      measureLayer("messages", "Messages", messagesColor, "right"),
    ],
    resolve: { scale: { y: "independent" } },
  };
}

export interface ActivityLineChartProps {
  activity: ActivityBucket[];
  /** Block size the server bucketed `activity` by (30 or 60); only affects the captions. */
  bucketMinutes?: 30 | 60;
  /** Heading tag for the chart title: h2 on a page, h3 when nested under another h2. */
  headingLevel?: 2 | 3;
}

/** Sessions (left axis) and messages (right axis) by local time of day in 30- or 60-minute blocks, as
 *  absolute counts on two independent y scales. The server already trims `activity` to the span
 *  between the first and last block that had any activity. */
export function ActivityLineChart({ activity, bucketMinutes = 30, headingLevel = 2 }: ActivityLineChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const scaled = useScaled();
  const spec = useMemo(
    () => (activity.length === 0 ? null : buildSpec(activity, scaled)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme drives a rebuild for new colors
    [activity, theme, scaled],
  );
  useVegaEmbed(containerRef, spec);

  if (activity.length === 0) return null;

  const blockName = bucketMinutes === 60 ? "hour" : "30-minute block";
  const trendSpan = (TREND_WINDOW * bucketMinutes) / 60;
  const Heading = headingLevel === 3 ? "h3" : "h2";

  return (
    <div className="overview-chart">
      <Heading className="chart-heading">
        Activity by Hour of Day
        <Tooltip
          label="activity by hour of day"
          tooltip={`Absolute counts per ${blockName}, by the time a session started: Sessions read against the left axis, Messages against the right. The two axes have different scales, so compare the shapes of the lines rather than their heights.`}
        />
      </Heading>
      <p className="chart-caption">
        <span>
          Sessions (dashed, left axis) and Messages (solid, right axis) per {blockName}; the dotted{" "}
          <strong>Activity trend</strong> shows how busy each {blockName} is, on a 0–100 scale.
        </span>
        <Tooltip
          label="how the activity trend is calculated"
          size="sm"
          tooltip={`For each ${blockName}, Sessions and Messages are each turned into a share of their own busiest block (0–100%), then the two shares are averaged so both count equally. That series is then smoothed with a moving average over three neighbouring blocks (${trendSpan} hours). It's drawn on its own 0–100 scale, so read it as "how busy this time of day is compared with the busiest, across both measures", not as a count. Its value shows in the chart tooltip.`}
        />
      </p>
      {/* The label sits on a wrapper vega-embed does not own: it overwrites role and aria-label on its target. */}
      <div className="bar-chart" role="img" aria-label="Sessions and messages by time of day">
        <div ref={containerRef} aria-hidden="true" />
      </div>
    </div>
  );
}
