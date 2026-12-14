import type { SessionStatus } from "../../lib/terminalRows";
import styles from "./StatusDot.module.css";

/** The words a status is spoken and written as, beside its dot. */
export const STATUS_WORD: Record<SessionStatus, string> = {
  "needs-you": "Waiting for you",
  working: "Working",
  idle: "Idle",
  ended: "Ended",
  crashed: "Crashed",
};

/** Each status has its own shape, so none depends on colour alone. */
const STATUS_SHAPE: Record<SessionStatus, "filled" | "spinner" | "ring" | "square" | "triangle"> = {
  "needs-you": "filled",
  working: "spinner",
  idle: "ring",
  ended: "square",
  crashed: "triangle",
};

/** A session's status as a small shape: a filled dot (needs you), a spinning ring (working), an
 *  empty ring (idle), a square (ended) or a warning triangle (crashed). Decorative: the status word sits beside it. */
export function StatusDot({ status }: { status: SessionStatus }) {
  return <span className={styles.dot} data-status={status} data-shape={STATUS_SHAPE[status]} aria-hidden="true" />;
}
