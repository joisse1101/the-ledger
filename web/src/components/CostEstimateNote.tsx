import type { OverviewSummary } from "../api/types";

/** True when the priciest or cheapest session's cost is this app's own estimate. */
export function hasEstimatedCost(summary: OverviewSummary): boolean {
  return summary.cost.most_expensive.cost_source === "estimated" || summary.cost.cheapest.cost_source === "estimated";
}

/** Explains the "*" that `CostFigure` puts on an estimated cost, once, under the stat grid. */
export function CostEstimateNote({ summary }: { summary: OverviewSummary }) {
  if (!hasEstimatedCost(summary)) return null;
  return (
    <p className="muted cost-estimate-note">
      * An estimated cost: this app&apos;s own sum of the session&apos;s priced messages, not Claude Code&apos;s
      reported figure.
    </p>
  );
}
