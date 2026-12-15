import { useCallback, useEffect, useRef, useState } from "react";
import { fetchTerminalHistory } from "../api/queries";
import { entriesFromHistory, type RawEntry } from "../lib/conversation";

/** How many entries open with the session; earlier ones load a page at a time. */
export const HISTORY_PAGE_SIZE = 200;

export interface SessionHistory {
  /** Oldest to newest. */
  entries: RawEntry[];
  hasEarlier: boolean;
  /** True while only the newest page is loaded (no "Load earlier" has succeeded since it opened). */
  firstPageOnly: boolean;
  /** True once the newest page of the current load has settled (loaded or failed). */
  firstPageLoaded: boolean;
  loading: boolean;
  error: string | null;
  loadEarlier: () => void;
}

/** A portal session's saved conversation: the newest page when `ready` (and again whenever `reload`
 *  changes, so a reconnect picks up what was written while the viewer was away), older pages on
 *  `loadEarlier`. */
export function useSessionHistory(id: string, ready: boolean, reload: number): SessionHistory {
  const [entries, setEntries] = useState<RawEntry[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [firstPageOnly, setFirstPageOnly] = useState(true);
  // The reload key whose newest page has settled; compared in render so a new key reads as not loaded at once.
  const [loadedFor, setLoadedFor] = useState<number | null>(null);
  // Ignores a page that arrives after the session changed or an older page is already loading.
  const generation = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!ready) return;
    generation.current += 1;
    const mine = generation.current;
    busy.current = true;
    setLoading(true);
    setError(null);
    setFirstPageOnly(true);
    fetchTerminalHistory(id, null, HISTORY_PAGE_SIZE)
      .then((page) => {
        if (mine !== generation.current) return;
        setEntries(entriesFromHistory(page.entries, "newest"));
        setCursor(page.next_before);
      })
      .catch((failure: unknown) => {
        if (mine === generation.current) setError(failure instanceof Error ? failure.message : "History could not load.");
      })
      .finally(() => {
        if (mine !== generation.current) return;
        busy.current = false;
        setLoading(false);
        setLoadedFor(reload);
      });
    return () => {
      generation.current += 1;
    };
  }, [id, ready, reload]);

  const loadEarlier = useCallback(() => {
    if (cursor === null || busy.current) return;
    const mine = generation.current;
    busy.current = true;
    setLoading(true);
    fetchTerminalHistory(id, cursor, HISTORY_PAGE_SIZE)
      .then((page) => {
        if (mine !== generation.current) return;
        setEntries((current) => [...entriesFromHistory(page.entries, String(cursor)), ...current]);
        setCursor(page.next_before);
        setFirstPageOnly(false);
      })
      .catch((failure: unknown) => {
        if (mine === generation.current) setError(failure instanceof Error ? failure.message : "History could not load.");
      })
      .finally(() => {
        if (mine !== generation.current) return;
        busy.current = false;
        setLoading(false);
      });
  }, [id, cursor]);

  return { entries, hasEarlier: cursor !== null, firstPageOnly, firstPageLoaded: loadedFor === reload, loading, error, loadEarlier };
}
