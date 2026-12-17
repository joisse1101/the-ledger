import type { Link } from "../../hooks/useTerminalSession";
import styles from "./ConnectionBar.module.css";

interface Props {
  link: Link;
  /** True for a few seconds after the link came back and the conversation was reloaded. */
  caughtUp: boolean;
  onRetry: () => void;
}

/** The state of the link to the PC, between the header and the conversation: a bar while it
 *  reconnects, a bar when it is back, and a panel with Retry when the PC cannot be reached.
 *  It shows nothing while the link is live. The conversation and message box stay on screen. */
export function ConnectionBar({ link, caughtUp, onRetry }: Props) {
  if (link === "unreachable") {
    return (
      <div className={`${styles.panel} ${styles.warn}`} role="status">
        <div className={styles.text}>
          <b>Can't reach this PC</b>
          <p>It may be asleep or turned off. Your sessions keep their history, and anything running there carries on.</p>
        </div>
        <button type="button" className="button" onClick={onRetry}>
          Retry
        </button>
      </div>
    );
  }
  if (link === "reconnecting") {
    return (
      <div className={styles.bar} role="status">
        <span className={`${styles.dot} ${styles.working}`} aria-hidden="true" />
        <b>Reconnecting…</b> Claude keeps working on the PC meanwhile.
      </div>
    );
  }
  if (caughtUp) {
    return (
      <div className={styles.bar} role="status">
        <span className={`${styles.dot} ${styles.done}`} aria-hidden="true" />
        <b>Reconnected.</b> Caught up.
      </div>
    );
  }
  return null;
}
