import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useCreateNote, useTranscripts, useUndoNote, useUpdateNote } from "../../api/queries";
import type { Note, NoteKind, NoteRequest } from "../../api/types";
import {
  EMPTY_TEXT_MESSAGE,
  NOTE_KINDS,
  NOTE_KIND_HINTS,
  NOTE_KIND_LABELS,
  PAST_DAY_MESSAGE,
  SAVE_FAILED_MESSAGE,
  isoDay,
  nextMondayDay,
  savedToastText,
  tomorrowDay,
} from "../../lib/notes";
import { ButtonSelector } from "../ButtonSelector";
import { HintTip } from "../HintTip";
import { Toast } from "../Toast";
import styles from "./NoteForm.module.css";

type Chip = "tomorrow" | "monday" | "pick" | null;

export interface NoteFormValues {
  text?: string;
  kind?: NoteKind;
  sessionId?: string;
}

export interface NoteFormProps {
  /** What the form starts with: the quick field's text and type, or the session it was opened on. */
  initial?: NoteFormValues;
  /** The title of `initial.sessionId`, for the saved toast when that session is not in the list. */
  sessionTitle?: string;
  /** A saved note to edit (Add details on a quick note): Save note updates it and Cancel keeps it as it was. */
  editing?: Note;
  /** Called once the form and its toast are done with. */
  onClose: () => void;
}

/** A field's message in words, under the field, with an icon (the AddNote board, frames B3 and G). */
function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} className={styles.error} role="alert">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v5M12 16h.01" />
      </svg>
      {children}
    </p>
  );
}

/** The Add note form: a dialog with the type, the text, an optional session, a next action and a
 *  reminder day. Save stays enabled; a blocked save says why under the field and keeps everything typed. */
export function NoteForm({ initial, editing, sessionTitle, onClose }: NoteFormProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const savedRef = useRef(false);
  const ids = useId();
  const [, setSearchParams] = useSearchParams();
  const [kind, setKind] = useState<NoteKind>(editing?.kind ?? initial?.kind ?? "thought");
  const [text, setText] = useState(editing?.text ?? initial?.text ?? "");
  const [sessionId, setSessionId] = useState(editing?.session_id ?? initial?.sessionId ?? "");
  const [nextAction, setNextAction] = useState(editing?.next_action ?? "");
  const [day, setDay] = useState(editing?.remind_at ? isoDay(new Date(editing.remind_at)) : "");
  const [chip, setChip] = useState<Chip>(null);
  const [textError, setTextError] = useState(false);
  const [dayError, setDayError] = useState(false);
  const [saved, setSaved] = useState<{ note: Note; message: string } | null>(null);
  const [failed, setFailed] = useState(false);

  const create = useCreateNote();
  const undo = useUndoNote();
  const update = useUpdateNote();
  const sessions = useTranscripts({ limit: 100 });
  const sessionOptions = useMemo(() => {
    const listed = (sessions.data?.pages ?? []).flatMap((page) => page.items).map((s) => ({ id: s.session_id, title: s.title || s.session_id }));
    const preset = editing?.session_id ?? initial?.sessionId;
    if (preset && !listed.some((s) => s.id === preset)) return [{ id: preset, title: sessionTitle || preset }, ...listed];
    return listed;
  }, [sessions.data, initial?.sessionId, editing?.session_id, sessionTitle]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function submit() {
    const trimmed = text.trim();
    const today = isoDay(new Date());
    const noText = trimmed === "";
    const pastDay = day !== "" && day < today;
    setTextError(noText);
    setDayError(pastDay);
    if (noText) textRef.current?.focus();
    if (noText || pastDay) return;

    if (editing) {
      // The type stays as it was saved; the rest is replaced by what the form holds.
      update.mutate(
        {
          id: editing.id,
          text: trimmed,
          session_id: sessionId || null,
          next_action: nextAction.trim(),
          remind_on: day || null,
        },
        { onSuccess: finish, onError: () => setFailed(true) },
      );
      return;
    }
    const request: NoteRequest = { text: trimmed, kind };
    if (sessionId) request.session_id = sessionId;
    if (nextAction.trim()) request.next_action = nextAction.trim();
    if (day) request.remind_on = day;
    setFailed(false);
    create.mutate(request, { onSuccess: finish, onError: () => setFailed(true) });
  }

  function finish({ note }: { note: Note }) {
    const session = sessionOptions.find((s) => s.id === sessionId);
    const message = savedToastText({ kind, sessionTitle: session?.title, remindOn: day || undefined });
    savedRef.current = true;
    dialogRef.current?.close();
    setSaved({ note, message });
  }

  function showInTimeline(noteId: number) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("view", "timeline");
      next.delete("issue");
      next.set("note", String(noteId));
      return next;
    });
  }

  const textId = `${ids}-text`;
  const dayId = `${ids}-day`;
  return (
    <>
      <dialog
        ref={dialogRef}
        className={styles.root}
        aria-label="Add note"
        onClose={() => {
          if (!savedRef.current) onClose();
        }}
      >
        <form
          className={styles.body}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <h2>Add note</h2>
          <div className={styles.field}>
            <ButtonSelector
              label="Type"
              options={NOTE_KINDS.map((value) => ({ value, label: NOTE_KIND_LABELS[value], disabled: editing !== undefined && value !== kind }))}
              value={kind}
              onChange={setKind}
            />
            <p className={styles.hint}>{NOTE_KIND_HINTS[kind]}</p>
          </div>
          <div className={styles.field}>
            <label htmlFor={textId}>What do you want to remember?</label>
            <textarea
              id={textId}
              ref={textRef}
              placeholder="Write it as you think it"
              className={textError ? styles.invalid : undefined}
              value={text}
              aria-invalid={textError}
              aria-describedby={textError ? `${textId}-error` : undefined}
              onChange={(event) => setText(event.target.value)}
            />
            {textError && <FieldError id={`${textId}-error`}>{EMPTY_TEXT_MESSAGE}</FieldError>}
          </div>
          <div className={styles.field}>
            <label htmlFor={`${ids}-session`}>Session (optional)</label>
            <select id={`${ids}-session`} value={sessionId} onChange={(event) => setSessionId(event.target.value)}>
              <option value="">None</option>
              {sessionOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor={`${ids}-next`}>Next action (optional)</label>
            <input id={`${ids}-next`} type="text" placeholder="The next thing to do, in one line" value={nextAction} onChange={(event) => setNextAction(event.target.value)} />
          </div>
          <div className={styles.field}>
            <span className={styles.label} id={`${ids}-remind`}>
              Remind me (optional)
            </span>
            <div className={styles.chips} role="group" aria-labelledby={`${ids}-remind`}>
              <button
                type="button"
                className="button"
                aria-pressed={chip === "tomorrow"}
                onClick={() => {
                  setDay(tomorrowDay(new Date()));
                  setChip("tomorrow");
                  setDayError(false);
                }}
              >
                Tomorrow
              </button>
              <button
                type="button"
                className="button"
                aria-pressed={chip === "monday"}
                onClick={() => {
                  setDay(nextMondayDay(new Date()));
                  setChip("monday");
                  setDayError(false);
                }}
              >
                Next Monday
              </button>
              <button
                type="button"
                className="button"
                aria-pressed={chip === "pick"}
                onClick={() => {
                  setChip("pick");
                  dateRef.current?.focus();
                }}
              >
                Pick a date
              </button>
            </div>
            <input
              id={dayId}
              ref={dateRef}
              type="date"
              aria-label="Reminder day"
              className={dayError ? styles.invalid : undefined}
              value={day}
              aria-invalid={dayError}
              aria-describedby={dayError ? `${dayId}-error` : undefined}
              onChange={(event) => {
                setDay(event.target.value);
                setChip(null);
                setDayError(false);
              }}
            />
            {dayError && <FieldError id={`${dayId}-error`}>{PAST_DAY_MESSAGE}</FieldError>}
          </div>
          <div className={styles.actions}>
            <HintTip text="Closes this without changing anything.">
              {(tipId) => (
                <button type="button" className="button" aria-describedby={tipId} onClick={() => dialogRef.current?.close()}>
                  Cancel
                </button>
              )}
            </HintTip>
            <HintTip text="Saves your note. It then shows in the Timeline; flag it if it needs action." align="end">
              {(tipId) => (
                <button type="submit" className="button button-primary" aria-describedby={tipId}>
                  {create.isPending || update.isPending ? "Saving…" : "Save note"}
                </button>
              )}
            </HintTip>
          </div>
        </form>
      </dialog>
      {saved && (
        <Toast
          message={saved.message}
          actions={[
            { label: "Show in Timeline", onClick: () => showInTimeline(saved.note.id) },
            ...(editing ? [] : [{ label: "Undo", onClick: () => undo.mutate(saved.note.id) }]),
          ]}
          onClose={onClose}
        />
      )}
      {failed && !saved && (
        <Toast
          message={SAVE_FAILED_MESSAGE}
          actions={[{ label: "Retry", onClick: submit }]}
          onClose={() => setFailed(false)}
        />
      )}
    </>
  );
}
