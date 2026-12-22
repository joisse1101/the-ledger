import { useEffect, useId, useRef, useState } from "react";
import styles from "./FlagIssueDialog.module.css";

export const TITLE_MISSING = "Write a title. An issue needs one.";

export interface RaiseCheckpointIssueDialogProps {
  /** The session the checkpoint is from. */
  sessionTitle: string;
  /** Such as "Checkpoint 07:40 · the-ledger · main". */
  meta: string;
  /** The checkpoint's own text: the starting point. */
  excerpt: string;
  /** The flag's note, shown under the starting point when there is one. */
  note: string;
  /** Makes the issue with the checkpoint as its first evidence. A rejection is shown in the dialog. */
  onCreate: (title: string) => Promise<void>;
  onCancel: () => void;
}

/** Raise a new issue from a checkpoint (FlagIssue board, state 5): only a title is needed, because the
 *  checkpoint is the starting point and becomes the issue's first evidence. */
export function RaiseCheckpointIssueDialog({ sessionTitle, meta, excerpt, note, onCreate, onCancel }: RaiseCheckpointIssueDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const titleId = useId();
  const [title, setTitle] = useState("");
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const element = dialogRef.current;
    if (element && !element.open) element.showModal();
  }, []);

  async function create() {
    if (!title.trim()) {
      setMissing(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreate(title.trim());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.root}
      aria-labelledby={headingId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <div className={styles.body}>
        <h2 id={headingId}>Raise a new issue</h2>
        <div className={styles.origin}>
          <div className={styles.originRow}>
            <b>{sessionTitle}</b>
          </div>
          <span className={styles.path}>{meta}</span>
          <span className={styles.excerptLabel}>Starting point</span>
          <blockquote className={styles.excerpt}>{excerpt}</blockquote>
          {note && <span className={styles.path}>Your note: “{note}”</span>}
        </div>
        <div className={styles.field}>
          <label htmlFor={titleId}>Title</label>
          <input
            id={titleId}
            className="field"
            value={title}
            disabled={busy}
            aria-invalid={missing}
            aria-describedby={missing ? `${titleId}-error` : undefined}
            onChange={(event) => {
              setTitle(event.target.value);
              setMissing(false);
            }}
          />
          {missing && (
            <p id={`${titleId}-error`} role="alert">
              {TITLE_MISSING}
            </p>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className={styles.actions}>
          <button type="button" className="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="button button-primary" disabled={busy} onClick={() => void create()}>
            {busy ? "Creating…" : "Create issue and add as evidence"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
