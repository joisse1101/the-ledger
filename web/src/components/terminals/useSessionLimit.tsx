import { Link } from "react-router-dom";
import { useMeta, useTerminals } from "../../api/queries";
import type { TerminalsResponse } from "../../api/types";
import { useTerminalAccess } from "../../hooks/useTerminalAccess";
import styles from "./LimitNote.module.css";

export const LIMIT_SENTENCE = "You have reached the limit of running sessions. End one to start another.";
export const LIMIT_NOTE_ID = "terminals-limit-note";
const SETTINGS_PATH = "/settings#terminals";

/** True when the list says the portal runs as many sessions as it may. A list without the counts
 *  (not loaded yet) is never at the limit. */
export function isAtLimit(list: Pick<TerminalsResponse, "running" | "max_running"> | undefined): boolean {
  if (list === undefined) return false;
  return typeof list.running === "number" && typeof list.max_running === "number" && list.running >= list.max_running;
}

export interface SessionLimit {
  /** Portal sessions running now, or null until the list has arrived. */
  running: number | null;
  max: number | null;
  atLimit: boolean;
  /** The limit sentence while at the limit; the reason a disabled "New session" or Resume gives. */
  reason: string | null;
  /** Only the PC can save the limit, so only it is offered the link to Settings. */
  onPc: boolean;
}

/** The session limit as the Terminals list reports it, for every control that starts a process. It reads
 *  the same list query as the rail and the phone list, so asking again costs nothing. */
export function useSessionLimit(): SessionLimit {
  const ready = useTerminalAccess() === "ready";
  const list = useTerminals(ready).data;
  const onPc = useMeta().data?.is_local === true;
  const atLimit = isAtLimit(list);
  const counted = list !== undefined && typeof list.running === "number" && typeof list.max_running === "number";
  return {
    running: counted ? list.running : null,
    max: counted ? list.max_running : null,
    atLimit,
    reason: atLimit ? LIMIT_SENTENCE : null,
    onPc,
  };
}

/** "N of M sessions running on this PC", or at the limit the limit sentence, with a link to the
 *  Terminals section of Settings on the PC only. Nothing until the counts have arrived. */
export function LimitNote({ className }: { className?: string }) {
  const { running, max, atLimit, onPc } = useSessionLimit();
  if (running === null || max === null) return null;
  const outer = className ? `${styles.note} ${className}` : styles.note;
  if (!atLimit) {
    return (
      <p id={LIMIT_NOTE_ID} className={outer}>
        {running} of {max} sessions running on this PC
      </p>
    );
  }
  return (
    <p id={LIMIT_NOTE_ID} className={`${outer} ${styles.limit}`}>
      {LIMIT_SENTENCE}
      {onPc && (
        <>
          {" "}
          <Link to={SETTINGS_PATH}>Change the limit in Settings</Link>
        </>
      )}
    </p>
  );
}
