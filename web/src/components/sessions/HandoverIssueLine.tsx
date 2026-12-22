import { useRetryHandoverIssue } from "../../api/queries";
import type { HandoverIssueRef, HandoverView } from "../../api/types";
import { ISSUE_STATUS_LABELS } from "../../lib/issues";

export const ISSUE_FAILED_TEXT = "Handover written. The issue could not be created. The handover still stands.";

/** The chip on a session that carries a handover issue. */
export function ResumesChip({ issue }: { issue: HandoverIssueRef | null | undefined }) {
  if (issue?.role !== "carrier") return null;
  return <span className="lg-flagtag">Resumes: {issue.title}</span>;
}

/** What a handed-over session says about its resume issue: the issue and its status, or, when the issue
 *  could not be made, why and a Retry that makes it without writing the handover again. */
export function HandoverIssueLine({
  sessionId,
  handover,
  issue,
  canAct,
  onShowIssue,
}: {
  sessionId: string;
  handover: HandoverView | null;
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
        · {ISSUE_STATUS_LABELS[issue.status]}
      </span>
    </p>
  );
}
