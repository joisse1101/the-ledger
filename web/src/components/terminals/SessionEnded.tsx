import type { CrashTool, EndedBy } from "../../api/types";
import { WarningIcon } from "../icons";
import styles from "./SessionEnded.module.css";

interface Props {
  endedBy: EndedBy | null;
  /** When the session ended, as `HH:MM`; null when unknown. */
  endedTime: string | null;
  code: number | null;
  crashTool: CrashTool | null;
  /** Scrolls to and opens the crashed tool's card. */
  onShowLastError: () => void;
}

/** What the page says under the conversation once the session has exited. A crash gets the warning
 *  triangle, the exit code and the tool that was running, with a link to that tool's card; any
 *  other end says who ended it and that the conversation is read-only. */
export function SessionEnded({ endedBy, endedTime, code, crashTool, onShowLastError }: Props) {
  if (endedBy === "crash") {
    const running = crashTool === null ? "" : ` while running ${crashTool.summary}`;
    return (
      <div className={`${styles.notice} ${styles.crashed}`} role="status">
        <WarningIcon className={styles.icon} width={20} height={20} />
        <div className={styles.text}>
          <b>This session crashed</b>
          <p>
            It exited with code {code ?? "unknown"}
            {running}. Your files are as Claude left them.
          </p>
          {crashTool !== null && (
            <button type="button" className={styles.link} onClick={onShowLastError}>
              Show the last error
            </button>
          )}
        </div>
      </div>
    );
  }
  const when = endedTime === null ? "" : ` at ${endedTime}`;
  return (
    <div className={styles.notice} role="status">
      <div className={styles.text}>
        <p>{endedBy === "user" ? `You ended it${when}.` : `Ended${when}.`}</p>
        <p>The conversation is read-only.</p>
      </div>
    </div>
  );
}
