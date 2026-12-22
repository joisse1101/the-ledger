import type { LiveStatus } from "../api/types";

/** The statuses of a session that is still going: the Status filter's Ongoing option. Mirrors
 *  `ONGOING` in `api/app/domain/session_status.py`. */
export const ONGOING_STATUSES: readonly LiveStatus[] = ["working", "working-in-background", "needs-you", "your-turn"];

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
