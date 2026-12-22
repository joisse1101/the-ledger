import { useEffect, useRef } from "react";
import styles from "./Toast.module.css";

export const TOAST_MS = 5000;

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastProps {
  message: string;
  actions?: ToastAction[];
  /** How long it stays before `onClose` is called. */
  durationMs?: number;
  onClose: () => void;
}

/** A short confirmation fixed to the bottom of the window, so it never moves the page. It goes away by
 *  itself after `durationMs`, and as soon as one of its actions is pressed. */
export function Toast({ message, actions = [], durationMs = TOAST_MS, onClose }: ToastProps) {
  // The timer must not restart when the parent re-renders with a new onClose function.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const timer = window.setTimeout(() => closeRef.current(), durationMs);
    return () => window.clearTimeout(timer);
  }, [durationMs, message]);

  return (
    <div className={styles.toast} role="status">
      <span>{message}</span>
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          className="button"
          onClick={() => {
            onClose();
            action.onClick();
          }}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}
