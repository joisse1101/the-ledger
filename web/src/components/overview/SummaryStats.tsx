import type { OverviewSummary } from "../../api/types";
import { formatContext, formatCount } from "../../lib/format";
import { CostFigure } from "../CostFigure";
import { StatGrid, type StatGroup, type StatTile } from "../StatGrid";

function head(summary: OverviewSummary): StatTile[] {
  return [
    { label: "Sessions", value: formatCount(summary.sessions) },
    { label: "Messages", value: formatCount(summary.messages) },
    { label: "Total cost", value: summary.cost.total.label },
    { label: "Total tokens", value: formatContext(summary.tokens.total) },
  ];
}

function groups(summary: OverviewSummary): StatGroup[] {
  return [
    {
      title: "Volume",
      tiles: [
        { label: "Projects", value: formatCount(summary.projects) },
        {
          label: "Avg. messages / session",
          value: summary.avg_messages_per_session != null ? summary.avg_messages_per_session.toFixed(1) : "--",
        },
      ],
    },
    {
      title: "Time",
      tiles: [
        { label: "Avg. session", value: summary.duration.average.label },
        { label: "Total duration", value: summary.duration.total.label },
        { label: "Longest session", value: summary.duration.longest.label, ref: summary.duration.longest },
        { label: "Shortest session", value: summary.duration.shortest.label, ref: summary.duration.shortest },
      ],
    },
    {
      title: "Cost",
      tiles: [
        { label: "Avg. session cost", value: summary.cost.average.label },
        {
          label: "Most expensive session",
          value: (
            <CostFigure
              label={summary.cost.most_expensive.label}
              source={summary.cost.most_expensive.cost_source}
              unpricedModels={summary.cost.most_expensive.unpriced_models}
              costStateFlagged={summary.cost.most_expensive.cost_state_flagged}
            />
          ),
          ref: summary.cost.most_expensive,
        },
        {
          label: "Cheapest session",
          value: (
            <CostFigure
              label={summary.cost.cheapest.label}
              source={summary.cost.cheapest.cost_source}
              unpricedModels={summary.cost.cheapest.unpriced_models}
              costStateFlagged={summary.cost.cheapest.cost_state_flagged}
            />
          ),
          ref: summary.cost.cheapest,
        },
      ],
    },
    {
      title: "Tokens",
      tiles: [
        { label: "Avg. tokens / session", value: formatContext(summary.tokens.average) },
        { label: "Most tokens", value: formatContext(summary.tokens.most.amount), ref: summary.tokens.most },
        { label: "Least tokens", value: formatContext(summary.tokens.least.amount), ref: summary.tokens.least },
      ],
    },
  ];
}

export interface SummaryStatsProps {
  summary: OverviewSummary;
}

/** The Overview figures for the selected time range: four headline tiles (sessions, messages, total cost,
 *  total tokens), then quiet Volume, Time, Cost and Tokens groups. The six extreme figures (longest/
 *  shortest/most-expensive/cheapest/most-tokens/least-tokens) carry a tooltip naming the project and
 *  session they belong to. */
export function SummaryStats({ summary }: SummaryStatsProps) {
  return <StatGrid head={head(summary)} groups={groups(summary)} />;
}
