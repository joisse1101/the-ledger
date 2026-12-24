import { describe, expect, it } from "vitest";
import type { Note, TimelineCard } from "../api/types";
import { buildTimeline, clockWithDay, dayLabel, duration, metaText, readLastVisit, summaryTiles, writeLastVisit } from "./timeline";

const NOW = new Date(2026, 11, 15, 8, 10);

function card(over: Partial<TimelineCard>): TimelineCard {
  return {
    session_id: "mock-1",
    title: "Mock session",
    project: "alpha",
    git_branch: "main",
    worktree: null,
    started_at: new Date(2026, 11, 14, 22, 10).toISOString(),
    updated_at: new Date(2026, 11, 15, 7, 50).toISOString(),
    why: "mock prompt",
    status: "working",
    status_label: "Working",
    quiet_minutes: null,
    latest_checkpoint: null,
    checkpoint_count: 0,
    flag_count: 0,
    handover: null,
    handover_failure: null,
    folder: "C:\\work\\alpha",
    folder_exists: true,
    ...over,
  };
}

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();

describe("buildTimeline", () => {
  const cards = [
    card({ session_id: "a", status: "working", updated_at: at(15, 8, 0) }),
    card({ session_id: "b", status: "ended", updated_at: at(15, 1, 0) }),
    card({ session_id: "c", status: "handed-over", updated_at: at(14, 21, 0) }),
    card({ session_id: "d", status: "ended", updated_at: at(14, 9, 0) }),
    card({ session_id: "e", status: "your-turn", updated_at: at(15, 7, 0) }),
  ];

  it("puts running sessions in Now, newest first, and finished ones after the last visit in Since you left", () => {
    const { bands } = buildTimeline(cards, new Date(2026, 11, 14, 23, 40), NOW);
    expect(bands.map((b) => b.kind)).toEqual(["now", "since", "day"]);
    expect(bands[0].cards.map((c) => c.session_id)).toEqual(["a", "e"]);
    expect(bands[1].cards.map((c) => c.session_id)).toEqual(["b"]);
    expect(bands[1].label).toBe("Since you left (Mon 23:40)");
    expect(bands[2].label).toBe("Yesterday");
    expect(bands[2].cards.map((c) => c.session_id)).toEqual(["c", "d"]);
  });

  it("keeps an empty Since you left band when something was remembered, and has none otherwise", () => {
    const quiet = buildTimeline([card({ status: "ended", updated_at: at(13, 9) })], new Date(2026, 11, 15, 8, 0), NOW);
    expect(quiet.bands.map((b) => [b.kind, b.cards.length])).toEqual([["since", 0], ["day", 1]]);
    const first = buildTimeline(cards, null, NOW);
    expect(first.bands.map((b) => b.kind)).toEqual(["now", "day", "day"]);
  });
});

function note(over: Partial<Note>): Note {
  return { id: 1, kind: "thought", text: "A thought", session_id: null, follow_up_id: null, next_action: "", remind_at: null, done_at: null, created_at: at(15, 8, 12), updated_at: "", ...over };
}

describe("buildTimeline with notes", () => {
  const cards = [
    card({ session_id: "a", status: "working", updated_at: at(15, 8, 5) }),
    card({ session_id: "b", status: "ended", updated_at: at(15, 1, 0) }),
    card({ session_id: "d", status: "ended", updated_at: at(14, 9, 0) }),
  ];
  const last = new Date(2026, 11, 14, 23, 40);

  it("interleaves a note with the cards of its band in time order, newest first", () => {
    const notes = [note({ id: 1, session_id: "a", created_at: at(15, 8, 12) }), note({ id: 2, session_id: "a", created_at: at(15, 7, 0) })];
    const { bands } = buildTimeline(cards, last, NOW, notes);
    expect(bands[0].entries.map((e) => e.key)).toEqual(["note-1", "card-a", "note-2"]);
    expect(bands[0].notes.map((n) => n.id)).toEqual([1, 2]);
    expect(bands[0].sub).toBe("working right now · 2 notes");
  });

  it("puts a note with no live session in Since you left when it is newer than the last visit, else in its day", () => {
    const notes = [note({ id: 3, created_at: at(15, 8, 9) }), note({ id: 4, created_at: at(14, 10, 0) })];
    const { bands } = buildTimeline(cards, last, NOW, notes);
    expect(bands.map((b) => b.kind)).toEqual(["now", "since", "day"]);
    expect(bands[1].entries.map((e) => e.key)).toEqual(["note-3", "card-b"]);
    expect(bands[2].entries.map((e) => e.key)).toEqual(["note-4", "card-d"]);
  });

  it("makes a band for a day that holds only a note, newest day first", () => {
    const { bands } = buildTimeline(cards, null, NOW, [note({ id: 5, created_at: at(13, 9, 0) })]);
    expect(bands.map((b) => b.label)).toEqual(["Now", "Today", "Yesterday", "Sun 13 Dec"]);
    expect(bands[3].cards).toHaveLength(0);
    expect(bands[3].sub).toBe("1 note");
  });
});

describe("summaryTiles", () => {
  it("draws six tiles in the board order, with since-times for the waiting ones", () => {
    const counts = { working: 3, "working-in-background": 1, "needs-you": 1, "your-turn": 2, "handed-over": 2, ended: 2, unknown: 0 };
    const cards = [
      card({ status: "needs-you", updated_at: at(15, 1, 22) }),
      card({ status: "your-turn", updated_at: at(15, 0, 40) }),
      card({ status: "working", quiet_minutes: 32 }),
    ];
    const tiles = summaryTiles(counts, cards, new Date(2026, 11, 14, 23, 40), NOW);
    expect(tiles.map((t) => t.label)).toEqual(["Working", "Working in background", "Needs you", "Your turn", "Ended", "Handed over"]);
    expect(tiles.map((t) => t.count)).toEqual([3, 1, 1, 2, 2, 2]);
    expect(tiles[0].sub).toBe("1 quiet");
    expect(tiles[1].sub).toBe("right now");
    expect(tiles[2].attention).toBe(true);
    expect(tiles[2].sub).toBe("since 01:22");
    expect(tiles[3].sub).toBe("since 00:40");
    expect(tiles[4].sub).toBe("in this range");
  });
});

describe("time words", () => {
  it("labels days and lengths", () => {
    expect(dayLabel(NOW, NOW)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 9, 12), NOW)).toBe("Wed 9 Dec");
    expect(clockWithDay(NOW, NOW)).toBe("08:10");
    expect(duration(70 * 60_000)).toBe("1 h 10 min");
    expect(duration(10 * 3_600_000)).toBe("10 h");
  });

  it("words the meta line by status", () => {
    expect(metaText(card({ status: "ended", started_at: at(14, 23, 5), updated_at: at(15, 0, 15) }), NOW)).toBe(
      "Started Mon 23:05 · ran 1 h 10 min",
    );
    expect(metaText(card({ status: "working", started_at: at(15, 7, 52) }), NOW)).toBe("Started 07:52 · working 18 min");
  });
});

describe("last visit storage", () => {
  it("round-trips and ignores junk", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(readLastVisit(storage)).toBeNull();
    writeLastVisit(storage, NOW);
    expect(readLastVisit(storage)?.getTime()).toBe(NOW.getTime());
    store.set("ledger.timeline.lastVisit", "nonsense");
    expect(readLastVisit(storage)).toBeNull();
  });
});
