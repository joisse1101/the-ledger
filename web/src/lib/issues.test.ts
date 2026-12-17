import { describe, expect, it } from "vitest";
import type { FlaggedIssue, IssueSession } from "../api/types";
import { DEFAULT_FILTERS } from "./sessionFilters";
import { filterIssues, issueNumber, traceEvents, worktreeName } from "./issues";

const NOW = new Date("2026-12-15T10:00:00Z");

function session(role: IssueSession["role"], over: Partial<IssueSession> = {}): IssueSession {
  return {
    session_id: `mock-${role}`, role, linked_at: "2026-12-15T08:00:00Z", title: "Release lib", status: "your-turn",
    status_label: "Your turn", project: "lib", ...over,
  };
}

function issue(over: Partial<FlaggedIssue> = {}): FlaggedIssue {
  return {
    id: 1, kind: "issue", title: "Focus ring", description: "d", repo: "lib", status: "open",
    created_at: "2026-12-14T08:00:00Z", updated_at: "2026-12-14T08:00:00Z", issue_url: "",
    sessions: [session("found")], found_in: "mock-found", ...over,
  };
}

describe("filterIssues", () => {
  it("hides resolved issues unless asked", () => {
    const issues = [issue(), issue({ id: 2, status: "closed" })];
    expect(filterIssues(issues, DEFAULT_FILTERS, false, NOW).map((i) => i.id)).toEqual([1]);
    expect(filterIssues(issues, DEFAULT_FILTERS, true, NOW).map((i) => i.id)).toEqual([1, 2]);
  });

  it("applies the range to when the issue was flagged", () => {
    const old = issue({ id: 2, created_at: "2026-11-01T08:00:00Z" });
    expect(filterIssues([issue(), old], DEFAULT_FILTERS, true, NOW).map((i) => i.id)).toEqual([1]);
    expect(filterIssues([issue(), old], { ...DEFAULT_FILTERS, months: ["2026-11"] }, true, NOW).map((i) => i.id)).toEqual([2]);
  });

  it("applies Project and Status to the session the issue was found in", () => {
    const other = issue({ id: 2, sessions: [session("found", { project: "app", status: "ended" })] });
    expect(filterIssues([issue(), other], { ...DEFAULT_FILTERS, projects: ["app"] }, true, NOW).map((i) => i.id)).toEqual([2]);
    expect(filterIssues([issue(), other], { ...DEFAULT_FILTERS, status: "completed" }, true, NOW).map((i) => i.id)).toEqual([2]);
    expect(filterIssues([issue(), other], { ...DEFAULT_FILTERS, status: "ongoing" }, true, NOW).map((i) => i.id)).toEqual([1]);
  });
});

describe("worktreeName", () => {
  it("makes a short folder-safe name ending in the issue id", () => {
    expect(worktreeName("Focus ring: missing in dark!", 12)).toBe("focus-ring-missing-in-dark-12");
    expect(worktreeName("!!!", 3)).toBe("flagged-issue-3");
  });
});

describe("issueNumber", () => {
  it("reads the number at the end of the link", () => {
    expect(issueNumber("https://example.com/acme/app/issues/12")).toBe(12);
    expect(issueNumber("https://example.com/acme")).toBeNull();
  });
});

describe("traceEvents", () => {
  it("lists working sessions, the filing and the resolution in order", () => {
    const events = traceEvents(
      issue({
        status: "closed", issue_url: "https://example.com/a/b/issues/9", updated_at: "2026-12-15T09:00:00Z",
        sessions: [session("found"), session("working", { session_id: "mock-w", title: "Fix it" })],
      }),
    );
    expect(events.map((e) => e.kind)).toEqual(["session", "file", "resolved"]);
    expect(events[0].who).toBe("Fix it");
    expect(events[1].text).toBe("Filed as issue #9.");
  });

  it("is empty for an issue nothing happened to", () => {
    expect(traceEvents(issue())).toEqual([]);
  });
});
