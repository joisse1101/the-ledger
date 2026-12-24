import { describe, expect, it } from "vitest";
import type { FollowUp, FollowUpStep } from "../api/types";
import { DEFAULT_FILTERS } from "./sessionFilters";
import {
  FOLLOW_UP_KIND_LABELS,
  FOLLOW_UP_STATUS_LABELS,
  filterFollowUps,
  issueNumber,
  toolsText,
  traceEvents,
  undoableDone,
  undoableLink,
  withStatus,
} from "./issues";

const NOW = new Date("2026-12-15T10:00:00Z");

function step(over: Partial<FollowUpStep> = {}): FollowUpStep {
  return {
    id: 1, action_id: "a1", kind: "flagged", how: "you", at: "2026-12-14T08:00:00Z", session_id: "mock-a",
    session_title: "Flaky", session_deleted: false, session_status: null, session_status_label: null, pointer: "",
    undoable: false, ...over,
  };
}

function followUp(over: Partial<FollowUp> = {}): FollowUp {
  return {
    id: 1, kind: "fix-later", title: "Focus ring", note: "", project: "lib", status: "waiting", issue_url: "",
    created_at: "2026-12-14T08:00:00Z", updated_at: "2026-12-14T08:00:00Z", flagged_in: null, current_session: null,
    steps: [], flags: [], notes: [], handover: null, ...over,
  };
}

const CONTINUING = {
  session_id: "mock-b", title: "Day two", deleted: false, status: "working" as const, status_label: "Working",
  folder: "", folder_exists: false, how: "prompt" as const, at: "2026-12-15T08:20:00Z",
};

describe("filterFollowUps", () => {
  it("keeps Done follow-ups in", () => {
    const list = [followUp(), followUp({ id: 2, status: "done" })];
    expect(filterFollowUps(list, DEFAULT_FILTERS, NOW).map((f) => f.id)).toEqual([1, 2]);
  });

  it("applies the range to when it was flagged", () => {
    const old = followUp({ id: 2, created_at: "2026-11-01T08:00:00Z" });
    expect(filterFollowUps([followUp(), old], DEFAULT_FILTERS, NOW).map((f) => f.id)).toEqual([1]);
    expect(filterFollowUps([followUp(), old], { ...DEFAULT_FILTERS, months: ["2026-11"] }, NOW).map((f) => f.id)).toEqual([2]);
  });

  it("applies Project to the follow-up's project", () => {
    const list = [followUp(), followUp({ id: 2, project: "app" })];
    expect(filterFollowUps(list, { ...DEFAULT_FILTERS, projects: ["app"] }, NOW).map((f) => f.id)).toEqual([2]);
  });

  it("does not filter by the session Status filter", () => {
    for (const status of ["ongoing", "handed-over", "ended"] as const) {
      expect(filterFollowUps([followUp()], { ...DEFAULT_FILTERS, status }, NOW)).toHaveLength(1);
    }
  });
});

describe("words", () => {
  it("words the three statuses and kinds", () => {
    expect(FOLLOW_UP_STATUS_LABELS).toEqual({ waiting: "Waiting", "picked-up": "Picked up", done: "Done" });
    expect(FOLLOW_UP_KIND_LABELS).toEqual({ "fix-later": "Fix later", bookmark: "Bookmark", handover: "Handover" });
  });

  it("withStatus shows every follow-up under All and one status under a chip", () => {
    const list = [followUp(), followUp({ id: 2, status: "done" }), followUp({ id: 3, status: "picked-up" })];
    expect(withStatus(list, "all").map((f) => f.id)).toEqual([1, 2, 3]);
    expect(withStatus(list, "done").map((f) => f.id)).toEqual([2]);
    expect(withStatus(list, "waiting").map((f) => f.id)).toEqual([1]);
  });
});

describe("issueNumber", () => {
  it("reads the number at the end of the link", () => {
    expect(issueNumber("https://example.com/acme/app/issues/12")).toBe(12);
    expect(issueNumber("https://example.com/acme")).toBeNull();
  });
});

describe("what can be undone", () => {
  const linked = step({ id: 2, action_id: "a2", kind: "linked", how: "hand", undoable: true });
  const done = step({ id: 3, action_id: "a3", kind: "done", session_id: null, undoable: true });

  it("offers the link of the continuing session", () => {
    expect(undoableLink(followUp({ current_session: CONTINUING, steps: [step(), linked] }))?.action_id).toBe("a2");
  });

  it("offers no link without a continuing session", () => {
    expect(undoableLink(followUp({ current_session: null, steps: [step(), linked] }))).toBeNull();
  });

  it("offers Mark done only while it is the last step of a Done follow-up", () => {
    expect(undoableDone(followUp({ status: "done", steps: [step(), done] }))?.action_id).toBe("a3");
    const reopened = step({ id: 4, kind: "reopened", session_id: null });
    expect(undoableDone(followUp({ status: "waiting", steps: [done, reopened] }))).toBeNull();
  });
});

describe("traceEvents", () => {
  it("words each step, oldest first", () => {
    const steps = [
      step({ id: 1, kind: "handover_written", how: "ledger", at: "2026-12-15T03:12:00Z", pointer: "h.md" }),
      step({ id: 2, kind: "picked_up", how: "prompt", at: "2026-12-15T08:20:00Z", session_title: "Day two", session_status: "working" }),
      step({ id: 3, kind: "linked", how: "hand", at: "2026-12-15T08:21:00Z" }),
      step({ id: 4, kind: "handover_written", how: "ledger", at: "2026-12-15T10:45:00Z" }),
      step({ id: 5, kind: "done", at: "2026-12-15T11:02:00Z", session_id: null }),
      step({ id: 6, kind: "reopened", at: "2026-12-15T11:03:00Z", session_id: null }),
    ];

    const rows = traceEvents(followUp({ steps }));

    expect(rows.map((r) => r.text)).toEqual([
      "Handover written", "Picked up in Day two (live now)", "Linked by hand", "Handed over again", "Marked done", "Reopened",
    ]);
    expect(rows[0].who).toBe("session Flaky · h.md");
    expect(rows[1].who).toBe("found automatically from the prompt");
  });

  it("says a deleted session's step keeps its text and has no session to open", () => {
    const [row] = traceEvents(followUp({ steps: [step({ session_deleted: true })] }));

    expect(row.who).toBe("session deleted, the text stays");
    expect(row.sessionId).toBeNull();
  });

  it("puts a note among the steps by time", () => {
    const note = {
      id: 5, kind: "log" as const, text: "Ships in 2.2", session_id: null, follow_up_id: 1, next_action: "",
      remind_at: null, done_at: null, created_at: "2026-12-14T07:00:00Z", updated_at: "",
    };

    const rows = traceEvents(followUp({ steps: [step()], notes: [note] }));

    expect(rows.map((r) => r.kind)).toEqual(["note", "session"]);
  });
});

describe("toolsText", () => {
  it("builds the text in local time from the steps", () => {
    const steps = [
      step({ id: 1, kind: "handover_written", at: "2026-12-15T03:12:00Z" }),
      step({ id: 2, kind: "picked_up", at: "2026-12-15T08:20:00Z", session_id: "mock-b" }),
      step({ id: 3, kind: "done", at: "2026-12-15T09:00:00Z", session_id: null }),
    ];
    const item = followUp({ id: 153, kind: "handover", title: "Flaky", status: "done", current_session: CONTINUING, steps });

    const lines = toolsText(item, NOW).split("\n");

    expect(lines.slice(0, 5)).toEqual([
      "follow-up: Flaky (FU-153)", "kind: Handover", "status: Done", "current session: mock-b", "steps:",
    ]);
    expect(lines[5]).toMatch(/^- Handover written, session mock-a, /);
    expect(lines[6]).toMatch(/^- Picked up, session mock-b, /);
    expect(lines[7]).toMatch(/^- Marked done, /);
  });
});
