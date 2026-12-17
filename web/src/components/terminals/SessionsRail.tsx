import { Link, useMatch } from "react-router-dom";
import { useResumeFlow } from "../sessions/ResumeDialog";
import { SESSION_GROUPS } from "../../lib/terminalRows";
import { PlusIcon, WarningIcon } from "../icons";
import { useNewSession } from "./NewSessionProvider";
import { PendingStartRow } from "./PendingStartRow";
import { SessionTags } from "./SessionTags";
import { StatusDot } from "./StatusDot";
import { LIMIT_NOTE_ID, LimitNote, useSessionLimit } from "./useSessionLimit";
import { type SessionEntry, useSessionEntries } from "./useSessionEntries";
import styles from "./SessionsRail.module.css";

const DEVICES_SEGMENT = "devices";

/** The id of the session open in the right column, or null (nothing open, or the devices page). */
export function useOpenSessionId(): string | null {
  const match = useMatch("/terminals/:id");
  // useMatch has already decoded the param; decoding again would throw on an id with a lone "%".
  const id = match?.params.id ?? null;
  return id === DEVICES_SEGMENT ? null : id;
}

function RowBody({ entry }: { entry: SessionEntry }) {
  const { row } = entry;
  const needsYou = row.status === "needs-you";
  return (
    <>
      <span className={styles.top}>
        <StatusDot status={row.status} />
        <b>{row.name}</b>
        <time dateTime={row.activityAt ?? undefined}>{row.age}</time>
      </span>
      {row.activity !== "" && (
        <span className={needsYou ? `${styles.last} ${styles.warn}` : styles.last}>
          {needsYou && <WarningIcon />}
          {row.activity}
        </span>
      )}
      <span className={styles.tagRows}>
        <SessionTags row={row} />
      </span>
    </>
  );
}

interface RowProps {
  entry: SessionEntry;
  open: boolean;
  resuming: boolean;
  onResume: (entry: SessionEntry) => void;
}

function Row({ entry, open, resuming, onResume }: RowProps) {
  const { row, openable, canResume, resumeReason } = entry;
  const resumeAction = canResume && (
    <>
      <button
        type="button"
        className={`button ${styles.resume}`}
        disabled={resumeReason !== null || resuming}
        title={resumeReason ?? undefined}
        onClick={() => onResume(entry)}
      >
        Resume
      </button>
      {resumeReason && <span className={styles.reason}>{resumeReason}</span>}
    </>
  );
  if (openable) {
    const link = (
      <Link
        className={styles.row}
        to={`/terminals/${encodeURIComponent(row.id)}`}
        aria-current={open ? "page" : undefined}
      >
        <RowBody entry={entry} />
      </Link>
    );
    if (!canResume) return link;
    // A button cannot sit inside a link, so an ended session's Resume goes beside it.
    return (
      <div className={styles.withAction}>
        {link}
        {resumeAction}
      </div>
    );
  }
  return (
    <div className={`${styles.row} ${styles.static}`}>
      <RowBody entry={entry} />
      {resumeAction}
    </div>
  );
}

/** The list of sessions at the left of the Terminals shell (a tablet's drawer holds the same list):
 *  the "Terminals" heading, a quiet "New session" button, the sessions grouped as on the phone, and a
 *  "Paired devices" link. The session open in the right column is marked with `aria-current`. Render
 *  it only for a device that may use terminals, inside a `NewSessionProvider`. */
export function SessionsRail() {
  const { openNewSession, pending } = useNewSession();
  const { entries, loaded, error } = useSessionEntries(true);
  const resumeFlow = useResumeFlow();
  const openId = useOpenSessionId();
  const limit = useSessionLimit();

  function resume(entry: SessionEntry) {
    if (entry.terminal.session_id === null) return;
    resumeFlow.resume({ sessionId: entry.terminal.session_id, title: entry.terminal.label });
  }

  return (
    <aside className={styles.rail} aria-label="Terminals">
      <div className={styles.head}>
        <h2>Terminals</h2>
        <button
          type="button"
          className="button"
          disabled={limit.atLimit}
          title={limit.reason ?? undefined}
          aria-describedby={limit.atLimit ? LIMIT_NOTE_ID : undefined}
          onClick={openNewSession}
        >
          <PlusIcon />
          New session
        </button>
      </div>
      <LimitNote className={styles.limitNote} />
      <div className={styles.list}>
        {pending && <PendingStartRow pending={pending} />}
        {SESSION_GROUPS.map((group) => {
          const inGroup = entries.filter((entry) => group.statuses.includes(entry.row.status));
          if (inGroup.length === 0) return null;
          return (
            <section key={group.title} className={styles.group} aria-label={group.title}>
              <h3>{group.title}</h3>
              {inGroup.map((entry) => (
                <Row
                  key={entry.row.id}
                  entry={entry}
                  open={entry.row.id === openId}
                  resuming={resumeFlow.pending}
                  onResume={resume}
                />
              ))}
            </section>
          );
        })}
        {loaded && entries.length === 0 && !pending &&<p className={styles.hint}>No sessions yet.</p>}
        {error !== null && error !== undefined && (
          <p role="alert" className={styles.error}>
            Couldn't load the sessions.
          </p>
        )}
        <Link className={styles.devices} to={`/terminals/${DEVICES_SEGMENT}`}>
          Paired devices
        </Link>
      </div>
      {resumeFlow.dialog}
    </aside>
  );
}
