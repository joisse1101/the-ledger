// The actions of a follow-up as the list and the trail both run them: the requests, the line that says what
// happened with its Undo, the failure text, the focus on that line and the link dialog.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, NetworkError } from "../../api/client";
import { useDismissSuggestion, useLinkSession, useMarkDone, useReopenFollowUp, useRestoreFollowUp, useUndoFollowUp } from "../../api/queries";
import type { FollowUp } from "../../api/types";
import { actionMessage, undoableLink } from "../../lib/followUps";
import { HintTip } from "../HintTip";
import { ContinueDialog } from "./ContinueDialog";
import type { FollowUpActionHandlers } from "./FollowUpRow";
import { SessionPickerDialog } from "./SessionPickerDialog";
import styles from "./FollowUpsView.module.css";

/** How Undo takes the last action back: an undone link is put back with `restore`, the rest with `undo`. */
interface TakeBack {
  how: "undo" | "restore";
  actionId: string;
}

interface Notice {
  followUpId: number;
  text: string;
  takeBack: TakeBack | null;
  /** Said where the suggestion was, not above the list. */
  inPlace?: boolean;
}

interface Failure {
  error: Error;
  /** The request named the suggestion, so a conflict means that it changed. */
  suggested: boolean;
}

function failureReason(error: Error): string {
  if (error instanceof NetworkError) return "the Ledger did not answer.";
  return /[.!?]$/.test(error.message) ? error.message : `${error.message}.`;
}

export function Warning() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4 2 20h20zM12 10v4M12 17h.01" />
    </svg>
  );
}

/** `resetKey` changing drops the lines about an earlier action. `afterUndo` runs once Undo went through and
 *  returns the line to show then, or null for none. `messages` and `dialog` are drawn by the caller. */
export function useFollowUpActions(resetKey: string, afterUndo: (followUp: FollowUp) => string | null) {
  const markDone = useMarkDone();
  const reopen = useReopenFollowUp();
  const undo = useUndoFollowUp();
  const restore = useRestoreFollowUp();
  const accept = useLinkSession();
  const dismiss = useDismissSuggestion();
  const busy = accept.isPending || dismiss.isPending || markDone.isPending || reopen.isPending || undo.isPending || restore.isPending;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [linking, setLinking] = useState<FollowUp | null>(null);
  // Held here, not on the row: a pickup moves the row out of the list while the dialog is open.
  const [continuing, setContinuing] = useState<FollowUp | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  const failureRef = useRef<HTMLParagraphElement>(null);
  const fail = (error: Error) => setFailure({ error, suggested: false });
  const failSuggested = (error: Error) => setFailure({ error, suggested: true });

  function clear() {
    setNotice(null);
    setFailure(null);
  }

  useEffect(clear, [resetKey]);
  useEffect(() => noticeRef.current?.focus(), [notice]);
  // The button that was pressed may be gone once the list is loaded again.
  useEffect(() => failureRef.current?.focus(), [failure]);

  const say = (followUpId: number, text: string, takeBack: TakeBack | null) => setNotice({ followUpId, text, takeBack });

  const handlers: FollowUpActionHandlers = {
    onContinue: setContinuing,
    onAccept: (followUp) => {
      if (!followUp.suggestion) return;
      clear();
      accept.mutate(
        { id: followUp.id, sessionId: followUp.suggestion.session_id },
        {
          onSuccess: (answer) =>
            say(followUp.id, actionMessage("link", answer.follow_up), { how: "undo", actionId: answer.action_id }),
          onError: failSuggested,
        },
      );
    },
    onDismiss: (followUp) => {
      if (!followUp.suggestion) return;
      clear();
      dismiss.mutate(
        { id: followUp.id, sessionId: followUp.suggestion.session_id },
        {
          onSuccess: (answer) =>
            setNotice({
              followUpId: followUp.id,
              text: "Suggestion removed. Still Waiting.",
              takeBack: { how: "undo", actionId: answer.action_id },
              inPlace: true,
            }),
          onError: failSuggested,
        },
      );
    },
    onDone: (followUp) => {
      clear();
      const linkSessionId = followUp.suggestion?.session_id;
      markDone.mutate(
        { id: followUp.id, linkSessionId },
        {
          onSuccess: (answer) =>
            say(followUp.id, actionMessage(linkSessionId ? "done-linked" : "done", answer.follow_up), { how: "undo", actionId: answer.action_id }),
          onError: linkSessionId ? failSuggested : fail,
        },
      );
    },
    onReopen: (followUp) => {
      clear();
      reopen.mutate(followUp.id, {
        onSuccess: (answer) =>
          say(followUp.id, actionMessage("reopen", answer.follow_up), { how: "undo", actionId: answer.action_id }),
        onError: fail,
      });
    },
    onUnlink: (followUp) => {
      const link = undoableLink(followUp);
      if (!link) return;
      clear();
      undo.mutate(
        { id: followUp.id, actionId: link.action_id },
        {
          onSuccess: (answer) =>
            say(followUp.id, actionMessage("unlink", answer.follow_up), { how: "restore", actionId: link.action_id }),
          onError: fail,
        },
      );
    },
    onLink: (followUp) => {
      clear();
      setLinking(followUp);
    },
  };

  function takeLastBack(followUpId: number, { how, actionId }: TakeBack) {
    setFailure(null);
    (how === "undo" ? undo : restore).mutate(
      { id: followUpId, actionId },
      {
        onSuccess: (answer) => {
          const text = afterUndo(answer.follow_up);
          setNotice(text === null ? null : { followUpId, text, takeBack: null });
        },
        onError: fail,
      },
    );
  }

  const takeBack = notice?.takeBack;
  const conflict = failure?.suggested && failure.error instanceof ApiError && failure.error.status === 409;

  const undoButton = notice && takeBack && (
    <HintTip text={notice.inPlace ? "Shows the suggested session again." : "Puts it back where it was."} align={notice.inPlace ? "start" : "end"}>
      {(tipId) => (
        <button type="button" className="button" aria-describedby={tipId} disabled={busy} onClick={() => takeLastBack(notice.followUpId, takeBack)}>
          Undo
        </button>
      )}
    </HintTip>
  );

  /** The line that says a suggestion was removed; the trail draws its Undo with the other buttons. */
  function removedLine(followUpId: number, withUndo: boolean): ReactNode {
    if (!notice?.inPlace || notice.followUpId !== followUpId) return null;
    return (
      <div ref={noticeRef} className={styles.notice} role="status" tabIndex={-1}>
        <span>{notice.text}</span>
        {withUndo && undoButton}
      </div>
    );
  }

  return {
    busy,
    handlers,
    /** A line about the last action is showing. */
    acted: notice !== null,
    removedLine,
    /** The Undo of a removed suggestion, for a view that draws it apart from its line. */
    removedUndo: (followUpId: number) => (notice?.inPlace && notice.followUpId === followUpId ? undoButton : null),
    messages: (
      <>
        {failure && (
          <p ref={failureRef} className={styles.alert} role="alert" tabIndex={-1}>
            <Warning />
            {conflict ? (
              <span>
                <b>The suggestion changed.</b> Nothing was changed, and the follow-ups were loaded again.
              </span>
            ) : (
              <span>
                <b>Couldn't save the change:</b> {failureReason(failure.error)} It is unchanged. Try again.
              </span>
            )}
          </p>
        )}
        {notice && !notice.inPlace && (
          <div ref={noticeRef} className={styles.notice} role="status" tabIndex={-1}>
            <span>{notice.text}</span>
            {undoButton}
          </div>
        )}
      </>
    ),
    dialog: (
      <>
        {continuing && <ContinueDialog followUp={continuing} onClose={() => setContinuing(null)} />}
        {linking && (
          <SessionPickerDialog
            followUpId={linking.id}
            onClose={() => setLinking(null)}
            onLinked={(answer) =>
              say(linking.id, actionMessage("link", answer.follow_up), { how: "undo", actionId: answer.action_id })
            }
          />
        )}
      </>
    ),
  };
}
