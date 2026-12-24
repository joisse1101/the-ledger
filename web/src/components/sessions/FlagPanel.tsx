// The small panel a filled flag opens: where its follow-up stands, View in Follow-ups and Mark done with
// Undo. Messages use it, and checkpoint rows can.

import { useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useFollowUps, useMarkDone, useUndoFollowUp } from "../../api/queries";
import type { FollowUpStatus } from "../../api/types";
import { FOLLOW_UP_STATUS_LABELS, showFollowUpsSearch } from "../../lib/followUps";
import { HintTip } from "../HintTip";
import styles from "./FlagPanel.module.css";

/** Leaves for the Follow-ups list at the follow-up's status, with the focus on its row. */
export function ViewInFollowUpsButton({ followUpId, status }: { followUpId: number; status: FollowUpStatus }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();

  function view() {
    const next = showFollowUpsSearch(params);
    for (const key of ["checkpoint", "checkpoint_session", "handover", "note", "status"]) next.delete(key);
    if (status !== "waiting") next.set("status", status);
    navigate({ search: next.toString() }, { state: { focusFollowUp: followUpId } });
  }

  return (
    <HintTip text={`Opens the list, where this item is under ${FOLLOW_UP_STATUS_LABELS[status]}.`}>
      {(tipId) => (
        <button type="button" className="button" aria-describedby={tipId} onClick={view}>
          View in Follow-ups
        </button>
      )}
    </HintTip>
  );
}

export interface FlagPanelProps {
  id?: string;
  /** Names the panel, e.g. "Flag on this message". */
  label: string;
  followUpId: number;
  status: FollowUpStatus;
}

export function FlagPanel({ id, label, followUpId, status }: FlagPanelProps) {
  const followUps = useFollowUps();
  const markDone = useMarkDone();
  const undo = useUndoFollowUp();
  const doneRef = useRef<HTMLParagraphElement>(null);
  const markRef = useRef<HTMLButtonElement>(null);
  const undone = useRef(false);
  const session = followUps.data?.find((followUp) => followUp.id === followUpId)?.current_session;
  const marked = markDone.data;
  const now: FollowUpStatus = marked ? "done" : status;

  // The button that was pressed is gone, so the focus moves to the line that says what happened.
  useEffect(() => {
    if (marked) doneRef.current?.focus();
  }, [marked]);

  // Undo is gone once it worked. Mark done may only come back with the next render of the list, so every
  // render looks for it. Without this the focus is on the page body, where Escape closes the whole card.
  useEffect(() => {
    if (!undone.current || !markRef.current) return;
    undone.current = false;
    markRef.current.focus();
  });

  let words = `${now === "waiting" ? "Waiting" : FOLLOW_UP_STATUS_LABELS[now]} in Follow-ups`;
  if (now === "picked-up" && session) words = `Picked up. Continued in ${session.title}.`;
  if (now === "done") words = "It is under Done in Follow-ups.";

  return (
    <div id={id} className={styles.panel} role="group" aria-label={label}>
      {marked ? (
        <p ref={doneRef} role="status" tabIndex={-1}>
          <b>Marked done. It is under Done in Follow-ups.</b>
        </p>
      ) : (
        <p>
          <b>{words}</b>
        </p>
      )}
      {session && now !== "picked-up" && <p>Continued in {session.title}.</p>}
      <div className={styles.acts}>
        {marked && (
          <HintTip text="Puts it back where it was.">
            {(tipId) => (
              <button
                type="button"
                className="button"
                aria-describedby={tipId}
                disabled={undo.isPending}
                onClick={() => undo.mutate(
                    { id: followUpId, actionId: marked.action_id },
                    {
                      onSuccess: () => {
                        undone.current = true;
                        markDone.reset();
                      },
                    },
                  )}
              >
                Undo
              </button>
            )}
          </HintTip>
        )}
        <ViewInFollowUpsButton followUpId={followUpId} status={now} />
        {!marked && now !== "done" && (
          <HintTip text="Moves this to Done now. You can Reopen it from the Done list.">
            {(tipId) => (
              <button
                ref={markRef}
                type="button"
                className="button"
                aria-describedby={tipId}
                disabled={markDone.isPending}
                onClick={() => markDone.mutate(followUpId)}
              >
                {markDone.isPending ? "Marking done…" : "Mark done"}
              </button>
            )}
          </HintTip>
        )}
      </div>
      {markDone.isError && <p role="alert">Couldn't mark it done. {markDone.error.message}</p>}
      {undo.isError && <p role="alert">Couldn't undo it. {undo.error.message}</p>}
    </div>
  );
}
