import { type ReactNode, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { modelName } from "../../lib/modelName";
import { ChevronLeftIcon, InfoIcon, SwitchTerminalIcon, WarningIcon } from "../icons";
import { SessionDetailsSheet } from "./SessionDetailsSheet";
import styles from "./SessionHeader.module.css";

const PROJECT_FOLDER = "Project folder";

interface Props {
  narrow: boolean;
  name: string;
  /** The git branch; empty when unknown. */
  branch: string;
  /** The model id the session reports; null until known. */
  model: string | null;
  /** The worktree's name; null in the project's own folder. */
  worktree: string | null;
  /** The working directory the session was started in. */
  folder: string | null;
  /** When the session started, an ISO time; null when unknown. */
  startedAt: string | null;
  /** The label of the permission mode; null until known. */
  askBefore: string | null;
  /** `Ended HH:MM, exit code N` (or `Crashed ...`) once the session has exited; null before. */
  endedText?: string | null;
  /** Wide screens: the connection and mode text. */
  stateText: string;
  /** Phone: how many other sessions wait for the user. */
  waiting: number;
  /** Phone: opens the "Your terminals" sheet. */
  onSwitch: () => void;
  /** Wide screens: controls at the end of the header. */
  aside?: ReactNode;
  /** The folder the session worked in was removed: a "Worktree missing" or "Folder missing" chip shows. */
  folderMissing?: boolean;
}

/** The time of day as `HH:MM`, or null when the text is not a time. */
export function clockTime(iso: string | null): string | null {
  if (iso === null) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** The session page's header. Wide screens: the name, `branch · Running on the PC · started HH:MM`,
 *  a Model chip, a Worktree chip and the folder path. Phones: a back arrow, the name over
 *  `worktree · model`, an info button that opens the session details and the switch button. */
export function SessionHeader(props: Props) {
  const { narrow, name, branch, model, worktree, folder, startedAt, askBefore } = props;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const infoButton = useRef<HTMLButtonElement>(null);
  const started = clockTime(startedAt);
  const modelText = model === null ? null : modelName(model);
  const worktreeText = worktree ?? PROJECT_FOLDER;
  const missingText = props.folderMissing ? (worktree === null ? "Folder missing" : "Worktree missing") : null;

  if (!narrow) {
    const { endedText = null } = props;
    const line = [
      branch,
      endedText ?? "Running on the PC",
      started === null || endedText !== null ? "" : `started ${started}`,
    ]
      .filter((part) => part !== "")
      .join(" · ");
    return (
      <header className={styles.header}>
        <Link to="/terminals" className={styles.back}>
          ← Terminals
        </Link>
        <div className={styles.context}>
          <h1 className={styles.title}>{name}</h1>
          <p className={styles.line}>{line}</p>
          <div className={styles.chips}>
            {modelText !== null && (
              <span className={styles.chip}>
                <span className={styles.chipLabel}>Model</span> <b>{modelText}</b>
              </span>
            )}
            <span className={styles.chip}>
              <span className={styles.chipLabel}>Worktree</span> <b>{worktreeText}</b>
            </span>
            {missingText !== null && (
              <span className={`${styles.chip} ${styles.chipMissing}`}>
                <WarningIcon width={14} height={14} /> {missingText}
              </span>
            )}
            {folder && <span className={styles.path}>{folder}</span>}
          </div>
        </div>
        <span className={styles.state} role="status">
          {props.stateText}
        </span>
        {props.aside}
      </header>
    );
  }

  const subtitle = [worktreeText, modelText ?? ""].filter((part) => part !== "").join(" · ");
  const { waiting } = props;
  return (
    <header className={styles.header}>
      <Link to="/terminals" className={`icon-button ${styles.iconButton}`} aria-label="Back to Terminals">
        <ChevronLeftIcon />
      </Link>
      <div className={styles.heading}>
        <h1 className={styles.title}>{name}</h1>
        <span className={styles.subtitle}>
          {missingText !== null && (
            <span className={`${styles.chip} ${styles.chipMissing}`}>
              <WarningIcon width={14} height={14} /> {missingText}
            </span>
          )}
          {missingText !== null && " "}
          {subtitle}
        </span>
      </div>
      <button
        ref={infoButton}
        type="button"
        className={`icon-button ${styles.iconButton}`}
        aria-label="Session details: folder, worktree, model"
        aria-haspopup="dialog"
        onClick={() => setDetailsOpen(true)}
      >
        <InfoIcon />
      </button>
      <button
        type="button"
        className={styles.switch}
        aria-label={waiting === 0 ? "Switch terminal" : `Switch terminal, ${waiting} waiting for you`}
        aria-haspopup="dialog"
        onClick={props.onSwitch}
      >
        <SwitchTerminalIcon />
        {waiting > 0 && (
          <span className={styles.badge} aria-hidden="true">
            {waiting}
          </span>
        )}
      </button>
      <SessionDetailsSheet
        open={detailsOpen}
        details={{ folder, worktree, branch, model, askBefore, startedAt: started }}
        onClose={() => {
          setDetailsOpen(false);
          infoButton.current?.focus();
        }}
      />
    </header>
  );
}
