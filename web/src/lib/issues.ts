import type { FlaggedIssue, IssueKind, IssueSession, IssueStatus, IssueTraceEvent, Note, TraceEventKind } from "../api/types";
import { clockWithDay } from "./timeline";
import type { SessionFilters } from "./sessionFilters";

/** The stored states, worded as the Issues view shows them. */
export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  open: "Open",
  "handed-over": "Handed over",
  resumed: "Resumed",
  written: "Filed as issue",
  closed: "Resolved",
};

export const ISSUE_TAG_LABELS: Record<IssueKind, string> = { issue: "Issue found", bookmark: "Bookmark" };

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_DAYS = { day: 1, week: 7, month: 30 } as const;

/** The session an issue was found in, from its links; undefined when none is linked. */
export function foundSession(issue: FlaggedIssue): IssueSession | undefined {
  return issue.sessions.find((session) => session.role === "found");
}

/** The sessions that worked on an issue after it was flagged, oldest first. */
export function carriers(issue: FlaggedIssue): IssueSession[] {
  return issue.sessions.filter((session) => session.role !== "found");
}

function inRange(createdAt: string, filters: SessionFilters, now: Date): boolean {
  const created = new Date(createdAt);
  if (filters.months.length) return filters.months.includes(createdAt.slice(0, 7));
  return now.getTime() - created.getTime() < RANGE_DAYS[filters.range] * DAY_MS;
}

/** The issues the shared filters leave in: Range (when it was flagged) and Project. Flagged only has no
 *  effect: every issue here is a flag. The found-in session's status never filters. */
export function filterIssues(issues: FlaggedIssue[], filters: SessionFilters, now: Date): FlaggedIssue[] {
  return issues.filter((issue) => {
    if (!inRange(issue.created_at, filters, now)) return false;
    const found = foundSession(issue);
    if (filters.projects.length && !filters.projects.includes(found?.project ?? issue.repo)) return false;
    return true;
  });
}

/** The value of the Issues status chips: one status, or every issue. */
export type IssueStatusChip = IssueStatus | "all";

export const ISSUE_STATUS_CHIPS: IssueStatusChip[] = ["all", "open", "handed-over", "resumed", "written", "closed"];

/** The issues a chip shows. All shows every issue, resolved ones too. */
export function withStatus(issues: FlaggedIssue[], chip: IssueStatusChip): FlaggedIssue[] {
  return chip === "all" ? issues : issues.filter((issue) => issue.status === chip);
}

/** The issue number at the end of the link `gh` printed, or null. */
export function issueNumber(url: string): number | null {
  const match = /\/issues\/(\d+)\/?$/.exec(url);
  return match ? Number(match[1]) : null;
}

export interface TraceEvent {
  key: string;
  when: string;
  who: string;
  sessionId: string | null;
  text: string;
  kind: "session" | "file" | "resolved" | "note";
  /** A handover issue's event, with what its row needs. */
  trace?: IssueTraceEvent;
  link?: string;
  /** The user's note, for a "note" event. */
  note?: Note;
}

const HOW_WORDS: Record<IssueTraceEvent["how"], string> = {
  ledger: "written by the Ledger",
  session_id: "found automatically from the session id",
  prompt: "found automatically from the resume prompt",
  hand: "linked by you",
  you: "by you",
};

const SESSION_GONE = "session deleted, the text stays";

/** The headline of a handover issue's event. A resumed one says where the carrier is now. */
export function traceHeadline(event: IssueTraceEvent, isLatestResume: boolean): string {
  switch (event.label_kind) {
    case "handover_written":
      return "Handover written";
    case "handed_over_again":
      return "Handed over again";
    case "linked":
      return "Linked by hand";
    case "resolved":
      return "Marked resolved";
    case "reopened":
      return "Reopened";
    case "resumed": {
      if (event.session_deleted) return `Resumed in ${event.session_title} (deleted)`;
      const state = isLatestResume ? liveWords(event) : "";
      return `Resumed in ${event.session_title}${state}`;
    }
  }
}

function liveWords(event: IssueTraceEvent): string {
  if (event.session_status === "ended") return " (ended)";
  if (event.session_status === "working" || event.session_status === "working-in-background") return " (live now)";
  return "";
}

/** The small line under the headline: the session and the file, or how the Ledger found a resume. */
function traceDetail(event: IssueTraceEvent): string {
  if (event.session_deleted) return event.label_kind === "resumed" ? HOW_WORDS[event.how] : `${SESSION_GONE}`;
  const parts: string[] = [];
  if (event.label_kind === "resumed") parts.push(HOW_WORDS[event.how]);
  else if (event.session_title) parts.push(`session ${event.session_title}`);
  if (event.pointer) parts.push(event.pointer);
  return parts.join(" · ");
}

function handoverEvents(issue: FlaggedIssue): TraceEvent[] {
  const events = issue.trace?.events ?? [];
  let latestResume = -1;
  events.forEach((event, index) => {
    if (event.label_kind === "resumed") latestResume = index;
  });
  return events.map((event, index) => ({
    key: `event-${event.id}`,
    when: event.at,
    who: traceDetail(event),
    sessionId: event.session_deleted ? null : event.session_id,
    text: traceHeadline(event, index === latestResume),
    kind: event.label_kind === "resolved" ? "resolved" : "session",
    trace: event,
  }));
}

/** What happened to an issue since it was flagged, oldest first. A handover issue's events come from the
 *  server's trace; any other issue shows its sessions, notes, filing and resolve and reopen events. */
export function traceEvents(issue: FlaggedIssue): TraceEvent[] {
  const events: TraceEvent[] = issue.trace
    ? handoverEvents(issue)
    : carriers(issue).map((session) => ({
        key: `session-${session.session_id}`,
        when: session.linked_at,
        who: session.title,
        sessionId: session.session_id,
        text: `A session worked on it (${session.status_label}).`,
        kind: "session",
      }));
  // The Issue note that made the issue is the issue itself; every other note is a step in its trace.
  for (const note of issue.notes) {
    if (note.kind === "issue") continue;
    events.push({ key: `note-${note.id}`, when: note.created_at, who: "You", sessionId: null, text: note.text, kind: "note", note });
  }
  if (issue.issue_url) {
    const number = issueNumber(issue.issue_url);
    events.push({
      key: "filed",
      when: issue.updated_at,
      who: issue.repo || "Repo",
      sessionId: null,
      text: number ? `Filed as issue #${number}.` : "Filed as an issue.",
      kind: "file",
      link: issue.issue_url,
    });
  }
  if (!issue.trace) events.push(...resolveEvents(issue));
  return events.sort((a, b) => a.when.localeCompare(b.when));
}

/** Resolve and reopen events of an issue that is not a handover issue. Before events were recorded, a
 *  resolved issue shows one "Marked resolved" at its last change. */
function resolveEvents(issue: FlaggedIssue): TraceEvent[] {
  const recorded = issue.events ?? [];
  if (recorded.length) {
    return recorded.map((event) => ({
      key: `event-${event.id}`,
      when: event.at,
      who: "You",
      sessionId: null,
      text: event.kind === "resolved" ? "Marked resolved." : "Reopened.",
      kind: "resolved" as const,
    }));
  }
  if (issue.status !== "closed") return [];
  return [{ key: "resolved", when: issue.updated_at, who: "You", sessionId: null, text: "Marked resolved.", kind: "resolved" }];
}

const TEXT_LABELS: Record<TraceEventKind, string> = {
  handover_written: "Handover written",
  handed_over_again: "Handed over again",
  resumed: "Resumed",
  linked: "Linked by hand",
  resolved: "Marked resolved",
  reopened: "Reopened",
};

/** The "For tools" text of a handover issue as the page shows it, with times in local time. The MCP tool
 *  and `GET /api/issues/{id}/trace` carry the same facts in UTC. */
export function toolsText(issue: FlaggedIssue, now: Date): string {
  const trace = issue.trace;
  const lines = [`issue: ${issue.title} (#${issue.id})`, `status: ${ISSUE_STATUS_LABELS[issue.status]}`];
  if (trace?.current_session) lines.push(`current session: ${trace.current_session.session_id}`);
  lines.push("events:");
  for (const event of trace?.events ?? []) {
    const at = clockWithDay(new Date(event.at), now);
    if (!event.session_id) lines.push(`- ${TEXT_LABELS[event.label_kind]}, ${at}`);
    else if (event.label_kind === "resumed") lines.push(`- Resumed in session ${event.session_id}, ${at}`);
    else lines.push(`- ${TEXT_LABELS[event.label_kind]}, session ${event.session_id}, ${at}`);
  }
  return lines.join("\n");
}
