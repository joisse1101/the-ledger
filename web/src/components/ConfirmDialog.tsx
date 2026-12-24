import { useEffect, useId, useRef, type ReactNode } from "react";
import { HintTip } from "./HintTip";
import styles from "./ConfirmDialog.module.css";

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  /** The body: what is being confirmed (e.g. the path about to be deleted). */
  children: ReactNode;
  /** Null draws no confirm button: the dialog only has its dismiss button left. */
  confirmLabel: string | null;
  /** The confirmed action is running: both buttons are disabled and nothing can dismiss the dialog. */
  pending?: boolean;
  /** Shown inside the dialog, which stays open, when the confirmed action failed. */
  error?: string | null;
  /** `danger` (the default) is for deletes; `primary` for a confirmation that is not destructive. */
  confirmTone?: "danger" | "primary";
  /** Keeps the confirm button disabled until the action is available. */
  confirmDisabled?: boolean;
  /** The dismiss button's text; "Cancel" by default. Null draws none: Esc and the backdrop still dismiss. */
  cancelLabel?: string | null;
  /** Tooltips of the two buttons, drawn above the button row so the dialog's edge never cuts them. */
  cancelTip?: string;
  confirmTip?: string;
  /** A short reason shown beside the buttons, e.g. why the confirm button is disabled. */
  actionsNote?: ReactNode;
  /** Draws the dialog as a bottom sheet (pinned to the bottom edge, full width) instead of a centred card; for a phone. */
  sheet?: boolean;
  /** More buttons, between the dismiss and the confirm button. */
  extraActions?: ReactNode;
  /** Draws Cancel as a quiet button, and the title, border, fields, off button and off reason as the flag and
   *  Continue dialogs' design has them. */
  drawn?: boolean;
  /** Names the step a dialog of several steps is on. When it changes, the focus moves to the element marked
   *  `data-step-focus`, else to the title, so a screen reader reads the new step. A field being typed in keeps
   *  the focus. Undefined moves nothing. */
  step?: string;
  /** Keeps the confirm button's tooltip off the screen, where it would cover the message above it. */
  confirmTipHidden?: boolean;
  /** An extra class on the dialog, for one that needs to be wider. */
  className?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The button alone, or with its tooltip. */
function withTip(text: string | undefined, button: (describedBy?: string) => ReactNode, hidden = false): ReactNode {
  return text ? (
    <HintTip text={text} hidden={hidden}>
      {button}
    </HintTip>
  ) : (
    button()
  );
}

/** A field the user can be typing in. */
const TYPED_IN = 'textarea:enabled, select:enabled, input:enabled:not([type="radio"], [type="checkbox"])';

/** A small modal asking the user to confirm a destructive action. A native `<dialog>` kept mounted
 *  (an effect syncs `open` to `showModal()`/`close()`, as `SessionDialog` does), so the browser
 *  supplies the focus trap and inert background. Esc, a backdrop click and Cancel all call
 *  `onCancel` - the parent closes it by flipping `open` - except while `pending`, when none of them
 *  can dismiss it. Cancel comes first, then the confirm button, styled as dangerous: this is for
 *  deletes. A failed action (`error` set, not `pending`) turns the confirm button into "Retry". */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  pending = false,
  error = null,
  confirmTone = "danger",
  confirmDisabled = false,
  cancelLabel = "Cancel",
  actionsNote = null,
  sheet = false,
  extraActions = null,
  cancelTip,
  confirmTip,
  confirmTipHidden = false,
  drawn = false,
  step,
  className,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const noteId = useId();

  // What had the focus when the dialog opened, to give it back once it closes.
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      openerRef.current = document.activeElement as HTMLElement | null;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
      openerRef.current?.focus();
    }
  }, [open]);

  // The control that was pressed is often gone or disabled on the next step, which leaves the focus on the body.
  const stepRef = useRef(step);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open || pending || step === stepRef.current) return;
    stepRef.current = step;
    if (step === undefined) return;
    const active = document.activeElement;
    if (active && dialog.contains(active) && active.matches(TYPED_IN)) return;
    const target = dialog.querySelector<HTMLElement>("[data-step-focus]") ?? dialog.querySelector("h2");
    if (!target) return;
    // Set only now: a dialog would give a focusable title the first focus as it opens.
    target.tabIndex = -1;
    target.focus();
  }, [step, open, pending]);

  // A parent may close it by removing it, and the browser then leaves the focus on the body.
  useEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      // Still in the page means React is only re-running the effect, not removing the dialog.
      if (dialog && !dialog.isConnected && openerRef.current?.isConnected) openerRef.current.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={[styles.root, sheet && styles.sheet, drawn && styles.drawn, className].filter(Boolean).join(" ")}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        // Never let the browser close it itself: `open` is the parent's to change.
        event.preventDefault();
        if (!pending) onCancel();
      }}
      onClose={() => {
        // A browser can still close a dialog whose cancel was prevented (Chrome, on a second Esc
        // in a row). Keep it in step with `open`: back up while pending, else tell the parent.
        if (!open) return;
        if (pending) dialogRef.current?.showModal();
        else onCancel();
      }}
      onClick={(event) => {
        // A click on the dialog element itself, not on its content, is a click on the backdrop.
        if (event.target === event.currentTarget && !pending) onCancel();
      }}
    >
      <div className={styles.body}>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        <div className={styles.content}>{children}</div>
        {error && (
          <p role="alert" className={styles.error} data-step-focus>
            {error}
          </p>
        )}
        <div className={styles.actions}>
          {cancelLabel !== null &&
            withTip(cancelTip, (tipId) => (
              <button
                type="button"
                className={drawn ? `button ${styles.quiet}` : "button"}
                disabled={pending}
                aria-describedby={tipId}
                onClick={onCancel}
              >
                {cancelLabel}
              </button>
            ))}
          {extraActions}
          {confirmLabel !== null &&
            withTip(confirmTip, (tipId) => (
              <button
                type="button"
                className={confirmTone === "primary" ? "button button-primary" : "button button-danger"}
                disabled={pending || confirmDisabled}
                aria-describedby={[actionsNote ? noteId : "", tipId ?? ""].filter(Boolean).join(" ") || undefined}
                onClick={onConfirm}
              >
                {error && !pending ? "Retry" : confirmLabel}
              </button>
            ), confirmTipHidden)}
          {actionsNote && (
            <span id={noteId} className={styles.actionsNote}>
              {actionsNote}
            </span>
          )}
        </div>
      </div>
      {/* The close control of the full-screen sheet; CSS shows it on a narrow screen only. It comes last, so the
          dialog's first focus stays where it is on a wide one. */}
      {drawn && (
        <button type="button" className={`icon-button ${styles.close}`} aria-label="Close dialog" disabled={pending} onClick={onCancel}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      )}
    </dialog>
  );
}
