import { useNavigate } from "react-router-dom";
import { ApiError } from "../../api/client";
import { useStartFreshTerminal } from "../../api/queries";
import { FolderIcon, WarningIcon } from "../icons";
import { LIMIT_SENTENCE, useSessionLimit } from "./useSessionLimit";
import styles from "./MissingFolderPanel.module.css";

const HEADING = "The folder this session worked in was removed";
const EXPLANATION =
  "It can't continue there. Starting fresh opens a new empty session in the project folder; this conversation stays here, read-only. " +
  "Tasks that ran there show “Unfinished”. The Changes tab shows “Files unavailable”.";
const BUTTON_LABEL = "Start fresh in the project folder";
export const PROJECT_GONE_TEXT = "That folder no longer exists";
export const PROJECT_GONE_HINT = "It may have been moved or deleted. Pick another project, or try again.";
const FOLDER_MISSING_REASON = "folder_missing";
const LIMIT_STATUS = 409;
const LIMIT_REASON = "limit";

interface Props {
  /** The portal id of the session whose folder is gone. */
  portalId: string;
}

/** What replaces the message box and the Resume bar when the session's folder was removed: the
 *  explanation and one button that starts a new session in the project folder. At the session limit the
 *  button is disabled with the limit sentence; when the server says the project folder is gone too, the
 *  button is replaced by "That folder no longer exists". */
export function MissingFolderPanel({ portalId }: Props) {
  const navigate = useNavigate();
  const startFresh = useStartFreshTerminal();
  const limit = useSessionLimit();
  const error = startFresh.error;
  const projectGone = error instanceof ApiError && error.status === 422 && error.reason === FOLDER_MISSING_REASON;
  const atServerLimit = error instanceof ApiError && error.status === LIMIT_STATUS && error.reason === LIMIT_REASON;
  const otherError = error === null || projectGone ? null : atServerLimit ? LIMIT_SENTENCE : error.message;

  function start() {
    startFresh.mutate(portalId, {
      onSuccess: (session) => navigate(`/terminals/${encodeURIComponent(session.id)}`),
    });
  }

  return (
    <section className={styles.panel} aria-label="Folder missing">
      <div className={styles.titleRow}>
        <FolderIcon className={styles.icon} width={20} height={20} />
        <h2 className={styles.heading}>{HEADING}</h2>
      </div>
      <p className={styles.text}>{EXPLANATION}</p>
      {projectGone ? (
        <div className={styles.goneBlock} role="alert">
          <WarningIcon className={styles.icon} width={18} height={18} />
          <div>
            <p className={styles.goneHeading}>{PROJECT_GONE_TEXT}</p>
            <p className={styles.text}>{PROJECT_GONE_HINT}</p>
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="button button-primary"
            disabled={limit.atLimit || startFresh.isPending}
            title={limit.reason ?? undefined}
            onClick={start}
          >
            {BUTTON_LABEL}
          </button>
          {limit.reason !== null && <p className={styles.gone}>{limit.reason}</p>}
        </>
      )}
      {otherError !== null && (
        <p className={styles.gone} role="alert">
          {otherError}
        </p>
      )}
    </section>
  );
}
