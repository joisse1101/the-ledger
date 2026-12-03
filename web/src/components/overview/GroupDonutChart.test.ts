import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { compile } from "vega-lite";
import type { GroupTotals } from "../../api/types";
import { buildSpec, formatShare, GroupDonutChart, groupShares } from "./GroupDonutChart";

// vega-embed has nothing to draw on in jsdom; these tests only look at the HTML around the chart.
// The mock does what vega-embed does to its target: overwrite role and aria-label.
vi.mock("../../hooks/useVegaEmbed", async () => {
  const { useEffect } = await import("react");
  return {
    useVegaEmbed: (ref: { current: HTMLElement | null }) => {
      useEffect(() => {
        ref.current?.setAttribute("role", "graphics-document");
        ref.current?.setAttribute("aria-label", "Vega visualization");
      });
    },
  };
});

const groups: GroupTotals[] = [
  { group: "main", sessions: 3, messages: 30, cost: 3, tokens: 1000, share: 75, messages_pct: 100, cost_pct: 100 },
  { group: "dev", sessions: 1, messages: 10, cost: 1, tokens: 3000, share: 25, messages_pct: 33.3, cost_pct: 33.3 },
];
const order = ["main", "dev"];

// buildSpec's layers have different encoding/data shapes (arc vs. center-label text), so TS infers
// `spec.layer` as a union rather than a tuple; these casts pick out the shape each test needs.
interface ArcLayer {
  encoding: { theta: { field: string } };
  data: { values: unknown[] };
}
interface TextLayer {
  data: { values: { label: string }[] };
}

describe("GroupDonutChart spec", () => {
  it("sizes the arcs by session count by default", () => {
    const spec = buildSpec(groups, order, "branch", "sessions", (n) => n);
    const arcLayer = spec.layer[0] as ArcLayer;
    expect(arcLayer.encoding.theta.field).toBe("sessions");
    // Sanity-check the spec still compiles.
    expect(() => compile(spec as never)).not.toThrow();
  });

  it("sizes the arcs by tokens, and shares them relative to the token total", () => {
    const spec = buildSpec(groups, order, "branch", "tokens", (n) => n);
    const arcLayer = spec.layer[0] as ArcLayer;
    expect(arcLayer.encoding.theta.field).toBe("tokens");
    const values = arcLayer.data.values as (GroupTotals & { _share: number })[];
    expect(values.find((row) => row.group === "main")!._share).toBeCloseTo(25); // 1000 / 4000
    expect(values.find((row) => row.group === "dev")!._share).toBeCloseTo(75); // 3000 / 4000
  });

  it("words the tooltip for a worktree chart as branch / worktree", () => {
    const spec = buildSpec(groups, order, "worktree", "sessions", (n) => n);
    const arcLayer = spec.layer[0] as unknown as { encoding: { tooltip: { field: string; title: string }[] } };
    const groupTooltip = arcLayer.encoding.tooltip.find((entry) => entry.field === "group");
    expect(groupTooltip?.title).toBe("Branch / worktree");
  });

  it("labels the center total in humanized token units", () => {
    const spec = buildSpec(groups, order, "branch", "tokens", (n) => n);
    const centerValueLayer = spec.layer[1] as TextLayer;
    expect(centerValueLayer.data.values[0].label).toBe("4k"); // 1000 + 3000
  });

  it("sizes the center total from the heading-1 size (1.4rem = 22.4px when the token is unset)", () => {
    const spec = buildSpec(groups, order, "branch", "tokens", (n) => n);
    const centerValueLayer = spec.layer[1] as unknown as { mark: { fontSize: number } };
    expect(centerValueLayer.mark.fontSize).toBeCloseTo(22.4);
  });
});

describe("group shares", () => {
  it("shares each row of the chosen metric, adding up to 100", () => {
    expect(groupShares(groups, "tokens")).toEqual([25, 75]);
    expect(groupShares(groups, "sessions")).toEqual([75, 25]);
  });

  it("gives every row 0 when the metric total is 0", () => {
    expect(groupShares([{ ...groups[0], sessions: 0 }], "sessions")).toEqual([0]);
  });

  it("rounds to a whole percent", () => {
    expect(formatShare(41.6)).toBe("42%");
    expect(formatShare(100)).toBe("100%");
    expect(formatShare(0)).toBe("0%");
  });

  it("shows <1% for a non-zero share under 0.5%", () => {
    expect(formatShare(0.4)).toBe("<1%");
    expect(formatShare(0.5)).toBe("1%");
  });
});

describe("GroupDonutChart markup", () => {
  const renderChart = () =>
    render(createElement(GroupDonutChart, { groups, groupOrder: order, groupLabel: "worktree", metric: "tokens" }));

  it("shows each slice's percentage in the legend", () => {
    renderChart();
    expect(screen.getByText("main").parentElement?.textContent).toContain("25%");
    expect(screen.getByText("dev").parentElement?.textContent).toContain("75%");
  });

  it("lists each slice and its share in the chart's aria label", () => {
    renderChart();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Tokens by branch / worktree: main 25%, dev 75%",
    );
    expect(screen.getByRole("img", { name: "Tokens by branch / worktree: main 25%, dev 75%" })).toBeTruthy();
  });

  it("keeps the label on an element the embed does not own", () => {
    const { container } = renderChart();
    const labelled = screen.getByRole("img");
    const target = container.querySelector("[aria-hidden='true']") as HTMLElement;
    expect(target.getAttribute("aria-label")).toBe("Vega visualization");
    expect(labelled).not.toBe(target);
    expect(labelled.contains(target)).toBe(true);
  });
});
