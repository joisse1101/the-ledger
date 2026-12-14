import { useMemo } from "react";
import { Link } from "react-router-dom";
import type { SessionRow, SessionStatus } from "../../lib/terminalRows";
import { STATUS_WORD, StatusDot } from "./StatusDot";
import styles from "./SessionStrip.module.css";

/** The strip shows this many session chips; a "…" chip stands for the rest. */
const STRIP_SLOTS = 2;

const STATUS_ORDER: SessionStatus[] = ["needs-you", "working", "idle", "ended", "crashed"];

/** The sessions that need the user first, then working, idle and ended; the list's order within each. */
function orderByStatus(rows: SessionRow[]): SessionRow[] {
  return [...rows].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
}

/** The first `STRIP_SLOTS` sessions; when the open one is not among them it takes the last slot. */
function pickVisible(rows: SessionRow[], currentId: string): SessionRow[] {
  const first = rows.slice(0, STRIP_SLOTS);
  if (first.some((row) => row.id === currentId)) return first;
  const current = rows.find((row) => row.id === currentId);
  return current === undefined ? first : [...first.slice(0, STRIP_SLOTS - 1), current];
}

interface Props {
  rows: SessionRow[];
  /** The terminals row id of the session the page shows. */
  currentId: string;
}

/** One line of chips under the phone header, labelled "Your terminals": two session chips with their
 *  status dot and name, the open one always among them and marked, and a "…" chip, naming how many
 *  are not shown, that opens the list. It never scrolls sideways. */
export function SessionStrip({ rows, currentId }: Props) {
  const ordered = useMemo(() => orderByStatus(rows), [rows]);
  const visible = useMemo(() => pickVisible(ordered, currentId), [ordered, currentId]);
  const hidden = ordered.length - visible.length;

  return (
    <nav className={styles.strip} aria-label="Your terminals">
      {visible.map((row) => (
        <Link
          key={row.id}
          to={`/terminals/${row.id}`}
          className={styles.chip}
          aria-current={row.id === currentId ? "page" : undefined}
        >
          <StatusDot status={row.status} />
          <span className={styles.name}>{row.name}</span>
          <span className={styles.hidden}>, {STATUS_WORD[row.status]}</span>
        </Link>
      ))}
      {hidden > 0 && (
        <Link
          to="/terminals"
          className={`${styles.chip} ${styles.more}`}
          aria-label={`${hidden} more terminals. Open the terminals list`}
        >
          …
        </Link>
      )}
    </nav>
  );
}
