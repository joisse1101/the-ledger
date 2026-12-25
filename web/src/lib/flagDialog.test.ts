import { describe, expect, it } from "vitest";
import type { LiveStatus } from "../api/types";
import {
  handoverCommand,
  handoverWay,
  choicesFor,
  chooseReason,
  handoverPoint,
  saveLabel,
  separateRunLine,
  wholeSessionLine,
  type FlagSource,
} from "./flagDialog";

const session = (status?: LiveStatus | null): FlagSource => ({ type: "session", sessionId: "mock-1", session: { title: "Mock", status } });
const NOTE: FlagSource = { type: "note", noteId: 1, noteKind: "thought", text: "x", createdAt: "2026-12-15T08:00:00", sessionId: null };
const names = (source: FlagSource) => choicesFor(source).map((o) => o.label);
const handOver = (source: FlagSource) => choicesFor(source).find((o) => o.choice === "handover");

describe("handing over an open session", () => {
  it.each<[LiveStatus, boolean | undefined, string]>([
    ["your-turn", true, "command"],
    ["working", true, "command"],
    ["working-in-background", false, "install"],
    ["your-turn", undefined, "unknown"],
    ["ended", true, "run"],
    ["needs-you", true, "run"],
  ])("for a %s session with installed %s is %s", (status, installed, way) => {
    expect(handoverWay(session(status), installed)).toBe(way);
  });

  it.each([
    ["", "/handover"],
    ["  \n ", "/handover"],
    [" one\r\ntwo\nthree ", "/handover one two three"],
    ["one\n\n   two  \n three", "/handover one two three"],
  ])("copies the note %j as %s", (note, command) => {
    expect(handoverCommand(note)).toBe(command);
  });
});

describe("the choices of the flag dialog", () => {
  it.each<LiveStatus>(["your-turn", "working", "working-in-background", "ended"])("offers Hand over for a %s session", (status) => {
    expect(names(session(status))).toEqual(["Fix later", "Bookmark", "Hand over"]);
    expect(handOver(session(status))?.off).toBeUndefined();
  });

  it.each<[LiveStatus | null | undefined, string]>([
    ["needs-you", "Answer the question first."],
    [null, "Status could not be read."],
    [undefined, "Status could not be read."],
  ])("shows Hand over as off for a %s session", (status, reason) => {
    expect(handOver(session(status))?.off).toBe(reason);
    expect(chooseReason(choicesFor(session(status)))).toBe("Choose Fix later or Bookmark.");
  });

  it("offers no Hand over to a Handed over session or a note", () => {
    expect(names(session("handed-over"))).toEqual(["Fix later", "Bookmark"]);
    expect(names(NOTE)).toEqual(["Fix later", "Bookmark"]);
  });

  it("words the button after the choice", () => {
    const all = choicesFor(session("ended"));
    expect(saveLabel(null, all, false)).toBe("Save flag");
    expect(saveLabel(null, choicesFor(NOTE), false)).toBe("Save for later");
    expect(saveLabel("fix-later", all, false)).toBe("Save for later");
    expect(saveLabel("fix-later", all, true)).toBe("Save and create GitHub issue");
    expect(saveLabel("bookmark", all, false)).toBe("Save bookmark");
    expect(saveLabel("handover", all, false)).toBe("Review estimate…");
    expect(chooseReason(all)).toBe("Choose Fix later, Bookmark or Hand over first.");
  });

  it("names the point a handover stops at, and says the whole session goes", () => {
    const message: FlagSource = { type: "message", sessionId: "m", session: { title: "t" }, index: 3, role: "Assistant reply", time: null, text: "x" };
    const row: FlagSource = { type: "checkpoint", sessionId: "m", session: { title: "t" }, checkpointId: 7, time: null, text: "x", label: "Checkpoint" };
    expect(handoverPoint(session("ended"))).toBeUndefined();
    expect(handoverPoint(message)).toEqual({ message_index: 3 });
    expect(handoverPoint(row)).toEqual({ checkpoint_id: 7 });
    expect(handoverPoint({ ...row, checkpointId: null })).toEqual({ started: true });
    expect(wholeSessionLine(session("ended"))).toBeNull();
    expect(wholeSessionLine(message)).toContain("not only this message");
    expect(separateRunLine(session("ended"))).toContain("has Ended");
    expect(separateRunLine(session("your-turn"))).toBe("A separate Claude run writes the note.");
  });
});
