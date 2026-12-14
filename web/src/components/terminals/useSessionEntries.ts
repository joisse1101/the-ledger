import { useMemo } from "react";
import { useLive, useTerminals } from "../../api/queries";
import type { TerminalRow } from "../../api/types";
import { buildSessionRows, type SessionRow } from "../../lib/terminalRows";

const NO_FOLDER_REASON = "The session's folder no longer exists.";
const NO_SESSION_REASON = "This session's id isn't known yet.";

/** Why a session cannot be resumed, or null when it can. */
export function resumeReasonOf(row: TerminalRow): string | null {
  if (!row.folder_exists) return NO_FOLDER_REASON;
  if (row.session_id === null) return NO_SESSION_REASON;
  return null;
}

/** One listed session: the derived row plus what can be done with it. */
export interface SessionEntry {
  row: SessionRow;
  terminal: TerminalRow;
  /** A running portal session has a page; a terminal Claude Code runs itself has none to open. */
  openable: boolean;
  /** An ended session, or one running in a terminal, is resumed instead of opened. */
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
    return rows.map((row, index): SessionEntry => {
      const terminal = terminals[index];
      const canResume = terminal.status === "exited" || terminal.origin === "terminal";
      return {
        row,
        terminal,
        openable: terminal.origin === "portal" && terminal.status === "running",
        canResume,
        resumeReason: canResume ? resumeReasonOf(terminal) : null,
      };
    });
  }, [sessions.data, live.data]);
  return { entries, loaded: sessions.isSuccess, error: sessions.error };
}
