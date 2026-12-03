import { describe, expect, it } from "vitest";
import { compile } from "vega-lite";
import type { GroupTotals } from "../../api/types";
import { buildSpec, chooseLabelLayout, MIN_HORIZONTAL_LABEL_PX_PER_GROUP, wrapLabel } from "./GroupBarChart";

const groups: GroupTotals[] = [
  { group: "wt fix", sessions: 3, messages: 30, cost: 3, tokens: 1000, share: 75, messages_pct: 100, cost_pct: 100 },
  { group: "main", sessions: 1, messages: 10, cost: 1, tokens: 3000, share: 25, messages_pct: 33.3, cost_pct: 33.3 },
];
const order = ["wt fix", "main"];

interface BarSpec {
  encoding: {
    x: { axis: { labelAngle: number; labelExpr: string; labelLimit: { expr: string } } };
    y: { title: string | null; axis: { values: number[]; labelExpr: string } };
    color: { scale: { domain: string[]; range: string[] } };
    tooltip: { field: string; title: string }[];
  };
}

function yLabel(spec: BarSpec, value: number): string {
  return new Function("datum", `return ${spec.encoding.y.axis.labelExpr};`)({ value }) as string;
}

describe("GroupBarChart spec", () => {
  it("words the tooltip for a worktree chart as branch / worktree and still compiles", () => {
    const spec = buildSpec(groups, order, "worktree", (n) => n) as unknown as BarSpec;
    expect(spec.encoding.tooltip.find((entry) => entry.field === "group")?.title).toBe("Branch / worktree");
    expect(() => compile(buildSpec(groups, order, "worktree", (n) => n) as never)).not.toThrow();
  });

  it("drops the rotated y title and labels the ticks 100%, 50% and 0", () => {
    const spec = buildSpec(groups, order, "branch", (n) => n) as unknown as BarSpec;
    expect(spec.encoding.y.title).toBeNull();
    expect(spec.encoding.y.axis.values).toEqual([0, 50, 100]);
    expect(spec.encoding.y.axis.values.map((v) => yLabel(spec, v))).toEqual(["0", "50%", "100%"]);
  });

  it("plots the API's 0-100 percentages as-is on a 0-115 axis, so bars are visible", () => {
    // messages_pct / cost_pct are already percent (100 = the top group). A fraction (0.33) would
    // draw bars under a pixel tall on this axis, which is how a wrong mock once showed no bars.
    const spec = buildSpec(groups, order, "project", (n) => n) as unknown as {
      data: { values: { group: string; metric: string; pct: number }[] };
      encoding: { y: { scale: { domain: number[] } } };
    };
    expect(spec.encoding.y.scale.domain).toEqual([0, 115]);
    const top = spec.data.values.filter((v) => v.group === "wt fix");
    expect(top.map((v) => v.pct)).toEqual([100, 100]);
    expect(spec.data.values.find((v) => v.group === "main" && v.metric === "Cost")?.pct).toBe(33.3);
  });

  it("draws x labels horizontally, wrapped, within their band", () => {
    const spec = buildSpec(groups, order, "project", (n) => n) as unknown as BarSpec;
    expect(spec.encoding.x.axis.labelAngle).toBe(0);
    expect(spec.encoding.x.axis.labelLimit).toEqual({ expr: "bandwidth('x')" });
    expect(() => compile(spec as never)).not.toThrow();
  });

  it("looks up the wrapped lines of a group named like an Object member", () => {
    const spec = buildSpec([], ["constructor", "main"], "project", (n) => n) as unknown as BarSpec;
    const label = (value: string) => new Function("datum", `return ${spec.encoding.x.axis.labelExpr};`)({ value });
    expect(label("constructor")).toEqual(["constructor"]);
    expect(label("main")).toEqual(["main"]);
    expect(label("toString")).toBe("toString");
  });

  it("hatches Cost, keeps Messages solid, and keeps a single legend", () => {
    const spec = buildSpec(groups, order, "project", (n) => n, "hatch-1") as unknown as BarSpec;
    const { domain, range } = spec.encoding.color.scale;
    expect(domain).toEqual(["Messages", "Cost"]);
    expect(range[1]).toBe("url(#hatch-1)");
    expect(range[0]).not.toContain("url(");
    const vega = compile(spec as never).spec;
    expect(vega.legends).toHaveLength(1);
  });
});

describe("label layout", () => {
  it("is horizontal on a wide chart with 8 groups", () => {
    expect(chooseLabelLayout(1214, 8)).toBe("horizontal");
  });

  it("is tilted on a phone-width chart with 8 groups", () => {
    expect(chooseLabelLayout(343, 8)).toBe("tilted");
  });

  it("stays horizontal on a phone-width chart with few groups", () => {
    expect(chooseLabelLayout(343, 3)).toBe("horizontal");
  });

  it("switches exactly at the minimum pixels per group", () => {
    expect(chooseLabelLayout(MIN_HORIZONTAL_LABEL_PX_PER_GROUP * 8, 8)).toBe("horizontal");
    expect(chooseLabelLayout(MIN_HORIZONTAL_LABEL_PX_PER_GROUP * 8 - 1, 8)).toBe("tilted");
  });

  it("stays horizontal before the chart is measured or with no groups", () => {
    expect(chooseLabelLayout(null, 8)).toBe("horizontal");
    expect(chooseLabelLayout(343, 0)).toBe("horizontal");
  });

  it("builds a tilted, right-aligned, length-limited axis that still compiles", () => {
    const spec = buildSpec(groups, order, "project", (n) => n, "hatch-1", "tilted") as unknown as {
      encoding: { x: { axis: Record<string, unknown> } };
    };
    const axis = spec.encoding.x.axis;
    expect(axis.labelAngle).toBeLessThan(0);
    expect(axis.labelAlign).toBe("right");
    expect(typeof axis.labelLimit).toBe("number");
    expect(axis.labelExpr).toBeUndefined();
    expect(() => compile(spec as never)).not.toThrow();
  });
});

describe("wrapLabel", () => {
  it("keeps a short name on one line", () => {
    expect(wrapLabel("main")).toEqual(["main"]);
  });

  it("breaks a branch at slashes and dashes", () => {
    expect(wrapLabel("wt feat/102-charts-without-colour", 12)).toEqual(["wt feat/102-", "charts-", "without-…"]);
    expect(wrapLabel("wt feat/102-charts", 12)).toEqual(["wt feat/102-", "charts"]);
  });

  it("hard-cuts a long single token and ends with an ellipsis", () => {
    const lines = wrapLabel("a".repeat(50), 10);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("a".repeat(10));
    expect(lines[2]).toBe(`${"a".repeat(9)}…`);
  });
});
