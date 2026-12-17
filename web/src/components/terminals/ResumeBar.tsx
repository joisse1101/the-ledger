import { Link } from "react-router-dom";
import { useResumeFlow } from "../sessions/ResumeDialog";
import { useSessionLimit } from "./useSessionLimit";
import styles from "./ResumeBar.module.css";

interface Props {
  /** The Claude session id to resume; null until the session reports one. */
  claudeSessionId: string | null;
  /** The session's name, shown in the transfer dialog. */
  title: string;
  /** A phone has no Manage Sessions page, so it gets Resume alone. */
  narrow: boolean;
}

/** What replaces the message box once the session has exited: "This session has ended.", Resume
 *  (through the shared resume flow) and, on wide screens, a link to Manage Sessions. */
export function ResumeBar({ claudeSessionId, title, narrow }: Props) {
  const resumeFlow = useResumeFlow();
  const limit = useSessionLimit();

  return (
    <div className={styles.bar}>
      <span className={styles.text}>This session has ended.</span>
      <div className={styles.actions}>
        <button
          type="button"
          className="button button-primary"
          disabled={claudeSessionId === null || limit.atLimit || resumeFlow.pending}
          title={limit.reason ?? (claudeSessionId === null ? "This session's id isn't known yet." : undefined)}
          onClick={() => claudeSessionId !== null && resumeFlow.resume({ sessionId: claudeSessionId, title })}
        >
          Resume
        </button>
        {!narrow && <Link to="/sessions">Open in Manage Sessions</Link>}
      </div>
      {resumeFlow.dialog}
    </div>
  );
}
