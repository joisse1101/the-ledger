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

const NEWEST_PAGE = "newest";

/** A portal session's saved conversation: the newest page when `ready` (and again whenever `reload`
 *  changes, so a manual reconnect starts over), older pages on `loadEarlier`. When only `recovery`
 *  changes, the newest page is fetched again and replaces the old newest page in place: earlier pages
 *  the viewer loaded, their cursor and `firstPageOnly` stay as they were. */
export function useSessionHistory(id: string, ready: boolean, reload: number, recovery = 0): SessionHistory {
  const [entries, setEntries] = useState<RawEntry[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [firstPageOnly, setFirstPageOnly] = useState(true);
  // The reload key whose newest page has settled; compared in render so a new key reads as not loaded at once.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const loadKey = `${id}:${reload}:${recovery}`;
  const lastStartKey = useRef<string | null>(null);
  const firstPageOnlyRef = useRef(true);
  // Ignores a page that arrives after the session changed or an older page is already loading.
  const generation = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!ready) return;
    generation.current += 1;
    const mine = generation.current;
    busy.current = true;
    const startKey = `${id}:${reload}`;
    const recovering = lastStartKey.current === startKey;
    lastStartKey.current = startKey;
    setLoading(true);
    setError(null);
    if (!recovering) {
      firstPageOnlyRef.current = true;
      setFirstPageOnly(true);
    }
    fetchTerminalHistory(id, null, HISTORY_PAGE_SIZE)
      .then((page) => {
        if (mine !== generation.current) return;
        const newest = entriesFromHistory(page.entries, NEWEST_PAGE);
        if (recovering) {
          setEntries((current) => [...current.filter((entry) => !entry.key.startsWith(`history:${NEWEST_PAGE}:`)), ...newest]);
          if (firstPageOnlyRef.current) setCursor(page.next_before);
          return;
        }
        setEntries(newest);
        setCursor(page.next_before);
      })
      .catch((failure: unknown) => {
        if (mine === generation.current) setError(failure instanceof Error ? failure.message : "History could not load.");
      })
      .finally(() => {
        if (mine !== generation.current) return;
        busy.current = false;
        setLoading(false);
        setLoadedFor(loadKey);
      });
    return () => {
      generation.current += 1;
    };
  }, [id, ready, reload, recovery]);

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
        firstPageOnlyRef.current = false;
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

  return { entries, hasEarlier: cursor !== null, firstPageOnly, firstPageLoaded: loadedFor === loadKey, loading, error, loadEarlier };
}
