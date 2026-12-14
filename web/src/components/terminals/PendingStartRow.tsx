import type { PendingStart } from "./NewSessionProvider";
import styles from "./PendingStartRow.module.css";

/** The spinning ring of a start in flight; it stops turning when the user asks for less motion. */
export function StartingRing() {
  return <span className={styles.ring} aria-hidden="true" />;
}

/** The "Starting…" row of a session being started: the project's name, a spinning ring and Cancel.
 *  It is client state, shown wherever the Terminals list shows. */
export function PendingStartRow({ pending }: { pending: PendingStart }) {
  return (
    <div className={styles.row} role="status">
      <span className={styles.top}>
        <StartingRing />
        <b>{pending.label}</b>
        <span className={styles.word}>Starting…</span>
      </span>
      <button type="button" className={`button ${styles.cancel}`} onClick={pending.cancel}>
        Cancel
      </button>
    </div>
  );
}
