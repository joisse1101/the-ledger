import { useMemo } from "react";
import { useLive, useTerminals } from "../../api/queries";
import type { TerminalRow } from "../../api/types";
import { buildSessionRows, type SessionRow } from "../../lib/terminalRows";
import { isAtLimit, LIMIT_SENTENCE } from "./useSessionLimit";

const NO_FOLDER_REASON = "The session's folder no longer exists.";
const NO_SESSION_REASON = "This session's id isn't known yet.";

/** Why a session cannot be resumed, or null when it can. A vanished folder is named first: the limit
 *  can be cleared by ending another session, the folder cannot. */
export function resumeReasonOf(row: TerminalRow, atLimit = false): string | null {
  if (!row.folder_exists) return NO_FOLDER_REASON;
  if (atLimit) return LIMIT_SENTENCE;
  if (row.session_id === null) return NO_SESSION_REASON;
  return null;
}

/** One listed session: the derived row plus what can be done with it. */
export interface SessionEntry {
  row: SessionRow;
  terminal: TerminalRow;
  /** A portal session has a page, running or ended (the page shows the Ended or Crashed screen with
   *  its Resume bar); a terminal Claude Code runs itself has none to open. */
  openable: boolean;
  /** An ended session, or one running in a terminal, can be resumed. An ended portal session keeps
   *  its quiet Resume action in the rail beside its link. */
  canResume: boolean;
  resumeReason: string | null;
}

/** The listed sessions as the rail, the empty state and the "Pick a session" screen show them, in the
 *  server's order. `loaded` is true once the list has arrived. */
export function useSessionEntries(ready: boolean): { entries: SessionEntry[]; loaded: boolean; error: unknown } {
  const sessions = useTerminals(ready);
  const live = useLive({ auto: true, enabled: ready });
  const entries = useMemo(() => {
    const terminals = sessions.data?.sessions ?? [];
    const rows = buildSessionRows(terminals, live.data?.sessions ?? [], Date.now());
    const atLimit = isAtLimit(sessions.data);
    return rows.map((row, index): SessionEntry => {
      const terminal = terminals[index];
      const canResume = terminal.status === "exited" || terminal.origin === "terminal";
      return {
        row,
        terminal,
        openable: terminal.origin === "portal",
        canResume,
        resumeReason: canResume ? resumeReasonOf(terminal, atLimit) : null,
      };
    });
  }, [sessions.data, live.data]);
  return { entries, loaded: sessions.isSuccess, error: sessions.error };
}
