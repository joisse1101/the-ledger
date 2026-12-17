import { PickSession } from "../components/terminals/PickSession";
import { TerminalsEmptyState } from "../components/terminals/TerminalsEmptyState";
import { useSessionEntries } from "../components/terminals/useSessionEntries";
import { useViewportClass } from "../hooks/useViewportClass";
import { TerminalsPage } from "./TerminalsPage";

/** What `/terminals` shows when no session is open. The phone keeps its list; a tablet or desktop
 *  shows the empty state when nothing is listed and "Pick a session" otherwise. Render it only for a
 *  device that may use terminals, inside a `NewSessionProvider`. */
export function TerminalsIndex() {
  const narrow = useViewportClass() === "narrow";
  const { entries, loaded } = useSessionEntries(!narrow);
  if (narrow) return <TerminalsPage />;
  if (!loaded) return null;
  return entries.length === 0 ? <TerminalsEmptyState /> : <PickSession />;
}
