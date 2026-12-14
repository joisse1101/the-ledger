import { useEffect, useId, useRef } from "react";
import { modelName } from "../../lib/modelName";
import sheet from "./SessionSheet.module.css";
import styles from "./SessionDetailsSheet.module.css";

export interface SessionDetails {
  folder: string | null;
  /** The worktree's name; null means the project's own folder. */
  worktree: string | null;
  branch: string;
  /** The model id as the SDK sent it; null while unknown. */
  model: string | null;
  /** The label of the permission mode; null while unknown. */
  askBefore: string | null;
  /** The start time as `HH:MM`; null when unknown. */
  startedAt: string | null;
}

interface Props {
  open: boolean;
  details: SessionDetails;
  onClose: () => void;
}

/** The phone's "Session details" bottom sheet: a modal list of the session's folder, worktree, branch,
 *  model, permission mode and start. A value that is unknown is left out. It is a native `<dialog>`
 *  kept mounted, like `SessionSheet`; Esc and the backdrop close it through `onClose`. */
export function SessionDetailsSheet({ open, details, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  const rows: [string, string][] = [];
  if (details.folder) rows.push(["Folder", details.folder]);
  rows.push(["Worktree", details.worktree ?? "Project folder"]);
  if (details.branch !== "") rows.push(["Branch", details.branch]);
  if (details.model !== null) rows.push(["Model", modelName(details.model)]);
  if (details.askBefore !== null) rows.push(["Ask before", details.askBefore]);
  rows.push(["Running", details.startedAt === null ? "On the PC" : `On the PC, started ${details.startedAt}`]);

  return (
    <dialog
      ref={dialogRef}
      className={sheet.sheet}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (open) onClose();
      }}
      onClick={(event) => {
        // A click on the dialog element itself, not its content, is a click on the backdrop.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={sheet.body}>
        <span className={sheet.grab} aria-hidden="true" />
        <h2 id={titleId} className={sheet.title}>
          Session details
        </h2>
        <dl className={styles.info}>
          {rows.map(([term, value]) => (
            <div key={term} className={styles.item}>
              <dt className={styles.term}>{term}</dt>
              <dd className={term === "Folder" ? `${styles.value} ${styles.mono}` : styles.value}>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </dialog>
  );
}
