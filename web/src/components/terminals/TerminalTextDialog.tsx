import { useEffect, useId, useRef, useState } from "react";
import styles from "./TerminalTextDialog.module.css";

const ENTER = "\r";

interface TerminalTextDialogProps {
  open: boolean;
  /** Delivers one input frame to the session. */
  onSend: (data: string) => void;
  onClose: () => void;
}

/** A modal with a multi-line box, so the phone's own keyboard, with its suggestions and corrections,
 *  can be used. Only the final text reaches the session. A native `<dialog>` kept mounted, as
 *  `ConfirmDialog` is: the browser supplies the focus trap and inert background, and Esc, a backdrop
 *  click and Cancel all call `onClose`. The draft survives Cancel and is cleared by Send and Insert. */
export function TerminalTextDialog({ open, onSend, onClose }: TerminalTextDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const fieldId = useId();
  const [text, setText] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      fieldRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
      openerRef.current?.focus();
    }
  }, [open]);

  function finish() {
    setText("");
    onClose();
  }

  function send() {
    if (text) onSend(text);
    // Claude Code reads one chunk ending in a carriage return as a pasted line break, so Enter
    // goes as its own frame.
    onSend(ENTER);
    finish();
  }

  function insert() {
    if (text) onSend(text);
    finish();
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.root}
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Never let the browser close it itself: `open` is the parent's to change.
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        // A browser can still close a dialog whose cancel was prevented; keep the parent in step.
        if (open) onClose();
      }}
      onClick={(event) => {
        // A click on the dialog element itself, not on its content, is a click on the backdrop.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.body}>
        <h2 id={titleId} className={styles.title}>
          Send text to the terminal
        </h2>
        <label htmlFor={fieldId} className={styles.hint}>
          Type or paste as much as you need.
        </label>
        <textarea
          ref={fieldRef}
          id={fieldId}
          className={`field ${styles.field}`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          enterKeyHint="enter"
          autoCapitalize="sentences"
        />
        <p className={styles.hint}>Send types the text and presses Enter. Insert types it without pressing Enter.</p>
        <div className={styles.actions}>
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="button" title="Type the text without pressing Enter" onClick={insert}>
            Insert
          </button>
          <button type="button" className="button button-primary" onClick={send}>
            Send
          </button>
        </div>
      </div>
    </dialog>
  );
}
