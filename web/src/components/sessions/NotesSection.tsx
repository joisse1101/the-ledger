import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDoneNote, useDueNotes, useIssues, useMeta, useNotes, useSnoozeNote } from "../../api/queries";
import type { Note } from "../../api/types";
import { NoteCard } from "./NoteCard";
import { NoteForm } from "./NoteForm";
import styles from "./NoteCard.module.css";

/** The Timeline's notes: the Due today card at the top, the notes themselves, and the empty state that
 *  offers Add note when there are no notes and no reminders yet (AddNote board, frames D and F). */
export function NotesSection({ sessionTitles, now }: { sessionTitles: Record<string, string>; now: Date }) {
  const isLocal = useMeta().data?.is_local === true;
  const notes = useNotes();
  const due = useDueNotes();
  const issues = useIssues();
  const done = useDoneNote();
  const snooze = useSnoozeNote();
  const [form, setForm] = useState(false);
  const [params] = useSearchParams();
  const target = Number(params.get("note"));
  const issueTitles = useMemo(() => new Map((issues.data ?? []).map((issue) => [issue.id, issue.title])), [issues.data]);
  // An Issue note shows under Issues, as the issue it made, not here.
  const shown = useMemo(() => (notes.data ?? []).filter((note) => note.kind !== "issue").reverse(), [notes.data]);

  useEffect(() => {
    if (Number.isInteger(target) && target > 0 && shown.some((note) => note.id === target)) {
      document.getElementById(`note-${target}`)?.scrollIntoView?.({ block: "center" });
    }
  }, [target, shown]);

  if (!notes.data || !due.data) return null;
  const dueNotes = due.data;
  const card = (note: Note, actions?: React.ReactNode) => (
    <NoteCard
      note={note}
      now={now}
      sessionTitle={note.session_id ? sessionTitles[note.session_id] : undefined}
      issueTitle={note.issue_id !== null ? issueTitles.get(note.issue_id) : undefined}
      isTarget={note.id === target}
      actions={actions}
    />
  );

  return (
    <>
      {dueNotes.length > 0 && (
        <section className={styles.section} aria-label="Due today">
          <div className={styles.sectionHead}>
            <h2>Due today</h2>
            <span>
              {dueNotes.length} {dueNotes.length === 1 ? "reminder" : "reminders"}
            </span>
          </div>
          <ul className={styles.list}>
            {dueNotes.map((note) => (
              <li key={note.id}>
                {card(
                  note,
                  isLocal && (
                    <>
                      <button type="button" className="button button-primary" onClick={() => done.mutate(note.id)}>
                        Done
                      </button>
                      <button type="button" className="button" onClick={() => snooze.mutate({ id: note.id, until: "hour" })}>
                        Snooze 1 hour
                      </button>
                      <button type="button" className="button" onClick={() => snooze.mutate({ id: note.id, until: "tomorrow" })}>
                        Snooze to tomorrow
                      </button>
                    </>
                  ),
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {shown.length > 0 && (
        <section className={styles.section} aria-label="Notes">
          <div className={styles.sectionHead}>
            <h2>Notes</h2>
            <span>by you, newest first</span>
          </div>
          <ul className={styles.list}>
            {shown.map((note) => (
              <li key={note.id}>{card(note)}</li>
            ))}
          </ul>
        </section>
      )}
      {notes.data.length === 0 && dueNotes.length === 0 && isLocal && (
        <div className={`lg-empty lg-state ${styles.empty}`}>
          <h3>No notes yet</h3>
          <p>Type a line in the quick note field, or press Add note. A note with a reminder comes back here on its day.</p>
          <button type="button" className="button button-primary" onClick={() => setForm(true)}>
            Add note
          </button>
          {form && <NoteForm onClose={() => setForm(false)} />}
        </div>
      )}
    </>
  );
}
