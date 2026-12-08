import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../../api/client";
import { useResumeTerminal, useSessionRunState } from "../../api/queries";
import { ConfirmDialog } from "../ConfirmDialog";
import styles from "./ResumeDialog.module.css";

const RUNNING_ELSEWHERE = "running_elsewhere";
const FOLDER_GONE_MESSAGE = "The session's folder no longer exists.";

/** The session to resume. `title` and `folder` only name it in the dialog. */
export interface ResumeTarget {
  sessionId: string;
  title: string;
  folder?: string;
}

type RefusalKind = "folder" | "limit" | "other";

interface Refusal {
  kind: RefusalKind;
  message: string;
}

function openPath(id: string): string {
  return `/terminals/${encodeURIComponent(id)}`;
}

/** The session id a 409 `running_elsewhere` answer names, or null for any other error. */
export function runningElsewhereId(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.body.state !== RUNNING_ELSEWHERE) return null;
  return typeof error.body.session_id === "string" ? error.body.session_id : null;
}

function refusalOf(error: unknown): Refusal {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  if (error instanceof ApiError && error.status === 409 && /limit/i.test(message)) return { kind: "limit", message };
  if (error instanceof ApiError && error.status === 422 && /folder/i.test(message)) return { kind: "folder", message };
  return { kind: "other", message };
}

interface ResumeDialogProps {
  target: ResumeTarget | null;
  refusal: Refusal | null;
  resuming: boolean;
  onResume: () => void;
  onOpenExisting: (portalId: string) => void;
  onClose: () => void;
}

/** One numbered step: a done step shows a check in its circle, the current one is outlined. */
function Step({ n, done = false, current = false, children }: { n: number; done?: boolean; current?: boolean; children: ReactNode }) {
  let circle = styles.n;
  if (done) circle = `${styles.n} ${styles.nDone}`;
  else if (current) circle = `${styles.n} ${styles.nCurrent}`;
  return (
    <li className={done ? styles.stepDone : undefined}>
      <span className={circle} aria-hidden="true">
        {done ? (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        ) : (
          n
        )}
      </span>
      <span>{children}</span>
    </li>
  );
}

/** Moves a session that runs outside the portal into it: names the session, guides the user to exit
 *  Claude Code where it runs, watches (every two seconds) for it to end, then enables Resume. The
 *  Ledger never stops that process. A refused resume (folder gone, limit reached) shows here too. */
function ResumeDialog({ target, refusal, resuming, onResume, onOpenExisting, onClose }: ResumeDialogProps) {
  // Poll only while the dialog is open and nothing has been refused: closing it stops the polling.
  const watching = target !== null && refusal === null;
  const state = useSessionRunState(watching ? target.sessionId : null);
  const data = state.data;

  useEffect(() => {
    if (watching && data?.state === "in_portal" && data.portal_id) onOpenExisting(data.portal_id);
  }, [watching, data, onOpenExisting]);

  const ended = data?.state === "ended";
  let kind: RefusalKind | null = refusal?.kind ?? null;
  let message = refusal?.message ?? "";
  if (kind === null && ended && !data.folder_exists) {
    kind = "folder";
    message = FOLDER_GONE_MESSAGE;
  } else if (kind === null && ended && data.running >= data.max_running) {
    kind = "limit";
    message = `${data.running} of ${data.max_running} Ledger sessions are running.`;
  }

  // The server's recorded folder path once the state arrives; until then, the name the caller knows.
  const folderText = data?.folder ?? target?.folder ?? null;
  const folder = folderText ? <code>{folderText}</code> : null;
  let title = "Move this session to the Ledger";
  let body: ReactNode;
  if (kind === "folder") {
    title = "Cannot resume this session";
    body = (
      <p role="alert" className={`${styles.refusal} ${styles.folderGone}`}>
        {message} {folder && <>Restore {folder} and try again.</>}
      </p>
    );
  } else if (kind === "limit") {
    title = "Session limit reached";
    body = (
      <p role="alert" className={`${styles.refusal} ${styles.limit}`}>
        {message} End one in Terminals, or raise the limit in Settings, then resume this one.{" "}
        <Link to="/terminals" onClick={onClose}>
          Open Terminals
        </Link>{" "}
        &middot;{" "}
        <Link to="/settings" onClick={onClose}>
          Open Settings
        </Link>
      </p>
    );
  } else {
    body = (
      <>
        <div className={styles.session}>
          <b>{target?.title}</b>
          {folderText && <span className={styles.folder}>{folderText}</span>}
          {ended ? (
            <span role="status" className={`${styles.status} ${styles.ended}`}>
              Session ended in your terminal
            </span>
          ) : (
            <span role="status" className={`${styles.status} ${styles.running}`}>
              Running in your terminal
            </span>
          )}
        </div>
        <ol className={styles.steps}>
          <Step n={1} done={ended}>
            In that terminal, let Claude finish its current reply, or press <code>Esc</code> to stop it.
          </Step>
          <Step n={2} done={ended}>
            Exit Claude Code: type <code>/exit</code>, or press <code>Ctrl+C</code> twice.
          </Step>
          <Step n={3} current={ended}>
            {ended ? (
              "You are back. Resume the session below."
            ) : (
              <>
                Come back here. This window updates by itself.{" "}
                <button type="button" className={styles.checkAgain} onClick={() => void state.refetch()}>
                  Check again
                </button>
              </>
            )}
          </Step>
        </ol>
        <p className={styles.note}>
          {ended ? "Your conversation is kept. It resumes with the same session ID." : "Your conversation is kept. Nothing is lost by exiting."}
        </p>
        {state.isError && <p role="alert">Couldn't check the session: {state.error.message}</p>}
      </>
    );
  }

  const canResume = kind === null && ended;
  return (
    <ConfirmDialog
      open={target !== null}
      title={title}
      confirmLabel={resuming ? "Resuming…" : "Resume in Ledger"}
      confirmTone="primary"
      confirmDisabled={!canResume}
      cancelLabel={kind === null ? "Cancel" : "Close"}
      actionsNote={kind === null && !ended ? "Available once the session has ended in your terminal." : null}
      pending={resuming}
      error={kind === "other" ? message : null}
      onConfirm={onResume}
      onCancel={onClose}
    >
      {body}
    </ConfirmDialog>
  );
}

/** One Resume flow for every place that resumes a session. `resume` asks the server to resume it:
 *  success opens the portal session, a session running outside the portal opens the transfer dialog,
 *  and a refusal shows in the dialog. `openTransfer` opens the dialog for a session the server named.
 *  `onFolderGone` hears of a session whose folder turned out to be missing. Render `dialog` once on the
 *  page. */
export function useResumeFlow({ onFolderGone }: { onFolderGone?: (sessionId: string) => void } = {}) {
  const navigate = useNavigate();
  const resumeMutation = useResumeTerminal();
  const [target, setTarget] = useState<ResumeTarget | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  function openTransfer(next: ResumeTarget) {
    setRefusal(null);
    setTarget(next);
  }

  function resume(next: ResumeTarget) {
    resumeMutation.mutate(next.sessionId, {
      onSuccess: (session) => {
        setTarget(null);
        navigate(openPath(session.id));
      },
      onError: (error) => {
        const elsewhere = runningElsewhereId(error);
        if (elsewhere !== null) return openTransfer({ ...next, sessionId: elsewhere });
        const refused = refusalOf(error);
        if (refused.kind === "folder") onFolderGone?.(next.sessionId);
        setRefusal(refused);
        setTarget(next);
      },
    });
  }

  function close() {
    setTarget(null);
    setRefusal(null);
    resumeMutation.reset();
  }

  function openExisting(portalId: string) {
    close();
    navigate(openPath(portalId));
  }

  const dialog = (
    <ResumeDialog
      target={target}
      refusal={refusal}
      resuming={resumeMutation.isPending && target !== null}
      onResume={() => target && resume(target)}
      onOpenExisting={openExisting}
      onClose={close}
    />
  );
  return { resume, openTransfer, pending: resumeMutation.isPending, dialog };
}
