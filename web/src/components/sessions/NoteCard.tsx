import type { Note } from "../../api/types";
import { NOTE_KIND_LABELS, dayWords, isoDay } from "../../lib/notes";
import { clockWithDay } from "../../lib/timeline";
import styles from "./NoteCard.module.css";

const ICON = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

const TAG_ICON = { ...ICON, width: 12, height: 12 } as const;

export interface NoteCardProps {
  note: Note;
  now: Date;
  /** The titles to show on the Session and Issue lines; the id is shown when the title is not known. */
  sessionTitle?: string;
  issueTitle?: string;
  /** Marks the note "Show in Timeline" pointed at. */
  isTarget?: boolean;
  /** A reminder that has reached its day: solid warning border and a "Due today" tag with a clock. */
  due?: boolean;
  /** The word before the session on its line: "Session" by default, "From" in an issue's trace. */
  sessionPrefix?: string;
  /** Extra buttons in the foot, such as Done, Snooze and Edit. */
  actions?: React.ReactNode;
}

/** The day a reminder falls on, as "Wed 16 Dec". */
export function remindDay(note: Note): string | null {
  return note.remind_at ? dayWords(isoDay(new Date(note.remind_at))) : null;
}

/** A note the user wrote, drawn so it is never taken for a checkpoint: a dashed border, a pen icon and the
 *  words "Note by you" with its type (AddNote board, frame D). The next action sits on a tinted bar with an arrow. */
export function NoteCard({ note, now, sessionTitle, issueTitle, isTarget = false, due = false, sessionPrefix = "Session", actions }: NoteCardProps) {
  const remind = remindDay(note);
  const classes = [styles.card, due ? styles.due : "", isTarget ? styles.target : ""].filter(Boolean).join(" ");
  return (
    <article id={`note-${note.id}`} className={classes} aria-label={`Note by you, ${NOTE_KIND_LABELS[note.kind]}`}>
      <p className={styles.head}>
        <span className={styles.tag}>
          <svg {...TAG_ICON}>
            <path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />
          </svg>
          <span className={styles.label}>Note by you</span>
          <span aria-hidden="true">·</span>
          <span>{NOTE_KIND_LABELS[note.kind]}</span>
        </span>
        {due && (
          <span className={`${styles.tag} ${styles.warn}`}>
            <svg {...TAG_ICON}>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
            Due today
          </span>
        )}
        <time className={styles.time} dateTime={note.created_at}>
          {clockWithDay(new Date(note.created_at), now)}
        </time>
      </p>
      <p className={styles.text}>{note.text}</p>
      {note.next_action && (
        <p className={styles.next}>
          <svg {...ICON}>
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
          <span>
            <b>Next action:</b> {note.next_action}
          </span>
        </p>
      )}
      <div className={styles.foot}>
        {note.session_id && (
          <span>
            {sessionPrefix}: <b>{sessionTitle || note.session_id}</b>
          </span>
        )}
        {note.issue_id !== null && issueTitle && (
          <span>
            Issue: <b>{issueTitle}</b>
          </span>
        )}
        {!note.session_id && <span>No session</span>}
        {remind &&
          (due ? (
            <span>Remind {remind}</span>
          ) : (
            <span className={`${styles.tag} ${styles.quiet}`}>
              <svg {...TAG_ICON}>
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              Remind {remind}
            </span>
          ))}
        {actions}
      </div>
    </article>
  );
}
