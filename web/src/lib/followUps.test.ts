import { describe, expect, it } from "vitest";
import type { FollowUp, FollowUpStep } from "../api/types";
import {
  FOLLOW_UP_KIND_LABELS,
  FOLLOW_UP_STATUS_LABELS,
  actionMessage,
  actionsFor,
  ageText,
  continuationOf,
  continueCopy,
  countByStatus,
  followUpSearch,
  hintText,
  issueNumber,
  originOf,
  originSearch,
  parseFollowUpNumber,
  parseFollowUpStatus,
  showFollowUpsSearch,
  trailSteps,
  undoableLink,
  withChoices,
} from "./followUps";

const NOW = new Date(2026, 11, 15, 8, 10);
const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();

function step(over: Partial<FollowUpStep> = {}): FollowUpStep {
  return {
    id: 1, action_id: "a1", kind: "flagged", how: "you", at: at(14, 8), session_id: "mock-a", session_title: "Flaky",
    session_deleted: false, session_status: null, session_status_label: null, pointer: "", undoable: false, ...over,
  };
}

const ORIGIN = {
  session_id: "mock-a", title: "Release lib", deleted: false, status: "ended" as const, status_label: "Ended",
  folder: "", folder_exists: false, how: "you" as const, at: at(14, 8),
};

function followUp(over: Partial<FollowUp> = {}): FollowUp {
  return {
    id: 1, kind: "fix-later", title: "Focus ring", note: "", project: "lib", status: "waiting", issue_url: "",
    created_at: at(14, 8), updated_at: at(14, 8), flagged_in: ORIGIN, current_session: null,
    steps: [], flags: [], notes: [], handover: null, ...over,
  };
}

const LINKED = step({ id: 2, action_id: "a2", kind: "linked", how: "hand", undoable: true });
const CONTINUING = { ...ORIGIN, session_id: "mock-b", title: "Day two", how: "prompt" as const };

describe("words", () => {
  it("words the three statuses and kinds", () => {
    expect(FOLLOW_UP_STATUS_LABELS).toEqual({ waiting: "Waiting", "picked-up": "Picked up", done: "Done" });
    expect(FOLLOW_UP_KIND_LABELS).toEqual({ "fix-later": "Fix later", bookmark: "Bookmark", handover: "Handover" });
  });

  it("reads the issue number at the end of the link", () => {
    expect(issueNumber("https://example.com/acme/app/issues/12")).toBe(12);
    expect(issueNumber("https://example.com/acme")).toBeNull();
  });
});

describe("ageText", () => {
  it.each([
    [at(15, 8, 9), "1 min"],
    [at(15, 8, 10), "1 min"],
    [at(15, 0, 10), "8 h"],
    [at(14, 8, 10), "1 day"],
    [at(3, 8, 10), "12 days"],
  ])("words the time since %s as %s", (created, text) => {
    expect(ageText(created, NOW)).toBe(text);
  });
});

describe("the URL", () => {
  it("reads a follow-up status and ignores a session status", () => {
    expect(parseFollowUpStatus(new URLSearchParams("status=picked-up"))).toBe("picked-up");
    expect(parseFollowUpStatus(new URLSearchParams("status=ended"))).toBeNull();
  });

  it("reads the older issue parameter as the follow-up number", () => {
    expect(parseFollowUpNumber(new URLSearchParams("issue=153"))).toBe(153);
    expect(parseFollowUpNumber(new URLSearchParams("followup=4&issue=153"))).toBe(4);
    expect(parseFollowUpNumber(new URLSearchParams("issue=x"))).toBeNull();
  });

  it("writes the choices, leaves defaults out and drops the named follow-up", () => {
    const prev = new URLSearchParams("view=followups&followup=2&issue=2&status=done&kind=handover");

    expect(withChoices(prev, "waiting", "all").toString()).toBe("view=followups");
    expect(withChoices(prev, "done", "bookmark").toString()).toBe("view=followups&status=done&kind=bookmark");
  });

  it("names a follow-up's trail and keeps the chosen status and kind", () => {
    const prev = new URLSearchParams("view=followups&issue=2&status=done&kind=handover");

    expect(followUpSearch(prev, 4).toString()).toBe("view=followups&status=done&kind=handover&followup=4");
  });

  it("leaves a session card for the trail, or for the list", () => {
    const prev = new URLSearchParams("view=timeline&session=mock-a&message=2&issue=1");

    expect(showFollowUpsSearch(prev, 4).toString()).toBe("view=followups&followup=4");
    expect(showFollowUpsSearch(prev).toString()).toBe("view=followups");
  });

  it("counts the follow-ups of each status", () => {
    const list = [followUp(), followUp({ status: "done" }), followUp({ status: "done" })];

    expect(countByStatus(list)).toEqual({ waiting: 1, "picked-up": 0, done: 2 });
  });
});

describe("where it came from", () => {
  const message = {
    type: "message" as const, flag_id: 1, session_id: "mock-a", session_title: "Release lib", session_deleted: false,
    excerpt: "", note: "", flagged_at: at(14, 8), message_index: 3, role: "user" as const, kind: "text" as const,
    message_at: null,
  };

  it("names a flagged message and points at it", () => {
    const origin = originOf(followUp({ flags: [message] }));

    expect(origin.lead).toBe("flagged in a message in");
    expect(origin.when).toBe("Mon 14 Dec 08:00");
    expect(originSearch(new URLSearchParams("view=followups"), origin.session!.target).toString()).toBe(
      "view=followups&session=mock-a&message=3",
    );
  });

  it("names a flagged checkpoint and points at its row on the Timeline", () => {
    const checkpoint = {
      type: "checkpoint" as const, flag_id: 1, session_id: "mock-a", session_title: "Release lib", session_deleted: false,
      excerpt: "", note: "", flagged_at: at(14, 8), checkpoint_id: null, row_kind: "started" as const, row_at: null,
    };

    const origin = originOf(followUp({ flags: [checkpoint] }));

    expect(origin.lead).toBe("flagged in a checkpoint in");
    expect(originSearch(new URLSearchParams("view=followups&group=project&status=done"), origin.session!.target).toString()).toBe(
      "view=timeline&checkpoint_session=mock-a&checkpoint=started",
    );
  });

  it("says when a handover was last handed over", () => {
    const steps = [step({ kind: "handover_written", at: at(14, 9) }), step({ id: 2, kind: "handover_written", at: at(15, 3, 12) })];

    const origin = originOf(followUp({ kind: "handover", steps }));

    expect(origin.lead).toBe("handed over");
    expect(origin.when).toBe("Tue 15 Dec 03:12");
    expect(origin.session?.title).toBe("Flaky");
  });

  it("has no session when none is known", () => {
    expect(originOf(followUp({ flagged_in: null })).session).toBeNull();
  });
});

describe("the continuing session", () => {
  it("says the Ledger linked what it found", () => {
    expect(continuationOf(followUp({ current_session: CONTINUING }))).toMatchObject({
      lead: "Continued in", title: "Day two", linkedBy: "Linked by the Ledger.",
    });
  });

  it("says the user linked a link made by hand", () => {
    expect(continuationOf(followUp({ current_session: { ...CONTINUING, how: "hand" } }))).toMatchObject({
      lead: "Linked to", linkedBy: "Linked by you.",
    });
  });

  it("suggests a next step for a picked up one and a waiting bookmark only", () => {
    expect(hintText(followUp({ status: "picked-up" }))).toBe("Press Mark done once the fix is finished.");
    expect(hintText(followUp({ kind: "bookmark" }))).toBe("Open it from the title. Mark done when you no longer need it.");
    expect(hintText(followUp())).toBe("");
    expect(hintText(followUp({ status: "done" }))).toBe("");
  });
});

describe("actionsFor", () => {
  const kinds = ["fix-later", "bookmark", "handover"] as const;

  it.each(kinds)("offers Continue, the manual link and Mark done on a waiting %s", (kind) => {
    expect(actionsFor(followUp({ kind }))).toEqual(["continue", "link", "done"]);
  });

  it.each(kinds)("adds Undo link on a picked up %s", (kind) => {
    const item = followUp({ kind, status: "picked-up", current_session: CONTINUING, steps: [LINKED] });

    expect(actionsFor(item)).toEqual(["continue", "link", "done", "unlink"]);
  });

  it.each(kinds)("offers Reopen on a done %s, and Undo link with a linked session", (kind) => {
    expect(actionsFor(followUp({ kind, status: "done" }))).toEqual(["reopen"]);
    const linked = followUp({ kind, status: "done", current_session: CONTINUING, steps: [LINKED] });
    expect(actionsFor(linked)).toEqual(["reopen", "unlink"]);
  });

  it("offers no Undo link for a link the server cannot take back", () => {
    const item = followUp({ status: "done", current_session: CONTINUING, steps: [{ ...LINKED, undoable: false }] });

    expect(actionsFor(item)).toEqual(["reopen"]);
  });
});

describe("what can be undone", () => {

  it("offers the link of the continuing session", () => {
    expect(undoableLink(followUp({ current_session: CONTINUING, steps: [step(), LINKED] }))?.action_id).toBe("a2");
    expect(undoableLink(followUp({ steps: [step(), LINKED] }))).toBeNull();
  });
});

describe("continueCopy", () => {
  const handover = {
    created_at: at(15, 3), pointer: "h.md", resume_prompt: "Read the handover", session_id: "mock-a",
    session_deleted: false, session_status: null, session_status_label: null, folder: "", folder_exists: true,
  };

  it("copies the title and number as the Ledger reads them, for a follow-up that is not a handover", () => {
    expect(continueCopy(followUp({ id: 12 }))).toMatchObject({ text: "Focus ring (Ledger follow-up FU-12)" });
    expect(continueCopy(followUp({ id: 12, kind: "bookmark", note: "Compare the error." }))).toMatchObject({
      text: "Focus ring (Ledger follow-up FU-12)\nCompare the error.",
    });
  });

  it("copies the handover's resume prompt", () => {
    expect(continueCopy(followUp({ kind: "handover", handover }))).toMatchObject({ text: "Read the handover" });
  });

  it("is off with a reason for a deleted session or a missing prompt", () => {
    expect(continueCopy(followUp({ kind: "handover", handover: { ...handover, session_deleted: true } }))).toEqual({
      reason: "Session deleted. There is nothing to resume.",
    });
    const noFile = { ...handover, resume_prompt: null, resume_prompt_reason: "No handover file was saved" };
    expect(continueCopy(followUp({ kind: "handover", handover: noFile }))).toEqual({ reason: "No handover file was saved" });
  });
});

describe("actionMessage", () => {
  it("words each action from the answer", () => {
    expect(actionMessage("done", followUp({ status: "done" }))).toBe("Marked done: Focus ring. It is under Done now.");
    expect(actionMessage("reopen", followUp())).toBe("Reopened: Focus ring. It is Waiting again.");
    expect(actionMessage("unlink", followUp())).toBe("Link removed: Focus ring is Waiting again.");
    expect(actionMessage("link", followUp({ status: "done", current_session: CONTINUING }))).toBe(
      "Linked to Day two and moved to Done.",
    );
    expect(actionMessage("link", followUp({ status: "picked-up", current_session: CONTINUING }))).toBe(
      "Linked to Day two. It is under Picked up now.",
    );
  });
});

describe("trailSteps", () => {
  const words = (over: Partial<FollowUp>) => trailSteps(followUp(over)).map((s) => [s.lead, s.session?.title ?? "", s.detail]);

  it("shows the two steps that have not happened", () => {
    expect(words({})).toEqual([
      ["Flagged in", "Release lib", "Mon 14 Dec 08:00 · by you"],
      ["Not continued yet", "", ""],
      ["Not done yet", "", ""],
    ]);
  });

  it("says a handover linked by hand is done because it was picked up", () => {
    const current_session = { ...CONTINUING, how: "hand" as const, at: at(15, 7) };

    expect(words({ kind: "handover", status: "done", current_session }).slice(1)).toEqual([
      ["Continued in", "Day two", "Tue 15 Dec 07:00 · linked by you"],
      ["Done", "", "Tue 15 Dec 07:00 · because it was picked up"],
    ]);
  });

  it("leaves the middle step out of a Done follow-up no session continued", () => {
    const steps = [step({ id: 3, kind: "done", at: at(15, 7), session_id: null })];

    expect(words({ status: "done", steps }).slice(1)).toEqual([["Done", "", "Tue 15 Dec 07:00 · by you"]]);
  });

  it("does not count a Mark done that a Reopen took back", () => {
    const steps = [step({ id: 3, kind: "done", session_id: null }), step({ id: 4, kind: "reopened", session_id: null })];

    expect(words({ status: "waiting", steps }).map(([lead]) => lead)).toEqual(["Flagged in", "Not continued yet", "Not done yet"]);
  });
});
