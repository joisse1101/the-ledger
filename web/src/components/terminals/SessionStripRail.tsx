import { Link } from "react-router-dom";
import { PlusIcon, SidebarIcon } from "../icons";
import { useNewSession } from "./NewSessionProvider";
import { StartingRing } from "./PendingStartRow";
import { useOpenSessionId } from "./SessionsRail";
import { STATUS_WORD, StatusDot } from "./StatusDot";
import { useSessionEntries } from "./useSessionEntries";
import { useSessionLimit } from "./useSessionLimit";
import styles from "./SessionStripRail.module.css";

interface Props {
  /** Opens the sessions drawer. */
  onOpenMenu: () => void;
}

/** The tablet's slim column beside the session: a menu button that opens the sessions drawer, then one
 *  status dot per listed session, in the rail's dot shapes. A dot of a portal session (running or ended)
 *  opens its page; one running in a terminal has no page and is only shown. Ended sessions are
 *  resumed from the drawer or from their page. */
export function SessionStripRail({ onOpenMenu }: Props) {
  const { entries } = useSessionEntries(true);
  const openId = useOpenSessionId();
  const { openNewSession, pending } = useNewSession();
  const limit = useSessionLimit();
  return (
    <nav className={styles.strip} aria-label="Terminals">
      <button type="button" className={styles.button} aria-label="Show terminals list" onClick={onOpenMenu}>
        <SidebarIcon />
      </button>
      <button
        type="button"
        className={styles.button}
        aria-label="New session"
        title={limit.reason ?? "New session"}
        disabled={limit.atLimit}
        onClick={openNewSession}
      >
        <PlusIcon />
      </button>
      <span className={styles.separator} aria-hidden="true" />
      {pending && (
        <span className={styles.button} role="status" aria-label={`${pending.label}, starting`} title="Starting…">
          <StartingRing />
        </span>
      )}
      {entries.map(({ row, openable }) => {
        const label = `${row.name}, ${STATUS_WORD[row.status]}`;
        if (!openable) {
          return (
            <span key={row.id} className={styles.button} role="img" aria-label={label} title={label}>
              <StatusDot status={row.status} />
            </span>
          );
        }
        return (
          <Link
            key={row.id}
            to={`/terminals/${encodeURIComponent(row.id)}`}
            className={styles.button}
            aria-label={label}
            title={label}
            aria-current={row.id === openId ? "page" : undefined}
          >
            <StatusDot status={row.status} />
          </Link>
        );
      })}
    </nav>
  );
}
