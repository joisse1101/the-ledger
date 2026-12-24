import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Note } from "../../api/types";
import { FOLLOW_UP_KIND_LABELS, FOLLOW_UP_STATUS_LABELS, showFollowUpsSearch } from "../../lib/followUps";
import { NOTE_KIND_LABELS, dayWords, isoDay } from "../../lib/notes";
import { clockWithDay } from "../../lib/timeline";
import { HintTip } from "../HintTip";
import { FlagDialog } from "./FlagDialog";
import styles from "./NoteCard.module.css";

const ICON = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

const TAG_ICON = { ...ICON, width: 12, height: 12 } as const;

export interface NoteCardProps {
  note: Note;
  now: Date;
  /** The titles to show on the Session and Follow-up lines; the id is shown when the title is not known. */
  sessionTitle?: string;
  followUpTitle?: string;
  /** Marks the note "Show in Timeline" pointed at. */
  isTarget?: boolean;
  /** A reminder that has reached its day: solid warning border and a "Due today" tag with a clock. */
  due?: boolean;
  /** The word before the session on its line: "Session" by default, "From" among a follow-up's steps. */
  sessionPrefix?: string;
  /** This PC: a note that is not flagged yet has a Flag button. */
  canFlag?: boolean;
  /** Extra buttons in the foot, such as Done, Snooze and Edit. */
  actions?: React.ReactNode;
}

/** The day a reminder falls on, as "Wed 16 Dec". */
export function remindDay(note: Note): string | null {
  return note.remind_at ? dayWords(isoDay(new Date(note.remind_at))) : null;
}

/** "Flagged: Fix later · Waiting", leading to the follow-up's trail. */
function NoteFollowUp({ followUp }: { followUp: NonNullable<Note["flag_follow_up"]> }) {
  const [params] = useSearchParams();
  return (
    <Link className={styles.flagged} title={followUp.title} to={{ search: showFollowUpsSearch(params, followUp.id).toString() }}>
      Flagged: {FOLLOW_UP_KIND_LABELS[followUp.kind]} · {FOLLOW_UP_STATUS_LABELS[followUp.status]}
    </Link>
  );
}

/** A note the user wrote, drawn so it is never taken for a checkpoint: a dashed border, a pen icon and the
 *  words "Note by you" with its type (AddNote board, frame D). The next action sits on a tinted bar with an arrow. */
export function NoteCard({ note, now, sessionTitle, followUpTitle, isTarget = false, due = false, sessionPrefix = "Session", canFlag = false, actions }: NoteCardProps) {
  const [flagging, setFlagging] = useState(false);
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
        {followUpTitle && (
          <span>
            Follow-up: <b>{followUpTitle}</b>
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
        {note.flag_follow_up && <NoteFollowUp followUp={note.flag_follow_up} />}
        {actions}
        {canFlag && !note.flag_follow_up && (
          <HintTip text="Opens the flag dialog for this note. Next, choose Fix later or Bookmark.">
            {(tipId) => (
              <button type="button" className={`button ${styles.action} ${styles.plain}`} aria-describedby={tipId} onClick={() => setFlagging(true)}>
                Flag
              </button>
            )}
          </HintTip>
        )}
      </div>
      {flagging && (
        <FlagDialog
          source={{
            type: "note",
            noteId: note.id,
            noteKind: note.kind,
            text: note.text,
            createdAt: note.created_at,
            sessionId: note.session_id,
            sessionTitle,
          }}
          onClose={() => setFlagging(false)}
        />
      )}
    </article>
  );
}
