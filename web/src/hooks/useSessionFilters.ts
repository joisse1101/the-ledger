import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import {
  DEFAULT_FILTERS,
  parseFilters,
  parseView,
  writeFilters,
  type SessionFilters,
  type SessionsView,
} from "../lib/sessionFilters";

export interface SessionFiltersState {
  view: SessionsView;
  setView: (view: SessionsView) => void;
  filters: SessionFilters;
  /** Changes some of the filters and keeps the rest. */
  setFilters: (patch: Partial<SessionFilters>) => void;
  /** Puts every filter back to its default (the view and Group by stay). */
  clear: () => void;
}

/**
 * The view and the filters of Manage Sessions, kept in the URL (`?view=`, `?range=`, `?months=`,
 * `?project=`, `?status=`, `?flagged=1`, `?group=`) so a reload or a shared link restores them and
 * every view reads the same state. Other parameters, such as `?session=`, are left alone.
 */
export function useSessionFilters(): SessionFiltersState {
  const [params, setParams] = useSearchParams();
  const view = parseView(params);
  const paramText = params.toString();
  // Rebuilt only when the URL text changes, so consumers can use `filters` as an effect or query dependency.
  const filters = useMemo(() => parseFilters(new URLSearchParams(paramText)), [paramText]);

  const setView = useCallback(
    (next: SessionsView) =>
      setParams((prev) => {
        const out = new URLSearchParams(prev);
        if (next === "all") out.delete("view");
        else out.set("view", next);
        return out;
      }),
    [setParams],
  );

  const setFilters = useCallback(
    (patch: Partial<SessionFilters>) =>
      setParams((prev) => writeFilters(prev, { ...parseFilters(prev), ...patch })),
    [setParams],
  );

  // Group by is a layout choice, not a filter, so Clear keeps it.
  const clear = useCallback(
    () => setParams((prev) => writeFilters(prev, { ...DEFAULT_FILTERS, groupBy: parseFilters(prev).groupBy })),
    [setParams],
  );

  return { view, setView, filters, setFilters, clear };
}
