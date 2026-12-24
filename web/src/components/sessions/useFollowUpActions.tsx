// The actions of a follow-up as the list and the trail both run them: the requests, the line that says what
// happened with its Undo, the failure text, the focus on that line and the link dialog.

import { useEffect, useRef, useState } from "react";
import { NetworkError } from "../../api/client";
import { useMarkDone, useReopenFollowUp, useRestoreFollowUp, useUndoFollowUp } from "../../api/queries";
import type { FollowUp } from "../../api/types";
import { actionMessage, undoableLink } from "../../lib/followUps";
import { HintTip } from "../HintTip";
import { ContinueDialog } from "./ContinueDialog";
import type { FollowUpActionHandlers } from "./FollowUpRow";
import { LinkSessionDialog } from "./LinkSessionDialog";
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
  const busy = markDone.isPending || reopen.isPending || undo.isPending || restore.isPending;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const [linking, setLinking] = useState<FollowUp | null>(null);
  // Held here, not on the row: a pickup moves the row out of the list while the dialog is open.
  const [continuing, setContinuing] = useState<FollowUp | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  function clear() {
    setNotice(null);
    setFailure(null);
  }

  useEffect(clear, [resetKey]);
  useEffect(() => noticeRef.current?.focus(), [notice]);

  const say = (followUpId: number, text: string, takeBack: TakeBack | null) => setNotice({ followUpId, text, takeBack });

  const handlers: FollowUpActionHandlers = {
    onContinue: setContinuing,
    onDone: (followUp) => {
      clear();
      markDone.mutate(followUp.id, {
        onSuccess: (answer) =>
          say(followUp.id, actionMessage("done", answer.follow_up), { how: "undo", actionId: answer.action_id }),
        onError: setFailure,
      });
    },
    onReopen: (followUp) => {
      clear();
      reopen.mutate(followUp.id, {
        onSuccess: (answer) =>
          say(followUp.id, actionMessage("reopen", answer.follow_up), { how: "undo", actionId: answer.action_id }),
        onError: setFailure,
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
          onError: setFailure,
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
        onError: setFailure,
      },
    );
  }

  const takeBack = notice?.takeBack;

  return {
    busy,
    handlers,
    /** A line about the last action is showing. */
    acted: notice !== null,
    messages: (
      <>
        {failure && (
          <p className={styles.alert} role="alert">
            <Warning />
            <span>
              <b>Couldn't save the change:</b> {failureReason(failure)} It is unchanged. Try again.
            </span>
          </p>
        )}
        {notice && (
          <div ref={noticeRef} className={styles.notice} role="status" tabIndex={-1}>
            <span>{notice.text}</span>
            {takeBack && (
              <HintTip text="Puts it back where it was." align="end">
                {(tipId) => (
                  <button
                    type="button"
                    className="button"
                    aria-describedby={tipId}
                    disabled={busy}
                    onClick={() => takeLastBack(notice.followUpId, takeBack)}
                  >
                    Undo
                  </button>
                )}
              </HintTip>
            )}
          </div>
        )}
      </>
    ),
    dialog: (
      <>
        {continuing && <ContinueDialog followUp={continuing} onClose={() => setContinuing(null)} />}
        {linking && (
          <LinkSessionDialog
            followUp={linking}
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
