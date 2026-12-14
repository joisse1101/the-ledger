import { Link } from "react-router-dom";
import { TerminalIcon } from "../icons";
import { useNewSession } from "./NewSessionProvider";
import { useSessionLimit } from "./useSessionLimit";
import styles from "./MainMessage.module.css";

/** The session column when no session is listed: what Terminals is for, one primary "New session"
 *  button and a way to resume a past session. Render it inside a `NewSessionProvider`. */
export function TerminalsEmptyState() {
  const { openNewSession } = useNewSession();
  const limit = useSessionLimit();
  return (
    <section className={styles.message} aria-labelledby="terminals-empty-title">
      <TerminalIcon />
      <h1 id="terminals-empty-title" className={styles.title}>
        No terminals yet
      </h1>
      <p className={styles.text}>
        Claude sessions you start here run on this PC. They keep going when you close this page.
      </p>
      <button
        type="button"
        className="button button-primary"
        disabled={limit.atLimit}
        title={limit.reason ?? undefined}
        onClick={openNewSession}
      >
        New session
      </button>
      {limit.reason && <p className={styles.text}>{limit.reason}</p>}
      <Link to="/sessions" className={styles.link}>
        Resume a past session in Manage Sessions
      </Link>
    </section>
  );
}
