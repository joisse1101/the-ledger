import type { FlaggedIssue, IssueKind, IssueSession, IssueStatus, LiveStatus } from "../api/types";
import type { SessionFilters } from "./sessionFilters";

/** The stored states, worded as the Issues view shows them. */
export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  open: "Open",
  started: "In a session",
  written: "Filed as issue",
  closed: "Resolved",
};

export const ISSUE_TAG_LABELS: Record<IssueKind, string> = { issue: "Issue found", bookmark: "Bookmark" };

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_DAYS = { day: 1, week: 7, month: 30 } as const;
const WORKTREE_TYPE = "fix";
const MAX_SLUG = 40;
const NO_SLUG = "flagged-issue";

/** The session an issue was found in, from its links; undefined when none is linked. */
export function foundSession(issue: FlaggedIssue): IssueSession | undefined {
  return issue.sessions.find((session) => session.role === "found");
}

/** The sessions that worked on an issue after it was flagged, oldest first. */
export function carriers(issue: FlaggedIssue): IssueSession[] {
  return issue.sessions.filter((session) => session.role !== "found");
}

function matchesStatus(status: LiveStatus | undefined, filter: SessionFilters["status"]): boolean {
  if (filter === "all") return true;
  if (status === undefined) return false;
  if (filter === "completed") return status === "ended";
  if (filter === "handed-over") return status === "handed-over";
  return status !== "ended" && status !== "handed-over";
}

function inRange(createdAt: string, filters: SessionFilters, now: Date): boolean {
  const created = new Date(createdAt);
  if (filters.months.length) return filters.months.includes(createdAt.slice(0, 7));
  return now.getTime() - created.getTime() < RANGE_DAYS[filters.range] * DAY_MS;
}

/** The issues the shared filters leave in: Range (when it was flagged), Project and Status (of the
 *  session it was found in). Flagged only has no effect: every issue here is a flag. Resolved issues
 *  stay out unless `showResolved`. */
export function filterIssues(
  issues: FlaggedIssue[],
  filters: SessionFilters,
  showResolved: boolean,
  now: Date,
): FlaggedIssue[] {
  return issues.filter((issue) => {
    if (!showResolved && issue.status === "closed") return false;
    if (!inRange(issue.created_at, filters, now)) return false;
    const found = foundSession(issue);
    if (filters.projects.length && !filters.projects.includes(found?.project ?? issue.repo)) return false;
    return matchesStatus(found?.status, filters.status);
  });
}

/** The short lowercase part of a worktree name that comes from an issue title. */
export function worktreeSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
  return slug || NO_SLUG;
}

/** A worktree folder and branch name: the title's slug and the issue id, so two issues never collide. */
export function worktreeName(title: string, issueId: number): string {
  return `${worktreeSlug(title)}-${issueId}`;
}

export const NEW_WORKTREE_TYPE = WORKTREE_TYPE;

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
  kind: "session" | "file" | "resolved";
  link?: string;
}

/** What happened to an issue since it was flagged, oldest first. */
export function traceEvents(issue: FlaggedIssue): TraceEvent[] {
  const events: TraceEvent[] = carriers(issue).map((session) => ({
    key: `session-${session.session_id}`,
    when: session.linked_at,
    who: session.title,
    sessionId: session.session_id,
    text: `A session worked on it (${session.status_label}).`,
    kind: "session",
  }));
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
  if (issue.status === "closed") {
    events.push({
      key: "resolved",
      when: issue.updated_at,
      who: "You",
      sessionId: null,
      text: "Marked resolved.",
      kind: "resolved",
    });
  }
  return events.sort((a, b) => a.when.localeCompare(b.when));
}
