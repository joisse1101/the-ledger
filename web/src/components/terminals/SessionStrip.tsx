import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { SessionRow, SessionStatus } from "../../lib/terminalRows";
import { STATUS_WORD, StatusDot } from "./StatusDot";
import styles from "./SessionStrip.module.css";

// Chip sizes in px. A chip may shrink (its name is cut with an ellipsis), so the sizes only decide how
// many chips are shown: `chipWidth` is the width a name wants (a slight underestimate is safe, the chip
// shrinks to fit) and `CHIP_MIN_PX` is the least a chip is given (its dot and about seven characters).
// `CHIP_MAX_PX` is the same value as `max-width` in the stylesheet.
const CHIP_FIXED_PX = 36; // padding, status dot and the gap between dot and name
const CHAR_PX = 6;
const CHIP_MAX_PX = 144;
const CHIP_MIN_PX = 96;
const MORE_CHIP_PX = 44;
const GAP_PX = 6;

const STATUS_ORDER: SessionStatus[] = ["needs-you", "working", "idle", "ended"];

function chipWidth(row: SessionRow): number {
  return Math.min(CHIP_MAX_PX, CHIP_FIXED_PX + row.name.length * CHAR_PX);
}

function chipMinWidth(row: SessionRow): number {
  return Math.min(CHIP_MIN_PX, chipWidth(row));
}

/** The sessions that need the user first, then working, idle and ended; the list's order within each. */
function orderByStatus(rows: SessionRow[]): SessionRow[] {
  return [...rows].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
}

/** The chips that fit in `available` px, in the given order. When they do not all fit at their wanted
 *  width, as many as fit at their least width are kept (the chips then shrink), with room kept for the
 *  "…" chip; the current session is always kept. */
function pickVisible(rows: SessionRow[], currentId: string, available: number): SessionRow[] {
  const widths = rows.map(chipWidth);
  const total = widths.reduce((sum, width) => sum + width, 0) + GAP_PX * (rows.length - 1);
  if (total <= available) return rows;

  const minimums = rows.map(chipMinWidth);
  const budget = available - MORE_CHIP_PX - GAP_PX;
  const picked = new Set<number>();
  let used = 0;
  const currentIndex = rows.findIndex((row) => row.id === currentId);
  if (currentIndex >= 0) {
    picked.add(currentIndex);
    used = minimums[currentIndex];
  }
  for (let index = 0; index < rows.length; index += 1) {
    if (picked.has(index)) continue;
    const next = used + GAP_PX + minimums[index];
    if (next > budget) break;
    picked.add(index);
    used = next;
  }
  return rows.filter((_, index) => picked.has(index));
}

/** The strip's width in px, kept up to date; null until it is known (no layout yet, or no
 *  ResizeObserver), when every chip is shown. */
function useStripWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = (px: number) => setWidth(px > 0 ? Math.round(px) : null);
    measure(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => measure(entries[0].contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

interface Props {
  rows: SessionRow[];
  /** The terminals row id of the session the page shows. */
  currentId: string;
}

/** One line of chips under the phone header, labelled "Your terminals": a chip per session with its
 *  status dot and name, the current one marked. It never scrolls sideways: it shows the chips that
 *  fit its measured width and ends with a "…" chip, naming how many are hidden, that opens the list. */
export function SessionStrip({ rows, currentId }: Props) {
  const ref = useRef<HTMLElement>(null);
  const width = useStripWidth(ref);
  const ordered = useMemo(() => orderByStatus(rows), [rows]);
  const visible = useMemo(
    () => (width === null ? ordered : pickVisible(ordered, currentId, width)),
    [ordered, currentId, width],
  );
  const hidden = ordered.length - visible.length;

  return (
    <nav ref={ref} className={styles.strip} aria-label="Your terminals">
      {visible.map((row) => (
        <Link
          key={row.id}
          to={`/terminals/${row.id}`}
          className={styles.chip}
          style={{ minWidth: chipMinWidth(row) }}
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
