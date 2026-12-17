import { useNavigate } from "react-router-dom";
import { TerminalIcon } from "../icons";
import { useSessionEntries } from "./useSessionEntries";
import styles from "./MainMessage.module.css";

/** The session column when sessions are listed but none is open. When one waits for the user it adds
 *  a button that opens the first waiting session, in the rail's order (which keeps the server's order
 *  inside a group). A waiting terminal Claude Code runs itself has no page to open, so it is skipped. */
export function PickSession() {
  const navigate = useNavigate();
  const { entries } = useSessionEntries(true);
  const waiting = entries.find((entry) => entry.row.status === "needs-you" && entry.openable);
  return (
    <section className={styles.message} aria-labelledby="pick-session-title">
      <TerminalIcon />
      <h1 id="pick-session-title" className={styles.title}>
        Pick a session
      </h1>
      {waiting && (
        <>
          <p className={styles.text}>One of your sessions is waiting for you.</p>
          <button
            type="button"
            className="button button-primary"
            onClick={() => navigate(`/terminals/${encodeURIComponent(waiting.row.id)}`)}
          >
            Open {waiting.row.name}
          </button>
        </>
      )}
    </section>
  );
}
