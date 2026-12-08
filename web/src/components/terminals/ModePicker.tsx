import { useState } from "react";
import type { PermissionMode } from "../../api/types";
import { ShieldIcon } from "../icons";
import styles from "./ModePicker.module.css";

interface ModeOption {
  mode: PermissionMode;
  label: string;
  description: string;
  /** Offered only on the PC running the Ledger; the server refuses it from any other device. */
  pcOnly: boolean;
}

/** The modes a viewer may pick. Other SDK modes are shown by name but not offered. */
export const MODE_OPTIONS: readonly ModeOption[] = [
  { mode: "default", label: "Ask each time", description: "Claude asks before it edits a file or runs a command.", pcOnly: false },
  { mode: "acceptEdits", label: "Accept edits", description: "File edits go through. Commands still ask.", pcOnly: false },
  { mode: "plan", label: "Plan only", description: "Claude says what it would do and changes nothing.", pcOnly: false },
  {
    mode: "bypassPermissions",
    label: "Ask nothing",
    description: "Nothing asks first. Use it only on a project you trust. Available on this PC only.",
    pcOnly: true,
  },
];

/** The name of a mode for display; a mode the view does not offer is shown as the session reports it. */
export function modeLabel(mode: string | null): string {
  return MODE_OPTIONS.find((option) => option.mode === mode)?.label ?? mode ?? "Unknown";
}

interface Props {
  /** The mode the session reports. */
  mode: string | null;
  disabled: boolean;
  /** The page runs on the PC, so the PC-only mode is offered too. */
  onPc: boolean;
  onPick: (mode: PermissionMode) => void;
}

/** A button naming the session's permission mode that opens the choices: three anywhere, four on the PC.
 *  The change applies to the session's next tool call. */
export function ModePicker({ mode, disabled, onPc, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const options = MODE_OPTIONS.filter((option) => onPc || !option.pcOnly);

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
          {options.map((option) => (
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
