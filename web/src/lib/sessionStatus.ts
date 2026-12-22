import type { LiveStatus } from "../api/types";
import { QUESTION_TOOL } from "../api/types";

/** The statuses of a session that is still going: the Status filter's Ongoing option. Mirrors
 *  `ONGOING` in `api/app/domain/session_status.py`. */
export const ONGOING_STATUSES: readonly LiveStatus[] = ["working", "working-in-background", "needs-you", "your-turn"];

/** The word the Live list shows in a Status cell. A session that needs you reads "Needs you" there;
 *  the registry's waiting text ("Needs decision: Bash") moves to the Decision pill (Main board). */
export function liveStatusLabel(session: { status?: LiveStatus | null; status_label: string }): string {
  return session.status === "needs-you" ? "Needs you" : session.status_label;
}

/** The text of a waiting session's Decision pill: the pending prompt, else the registry's waiting
 *  text, else null. */
export function waitingText(session: {
  status?: LiveStatus | null;
  status_label: string;
  pending_decision?: { tool_name: string } | null;
}): string | null {
  const pending = session.pending_decision;
  if (pending) return pending.tool_name === QUESTION_TOOL ? "Asking a question" : `Needs decision: ${pending.tool_name}`;
  if (session.status === "needs-you" && session.status_label !== "Needs you") return session.status_label;
  return null;
}

const TURN_RUNNING = "A turn is running. Wait until it ends.";
const QUESTION_OPEN = "Answer the question first.";
const STATUS_UNREADABLE = "Status could not be read.";

/** Why a Claude call (flag, summary, handover) cannot start on a session now, or null when it can.
 *  Mirrors `claude_call_block_reason` in the backend; both are tested with the same table of cases. */
export function claudeCallBlockReason(status: LiveStatus | null | undefined): string | null {
  switch (status) {
    case "working":
    case "working-in-background":
      return TURN_RUNNING;
    case "needs-you":
      return QUESTION_OPEN;
    case null:
    case undefined:
      return STATUS_UNREADABLE;
    case "your-turn":
    case "handed-over":
    case "ended":
      return null;
  }
}
