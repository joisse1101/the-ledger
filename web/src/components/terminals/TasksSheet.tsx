import { useEffect, useId, useRef } from "react";
import type { BackgroundTask } from "../../api/types";
import { TaskList } from "./TaskList";
import styles from "./SessionSheet.module.css";

interface Props {
  open: boolean;
  tasks: BackgroundTask[];
  omitted: number;
  ended: boolean;
  openId: string | null;
  onOpen?: (taskId: string | null) => void;
  onClose: () => void;
}

/** The phone's "Tasks in this session" bottom sheet: the task list in a modal, built like
 *  `SessionSheet` (a native `<dialog>` kept mounted, so the browser supplies the focus trap). Picking a
 *  row hands it to `onOpen`, which closes the sheet. The rows mount only while it is open. */
export function TasksSheet({ open, tasks, omitted, ended, openId, onOpen, onClose }: Props) {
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
      {open && (
        <div className={styles.body}>
          <span className={styles.grab} aria-hidden="true" />
          <h2 id={titleId} className={styles.title}>
            Tasks in this session
          </h2>
          <TaskList tasks={tasks} omitted={omitted} ended={ended} openId={openId} onOpen={onOpen} />
        </div>
      )}
    </dialog>
  );
}
