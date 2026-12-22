// The pure parts of the notes UI: the types' words, the reminder days and the toast text.

import type { NoteKind } from "../api/types";

export const NOTE_KINDS: NoteKind[] = ["log", "issue", "thought"];
export const NOTE_KIND_LABELS: Record<NoteKind, string> = { log: "Log", issue: "Issue", thought: "Thought" };
/** The hint under the Type choice of the form (AddNote board, frame B1). */
export const NOTE_KIND_HINTS: Record<NoteKind, string> = {
  thought: "A loose idea. It shows in the Timeline. Thought is the default type.",
  log: "A dated entry. Add a session to put it in that session's history.",
  issue: "Something to fix. It is added to Issues as Open.",
};

export const EMPTY_TEXT_MESSAGE = "Write something first. A note can't be empty.";
export const EMPTY_QUICK_MESSAGE = "Write something first. Nothing was saved.";
export const PAST_DAY_MESSAGE = "Pick today or a later day.";
export const REPO_MESSAGE = "Choose a repo. A note of type Issue needs one.";
export const SAVE_FAILED_MESSAGE = "Couldn't save the note. Your text is still in the form. Try again.";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONDAY = 1;
const DAYS_IN_WEEK = 7;

const pad = (n: number) => String(n).padStart(2, "0");

/** A local date as `YYYY-MM-DD`, the form a date input and the server use. */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function tomorrowDay(now: Date): string {
  return isoDay(addDays(now, 1));
}

/** The first Monday after today (a Monday today gives the one a week on). */
export function nextMondayDay(now: Date): string {
  const ahead = (MONDAY - now.getDay() + DAYS_IN_WEEK) % DAYS_IN_WEEK || DAYS_IN_WEEK;
  return isoDay(addDays(now, ahead));
}

/** "Wed 16 Dec" for a `YYYY-MM-DD` day; the text unchanged when it is not one. */
export function dayWords(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return day;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

export interface SavedToastParts {
  kind: NoteKind;
  sessionTitle?: string;
  issueTitle?: string;
  remindOn?: string;
}

/** "Saved Log on <session>, tagged to "<issue>". Reminder: Wed 16 Dec." */
export function savedToastText({ kind, sessionTitle, issueTitle, remindOn }: SavedToastParts): string {
  let text = `Saved ${NOTE_KIND_LABELS[kind]}`;
  if (sessionTitle) text += ` on ${sessionTitle}`;
  if (issueTitle) text += `, tagged to "${issueTitle}"`;
  text += ".";
  if (remindOn) text += ` Reminder: ${dayWords(remindOn)}.`;
  return text;
}
