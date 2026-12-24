import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDoneNote, useFollowUps, useMeta, useSnoozeNote } from "../../api/queries";
import type { Note } from "../../api/types";
import { NoteCard } from "./NoteCard";
import { NoteForm } from "./NoteForm";
import styles from "./NoteCard.module.css";

/** One note on the Timeline, in a band next to the sessions or in Due today. A reminder that is due has Done and
 *  Snooze; every note has Edit. A remote device sees the note and can press nothing (AddNote board, frames D and H). */
export function TimelineNote({
  note,
  sessionTitles,
  now,
  due = false,
}: {
  note: Note;
  sessionTitles: Record<string, string>;
  now: Date;
  due?: boolean;
}) {
  const isLocal = useMeta().data?.is_local === true;
  const followUps = useFollowUps();
  const done = useDoneNote();
  const snooze = useSnoozeNote();
  const [editing, setEditing] = useState(false);
  const [params] = useSearchParams();
  const target = Number(params.get("note"));
  const isTarget = note.id === target;
  const followUpTitle = useMemo(
    () => (followUps.data ?? []).find((followUp) => followUp.id === note.follow_up_id)?.title,
    [followUps.data, note.follow_up_id],
  );

  useEffect(() => {
    if (isTarget) document.getElementById(`note-${note.id}`)?.scrollIntoView?.({ block: "center" });
  }, [isTarget, note.id]);

  const action = `button ${styles.action}`;
  return (
    <>
      <NoteCard
        note={note}
        now={now}
        due={due}
        sessionTitle={note.session_id ? sessionTitles[note.session_id] : undefined}
        followUpTitle={followUpTitle}
        isTarget={isTarget}
        canFlag={isLocal}
        actions={
          isLocal && (
            <>
              {due && (
                <>
                  <button type="button" className={action} onClick={() => done.mutate(note.id)}>
                    Done
                  </button>
                  <button type="button" className={action} onClick={() => snooze.mutate({ id: note.id, until: "hour" })}>
                    Snooze 1 hour
                  </button>
                  <button type="button" className={action} onClick={() => snooze.mutate({ id: note.id, until: "tomorrow" })}>
                    Snooze to tomorrow
                  </button>
                </>
              )}
              <button type="button" className={action} onClick={() => setEditing(true)}>
                Edit
              </button>
            </>
          )
        }
      />
      {editing && <NoteForm editing={note} onClose={() => setEditing(false)} />}
    </>
  );
}

/** The Due today card at the top of the Timeline: each reminder that has reached its day stays until Done or Snooze. */
export function DueToday({ notes, sessionTitles, now }: { notes: Note[]; sessionTitles: Record<string, string>; now: Date }) {
  if (notes.length === 0) return null;
  return (
    <section aria-label="Due today">
      <div className="lg-band-title">
        <h2>Due today</h2>
        <span>
          {notes.length} {notes.length === 1 ? "reminder" : "reminders"}
        </span>
      </div>
      <ul className={styles.list}>
        {notes.map((note) => (
          <li key={note.id}>
            <TimelineNote note={note} sessionTitles={sessionTitles} now={now} due />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Nothing captured yet: no notes and no reminders. One primary action, Add note (AddNote board, frame F). */
export function NotesEmpty() {
  const [form, setForm] = useState(false);
  return (
    <div className={`lg-empty lg-state ${styles.empty}`}>
      <h3>No notes yet</h3>
      <p>Type a line in the quick note field, or press Add note. A note with a reminder comes back here on its day.</p>
      <button type="button" className="button button-primary" onClick={() => setForm(true)}>
        Add note
      </button>
      {form && <NoteForm onClose={() => setForm(false)} />}
    </div>
  );
}
