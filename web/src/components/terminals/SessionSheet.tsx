import { useEffect, useId, useRef } from "react";
import { Link } from "react-router-dom";
import type { SessionRow } from "../../lib/terminalRows";
import { STATUS_WORD, StatusDot } from "./StatusDot";
import styles from "./SessionSheet.module.css";

interface Props {
  open: boolean;
  rows: SessionRow[];
  /** The terminals row id of the session the page shows. */
  currentId: string;
  onClose: () => void;
}

/** The "Your terminals" bottom sheet: a modal listing every session with its status dot, name, last
 *  activity (or, with no live data, when it started or ended) and status word. Picking a row opens
 *  that session; the last button opens the Terminals list. A native `<dialog>` kept mounted, as
 *  `ConfirmDialog` is, so the browser supplies the focus trap; Esc, the scrim and either link close it
 *  through `onClose`. */
export function SessionSheet({ open, rows, currentId, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.sheet}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        // `open` is the parent's to change, so the browser must not close it itself.
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (open) onClose();
      }}
      onClick={(event) => {
        // A click on the dialog element itself, not its content, is a click on the scrim.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.body}>
        <span className={styles.grab} aria-hidden="true" />
        <h2 id={titleId} className={styles.title}>
          Your terminals
        </h2>
        <ul className={styles.rows}>
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                to={`/terminals/${row.id}`}
                className={styles.row}
                aria-current={row.id === currentId ? "page" : undefined}
                onClick={onClose}
              >
                <StatusDot status={row.status} />
                <span className={styles.text}>
                  <span className={styles.name}>{row.name}</span>
                  <span className={styles.activity}>
                    {row.activity}
                    {row.activity === "" ? null : " · "}
                    <time dateTime={row.activityAt ?? undefined}>{row.age}</time>
                  </span>
                </span>
                <span className={styles.status}>{STATUS_WORD[row.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link to="/terminals" className={`button ${styles.all}`} onClick={onClose}>
          All terminals and new session
        </Link>
      </div>
    </dialog>
  );
}
