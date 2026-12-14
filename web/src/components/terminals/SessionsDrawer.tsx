import { useEffect, useRef } from "react";
import { SessionsRail } from "./SessionsRail";
import styles from "./SessionsDrawer.module.css";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** The sessions rail as a drawer from the left edge, over the session on a tablet. A native `<dialog>`
 *  kept mounted, as `SessionSheet` is, so the browser supplies the focus trap; Esc, the scrim and a
 *  picked row (any link in the rail) close it through `onClose`. The rail is mounted only while it is
 *  open, so a closed drawer lists nothing twice. */
export function SessionsDrawer({ open, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.drawer}
      aria-label="Terminals list"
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
        // A click on the dialog element itself is a click on the scrim; one on a link is a picked row.
        const onLink = event.target instanceof Element && event.target.closest("a") !== null;
        if (event.target === event.currentTarget || onLink) onClose();
      }}
    >
      {open && <SessionsRail />}
    </dialog>
  );
}
