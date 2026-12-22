import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useIssues } from "../../api/queries";
import type { FlaggedIssue } from "../../api/types";
import { ISSUE_STATUS_LABELS } from "../../lib/issues";
import { SearchIcon } from "../icons";
import dialog from "./FlagIssueDialog.module.css";
import styles from "./IssuePicker.module.css";

/** What is being tagged: shown at the top so the user knows which message or checkpoint it is. */
export interface PickerSubject {
  /** "message" or "checkpoint": picks the wording of the empty states. */
  kind: "message" | "checkpoint";
  /** The session the subject is from. */
  title: string;
  /** Role and time, such as "Tool result · 02:38". */
  meta: string;
  excerpt: string;
}

export interface IssuePickerProps {
  subject: PickerSubject;
  /** Where the evidence note starts: the flag's own note. */
  initialNote: string;
  /** Adds the subject as evidence. A rejection is shown under the list and the picker stays open for a retry. */
  onAdd: (issue: FlaggedIssue, evidenceNote: string) => Promise<void>;
  /** Opens Flag an issue with the subject as its start. Left out where raising is not possible. */
  onRaise?: () => void;
  onCancel: () => void;
}

const COPY = {
  message: {
    noneTitle: "No issues to tag yet",
    noneText: "No issues exist yet, so there is nothing to tag this message to. Raise a new issue from it instead.",
    noMatchText: "Nothing to choose from. Clear the search, or raise a new issue from this message instead.",
  },
  checkpoint: {
    noneTitle: "No issues to tag yet",
    noneText:
      "Issues are made when you flag a session or add a note of type Issue. Raise one from this checkpoint and it starts with the checkpoint as its first evidence.",
    noMatchText: "Try another word, or raise a new issue from this checkpoint.",
  },
} as const;

export function evidenceCountText(count: number): string {
  return `${count} evidence ${count === 1 ? "item" : "items"}`;
}

function matches(issue: FlaggedIssue, search: string): boolean {
  const wanted = search.trim().toLowerCase();
  return !wanted || `${issue.title} ${issue.repo}`.toLowerCase().includes(wanted);
}

/** The Tag to an issue dialog: pick one existing issue (a Resolved one too) and add the subject to it as
 *  evidence. Evidence only ever goes to an issue that exists. */
export function IssuePicker({ subject, initialNote, onAdd, onRaise, onCancel }: IssuePickerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const issues = useIssues();
  const [search, setSearch] = useState("");
  const [chosenId, setChosenId] = useState<number | null>(null);
  const [note, setNote] = useState(initialNote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = COPY[subject.kind];

  useEffect(() => {
    const element = dialogRef.current;
    if (element && !element.open) element.showModal();
  }, []);

  const all = issues.data ?? [];
  const shown = useMemo(() => all.filter((issue) => matches(issue, search)), [all, search]);
  const chosen = all.find((issue) => issue.id === chosenId) ?? null;
  const searching = search.trim() !== "";
  const noIssues = issues.isSuccess && all.length === 0;
  const noMatch = issues.isSuccess && all.length > 0 && shown.length === 0;

  async function add() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(chosen, note.trim());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className={dialog.root}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div className={dialog.body}>
        <h2 id={titleId}>Tag to an issue</h2>
        <div className={dialog.origin}>
          <div className={dialog.originRow}>
            <b>{subject.title}</b>
          </div>
          <span className={dialog.path}>{subject.meta}</span>
          <blockquote className={dialog.excerpt}>{subject.excerpt}</blockquote>
        </div>
        {issues.isPending && <p className={styles.count}>Loading the issues…</p>}
        {issues.isError && (
          <div className={styles.message} role="alert">
            <b>The issues could not be loaded.</b>
            <button type="button" className="button" onClick={() => void issues.refetch()}>
              Retry
            </button>
          </div>
        )}
        {noIssues && (
          <div className={styles.message}>
            <b>{copy.noneTitle}</b>
            <span>{copy.noneText}</span>
          </div>
        )}
        {all.length > 0 && (
          <>
            <div className={dialog.field}>
              <label htmlFor={`${titleId}-find`}>Find an issue</label>
              <div className={styles.search}>
                <SearchIcon />
                <input
                  id={`${titleId}-find`}
                  className="field"
                  type="search"
                  value={search}
                  disabled={busy}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
            </div>
            {searching && shown.length > 0 && (
              <p className={styles.count} role="status">
                {shown.length} {shown.length === 1 ? "issue matches" : "issues match"} “{search.trim()}”.
              </p>
            )}
            {noMatch && (
              <div className={styles.message} role="status">
                <b>No issue matches “{search.trim()}”.</b>
                <span>{copy.noMatchText}</span>
              </div>
            )}
            {shown.length > 0 && (
              <fieldset className={styles.list}>
                <legend className={dialog.label}>Issues</legend>
                {shown.map((issue) => (
                  <label key={issue.id} className={chosenId === issue.id ? `${styles.opt} ${styles.optOn}` : styles.opt}>
                    <input
                      type="radio"
                      name={`${titleId}-issue`}
                      checked={chosenId === issue.id}
                      disabled={busy}
                      onChange={() => setChosenId(issue.id)}
                    />
                    <span className={styles.optText}>
                      <b>{issue.title}</b>
                      <span className={styles.facts}>
                        <span className={styles.status}>{ISSUE_STATUS_LABELS[issue.status]}</span>
                        {issue.repo && <span>{issue.repo}</span>}
                        <span>{evidenceCountText(issue.evidence_count)}</span>
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
          </>
        )}
        {chosen && (
          <div className={dialog.field}>
            <label htmlFor={`${titleId}-note`}>Note on this evidence</label>
            <textarea
              id={`${titleId}-note`}
              className="field"
              rows={3}
              value={note}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
            />
            <span className={dialog.hint}>Starts as your flag note. It shows on the issue.</span>
          </div>
        )}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <div className={dialog.actions}>
          <button type="button" className="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          {noMatch && (
            <button type="button" className="button" onClick={() => setSearch("")}>
              Clear search
            </button>
          )}
          {onRaise && (noMatch || noIssues) && (
            <button type="button" className="button button-primary" disabled={busy} onClick={onRaise}>
              Raise a new issue
            </button>
          )}
          {all.length > 0 && !noMatch && (
            <button
              type="button"
              className="button button-primary"
              disabled={busy || !chosen}
              aria-describedby={chosen ? undefined : `${titleId}-why`}
              onClick={() => void add()}
            >
              {busy ? "Adding…" : error ? "Try again" : "Add as evidence"}
            </button>
          )}
          {all.length > 0 && !noMatch && !chosen && (
            <span className={dialog.why} id={`${titleId}-why`}>
              Choose an issue first.
            </span>
          )}
        </div>
      </div>
    </dialog>
  );
}
