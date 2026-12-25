// The field that takes existing issues: the added ones, the text to add and why some of it was refused. It is
// controlled and reads nothing itself.

import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import type { ReadIssue } from "../../api/types";
import { PROVIDER_NAMES, removeLabel } from "../../lib/linkedIssues";
import { HintTip } from "../HintTip";
import { WarningIcon } from "./dialogIcons";
import styles from "./LinkIssuesField.module.css";

export interface LinkIssuesFieldProps {
  label: string;
  hint: string;
  /** The added issues, each with a Remove. */
  issues?: ReadIssue[];
  draft: string;
  /** Why the text left in the field was refused; empty when it was not. */
  reason: string;
  /** What a screen reader is told after an Add or a Remove. */
  said: string;
  /** The text is being read or saved: nothing can be changed. */
  busy?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** The tooltip of Add, where every button of the view has one. */
  addTip?: string;
  /** More buttons, after Add. */
  actions?: ReactNode;
  onDraft: (draft: string) => void;
  onAdd: () => void;
  onRemove?: (index: number) => void;
}

export function LinkIssuesField({ label, hint, issues = [], draft, reason, said, busy = false, inputRef, addTip, actions, onDraft, onAdd, onRemove }: LinkIssuesFieldProps) {
  const id = useId();
  const ownRef = useRef<HTMLInputElement>(null);
  const field = inputRef ?? ownRef;
  const list = useRef<HTMLUListElement>(null);
  const removedAt = useRef<number | null>(null);

  // The pressed Remove is gone: the one that took its place gets the focus, else the field.
  useEffect(() => {
    const index = removedAt.current;
    if (index === null) return;
    removedAt.current = null;
    (list.current?.querySelectorAll("button")[index] ?? field.current)?.focus();
  }, [issues, field]);

  const addButton = (describedBy?: string) => (
    <button type="button" className="button" aria-describedby={describedBy} disabled={busy} onClick={onAdd}>
      Add
    </button>
  );

  return (
    <div className={styles.links} role="group" aria-labelledby={`${id}-label`}>
      <div className={styles.field}>
        <label id={`${id}-label`} className={styles.label} htmlFor={`${id}-input`}>
          {label}
        </label>
        {issues.length > 0 && (
          <ul ref={list} className={styles.list}>
            {issues.map((issue, index) => (
              <li key={issue.url}>
                <span className={styles.name}>
                  <b>{PROVIDER_NAMES[issue.provider]}</b> · {issue.label}
                </span>
                <button
                  type="button"
                  className={`button ${styles.quiet}`}
                  disabled={busy}
                  aria-label={removeLabel(issue)}
                  onClick={() => {
                    removedAt.current = index;
                    onRemove?.(index);
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className={styles.add}>
          <input
            ref={field}
            id={`${id}-input`}
            className="field"
            type="text"
            value={draft}
            // Not disabled, so that the focus can go back to the field while the save is still ending.
            readOnly={busy}
            aria-invalid={reason !== ""}
            aria-describedby={reason ? `${id}-hint ${id}-reason` : `${id}-hint`}
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (!busy) onAdd();
            }}
          />
          {addTip ? (
            <HintTip text={addTip}>{(tipId) => addButton(tipId)}</HintTip>
          ) : (
            addButton()
          )}
          {actions}
        </div>
      </div>
      {reason && (
        <p id={`${id}-reason`} className={styles.reason} role="alert">
          <WarningIcon />
          <span>{reason}</span>
        </p>
      )}
      <p id={`${id}-hint`} className={styles.hint}>
        {hint}
      </p>
      <p className={styles.said} role="status">
        {said}
      </p>
    </div>
  );
}
