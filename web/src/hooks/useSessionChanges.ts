import { useCallback, useEffect, useRef } from "react";
import { useTerminalChanges } from "../api/queries";
import type { SessionState } from "../api/types";

/** How often the Changes list is refetched while it is shown, to catch edits made outside Claude. */
export const CHANGES_POLL_MS = 10_000;

interface Options {
  /** The session's portal id; the list is not requested while it is null. */
  portalId: string | null;
  /** Whether the Changes tab or column is on screen. */
  shown: boolean;
  /** Whether the session has ended; an ended session is not polled. */
  ended: boolean;
  state: SessionState | null;
  /** How many Edit, MultiEdit or Write cards have a result; a rise means a file was just changed. */
  finishedEditCount: number;
}

/** The session's changed-file list, kept current: refetched when an edit result arrives, when the
 *  state goes from busy to idle, when the view becomes shown, and every `CHANGES_POLL_MS` while shown
 *  and not ended. Returns the query result plus `refresh()` for an immediate refetch. */
export function useSessionChanges({ portalId, shown, ended, state, finishedEditCount }: Options) {
  const query = useTerminalChanges(portalId ?? "", portalId !== null);
  const { refetch } = query;
  const active = portalId !== null;
  const refresh = useCallback(() => {
    if (active) void refetch();
  }, [active, refetch]);

  const last = useRef({ shown, state, finishedEditCount });
  useEffect(() => {
    const before = last.current;
    last.current = { shown, state, finishedEditCount };
    const edited = finishedEditCount > before.finishedEditCount;
    const settled = before.state === "busy" && state === "idle";
    const opened = shown && !before.shown;
    if (edited || settled || opened) refresh();
  }, [shown, state, finishedEditCount, refresh]);

  useEffect(() => {
    if (!shown || ended || !active) return;
    const timer = setInterval(refresh, CHANGES_POLL_MS);
    return () => clearInterval(timer);
  }, [shown, ended, active, refresh]);

  return { ...query, refresh };
}
