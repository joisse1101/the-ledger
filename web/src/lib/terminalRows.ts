import type { LiveSession, TerminalChanges, TerminalRow } from "../api/types";

/** What a session is doing: waiting for the user, working, live and quiet, over, or over by a crash. */
export type SessionStatus = "needs-you" | "working" | "idle" | "ended" | "crashed";

/** Statuses of a session that no longer runs. */
function isOver(status: SessionStatus): boolean {
  return status === "ended" || status === "crashed";
}

/** One session as the strip, the switch sheet and the phone list show it. */
export interface SessionRow {
  /** The terminals row's id: the route id of the session's page. */
  id: string;
  name: string;
  status: SessionStatus;
  /** What it is doing or last did; empty when nothing is known. */
  activity: string;
  /** When `activity` happened: the live item's last update, else the row's end or start time. */
  activityAt: string | null;
  /** `activityAt` as a short phrase (`now`, `48 s`, `12 min`, `3 h`, `yesterday`, `4 d`), or `--`. */
  age: string;
  /** Empty when unknown. */
  branch: string;
  /** The permission mode, or null when the row has none (a terminal Claude Code runs itself). */
  mode: string | null;
  /** The model the session runs, or null while it is not known. */
  model: string | null;
  /** Tasks running or waiting; 0 for an ended or crashed session. */
  taskCount: number;
  /** The session's folder is open on the PC, which is true while it runs. */
  onPc: boolean;
  /** Auto-approve is on for the session. */
  autoApprove: boolean;
  /** Null when the folder's changes are unknown. */
  changes: TerminalChanges | null;
}

/** The list's groups, in the order they are shown: waiting sessions first. */
export const SESSION_GROUPS: { title: string; statuses: SessionStatus[] }[] = [
  { title: "Needs you", statuses: ["needs-you"] },
  { title: "Working", statuses: ["working"] },
  { title: "Idle and ended", statuses: ["idle", "ended", "crashed"] },
];

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const NOW_UNDER_MS = 5 * SECOND_MS;

/** A moment as a short "how long ago"; `--` for a missing or unreadable time. */
export function formatAge(iso: string | null, now: number): string {
  if (!iso) return "--";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "--";
  const elapsed = Math.max(0, now - then);
  if (elapsed < NOW_UNDER_MS) return "now";
  if (elapsed < MINUTE_MS) return `${Math.floor(elapsed / SECOND_MS)} s`;
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} min`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)} h`;
  if (elapsed < 2 * DAY_MS) return "yesterday";
  return `${Math.floor(elapsed / DAY_MS)} d`;
}

function statusOf(row: TerminalRow, live: LiveSession | null): SessionStatus {
  if (row.status === "exited") return row.ended_by === "crash" ? "crashed" : "ended";
  if (live?.pending_decision) return "needs-you";
  switch (live?.status) {
    case "needs-you":
      return "needs-you";
    case "working":
    case "working-in-background":
      return "working";
    case "ended":
      return "ended";
    default:
      return "idle";
  }
}

function activityOf(row: TerminalRow, live: LiveSession | null, status: SessionStatus): string {
  if (status === "needs-you" && live?.pending_decision) return `Wants to use ${live.pending_decision.tool_name}`;
  if (live?.last_message.trim()) return live.last_message;
  if (!isOver(status)) return "";
  if (row.ended_by === "user") return "You ended it";
  const exitCode = row.origin === "portal" ? row.exit_code : null;
  const word = status === "crashed" ? "Crashed" : "Ended";
  return exitCode === null ? word : `${word}, exit code ${exitCode}`;
}

function findLive(row: TerminalRow, live: LiveSession[]): LiveSession | null {
  const bySession = row.session_id === null ? undefined : live.find((s) => s.session_id === row.session_id);
  return bySession ?? live.find((s) => s.terminal_id === row.id) ?? null;
}

/** Joins each terminals row to its live item (by Claude session id, else by portal id) into one
 *  row, in the order given. A row with no live item has no branch and falls back to its end or
 *  start time. `now` is a millisecond timestamp, passed in so the result is deterministic. */
export function buildSessionRows(rows: TerminalRow[], live: LiveSession[], now: number): SessionRow[] {
  return rows.map((row) => {
    const match = findLive(row, live);
    const status = statusOf(row, match);
    const activityAt = match?.updated_at ?? row.ended_at ?? row.started_at;
    return {
      id: row.id,
      name: match?.name || row.label,
      status,
      activity: activityOf(row, match, status),
      activityAt,
      age: formatAge(activityAt, now),
      branch: match?.git_branch ?? "",
      mode: row.permission_mode ?? null,
      model: row.model ?? null,
      taskCount: isOver(status) ? 0 : row.task_count,
      onPc: !isOver(status),
      autoApprove: match?.auto_approve ?? false,
      changes: row.changes,
    };
  });
}

/** How many sessions wait for the user. */
export function countWaiting(rows: SessionRow[]): number {
  return rows.filter((row) => row.status === "needs-you").length;
}
