import { describe, expect, it } from "vitest";
import type { Note, TimelineCard } from "../api/types";
import { DEFAULT_FILTERS } from "./sessionFilters";
import { bandNotes, dayWords, isoDay, nextMondayDay, notesShown, savedToastText, tomorrowDay } from "./notes";

describe("note dates", () => {
  const tuesday = new Date(2026, 11, 15, 8, 30);

  it("gives tomorrow and the next Monday as local days", () => {
    expect(tomorrowDay(tuesday)).toBe("2026-12-16");
    expect(nextMondayDay(tuesday)).toBe("2026-12-21");
  });

  it("gives the Monday a week on when today is a Monday", () => {
    expect(nextMondayDay(new Date(2026, 11, 14))).toBe("2026-12-21");
  });

  it("writes a day in words and a date as YYYY-MM-DD", () => {
    expect(dayWords("2026-12-16")).toBe("Wed 16 Dec");
    expect(isoDay(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("writes the saved toast with the session, issue and reminder when given", () => {
    expect(savedToastText({ kind: "thought" })).toBe("Saved Thought.");
    expect(savedToastText({ kind: "log", sessionTitle: "S", issueTitle: "I", remindOn: "2026-12-16" })).toBe(
      'Saved Log on S, tagged to "I". Reminder: Wed 16 Dec.',
    );
  });
});

describe("which notes the Timeline lists", () => {
  const now = new Date(2026, 11, 15, 8, 30);
  const at = (day: number, h = 8) => new Date(2026, 11, day, h).toISOString();
  const note = (id: number, over: Partial<Note> = {}): Note => ({
    id, kind: "thought", text: "t", session_id: null, issue_id: null, next_action: "", remind_at: null, done_at: null, created_at: at(15), updated_at: "", ...over,
  });
  const card = (session_id: string, status: TimelineCard["status"]) => ({ session_id, status }) as TimelineCard;
  const ids = (list: Note[]) => list.map((n) => n.id);

  it("leaves out Issue notes and the due ones, which show elsewhere", () => {
    const listed = bandNotes([note(1), note(2, { kind: "issue" }), note(3)], new Set([3]), DEFAULT_FILTERS, [], now);
    expect(ids(listed)).toEqual([1]);
  });

  it("hides every note under a status filter or Flagged only, as the board does", () => {
    expect(notesShown({ ...DEFAULT_FILTERS, status: "ended" })).toBe(false);
    expect(notesShown({ ...DEFAULT_FILTERS, flaggedOnly: true })).toBe(false);
    expect(bandNotes([note(1)], new Set(), { ...DEFAULT_FILTERS, status: "ended" }, [], now)).toEqual([]);
  });

  it("keeps a note inside the range and drops an older one, unless its session is still live", () => {
    const notes = [note(1), note(2, { created_at: at(1) }), note(3, { created_at: at(1), session_id: "live" })];
    const listed = bandNotes(notes, new Set(), { ...DEFAULT_FILTERS, range: "day" }, [card("live", "working")], now);
    expect(ids(listed)).toEqual([1, 3]);
  });

  it("follows chosen months instead of the range", () => {
    const notes = [note(1, { created_at: new Date(2026, 10, 20).toISOString() }), note(2, { created_at: new Date(2026, 9, 20).toISOString() })];
    expect(ids(bandNotes(notes, new Set(), { ...DEFAULT_FILTERS, months: ["2026-11"] }, [], now))).toEqual([1]);
  });

  it("with a project chosen, lists only notes tied to a session that is on the page", () => {
    const notes = [note(1), note(2, { session_id: "a" }), note(3, { session_id: "gone" })];
    const listed = bandNotes(notes, new Set(), { ...DEFAULT_FILTERS, projects: ["alpha"] }, [card("a", "ended")], now);
    expect(ids(listed)).toEqual([2]);
  });
});
