import { useEffect, useId, useRef, type ReactNode } from "react";
import sheetStyles from "./SessionSheet.module.css";
import styles from "./NewSessionSheet.module.css";

interface Props {
  /** Cancel, Esc and a click on the scrim all call it; the sheet is shown only while mounted. */
  onClose: () => void;
  /** The start form's fields and messages. */
  children: ReactNode;
  /** The Start button, which sits beside the sheet's Cancel. */
  startButton: ReactNode;
}

/** The "New session" bottom sheet of the phone Terminals list. It is the same sheet shell as
 *  `SessionSheet` (a native modal `<dialog>` pinned to the bottom edge) around the page's start form,
 *  mounted when it opens and closed through `onClose`. */
export function NewSessionSheet({ onClose, children, startButton }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={sheetStyles.sheet}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        // The page owns whether the sheet is mounted, so the browser must not close it itself.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // A click on the dialog element itself, not its content, is a click on the scrim.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`${sheetStyles.body} ${styles.form}`}>
        <span className={sheetStyles.grab} aria-hidden="true" />
        <h2 id={titleId} className={sheetStyles.title}>
          New session
        </h2>
        {children}
        <div className={styles.actions}>
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          {startButton}
        </div>
      </div>
    </dialog>
  );
}
