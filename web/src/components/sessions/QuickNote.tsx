import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { useCreateNote, useMeta, useUndoNote } from "../../api/queries";
import type { Note, NoteKind } from "../../api/types";
import { EMPTY_QUICK_MESSAGE, NOTE_KINDS, NOTE_KIND_LABELS } from "../../lib/notes";
import { clock } from "../../lib/timeline";
import { ButtonSelector } from "../ButtonSelector";
import { NoteForm, type NoteFormValues } from "./NoteForm";
import styles from "./QuickNote.module.css";

export interface NoteSession {
  id: string;
  title: string;
}

const QUICK_FAILED = "Couldn't save the note. Your text is still in the field. Try again.";

interface Saved {
  note: Note;
  kind: NoteKind;
  at: string;
}

/** One line to keep a note (AddNote board, frames A1, A2 and G). Enter saves a Thought, or a note of the
 *  type chosen while typing, and a line confirms it with Add details and Undo. */
export function QuickNote({
  session,
  label,
  onDismiss,
}: {
  session?: NoteSession;
  label: string;
  /** Given where the field was opened from a menu: it takes the focus, and Escape while it is empty closes it. */
  onDismiss?: () => void;
}) {
  const inputId = useId();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<NoteKind>("thought");
  const [empty, setEmpty] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [form, setForm] = useState<{ values: NoteFormValues; editing?: Note } | null>(null);
  const create = useCreateNote();
  const undo = useUndoNote();
  const inputRef = useRef<HTMLInputElement>(null);
  const takesFocus = onDismiss !== undefined;
  useEffect(() => {
    if (takesFocus) inputRef.current?.focus();
  }, [takesFocus]);

  function save() {
    const trimmed = text.trim();
    setSaved(null);
    setFailed(false);
    if (trimmed === "") {
      setEmpty(true);
      return;
    }
    setEmpty(false);
    create.mutate(
      { text: trimmed, kind, session_id: session?.id },
      {
        onSuccess: ({ note }) => {
          setSaved({ note, kind, at: clock(new Date()) });
          setText("");
          setKind("thought");
        },
        onError: () => setFailed(true),
      },
    );
  }

  // The saved note stays; the form edits it in place, and Cancel leaves it as it was.
  function addDetails(note: Saved) {
    setSaved(null);
    setForm({ values: { sessionId: session?.id }, editing: note.note });
  }

  return (
    <div className={styles.root}>
      <form
        className={styles.row}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          className={empty ? `field ${styles.input} ${styles.invalid}` : `field ${styles.input}`}
          aria-label={label}
          aria-invalid={empty}
          placeholder="Quick note. Enter saves a Thought"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setEmpty(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !onDismiss || text !== "") return;
            event.preventDefault();
            event.stopPropagation();
            onDismiss();
          }}
        />
        {text !== "" && (
          <>
            <ButtonSelector
              label="Note type"
              hideLabel
              options={NOTE_KINDS.map((value) => ({ value, label: NOTE_KIND_LABELS[value] }))}
              value={kind}
              onChange={setKind}
            />
            <button type="submit" className="button button-primary" disabled={create.isPending}>
              Save
            </button>
          </>
        )}
      </form>
      {empty && (
        <p className={styles.error} role="alert">
          {EMPTY_QUICK_MESSAGE}
        </p>
      )}
      {failed && (
        <p className={styles.error} role="alert">
          {QUICK_FAILED}
        </p>
      )}
      {saved && (
        <p className={styles.line} role="status">
          <span>
            Saved as {/^[aeiou]/i.test(NOTE_KIND_LABELS[saved.kind]) ? "an" : "a"} {NOTE_KIND_LABELS[saved.kind]} at {saved.at}.
          </span>
          <button type="button" className="button" onClick={() => addDetails(saved)}>
            Add details
          </button>
          <button type="button" className="button" onClick={() => undo.mutate(saved.note.id, { onSuccess: () => setSaved(null) })}>
            Undo
          </button>
        </p>
      )}
      {form && <NoteForm initial={form.values} editing={form.editing} sessionTitle={session?.title} onClose={() => setForm(null)} />}
    </div>
  );
}

/** The Timeline's own note bar: the quick field and the Add note button that opens the form. Nothing on a remote device. */
export function TimelineNoteBar() {
  const isLocal = useMeta().data?.is_local === true;
  const [form, setForm] = useState(false);
  if (!isLocal) return null;
  return (
    <div className={styles.bar}>
      <QuickNote label="Quick note" />
      <button type="button" className="button" onClick={() => setForm(true)}>
        Add note
      </button>
      {form && <NoteForm onClose={() => setForm(false)} />}
    </div>
  );
}

/** The Add note button of a card or the session card, and the quick field it opens under the actions. Both
 *  are null on a remote device. */
export function useSessionNote(
  session: NoteSession,
  /** Given where the field is opened from a menu; puts the focus back once the field is closed with Escape. */
  returnFocus?: () => void,
): { button: ReactElement | null; field: ReactElement | null; toggle: () => void } {
  const isLocal = useMeta().data?.is_local === true;
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((value) => !value);
  if (!isLocal) return { button: null, field: null, toggle };
  return {
    toggle,
    button: (
      <button type="button" className="button" aria-expanded={open} aria-label={`Add note on ${session.title}`} onClick={toggle}>
        Add note
      </button>
    ),
    field: open ? (
      <QuickNote
        session={session}
        label={`Note on ${session.title}`}
        onDismiss={
          returnFocus &&
          (() => {
            setOpen(false);
            returnFocus();
          })
        }
      />
    ) : null,
  };
}
