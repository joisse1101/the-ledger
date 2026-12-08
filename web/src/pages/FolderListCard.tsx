import { useState, type FormEvent } from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import type { Settings } from "../api/types";
import { Tooltip } from "../components/Tooltip";
import styles from "./SettingsPage.module.css";

interface FolderListCardProps {
  /** Prefix of the element ids, unique per card. */
  id: string;
  title: string;
  /** Lower-case name the tooltip button is labelled with ("About <label>"). */
  tooltipLabel: string;
  tooltip: string;
  hint: string;
  /** Folders listed with a "Built in" badge and no remove button. */
  builtIn?: string[];
  /** The user's folders: each can be removed. */
  folders: string[];
  addLabel: string;
  /** Accessible name of the add button, when the visible "Add" would clash with another card's. */
  addButtonLabel?: string;
  placeholder: string;
  save: UseMutationResult<Settings, Error, string[]>;
  /** True until the settings are known: the list and the form wait for it. */
  settingsPending: boolean;
  /** Why the settings could not be loaded; shown by one card only. */
  loadError?: string | null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

/** A card holding one list of repo-relative folders: its rows, a remove button per user folder and a
 *  form to add one. Every change saves the whole list at once; the server's refusal is shown inline. */
export function FolderListCard({
  id,
  title,
  tooltipLabel,
  tooltip,
  hint,
  builtIn = [],
  folders,
  addLabel,
  addButtonLabel,
  placeholder,
  save,
  settingsPending,
  loadError = null,
}: FolderListCardProps) {
  const [draft, setDraft] = useState("");

  function onAdd(event: FormEvent) {
    event.preventDefault();
    save.mutate([...folders, draft], { onSuccess: () => setDraft("") });
  }

  return (
    <section className={styles.card} aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className={styles.heading}>
        {title}
        <Tooltip label={tooltipLabel} tooltip={tooltip} />
      </h2>
      <p className={styles.hint}>{hint}</p>

      {loadError && <p role="alert">Couldn't load the settings: {loadError}</p>}

      <ul className={styles.list} aria-label={title}>
        {builtIn.map((path) => (
          <li key={path} className={styles.row}>
            <code className={styles.path}>{path}</code>
            <span className={styles.badge}>Built in</span>
          </li>
        ))}
        {folders.map((path) => (
          <li key={path} className={styles.row}>
            <code className={styles.path}>{path}</code>
            <button
              type="button"
              className="button button-danger"
              disabled={save.isPending}
              aria-label={`Remove ${path}`}
              onClick={() => save.mutate(folders.filter((folder) => folder !== path))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>

      {/* The form waits for the saved list: an add would otherwise replace it unseen. */}
      {!settingsPending && (
        <form className={styles.add} onSubmit={onAdd}>
          <label htmlFor={`${id}-folder`}>{addLabel}</label>
          <div className={styles.addRow}>
            <input
              id={`${id}-folder`}
              className="field"
              type="text"
              value={draft}
              placeholder={placeholder}
              autoComplete="off"
              spellCheck={false}
              disabled={save.isPending}
              onChange={(event) => setDraft(event.target.value)}
            />
            <button
              type="submit"
              className="button"
              aria-label={addButtonLabel}
              disabled={save.isPending}
            >
              Add
            </button>
          </div>
        </form>
      )}

      {save.isPending && (
        <p role="status" className={styles.hint}>
          Saving and re-filing sessions…
        </p>
      )}
      {save.isError && <p role="alert">{messageOf(save.error)}</p>}
    </section>
  );
}
