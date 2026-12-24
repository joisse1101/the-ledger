import type { FollowUp, FollowUpKind, FollowUpStatus, FollowUpStep, FollowUpStepKind, Note } from "../api/types";
import { clockWithDay } from "./timeline";
import type { SessionFilters } from "./sessionFilters";

export const FOLLOW_UP_STATUS_LABELS: Record<FollowUpStatus, string> = {
  waiting: "Waiting",
  "picked-up": "Picked up",
  done: "Done",
};

export const FOLLOW_UP_KIND_LABELS: Record<FollowUpKind, string> = {
  "fix-later": "Fix later",
  bookmark: "Bookmark",
  handover: "Handover",
};

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_DAYS = { day: 1, week: 7, month: 30 } as const;

function inRange(createdAt: string, filters: SessionFilters, now: Date): boolean {
  const created = new Date(createdAt);
  if (filters.months.length) return filters.months.includes(createdAt.slice(0, 7));
  return now.getTime() - created.getTime() < RANGE_DAYS[filters.range] * DAY_MS;
}

/** The follow-ups the shared filters leave in: Range (when it was flagged) and Project. Flagged only and
 *  the session Status filter have no effect here. */
export function filterFollowUps(followUps: FollowUp[], filters: SessionFilters, now: Date): FollowUp[] {
  return followUps.filter(
    (followUp) =>
      inRange(followUp.created_at, filters, now) && (!filters.projects.length || filters.projects.includes(followUp.project)),
  );
}

/** The value of the status chips: one status, or every follow-up. */
export type FollowUpStatusChip = FollowUpStatus | "all";

export const FOLLOW_UP_STATUS_CHIPS: FollowUpStatusChip[] = ["all", "waiting", "picked-up", "done"];

/** The follow-ups a chip shows. All shows every one, Done ones too. */
export function withStatus(followUps: FollowUp[], chip: FollowUpStatusChip): FollowUp[] {
  return chip === "all" ? followUps : followUps.filter((followUp) => followUp.status === chip);
}

/** The GitHub issue number at the end of the link `gh` printed, or null. */
export function issueNumber(url: string): number | null {
  const match = /\/issues\/(\d+)\/?$/.exec(url);
  return match ? Number(match[1]) : null;
}

/** The pickup or link that names the continuing session, when Undo link may take it back. */
export function undoableLink(followUp: FollowUp): FollowUpStep | null {
  if (!followUp.current_session) return null;
  const step = [...followUp.steps].reverse().find((s) => s.kind === "picked_up" || s.kind === "linked");
  return step?.undoable ? step : null;
}

/** The Mark done that made the follow-up Done, when Undo may take it back. */
export function undoableDone(followUp: FollowUp): FollowUpStep | null {
  const last = followUp.steps[followUp.steps.length - 1];
  return followUp.status === "done" && last?.kind === "done" && last.undoable ? last : null;
}

export interface TraceEvent {
  key: string;
  when: string;
  who: string;
  sessionId: string | null;
  text: string;
  kind: "session" | "resolved" | "note";
  /** The user's note, for a "note" event. */
  note?: Note;
}

const HOW_WORDS: Record<FollowUpStep["how"], string> = {
  ledger: "written by the Ledger",
  session_id: "found automatically from the session id",
  prompt: "found automatically from the prompt",
  hand: "linked by you",
  you: "by you",
};

const SESSION_GONE = "session deleted, the text stays";

const STEP_LABELS: Record<FollowUpStepKind, string> = {
  flagged: "Flagged",
  handover_written: "Handover written",
  picked_up: "Picked up",
  linked: "Linked by hand",
  done: "Marked done",
  reopened: "Reopened",
};

function liveWords(step: FollowUpStep): string {
  if (step.session_status === "ended") return " (ended)";
  if (step.session_status === "working" || step.session_status === "working-in-background") return " (live now)";
  return "";
}

/** The headline of a step. A pickup names its session, and the latest one says where that session is now. */
function stepHeadline(step: FollowUpStep, isLatestPickup: boolean, isAgain: boolean): string {
  if (step.kind === "handover_written" && isAgain) return "Handed over again";
  if (step.kind !== "picked_up") return STEP_LABELS[step.kind];
  if (step.session_deleted) return `Picked up in ${step.session_title} (deleted)`;
  return `Picked up in ${step.session_title}${isLatestPickup ? liveWords(step) : ""}`;
}

/** The small line under the headline: the session and the file, or how the Ledger found a pickup. */
function stepDetail(step: FollowUpStep): string {
  if (!step.session_id || step.kind === "picked_up") return HOW_WORDS[step.how];
  if (step.session_deleted) return SESSION_GONE;
  return [`session ${step.session_title}`, step.pointer].filter(Boolean).join(" · ");
}

/** A follow-up's steps and the notes on it, oldest first. */
export function traceEvents(followUp: FollowUp): TraceEvent[] {
  const lastPickup = followUp.steps.map((step) => step.kind).lastIndexOf("picked_up");
  const firstHandover = followUp.steps.findIndex((step) => step.kind === "handover_written");
  const events: TraceEvent[] = followUp.steps.map((step, index) => ({
    key: `step-${step.id}`,
    when: step.at,
    who: stepDetail(step),
    sessionId: step.session_deleted ? null : step.session_id,
    text: stepHeadline(step, index === lastPickup, index > firstHandover),
    kind: step.kind === "done" ? "resolved" : "session",
  }));
  for (const note of followUp.notes) {
    events.push({ key: `note-${note.id}`, when: note.created_at, who: "You", sessionId: null, text: note.text, kind: "note", note });
  }
  return events.sort((a, b) => a.when.localeCompare(b.when));
}

/** The "For tools" text of a follow-up as the page shows it, with times in local time. The MCP tool
 *  and `GET /api/follow-ups/{id}/trace` carry the same facts in UTC. */
export function toolsText(followUp: FollowUp, now: Date): string {
  const lines = [
    `follow-up: ${followUp.title} (FU-${followUp.id})`,
    `kind: ${FOLLOW_UP_KIND_LABELS[followUp.kind]}`,
    `status: ${FOLLOW_UP_STATUS_LABELS[followUp.status]}`,
  ];
  if (followUp.current_session) lines.push(`current session: ${followUp.current_session.session_id}`);
  lines.push("steps:");
  for (const step of followUp.steps) {
    const session = step.session_id ? `, session ${step.session_id}` : "";
    lines.push(`- ${STEP_LABELS[step.kind]}${session}, ${clockWithDay(new Date(step.at), now)}`);
  }
  return lines.join("\n");
}
