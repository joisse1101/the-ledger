// Where a session's work went, in the same words on the list, the Timeline card, the session card and the
// report line, plus the retry when a handover's follow-up could not be made.

import { Link, useSearchParams } from "react-router-dom";
import { useRetryHandoverFollowUp } from "../../api/queries";
import type { HandoverView, LinkedSession, SessionFollowUp } from "../../api/types";
import { showFollowUpsSearch } from "../../lib/followUps";
import { HintTip } from "../HintTip";
import styles from "./FollowUpLine.module.css";

export const WAITING_TEXT = "Waiting in Follow-ups";
export const FOLLOW_UP_FAILED_TEXT = "Handover written. The follow-up could not be created. The handover still stands.";

const RETRY_TIP = "Creates the follow-up from the handover already written. Claude is not run again.";

function TrailLink({ id, children }: { id: number; children: React.ReactNode }) {
  const [params] = useSearchParams();
  return (
    <Link
      to={{ search: showFollowUpsSearch(params, id).toString() }}
      title="Opens the trail of this follow-up."
      // A row opens its session when clicked; the link must not.
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </Link>
  );
}

function Other({ lead, other }: { lead: string; other: LinkedSession }) {
  return (
    <span className={styles.line}>
      {lead} <TrailLink id={other.id}>{other.title}</TrailLink>
      {other.deleted && " (session deleted)"}
    </span>
  );
}

/** "Waiting in Follow-ups", "Continued in X" and "Continues X", each linking to the follow-up's trail; nothing
 *  when none holds. `seeTrail` keeps the waiting words plain and puts a "See the trail" link after them. */
export function FollowUpLine({ links, seeTrail = false }: { links: SessionFollowUp | null | undefined; seeTrail?: boolean }) {
  if (!links?.waiting && !links?.continued_in && !links?.continues) return null;
  const { waiting, continued_in: continuedIn, continues } = links;
  return (
    <span className={styles.lines}>
      {waiting &&
        (seeTrail ? (
          <span className={styles.line}>
            <span>{WAITING_TEXT}</span> <TrailLink id={waiting.id}>See the trail</TrailLink>
          </span>
        ) : (
          <span className={styles.line}>
            <TrailLink id={waiting.id}>{WAITING_TEXT}</TrailLink>
          </span>
        ))}
      {continuedIn && <Other lead="Continued in" other={continuedIn} />}
      {continues && <Other lead="Continues" other={continues} />}
    </span>
  );
}

/** When a handover was written but its follow-up could not be made: why, and a Retry that makes it without
 *  writing the handover again. */
export function FollowUpRetry({
  sessionId,
  handover,
  canAct,
}: {
  sessionId: string;
  handover: HandoverView | null | undefined;
  canAct: boolean;
}) {
  const retry = useRetryHandoverFollowUp();
  if (!handover?.follow_up_error || handover.follow_up) return null;
  return (
    <div className="lg-alert" role="alert">
      <p>{FOLLOW_UP_FAILED_TEXT}</p>
      {retry.isError && <p>The follow-up could not be created. Try again in a moment.</p>}
      {canAct && (
        <div className="lg-alert-actions">
          <HintTip text={RETRY_TIP}>
            {(tipId) => (
              <button
                type="button"
                className="button button-primary"
                aria-describedby={tipId}
                disabled={retry.isPending}
                onClick={() => retry.mutate(sessionId)}
              >
                Retry creating the follow-up
              </button>
            )}
          </HintTip>
        </div>
      )}
    </div>
  );
}
