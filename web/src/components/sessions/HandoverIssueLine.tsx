import { useRetryHandoverFollowUp } from "../../api/queries";
import type { HandoverFollowUpRef, HandoverTrace, HandoverView } from "../../api/types";
import { FOLLOW_UP_STATUS_LABELS } from "../../lib/followUps";
import { clock, dateWithClock } from "../../lib/timeline";

export const FOLLOW_UP_FAILED_TEXT = "Handover written. The follow-up could not be created. The handover still stands.";

/** The chip on a session that carries a handover follow-up. */
export function ResumesChip({ followUp }: { followUp: HandoverFollowUpRef | null | undefined }) {
  if (followUp?.role !== "carrier") return null;
  return <span className="lg-flagtag">Resumes follow-up: {followUp.title}</span>;
}

/** What a handed-over session says about its follow-up: its title and status, or, when it could not be
 *  made, why and a Retry that makes it without writing the handover again. */
export function HandoverIssueLine({
  sessionId,
  handover,
  followUp,
  canAct,
  onShowIssue,
  trace,
}: {
  sessionId: string;
  handover: HandoverView | null;
  /** The follow-up's history, for the session card's sentence "Trace: ...". */
  trace?: HandoverTrace | null;
  followUp: HandoverFollowUpRef | null | undefined;
  canAct: boolean;
  onShowIssue?: (followUpId: number) => void;
}) {
  const retry = useRetryHandoverFollowUp();
  if (handover?.follow_up_error && !followUp) {
    return (
      <div className="lg-alert" role="alert">
        <p>{FOLLOW_UP_FAILED_TEXT}</p>
        {retry.isError && <p>The follow-up could not be created. Try again in a moment.</p>}
        {canAct && (
          <div className="lg-alert-actions">
            <button type="button" className="button button-primary" disabled={retry.isPending} onClick={() => retry.mutate(sessionId)}>
              Retry creating the follow-up
            </button>
          </div>
        )}
      </div>
    );
  }
  if (!followUp) return null;
  const pickedUpIn = followUp.status === "done" ? trace?.picked_up_in : null;
  return (
    <p className="lg-issue">
      <span>
        Handover follow-up:{" "}
        {onShowIssue ? (
          <button type="button" className="lg-link" onClick={() => onShowIssue(followUp.id)}>
            {followUp.title}
          </button>
        ) : (
          followUp.title
        )}{" "}
        · {pickedUpIn ? `Done, continued in ${pickedUpIn.title}` : FOLLOW_UP_STATUS_LABELS[followUp.status]}
        {trace && traceText(trace)}
      </span>
    </p>
  );
}

/** "Trace: handover written Tue 15 Dec 03:12, picked up 08:20." with the parts that are known. */
function traceText(trace: HandoverTrace): string {
  const parts: string[] = [];
  if (trace.written_at) parts.push(`handover written ${dateWithClock(trace.written_at)}`);
  if (trace.picked_up_at) {
    const sameDay = trace.written_at && new Date(trace.written_at).toDateString() === new Date(trace.picked_up_at).toDateString();
    parts.push(`picked up ${sameDay ? clock(trace.picked_up_at) : dateWithClock(trace.picked_up_at)}`);
  }
  return parts.length ? `. Trace: ${parts.join(", ")}.` : "";
}
