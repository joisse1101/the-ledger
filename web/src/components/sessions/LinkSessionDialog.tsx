import { useState } from "react";
import { ApiError } from "../../api/client";
import { useLinkSession, useLive } from "../../api/queries";
import type { FollowUp, FollowUpAction } from "../../api/types";
import { ConfirmDialog } from "../ConfirmDialog";
import styles from "./LinkSessionDialog.module.css";

export const NOT_FOUND_MESSAGE = "Session not found. It may have ended or been deleted. Pick another one.";

/** "I continued this in…": pick the live session that carries this follow-up now. When the server says
 *  the session is gone, the dialog says so and Try again goes back to the list. */
export function LinkSessionDialog({
  followUp,
  onClose,
  onLinked,
}: {
  followUp: Pick<FollowUp, "id">;
  onClose: () => void;
  /** The server's answer, once the session is linked. */
  onLinked?: (answer: FollowUpAction) => void;
}) {
  const live = useLive({ auto: false });
  const link = useLinkSession();
  const [picked, setPicked] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessions = live.data?.sessions ?? [];

  const submit = () => {
    setError(null);
    link.mutate(
      { id: followUp.id, sessionId: picked },
      {
        onSuccess: (answer) => {
          onLinked?.(answer);
          onClose();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.status === 404) setNotFound(true);
          else setError(err instanceof Error ? err.message : "The session could not be linked.");
        },
      },
    );
  };

  if (notFound) {
    return (
      <ConfirmDialog
        open
        title="Where did you continue this?"
        confirmLabel="Try again"
        confirmTone="primary"
        onConfirm={() => {
          setNotFound(false);
          setPicked("");
          void live.refetch();
        }}
        onCancel={onClose}
      >
        <p role="alert">{NOT_FOUND_MESSAGE}</p>
      </ConfirmDialog>
    );
  }
  return (
    <ConfirmDialog
      open
      title="Where did you continue this?"
      confirmLabel="Link this session"
      confirmTone="primary"
      confirmDisabled={picked === ""}
      pending={link.isPending}
      error={error}
      onConfirm={submit}
      onCancel={onClose}
    >
      <p>Use this when the Ledger did not link the session by itself.</p>
      {sessions.length === 0 ? (
        <p className={styles.none}>No session is live right now.</p>
      ) : (
        <div className={styles.pickList} role="radiogroup" aria-label="Live sessions">
          {sessions.map((session) => (
            <label key={session.session_id} className={styles.pickRow}>
              <input
                type="radio"
                name="link-session"
                checked={picked === session.session_id}
                onChange={() => setPicked(session.session_id)}
              />
              <span>
                <b>{session.title || session.name}</b>
                <small>
                  {session.project} · {session.status_label}
                </small>
              </span>
            </label>
          ))}
        </div>
      )}
    </ConfirmDialog>
  );
}
