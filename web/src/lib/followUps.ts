// The pure rules of the Follow-ups view: labels, age and row wording, what the URL says, and which
// actions a follow-up's kind and status allow. The row and the trail share the action list.

import type {
  FollowUp,
  FollowUpFlag,
  FollowUpKind,
  FollowUpStatus,
  FollowUpStep,
  FollowUpSuggestion,
  MessageFollowUpFlag,
} from "../api/types";
import { dateWithClock } from "./timeline";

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

export const FOLLOW_UP_STATUSES: readonly FollowUpStatus[] = ["waiting", "picked-up", "done"];

/** The value of the Kind row: one kind, or every follow-up. */
export type FollowUpKindChoice = FollowUpKind | "all";

export const FOLLOW_UP_KIND_CHOICES: readonly FollowUpKindChoice[] = ["all", "fix-later", "bookmark", "handover"];


const MINUTE_MS = 60 * 1000;
const HOUR_MINUTES = 60;
const DAY_MINUTES = 24 * HOUR_MINUTES;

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

// ---- the URL ----

/** `?status=` on the Follow-ups view; null when it names no follow-up status (the Timeline's values do not). */
export function parseFollowUpStatus(params: URLSearchParams): FollowUpStatus | null {
  return FOLLOW_UP_STATUSES.find((status) => status === params.get("status")) ?? null;
}

export function parseFollowUpKind(params: URLSearchParams): FollowUpKindChoice {
  return FOLLOW_UP_KIND_CHOICES.find((kind) => kind === params.get("kind")) ?? "all";
}

/** The follow-up the address names. `issue=` is what older links say. */
export function parseFollowUpNumber(params: URLSearchParams): number | null {
  const value = Number(params.get("followup") ?? params.get("issue"));
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** A copy of `params` showing one status and kind, with no follow-up named. Defaults are left out. */
export function withChoices(params: URLSearchParams, status: FollowUpStatus, kind: FollowUpKindChoice): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of ["followup", "issue", "status", "kind"]) next.delete(key);
  next.set("view", "followups"); // an older address says view=issues
  if (status !== "waiting") next.set("status", status);
  if (kind !== "all") next.set("kind", kind);
  return next;
}

/** A copy of `params` that shows one follow-up's trail. The chosen status and kind stay, for the way back. */
export function followUpSearch(params: URLSearchParams, id: number): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete("issue");
  next.set("followup", String(id));
  return next;
}

/** A copy of `params` that leaves a session card or another view for Follow-ups: one follow-up's trail
 *  when its number is known, else the list. */
export function showFollowUpsSearch(params: URLSearchParams, id?: number): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of ["session", "message", "issue", "followup", "kind"]) next.delete(key);
  next.set("view", "followups");
  if (id !== undefined) next.set("followup", String(id));
  return next;
}

// ---- the list ----

export function ofKind(followUps: FollowUp[], kind: FollowUpKindChoice): FollowUp[] {
  return kind === "all" ? followUps : followUps.filter((followUp) => followUp.kind === kind);
}

export function countByStatus(followUps: FollowUp[]): Record<FollowUpStatus, number> {
  const counts: Record<FollowUpStatus, number> = { waiting: 0, "picked-up": 0, done: 0 };
  for (const followUp of followUps) counts[followUp.status] += 1;
  return counts;
}

// ---- the row's words ----

/** A handover is old once it has waited longer than this: more than 7 days. */
export const OLD_HANDOVER_HOURS = 7 * 24;

/** The handovers that have waited more than 7 days at `now`, the one that has waited least first. */
export function oldHandovers(followUps: FollowUp[], now: Date): FollowUp[] {
  const since = (followUp: FollowUp) => new Date(followUp.waiting_since ?? "").getTime();
  return followUps
    .filter(
      (followUp) =>
        followUp.kind === "handover" &&
        followUp.status === "waiting" &&
        !!followUp.waiting_since &&
        now.getTime() - since(followUp) > OLD_HANDOVER_HOURS * HOUR_MINUTES * MINUTE_MS,
    )
    .sort((a, b) => since(b) - since(a));
}

/** "1 handover", "3 handovers". */
export function handoverCount(count: number): string {
  return count === 1 ? "1 handover" : `${count} handovers`;
}

/** "1 min", "8 h", "12 days" since the follow-up was made. */
export function ageText(createdAt: string, now: Date): string {
  const minutes = Math.max(1, Math.floor((now.getTime() - Date.parse(createdAt)) / MINUTE_MS));
  if (minutes < HOUR_MINUTES) return `${minutes} min`;
  if (minutes < DAY_MINUTES) return `${Math.floor(minutes / HOUR_MINUTES)} h`;
  const days = Math.floor(minutes / DAY_MINUTES);
  return days === 1 ? "1 day" : `${days} days`;
}

/** Where in a session a follow-up points. */
export type OriginTarget =
  | { type: "session"; sessionId: string }
  | { type: "message"; sessionId: string; index: number }
  | { type: "checkpoint"; sessionId: string; checkpointId: number | null };

export interface Origin {
  /** The words before the time: "flagged in a message in", "handed over". */
  lead: string;
  /** When, already worded. */
  when: string;
  /** The session it came from; null when none is known. */
  session: { title: string; deleted: boolean; target: OriginTarget } | null;
}

function flagTarget(flag: FollowUpFlag): OriginTarget {
  return flag.type === "message"
    ? { type: "message", sessionId: flag.session_id, index: flag.message_index }
    : { type: "checkpoint", sessionId: flag.session_id, checkpointId: flag.checkpoint_id };
}

const FLAG_LEADS: Record<FollowUpFlag["type"], string> = {
  message: "flagged in a message in",
  checkpoint: "flagged in a checkpoint in",
};

/** Where a follow-up was flagged or, for a handover, last handed over. */
export function originOf(followUp: FollowUp): Origin {
  const source = followUp.flagged_in;
  if (followUp.kind === "handover") {
    const step = [...followUp.steps].reverse().find((s) => s.kind === "handover_written");
    const sessionId = step?.session_id ?? source?.session_id;
    const session = sessionId
      ? {
          title: step?.session_id ? step.session_title : (source?.title ?? ""),
          deleted: step?.session_id ? step.session_deleted : source?.deleted === true,
          target: { type: "session" as const, sessionId },
        }
      : null;
    const at = followUp.handover?.created_at ?? step?.at ?? followUp.created_at;
    return { lead: "handed over", when: dateWithClock(at), session };
  }
  const when = dateWithClock(followUp.created_at);
  if (!source) return { lead: "flagged", when, session: null };
  const flag = followUp.flags.find((f) => f.session_id === source.session_id);
  return {
    lead: flag ? FLAG_LEADS[flag.type] : "flagged in",
    when,
    session: {
      title: source.title,
      deleted: source.deleted,
      target: flag ? flagTarget(flag) : { type: "session", sessionId: source.session_id },
    },
  };
}

/** A copy of `params` that opens the session card, the message or the checkpoint a follow-up came from. */
export function originSearch(params: URLSearchParams, target: OriginTarget): URLSearchParams {
  const next = new URLSearchParams(params);
  if (target.type === "checkpoint") {
    // Group by Project draws the progress report, which has no cards to open.
    for (const key of ["followup", "issue", "status", "kind", "group"]) next.delete(key);
    next.set("view", "timeline");
    next.set("checkpoint_session", target.sessionId);
    next.set("checkpoint", target.checkpointId === null ? "started" : String(target.checkpointId));
    return next;
  }
  next.set("session", target.sessionId);
  if (target.type === "message") next.set("message", String(target.index));
  else next.delete("message");
  return next;
}

export interface Continuation {
  lead: string;
  sessionId: string;
  title: string;
  deleted: boolean;
  linkedBy: string;
}

/** The session that continues a follow-up, and who linked it; null when none does. */
export function continuationOf(followUp: FollowUp): Continuation | null {
  const session = followUp.current_session;
  if (!session) return null;
  const byHand = session.how === "hand";
  return {
    lead: byHand ? "Linked to" : "Continued in",
    sessionId: session.session_id,
    title: session.title,
    deleted: session.deleted,
    linkedBy: byHand ? "Linked by you." : "Linked by the Ledger.",
  };
}

/** What the row suggests doing next; empty when nothing needs saying. */
export function hintText(followUp: FollowUp): string {
  if (followUp.status === "picked-up") return "Press Mark done once the fix is finished.";
  if (followUp.kind === "bookmark" && followUp.status === "waiting") {
    return "Open it from the title. Mark done when you no longer need it.";
  }
  return "";
}

/** Why the Ledger suggests a session, in words. */
export function whyText(suggestion: FollowUpSuggestion): string {
  const edited =
    suggestion.shared_count > 1
      ? `${suggestion.shared_count} of the same files, among them ${suggestion.shared_file}`
      : `the same file, ${suggestion.shared_file}`;
  return `${dateWithClock(suggestion.started_at)}. Why: same project, started after the handover, and it edited ${edited}.`;
}

/** "today 08:25", else "2 Dec": when a session in the picker was last active. */
export function sessionWhen(value: string | null, now: Date): string {
  if (!value) return "time unknown";
  const at = new Date(value);
  const [, day, month, clock] = dateWithClock(at).split(" ");
  if (at.toDateString() === now.toDateString()) return `today ${clock}`;
  return at.getFullYear() === now.getFullYear() ? `${day} ${month}` : `${day} ${month} ${at.getFullYear()}`;
}

/** What linking a session does to a follow-up of this kind and status. */
export function linkEffect(followUp: Pick<FollowUp, "kind" | "status">, session: string): string {
  const status = FOLLOW_UP_STATUS_LABELS[followUp.status];
  let effect: string;
  if (followUp.kind === "handover") effect = "moves this handover to Done";
  else if (followUp.kind === "bookmark") effect = `keeps the bookmark ${status}`;
  else effect = followUp.status === "waiting" ? "moves this to Picked up" : `keeps this ${status}`;
  return `Links ${session} and ${effect}. You can undo it.`;
}

// ---- the actions ----

export type FollowUpActionId = "continue" | "link" | "done" | "reopen" | "unlink";

export const ACTION_LABELS: Record<FollowUpActionId, string> = {
  continue: "Continue",
  link: "I continued this in…",
  done: "Mark done",
  reopen: "Reopen",
  unlink: "Undo link",
};

/** The actions a follow-up offers, in the order they are drawn. */
export function actionsFor(followUp: FollowUp): FollowUpActionId[] {
  const done = followUp.status === "done";
  const actions: FollowUpActionId[] = done ? ["reopen"] : ["continue", "link", "done"];
  // A linked bookmark stays Waiting and can be unlinked too.
  if (undoableLink(followUp)) actions.push("unlink");
  return actions;
}

/** What a click does and what comes next, for the button's tooltip. */
export function actionTooltip(action: FollowUpActionId, suggested?: string, kind?: FollowUpKind): string {
  switch (action) {
    case "continue":
      return "Opens the continue dialog for this follow-up. Nothing changes until you copy a command or prompt.";
    case "link":
      return "Opens the session list for this follow-up. Pick the session where you did the work, then confirm.";
    case "done":
      return `Moves this to Done now.${suggested ? ` Also links ${suggested}.` : ""} You can undo it.`;
    case "reopen":
      return "Moves this back to Waiting. Then press Continue when you are ready.";
    case "unlink":
      return kind === "bookmark"
        ? "Removes this link. The bookmark keeps its place in the list, and both sessions stay."
        : "Removes this link and sets the follow-up back to Waiting. Both sessions stay.";
  }
}

/** True once the session that wrote the handover is deleted, and the note with it. */
export function handoverSessionDeleted(followUp: FollowUp): boolean {
  // The handover row goes with its session, so without one the flagged session answers.
  return followUp.handover ? followUp.handover.session_deleted : followUp.flagged_in?.deleted === true;
}

/** The line that says what an action did, worded from the server's answer. */
export function actionMessage(action: "done" | "done-linked" | "reopen" | "unlink" | "link", answer: FollowUp): string {
  const status = FOLLOW_UP_STATUS_LABELS[answer.status];
  const session = answer.current_session?.title ?? "the session";
  switch (action) {
    case "done":
      return `Marked done: ${answer.title}. It is under ${status} now.`;
    case "done-linked":
      return `Marked done. ${answer.title} is under ${status}, and no session or note was deleted. Linked to ${session}.`;
    case "reopen":
      return `Reopened: ${answer.title}. It is ${status} again.`;
    case "unlink":
      return answer.kind === "bookmark" && answer.status === "waiting"
        ? `Link removed: ${answer.title} is still ${status}.`
        : `Link removed: ${answer.title} is ${status} again.`;
    case "link":
      if (answer.status === "done") return `Linked to ${session} and marked done.`;
      if (answer.status === "picked-up") return `Linked to ${session}. Now Picked up.`;
      if (answer.kind === "bookmark") return `Linked to ${session}. The bookmark stays Waiting until you press Mark done.`;
      return `Linked to ${session}. Still Waiting.`;
  }
}

/** What comes after a link, by what became of the follow-up. */
export function linkNext(followUp: Pick<FollowUp, "status">): string {
  if (followUp.status === "done") return "Next: nothing more to do. Reopen it in Follow-ups if the work is not finished.";
  if (followUp.status === "picked-up") return "Next: press Mark done in Follow-ups once the fix is finished.";
  return "Next: find it in Follow-ups when you want to press Mark done.";
}

// ---- the trail ----

export interface TrailStep {
  key: string;
  /** False for a step that has not happened. */
  happened: boolean;
  /** The words before the session's name, or the whole headline without one. */
  lead: string;
  /** Which of the three steps it is, happened or not. */
  stage: "flagged" | "continued" | "done";
  session: Origin["session"];
  /** When and who: "Tue 15 Dec 01:10 · by you". Empty for a step that has not happened. */
  detail: string;
  /** The note of one flag, listed only when an older follow-up has several. */
  note: string;
}

function trailStep(key: string, stage: TrailStep["stage"], lead: string, over: Partial<TrailStep> = {}): TrailStep {
  return { key, stage, happened: true, lead, session: null, detail: "", note: "", ...over };
}

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Where it was flagged or handed over: one step, or one per flag of an older follow-up with several. */
function originSteps(followUp: FollowUp): TrailStep[] {
  if (followUp.kind !== "handover" && followUp.flags.length > 1) {
    return followUp.flags.map((flag) => {
      const known = followUp.flagged_in?.session_id === flag.session_id ? followUp.flagged_in.title : "";
      return trailStep(`flag-${flag.type}-${flag.flag_id}`, "flagged", capitalised(FLAG_LEADS[flag.type]), {
        session: { title: flag.session_title || known || "a session", deleted: flag.session_deleted, target: flagTarget(flag) },
        detail: `${dateWithClock(flag.flagged_at)} · by you`,
        note: flag.note,
      });
    });
  }
  const origin = originOf(followUp);
  const written = [...followUp.steps].reverse().find((s) => s.kind === "handover_written");
  const who = followUp.kind === "handover" && written?.how === "ledger" ? "by the Ledger" : "by you";
  const lead = origin.lead === "handed over" && origin.session ? "handed over in" : origin.lead;
  return [trailStep("origin", "flagged", capitalised(lead), { session: origin.session, detail: `${origin.when} · ${who}` })];
}

/** Flagged (or handed over), continued and done. A Done follow-up no session continued has no middle step. */
export function trailSteps(followUp: FollowUp): TrailStep[] {
  const steps = originSteps(followUp);
  const session = followUp.current_session;
  const done = followUp.status === "done";
  // A Mark done that a later Reopen took back no longer counts.
  const closed = [...followUp.steps].reverse().find((s) => s.kind === "done" || s.kind === "reopened");
  if (session) {
    // Mark done on a suggestion links and closes as one action.
    const link = [...followUp.steps].reverse().find((s) => s.kind === "linked");
    const onDone = done && closed?.kind === "done" && link?.action_id === closed.action_id;
    const who = session.how !== "hand" ? "linked by the Ledger" : onDone ? "linked when you marked it done" : "linked by you";
    steps.push(
      trailStep("continued", "continued", "Continued in", {
        session: { title: session.title, deleted: session.deleted, target: { type: "session", sessionId: session.session_id } },
        detail: `${dateWithClock(session.at)} · ${who}`,
      }),
    );
  } else if (!done) {
    steps.push(trailStep("continued", "continued", "Not continued yet", { happened: false }));
  }
  if (!done) {
    steps.push(trailStep("done", "done", "Not done yet", { happened: false }));
    return steps;
  }
  let detail = "";
  if (closed?.kind === "done") detail = `${dateWithClock(closed.at)} · by you`;
  else if (session) detail = `${dateWithClock(session.at)} · because it was picked up`;
  steps.push(trailStep("done", "done", "Done", { detail }));
  return steps;
}

/** The one flagged message a bookmark came from, whose text the trail quotes; null for anything else. */
export function quotedMessage(followUp: FollowUp): MessageFollowUpFlag | null {
  const [flag, ...more] = followUp.flags;
  return followUp.kind === "bookmark" && !more.length && flag?.type === "message" ? flag : null;
}
