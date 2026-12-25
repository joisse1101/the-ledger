import { describe, expect, it } from "vitest";
import type { CardClaude, HandoverView, LiveStatus } from "../api/types";
import { sessionActions, showsResumeCommand, type SessionAction, type SessionFacts, type SessionSurface } from "./sessionActions";

const handover: HandoverView = {
  created_at: "2026-12-15T03:12:00Z",
  pointer: "h.md",
  follow_up: { id: 9, title: "Retries", status: "waiting" },
};

function facts(over: Partial<SessionFacts> = {}): SessionFacts {
  return { status: "ended", folder: "C:\\work\\alpha", folderExists: true, isLocal: true, ...over };
}

function claude(over: Partial<CardClaude> = {}): CardClaude {
  return {
    summarise: { enabled: true, reason: "" },
    write_handover: { enabled: true, reason: "", again: false },
    run: null,
    ...over,
  };
}

const labels = (actions: SessionAction[]) => actions.map((a) => a.label);
const find = (surface: SessionSurface, over: Partial<SessionFacts>, id: string) => {
  const { main, menu } = sessionActions(facts(over), surface);
  return [...main, ...menu].find((a) => a.id === id);
};

describe("an All sessions row", () => {
  it("offers Hand over, Open session, Flag and Copy resume command for an Ended session", () => {
    expect(labels(sessionActions(facts(), "row").menu)).toEqual(["Hand over…", "Open session", "Flag", "Copy resume command"]);
  });

  it("offers Continue, the link and Read handover for a Handed over session, and no Hand over", () => {
    const { main, menu } = sessionActions(facts({ status: "handed-over", handover }), "row");
    expect(main).toEqual([]);
    expect(labels(menu)).toEqual(["Continue", "I continued this in…", "Open session", "Flag", "Copy resume command", "Read handover"]);
    expect(menu.every((a) => a.off === undefined)).toBe(true);
    expect(menu.find((a) => a.id === "flag")?.hint).toBe("Next: choose Fix later or Bookmark.");
  });

  it.each<[LiveStatus, string | undefined]>([
    ["working", undefined],
    ["working-in-background", undefined],
    ["needs-you", "Answer the question first."],
    ["your-turn", undefined],
    ["ended", undefined],
  ])("says why Hand over is off on a %s session", (status, reason) => {
    expect(find("row", { status }, "hand-over")?.off).toBe(reason);
  });

  it("says the status could not be read", () => {
    expect(find("row", { status: null }, "hand-over")?.off).toBe("Status could not be read.");
  });

  it.each<[LiveStatus, boolean]>([
    ["working", false],
    ["working-in-background", false],
    ["needs-you", true],
    ["your-turn", true],
    ["handed-over", true],
    ["ended", true],
  ])("lets a %s session copy the resume command: %s", (status, allowed) => {
    expect(find("row", { status }, "copy-resume")?.off).toBe(
      allowed ? undefined : "No resume command while this session is working.",
    );
  });

  it("says the folder no longer exists", () => {
    expect(find("row", { folderExists: false }, "copy-resume")?.off).toBe("Folder no longer exists.");
    expect(find("row", { folder: "" }, "copy-resume")?.off).toBe("Folder no longer exists.");
  });

  it("keeps Continue off with the reason when the follow-up is Done or was never made", () => {
    const done = { ...handover, follow_up: { id: 9, title: "Retries", status: "done" as const } };
    expect(find("row", { status: "handed-over", handover: done }, "continue")?.off).toBe("Its follow-up is Done.");
    expect(find("row", { status: "handed-over", handover: { ...handover, follow_up: null } }, "link")?.off).toBe(
      "The follow-up could not be created.",
    );
  });

  it("offers only reading items on another device", () => {
    expect(labels(sessionActions(facts({ isLocal: false }), "row").menu)).toEqual(["Open session", "Copy resume command"]);
    expect(labels(sessionActions(facts({ status: "handed-over", handover, isLocal: false }), "row").menu)).toEqual([
      "Open session",
      "Copy resume command",
      "Read handover",
    ]);
  });
});

describe("a Timeline card", () => {
  it("has its main action, Open session and Flag outside the menu", () => {
    const { main, menu } = sessionActions(facts({ claude: claude() }), "card");
    expect(labels(main)).toEqual(["Hand over…", "Open session", "Flag"]);
    expect(labels(menu)).toEqual(["Copy resume command", "Summarise", "Add note"]);
  });

  it("puts Continue outside and the link in the menu when handed over", () => {
    const { main, menu } = sessionActions(facts({ status: "handed-over", handover, claude: claude() }), "card");
    expect(labels(main)).toEqual(["Continue", "Open session", "Flag"]);
    expect(labels(menu)).toEqual(["I continued this in…", "Read handover", "Copy resume command", "Summarise", "Add note"]);
  });

  it("shows the server's reasons on a working card", () => {
    const running = "A turn is running. Wait until it ends.";
    const server = claude({
      summarise: { enabled: false, reason: running },
      write_handover: { enabled: false, reason: running, again: false },
    });
    const { main, menu } = sessionActions(facts({ status: "working", claude: server }), "card");
    // Hand over stays on: the dialog offers /handover in place of a run.
    expect(main.find((a) => a.id === "hand-over")?.off).toBeUndefined();
    expect(menu.find((a) => a.id === "summarise")?.off).toBe(running);
    expect(menu.find((a) => a.id === "copy-resume")?.off).toBe("No resume command while this session is working.");
  });

  it("repeats the server's nothing-new reason with its time", () => {
    const reason = "Nothing new was said since the last summary at 07:50, so there is nothing to summarise (no call is made).";
    expect(find("card", { claude: claude({ summarise: { enabled: false, reason } }) }, "summarise")?.off).toBe(reason);
  });

  it("keeps Summarise off while a run is going", () => {
    const server = claude({ run: { action: "handover", state: "running", model: "mock" } });
    expect(find("card", { claude: server }, "summarise")?.off).toBe("Claude is already working on this session.");
  });

  it("offers only reading items on another device, with Summarise off", () => {
    const { main, menu } = sessionActions(facts({ claude: claude(), isLocal: false }), "card");
    expect(labels(main)).toEqual(["Open session"]);
    expect(labels(menu)).toEqual(["Copy resume command", "Summarise"]);
    expect(menu[1].off).toBe("Only on the PC the Ledger runs on.");
  });
});

describe("the session card", () => {
  it("has Flag, its main actions and Copy resume command as buttons", () => {
    expect(labels(sessionActions(facts({ status: "handed-over", handover }), "session").main)).toEqual([
      "Flag",
      "Continue",
      "I continued this in…",
      "Read handover",
      "Copy resume command",
    ]);
    expect(labels(sessionActions(facts(), "session").main)).toEqual(["Flag", "Hand over…", "Copy resume command"]);
  });
});

describe("showsResumeCommand", () => {
  it("falls back to the live flag when there is no status", () => {
    expect(showsResumeCommand({ live: true })).toBe(false);
    expect(showsResumeCommand({ status: null, live: false })).toBe(true);
  });
});
