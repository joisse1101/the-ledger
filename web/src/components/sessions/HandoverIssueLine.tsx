import { useRetryHandoverIssue } from "../../api/queries";
import type { HandoverIssueRef, HandoverTrace, HandoverView } from "../../api/types";
import { ISSUE_STATUS_LABELS } from "../../lib/issues";
import { clock, dateWithClock } from "../../lib/timeline";

export const ISSUE_FAILED_TEXT = "Handover written. The issue could not be created. The handover still stands.";

/** The chip on a session that carries a handover issue. */
export function ResumesChip({ issue }: { issue: HandoverIssueRef | null | undefined }) {
  if (issue?.role !== "carrier") return null;
  return <span className="lg-flagtag">Resumes issue: {issue.title}</span>;
}

/** What a handed-over session says about its resume issue: the issue and its status, or, when the issue
 *  could not be made, why and a Retry that makes it without writing the handover again. */
export function HandoverIssueLine({
  sessionId,
  handover,
  issue,
  canAct,
  onShowIssue,
  trace,
}: {
  sessionId: string;
  handover: HandoverView | null;
  /** The issue's trace, for the session card's sentence "Resumed in X. Trace: ...". */
  trace?: HandoverTrace | null;
  issue: HandoverIssueRef | null | undefined;
  canAct: boolean;
  onShowIssue?: (issueId: number) => void;
}) {
  const retry = useRetryHandoverIssue();
  if (handover?.issue_failed && !issue) {
    return (
      <div className="lg-alert" role="alert">
        <p>{ISSUE_FAILED_TEXT}</p>
        {retry.isError && <p>The issue could not be created. Try again in a moment.</p>}
        {canAct && (
          <div className="lg-alert-actions">
            <button type="button" className="button button-primary" disabled={retry.isPending} onClick={() => retry.mutate(sessionId)}>
              Retry creating the issue
            </button>
          </div>
        )}
      </div>
    );
  }
  if (!issue) return null;
  return (
    <p className="lg-issue">
      <span>
        Handover issue:{" "}
        {onShowIssue ? (
          <button type="button" className="lg-link" onClick={() => onShowIssue(issue.id)}>
            {issue.title}
          </button>
        ) : (
          issue.title
        )}{" "}
        · {trace?.resumed_in && issue.status === "resumed" ? `Resumed in ${trace.resumed_in.title}` : ISSUE_STATUS_LABELS[issue.status]}
        {trace && traceText(trace)}
      </span>
    </p>
  );
}

/** "Trace: handover written Tue 15 Dec 03:12, resumed 08:20." with the parts that are known. */
function traceText(trace: HandoverTrace): string {
  const parts: string[] = [];
  if (trace.written_at) parts.push(`handover written ${dateWithClock(trace.written_at)}`);
  if (trace.resumed_at) {
    const sameDay = trace.written_at && new Date(trace.written_at).toDateString() === new Date(trace.resumed_at).toDateString();
    parts.push(`resumed ${sameDay ? clock(trace.resumed_at) : dateWithClock(trace.resumed_at)}`);
  }
  return parts.length ? `. Trace: ${parts.join(", ")}.` : "";
}
