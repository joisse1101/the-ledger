import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CostSource, OverviewSummary } from "../api/types";
import { CostEstimateNote, hasEstimatedCost } from "./CostEstimateNote";

const session = (cost_source: CostSource) => ({
  project: "demo",
  session_id: "s1",
  cost_source,
  unpriced_models: [],
  cost_state_flagged: false,
});

function summaryWith(mostExpensive: CostSource, cheapest: CostSource): OverviewSummary {
  return {
    projects: 1,
    branches: 1,
    worktrees: 0,
    sessions: 2,
    messages: 4,
    avg_messages_per_session: 2,
    duration: {
      average: { seconds: 30, label: "30s" },
      longest: { seconds: 40, label: "40s", ...session("exact") },
      shortest: { seconds: 20, label: "20s", ...session("exact") },
      total: { seconds: 60, label: "1m 0s" },
    },
    cost: {
      average: { amount: 0.5, label: "$0.50" },
      most_expensive: { amount: 1, label: "$1.00", ...session(mostExpensive) },
      cheapest: { amount: 0, label: "$0.00", ...session(cheapest) },
      total: { amount: 1, label: "$1.00" },
    },
    tokens: {
      total: 3000,
      average: 1500,
      most: { amount: 2000, ...session("exact") },
      least: { amount: 1000, ...session("exact") },
    },
  };
}

const NOTE = /An estimated cost: this app's own sum of the session's priced messages/;

describe("CostEstimateNote", () => {
  it("explains the asterisk when the most expensive session is estimated", () => {
    render(<CostEstimateNote summary={summaryWith("estimated", "exact")} />);

    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });

  it("explains the asterisk when only the cheapest session is estimated", () => {
    render(<CostEstimateNote summary={summaryWith("exact", "estimated")} />);

    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });

  it("renders nothing when both extremes are exact", () => {
    const { container } = render(<CostEstimateNote summary={summaryWith("exact", "exact")} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe("hasEstimatedCost", () => {
  it("is false when neither extreme is estimated", () => {
    expect(hasEstimatedCost(summaryWith("exact", "exact"))).toBe(false);
  });

  it("is true when either extreme is estimated", () => {
    expect(hasEstimatedCost(summaryWith("estimated", "exact"))).toBe(true);
  });
});
