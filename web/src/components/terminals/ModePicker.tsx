import { useState } from "react";
import type { PermissionMode } from "../../api/types";
import { ShieldIcon } from "../icons";
import styles from "./ModePicker.module.css";

interface ModeOption {
  mode: PermissionMode;
  label: string;
  description: string;
}

/** The modes a viewer may pick. Other modes (such as one that skips every question) are not offered. */
export const MODE_OPTIONS: readonly ModeOption[] = [
  { mode: "default", label: "Default", description: "Claude asks before it edits a file or runs a command." },
  { mode: "acceptEdits", label: "Accept edits", description: "File edits go through. Commands still ask." },
  { mode: "plan", label: "Plan", description: "Claude says what it would do and changes nothing." },
];

/** The name of a mode for display; a mode the view does not offer is shown as the session reports it. */
export function modeLabel(mode: string | null): string {
  return MODE_OPTIONS.find((option) => option.mode === mode)?.label ?? mode ?? "Unknown";
}

interface Props {
  /** The mode the session reports. */
  mode: string | null;
  disabled: boolean;
  onPick: (mode: PermissionMode) => void;
}

/** A button naming the session's permission mode that opens the three choices. The change applies to
 *  the session's next tool call. */
export function ModePicker({ mode, disabled, onPick }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <div className={styles.picker}>
      <button
        type="button"
        className={`button ${styles.trigger}`}
        aria-label={`Permissions: ${modeLabel(mode)}. Change`}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <ShieldIcon />
      </button>
      {open && !disabled && (
        <div className={styles.panel} role="dialog" aria-label="When should Claude ask first?">
          <h2 className={styles.title}>When should Claude ask first?</h2>
          {MODE_OPTIONS.map((option) => (
            <label key={option.mode} className={option.mode === mode ? `${styles.row} ${styles.selected}` : styles.row}>
              <input
                type="radio"
                name="permission-mode"
                checked={option.mode === mode}
                onChange={() => {
                  onPick(option.mode);
                  setOpen(false);
                }}
              />
              <span className={styles.text}>
                <b>{option.label}</b>
                <span>{option.description}</span>
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
