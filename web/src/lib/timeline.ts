// The pure parts of the Timeline view: which band a card belongs to, the summary tiles, and the
// small time words the cards use. Kept out of the components so they can be tested on their own.

import type { CardCheckpoint, LiveStatus, Note, TimelineCard, TimelineResponse } from "../api/types";

export const LAST_VISIT_KEY = "ledger.timeline.lastVisit";
/** The first summary is due this long after a session starts (the default of the hourly setting). */
export const FIRST_SUMMARY_MS = 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type BandKind = "now" | "since" | "day";

/** One row of a band: a session card or a note by the user, placed by its time. */
export type BandEntry =
  | { type: "card"; key: string; at: number; card: TimelineCard }
  | { type: "note"; key: string; at: number; note: Note };

export interface Band {
  key: string;
  kind: BandKind;
  label: string;
  sub: string;
  /** The session cards of the band, newest activity first. */
  cards: TimelineCard[];
  /** The notes of the band, newest first. */
  notes: Note[];
  /** Cards and notes together in time order, newest first (the AddNote board, frame D). */
  entries: BandEntry[];
}

export interface Timeline {
  bands: Band[];
  /** The marker is drawn above the first band after Since you left. Null with no remembered visit. */
  lastVisit: Date | null;
}

function stamp(iso: string | null): number {
  const value = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(value) ? 0 : value;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** HH:MM in local time, or "--". */
export function clock(value: Date | string | null | undefined): string {
  if (!value) return "--";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "--";
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "Today", "Yesterday" or "Mon 14 Dec" for a day, counted from `now`. */
export function dayLabel(date: Date, now: Date): string {
  const back = Math.round((startOfDay(now) - startOfDay(date)) / DAY_MS);
  if (back === 0) return "Today";
  if (back === 1) return "Yesterday";
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** "08:10" for today, "Mon 23:40" for another day: where a time alone could be misread. */
export function clockWithDay(date: Date, now: Date): string {
  return startOfDay(date) === startOfDay(now) ? clock(date) : `${WEEKDAYS[date.getDay()]} ${clock(date)}`;
}

/** "Tue 15 Dec 03:12": a moment with its day, for a trace line. */
export function dateWithClock(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "--";
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]} ${clock(date)}`;
}

/** "3 min", "1 h 10 min", "10 h" for a length of time. */
export function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** Statuses of a finished session: they leave the Now band. */
export function isFinished(status: LiveStatus | null | undefined): boolean {
  return status === "ended" || status === "handed-over";
}

const noteWord = (count: number) => `${count} ${count === 1 ? "note" : "notes"}`;

/** The band's sub line with a note count added when the band holds notes. */
function withNotes(sub: string, count: number): string {
  if (!count) return sub;
  return sub ? `${sub} · ${noteWord(count)}` : noteWord(count);
}

function makeBand(key: string, kind: BandKind, label: string, sub: string, cards: TimelineCard[], notes: Note[]): Band {
  const entries: BandEntry[] = [
    ...cards.map((card): BandEntry => ({ type: "card", key: `card-${card.session_id}`, at: stamp(card.updated_at), card })),
    ...notes.map((note): BandEntry => ({ type: "note", key: `note-${note.id}`, at: stamp(note.created_at), note })),
  ].sort((a, b) => b.at - a.at);
  return { key, kind, label, sub: withNotes(sub, notes.length), cards, notes, entries };
}

/** Sorts newest activity first, then splits into Now, Since you left and a band per earlier day. A note joins
 *  the Now band when it is tied to a session still in it, the Since you left band when it is newer than the last
 *  visit, and otherwise the band of its day; cards and notes then sit together in time order. */
export function buildTimeline(cards: TimelineCard[], lastVisit: Date | null, now: Date, notes: Note[] = []): Timeline {
  const sorted = [...cards].sort((a, b) => stamp(b.updated_at) - stamp(a.updated_at));
  const nowCards: TimelineCard[] = [];
  const sinceCards: TimelineCard[] = [];
  const days = new Map<number, TimelineCard[]>();
  for (const card of sorted) {
    if (!isFinished(card.status)) nowCards.push(card);
    else if (lastVisit && stamp(card.updated_at) > lastVisit.getTime()) sinceCards.push(card);
    else {
      const day = startOfDay(new Date(stamp(card.updated_at)));
      days.set(day, [...(days.get(day) ?? []), card]);
    }
  }
  const liveSessions = new Set(nowCards.map((card) => card.session_id));
  const nowNotes: Note[] = [];
  const sinceNotes: Note[] = [];
  const dayNotes = new Map<number, Note[]>();
  for (const note of [...notes].sort((a, b) => stamp(b.created_at) - stamp(a.created_at))) {
    if (note.session_id && liveSessions.has(note.session_id)) nowNotes.push(note);
    else if (lastVisit && stamp(note.created_at) > lastVisit.getTime()) sinceNotes.push(note);
    else {
      const day = startOfDay(new Date(stamp(note.created_at)));
      dayNotes.set(day, [...(dayNotes.get(day) ?? []), note]);
    }
  }
  const bands: Band[] = [];
  if (nowCards.length || nowNotes.length) {
    const waiting = nowCards.filter((c) => c.status === "needs-you").length;
    const sub = nowCards.length
      ? waiting ? `working right now · ${waiting} needs you` : "working right now"
      : "";
    bands.push(makeBand("now", "now", "Now", sub, nowCards, nowNotes));
  }
  if (lastVisit) {
    bands.push(
      makeBand("since", "since", `Since you left (${clockWithDay(lastVisit, now)})`, sinceCards.length ? "changed while you were away" : "", sinceCards, sinceNotes),
    );
  }
  const dayKeys = [...new Set([...days.keys(), ...dayNotes.keys()])].sort((a, b) => b - a);
  for (const day of dayKeys) {
    const dayCards = days.get(day) ?? [];
    const date = new Date(day);
    const sub = dayCards.length ? (dayLabel(date, now) === "Yesterday" ? `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]} · seen before` : "seen before") : "";
    bands.push(makeBand(`day-${day}`, "day", dayLabel(date, now), sub, dayCards, dayNotes.get(day) ?? []));
  }
  return { bands, lastVisit };
}

export interface SummaryTile {
  key: string;
  label: string;
  count: number;
  sub: string;
  /** Needs you is outlined in amber while any session waits. */
  attention: boolean;
}

/** The six tiles of the summary strip, in the order of the boards: the four ongoing statuses, then Ended and
 *  Handed over. Needs you and Your turn say since when the oldest such session has waited. */
export function summaryTiles(
  counts: TimelineResponse["counts"],
  cards: TimelineCard[],
  _lastVisit: Date | null,
  now: Date,
): SummaryTile[] {
  const quiet = cards.filter((c) => c.quiet_minutes !== null && c.quiet_minutes !== undefined).length;
  const count = (status: LiveStatus) => counts[status] ?? 0;
  const since = (status: LiveStatus): string => {
    const times = cards.filter((c) => c.status === status).map((c) => stamp(c.updated_at)).filter((t) => t > 0);
    return times.length ? `since ${clockWithDay(new Date(Math.min(...times)), now)}` : count(status) ? "waiting" : "";
  };
  return [
    { key: "working", label: "Working", count: count("working"), sub: quiet ? `${quiet} quiet` : "right now", attention: false },
    { key: "working-in-background", label: "Working in background", count: count("working-in-background"), sub: "right now", attention: false },
    { key: "needs-you", label: "Needs you", count: count("needs-you"), sub: since("needs-you"), attention: count("needs-you") > 0 },
    { key: "your-turn", label: "Your turn", count: count("your-turn"), sub: since("your-turn"), attention: false },
    { key: "ended", label: "Ended", count: count("ended"), sub: "in this range", attention: false },
    { key: "handed-over", label: "Handed over", count: count("handed-over"), sub: "in this range", attention: false },
  ];
}

/** When the first summary of a session with none is due, or null if its start is unknown. */
export function firstSummaryDue(card: TimelineCard): Date | null {
  const started = stamp(card.started_at);
  return started ? new Date(started + FIRST_SUMMARY_MS) : null;
}

/** The meta line under a card's title: when it started and how long it ran or has run. */
/** The newest summary that worked, or null when there is none. */
export function lastSummary(card: TimelineCard): CardCheckpoint | null {
  if (card.last_summary) return card.last_summary;
  return card.latest_checkpoint?.state === "ok" ? card.latest_checkpoint : null;
}

export function metaText(card: TimelineCard, now: Date): string {
  const started = stamp(card.started_at);
  const updated = stamp(card.updated_at);
  if (!started) return "";
  const startDate = new Date(started);
  const head = `Started ${clockWithDay(startDate, now)}`;
  if (card.status === "ended" && updated) return `${head} · ran ${duration(updated - started)}`;
  if (card.status === "handed-over") {
    const end = card.handover ? stamp(card.handover.created_at) || updated : updated;
    return end ? `${head} · ran ${duration(end - started)}` : head;
  }
  if (card.status === "working" || card.status === "working-in-background") {
    return `${head} · working ${duration(now.getTime() - started)}`;
  }
  return head;
}

export function readLastVisit(storage: Pick<Storage, "getItem">): Date | null {
  try {
    const raw = storage.getItem(LAST_VISIT_KEY);
    const value = raw ? Date.parse(raw) : NaN;
    return Number.isNaN(value) ? null : new Date(value);
  } catch {
    return null;
  }
}

export function writeLastVisit(storage: Pick<Storage, "setItem">, when: Date): void {
  try {
    storage.setItem(LAST_VISIT_KEY, when.toISOString());
  } catch {
    // Private mode or a full store: the marker is a convenience, not something to fail on.
  }
}
