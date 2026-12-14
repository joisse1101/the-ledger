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
  /** "sheet" pins it to the bottom edge with a grab handle (a phone); "dialog" centres it over the
   *  scrim (medium and wide screens). */
  variant?: "sheet" | "dialog";
}

/** The "New session" surface: on a phone the same sheet shell as `SessionSheet` (a native modal
 *  `<dialog>` pinned to the bottom edge), on wider screens a centred dialog. Both wrap the page's start
 *  form, are mounted when they open and close through `onClose`. */
export function NewSessionSheet({ onClose, children, startButton, variant = "sheet" }: Props) {
  const isSheet = variant === "sheet";
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={isSheet ? sheetStyles.sheet : styles.dialog}
      aria-labelledby={titleId}
      aria-modal="true"
      data-variant={variant}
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
      <div className={`${isSheet ? sheetStyles.body : styles.dialogBody} ${styles.form}`}>
        {isSheet && <span className={sheetStyles.grab} aria-hidden="true" />}
        <h2 id={titleId} className={isSheet ? sheetStyles.title : styles.dialogTitle}>
          New session
        </h2>
        {children}
        <div className={isSheet ? styles.actions : styles.dialogActions}>
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          {startButton}
        </div>
      </div>
    </dialog>
  );
}
