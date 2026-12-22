import { describe, expect, it } from "vitest";
import type { FlaggedIssue, IssueSession } from "../api/types";
import { DEFAULT_FILTERS } from "./sessionFilters";
import { filterIssues, ISSUE_STATUS_LABELS, issueNumber, toolsText, traceEvents, withStatus } from "./issues";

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
    sessions: [session("found")], found_in: "mock-found", evidence: [], evidence_count: 0, notes: [], added_by_user: false, next_action: "", ...over,
  };
}

describe("filterIssues", () => {
  it("keeps resolved issues in", () => {
    const issues = [issue(), issue({ id: 2, status: "closed" })];
    expect(filterIssues(issues, DEFAULT_FILTERS, NOW).map((i) => i.id)).toEqual([1, 2]);
  });

  it("withStatus shows every issue under All and one status under a chip", () => {
    const issues = [issue(), issue({ id: 2, status: "closed" }), issue({ id: 3, status: "resumed" })];
    expect(withStatus(issues, "all").map((i) => i.id)).toEqual([1, 2, 3]);
    expect(withStatus(issues, "closed").map((i) => i.id)).toEqual([2]);
    expect(withStatus(issues, "handed-over")).toEqual([]);
  });

  it("applies the range to when the issue was flagged", () => {
    const old = issue({ id: 2, created_at: "2026-11-01T08:00:00Z" });
    expect(filterIssues([issue(), old], DEFAULT_FILTERS, NOW).map((i) => i.id)).toEqual([1]);
    expect(filterIssues([issue(), old], { ...DEFAULT_FILTERS, months: ["2026-11"] }, NOW).map((i) => i.id)).toEqual([2]);
  });

  it("applies Project to the session the issue was found in", () => {
    const other = issue({ id: 2, sessions: [session("found", { project: "app", status: "ended" })] });
    expect(filterIssues([issue(), other], { ...DEFAULT_FILTERS, projects: ["app"] }, NOW).map((i) => i.id)).toEqual([2]);
  });

  it("does not filter by the status of the session the issue was found in", () => {
    const ended = issue({ id: 2, sessions: [session("found", { status: "ended" })] });
    const none = issue({ id: 3, sessions: [session("found", { status: null })] });
    const issues = [issue(), ended, none];
    for (const status of ["ongoing", "handed-over", "ended"] as const) {
      expect(filterIssues(issues, { ...DEFAULT_FILTERS, status }, NOW).map((i) => i.id)).toEqual([1, 2, 3]);
    }
  });
});

describe("ISSUE_STATUS_LABELS", () => {
  it("words the five stored states as the Issues view shows them", () => {
    expect(ISSUE_STATUS_LABELS).toEqual({
      open: "Open",
      "handed-over": "Handed over",
      resumed: "Resumed",
      written: "Filed as issue",
      closed: "Resolved",
    });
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

describe("a handover issue's trace", () => {
  const base = { kind: "x", how: "ledger" as const, session_id: "mock-a", session_title: "Flaky", session_deleted: false, pointer: "", removable: false };
  const trace = (events: Parameters<typeof traceEvents>[0]["trace"] extends infer T ? (T extends { events: infer E } ? E : never) : never) => ({
    current_session: null,
    now_in: false,
    hint: null,
    events,
  });
  const handover = (over = {}) => issue({ handover: true, sessions: [], ...over });

  it("words each event kind from the server's trace, oldest first", () => {
    const events = [
      { ...base, id: 1, label_kind: "handover_written" as const, at: "2026-12-15T03:12:00Z", pointer: "h.md" },
      { ...base, id: 2, label_kind: "resumed" as const, at: "2026-12-15T08:20:00Z", session_id: "mock-b", session_title: "Day two", how: "prompt" as const, session_status: "working" as const },
      { ...base, id: 3, label_kind: "linked" as const, at: "2026-12-15T08:21:00Z", how: "hand" as const, removable: true },
      { ...base, id: 4, label_kind: "handed_over_again" as const, at: "2026-12-15T10:45:00Z" },
      { ...base, id: 5, label_kind: "resolved" as const, at: "2026-12-15T11:02:00Z", session_id: null, how: "you" as const },
      { ...base, id: 6, label_kind: "reopened" as const, at: "2026-12-15T11:03:00Z", session_id: null, how: "you" as const },
    ];

    const rows = traceEvents(handover({ trace: trace(events) }));

    expect(rows.map((r) => r.text)).toEqual([
      "Handover written", "Resumed in Day two (live now)", "Linked by hand", "Handed over again", "Marked resolved", "Reopened",
    ]);
    expect(rows[0].who).toBe("session Flaky · h.md");
    expect(rows[1].who).toBe("found automatically from the resume prompt");
    expect(rows[2].trace?.removable).toBe(true);
  });

  it("says a deleted session's event keeps its text and has no session to open", () => {
    const gone = { ...base, id: 1, label_kind: "handover_written" as const, at: "2026-12-15T03:12:00Z", session_deleted: true, pointer: "h.md" };

    const [row] = traceEvents(handover({ trace: trace([gone]) }));

    expect(row.who).toBe("session deleted, the text stays");
    expect(row.sessionId).toBeNull();
  });

  it("marks a resumed event ended only when it is the latest one", () => {
    const first = { ...base, id: 2, label_kind: "resumed" as const, at: "2026-12-15T08:00:00Z", session_status: "ended" as const, session_title: "Old" };
    const second = { ...base, id: 3, label_kind: "resumed" as const, at: "2026-12-15T09:00:00Z", session_status: "ended" as const, session_title: "New" };

    const rows = traceEvents(handover({ trace: trace([first, second]) }));

    expect(rows.map((r) => r.text)).toEqual(["Resumed in Old", "Resumed in New (ended)"]);
  });

  it("uses the recorded resolve and reopen events of an ordinary issue, and the old guess only without any", () => {
    const recorded = issue({ status: "open", events: [{ id: 1, kind: "resolved", at: "2026-12-15T09:00:00Z", session_id: null }, { id: 2, kind: "reopened", at: "2026-12-15T09:30:00Z", session_id: null }] });
    const legacy = issue({ status: "closed", updated_at: "2026-12-15T09:00:00Z" });

    expect(traceEvents(recorded).map((e) => e.text)).toEqual(["Marked resolved.", "Reopened."]);
    expect(traceEvents(legacy).map((e) => e.text)).toEqual(["Marked resolved."]);
  });

  it("builds the For tools text in local time from the trace", () => {
    const events = [
      { ...base, id: 1, label_kind: "handover_written" as const, at: "2026-12-15T03:12:00Z" },
      { ...base, id: 2, label_kind: "resumed" as const, at: "2026-12-15T08:20:00Z", session_id: "mock-b" },
      { ...base, id: 3, label_kind: "resolved" as const, at: "2026-12-15T09:00:00Z", session_id: null },
    ];
    const withTrace = handover({ id: 153, title: "Resume: Flaky", status: "resumed", trace: { ...trace(events), current_session: { session_id: "mock-b", title: "Day two", deleted: false, how: "prompt", folder: "", folder_exists: false } } });

    const lines = toolsText(withTrace, NOW).split("\n");

    expect(lines.slice(0, 4)).toEqual(["issue: Resume: Flaky (#153)", "status: Resumed", "current session: mock-b", "events:"]);
    expect(lines[4]).toMatch(/^- Handover written, session mock-a, /);
    expect(lines[5]).toMatch(/^- Resumed in session mock-b, /);
    expect(lines[6]).toMatch(/^- Marked resolved, /);
  });
});
