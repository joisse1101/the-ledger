import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTERS,
  monthLabel,
  parseFilters,
  parseView,
  recentMonths,
  STATUS_LABELS,
  summarizeFilters,
  toApiParams,
  writeFilters,
  type SessionFilters,
} from "./sessionFilters";

const filters = (patch: Partial<SessionFilters>): SessionFilters => ({ ...DEFAULT_FILTERS, ...patch });

describe("the view in the URL", () => {
  it("reads followups, and the older issues as the same view", () => {
    expect(parseView(new URLSearchParams("view=followups"))).toBe("followups");
    expect(parseView(new URLSearchParams("view=issues"))).toBe("followups");
  });
});

describe("reading and writing the URL", () => {
  it("round-trips every filter", () => {
    const chosen = filters({
      range: "month",
      months: ["2026-02", "2026-03"],
      projects: ["alpha", "beta"],
      status: "ongoing",
      flaggedOnly: true,
      groupBy: "project",
    });
    expect(parseFilters(writeFilters(new URLSearchParams(), chosen))).toEqual(chosen);
  });

  it("leaves a default out of the URL and keeps unrelated parameters", () => {
    const written = writeFilters(new URLSearchParams("session=abc&status=ongoing"), DEFAULT_FILTERS);
    expect(written.toString()).toBe("session=abc");
  });

  it("falls back to the defaults for unknown or malformed values", () => {
    const parsed = parseFilters(new URLSearchParams("range=year&status=bogus&months=2026-13,x,2026-04&group=zzz"));
    expect(parsed).toEqual(filters({ months: ["2026-04"] }));
    expect(parseView(new URLSearchParams("view=nope"))).toBe("all");
    expect(parseView(new URLSearchParams("view=timeline"))).toBe("timeline");
  });
});

describe("the Status value", () => {
  it.each(["ongoing", "handed-over", "ended"] as const)("reads %s from the URL", (status) => {
    expect(parseFilters(new URLSearchParams(`status=${status}`)).status).toBe(status);
  });

  it("reads the old ?status=completed as ended", () => {
    expect(parseFilters(new URLSearchParams("status=completed")).status).toBe("ended");
  });

  it("writes ended, never completed", () => {
    expect(writeFilters(new URLSearchParams("status=completed"), filters({ status: "ended" })).get("status")).toBe("ended");
  });

  it("words the options All, Ongoing, Handed over and Ended", () => {
    expect(Object.values(STATUS_LABELS)).toEqual(["All", "Ongoing", "Handed over", "Ended"]);
  });
});

describe("the API parameters", () => {
  it("names the parameters of GET /api/timeline", () => {
    expect(toApiParams(filters({ projects: ["alpha"], status: "ended", flaggedOnly: true }), "timeline")).toEqual({
      range: "week",
      project: ["alpha"],
      status: "ended",
      flagged_only: true,
    });
  });

  it("lets chosen months replace the range", () => {
    expect(toApiParams(filters({ months: ["2026-02"] }), "timeline")).toEqual({ months: ["2026-02"] });
  });

  it("sends no time window for the All sessions list", () => {
    expect(toApiParams(filters({ range: "day", months: ["2026-02"] }), "all")).toEqual({});
  });
});

describe("the summary", () => {
  it("is quiet when nothing is set", () => {
    expect(summarizeFilters(DEFAULT_FILTERS, "timeline")).toEqual({
      text: "Past week · All projects · All statuses",
      count: 0,
    });
  });

  it("names each chosen filter and counts them", () => {
    const summary = summarizeFilters(
      filters({ range: "day", projects: ["alpha"], status: "handed-over", flaggedOnly: true }),
      "timeline",
    );
    expect(summary.text).toBe("Past day · alpha · Handed over · Flagged only");
    expect(summary.count).toBe(4);
  });

  it("names a chosen Status and counts it, and leaves it out of the Follow-ups view", () => {
    expect(summarizeFilters(filters({ status: "ended", flaggedOnly: true }), "timeline")).toEqual({
      text: "Past week · All projects · Ended · Flagged only",
      count: 2,
    });
    expect(summarizeFilters(filters({ status: "ended" }), "followups")).toEqual({ text: "Past week · All projects", count: 0 });
  });

  it("leaves the range out of the All sessions list and counts its extras", () => {
    const summary = summarizeFilters(filters({ range: "month", projects: ["a", "b"] }), "all", ["Branch: main"]);
    expect(summary).toEqual({ text: "2 projects · All statuses · Branch: main", count: 2 });
  });

  it("lists up to three chosen months and then counts them", () => {
    expect(summarizeFilters(filters({ months: ["2026-02", "2026-03"] }), "timeline").text).toMatch(/^Feb 2026, Mar 2026/);
    expect(summarizeFilters(filters({ months: ["2026-01", "2026-02", "2026-03", "2026-04"] }), "timeline").text).toMatch(
      /^4 months/,
    );
  });
});

describe("months", () => {
  it("words a month", () => expect(monthLabel("2026-02")).toBe("Feb 2026"));

  it("lists the recent months newest first across a year boundary", () => {
    expect(recentMonths(new Date(2026, 1, 15), 4)).toEqual(["2026-02", "2026-01", "2025-12", "2025-11"]);
  });
});
