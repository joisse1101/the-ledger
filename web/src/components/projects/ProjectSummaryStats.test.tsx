import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { OverviewSummary } from "../../api/types";
import { ProjectSummaryStats } from "./ProjectSummaryStats";

/** Names a session and carries the cost fields every extreme figure has. */
const session = (id: string) => ({
  project: "demo",
  session_id: id,
  cost_source: null,
  unpriced_models: [],
  cost_state_flagged: false,
});

const summary: OverviewSummary = {
  projects: 3,
  branches: 1,
  worktrees: 0,
  sessions: 2,
  messages: 4,
  avg_messages_per_session: 2,
  duration: {
    average: { seconds: 30, label: "30s" },
    longest: { seconds: 40, label: "40s", ...session("s1") },
    shortest: { seconds: 20, label: "20s", ...session("s2") },
    total: { seconds: 60, label: "1m 0s" },
  },
  cost: {
    average: { amount: 0.5, label: "$0.50" },
    most_expensive: { amount: 1, label: "$1.00", ...session("s1") },
    cheapest: { amount: 0, label: "$0.00", ...session("s2") },
    total: { amount: 1, label: "$1.00" },
  },
  tokens: {
    total: 3000,
    average: 1500,
    most: { amount: 2000, ...session("s1") },
    least: { amount: 1000, ...session("s2") },
  },
};

const HEAD = ["Sessions", "Messages", "Total cost", "Total tokens"];
const GROUPS: Record<string, string[]> = {
  Volume: ["Branches", "Worktrees", "Avg. messages / session"],
  Time: ["Avg. session", "Total duration", "Longest session", "Shortest session"],
  Cost: ["Avg. session cost", "Most expensive session", "Cheapest session"],
  Tokens: ["Avg. tokens / session", "Most tokens", "Least tokens"],
};
const EXTREMES = [
  "Longest session",
  "Shortest session",
  "Most expensive session",
  "Cheapest session",
  "Most tokens",
  "Least tokens",
];

const labelsIn = (el: HTMLElement) => Array.from(el.querySelectorAll(".stat-label")).map((l) => l.textContent);

describe("ProjectSummaryStats", () => {
  it("shows the four headline figures in order in the headline row", () => {
    const { container } = render(<ProjectSummaryStats summary={summary} />);

    expect(labelsIn(container.querySelector<HTMLElement>(".stat-grid--head")!)).toEqual(HEAD);
  });

  it.each(Object.entries(GROUPS))("groups the %s figures under their title", (title, labels) => {
    render(<ProjectSummaryStats summary={summary} />);

    expect(labelsIn(screen.getByRole("region", { name: title }))).toEqual(labels);
  });

  it("renders every figure exactly once", () => {
    const { container } = render(<ProjectSummaryStats summary={summary} />);
    const all = [...HEAD, ...Object.values(GROUPS).flat()];

    expect(all).toHaveLength(17);
    expect(labelsIn(container)).toHaveLength(17);
    expect([...labelsIn(container)].sort()).toEqual([...all].sort());
  });

  it.each(EXTREMES)("keeps a tooltip on %s naming its session", (label) => {
    render(<ProjectSummaryStats summary={summary} />);
    const row = screen.getByText(label).closest<HTMLElement>(".stat-row")!;

    expect(within(row).getByRole("button", { name: "More information" })).toHaveAccessibleDescription(
      /demo — s[12]/,
    );
  });
});
