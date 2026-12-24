import type { Ref } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { FollowUp } from "../../api/types";
import { followUpSearch, originSearch, whyText } from "../../lib/followUps";
import { HintTip } from "../HintTip";
import { SessionName, type FollowUpActionHandlers } from "./FollowUpRow";
import styles from "./FollowUpSuggestion.module.css";

/** "Continued in X?": the Ledger's guess, with Yes and No on this PC. A row links to the reason; the trail
 *  (`why`) says it. Draws nothing without a suggestion. */
export function FollowUpSuggestion({
  followUp,
  canAct,
  busy,
  handlers,
  why = false,
  groupRef,
}: {
  followUp: FollowUp;
  canAct: boolean;
  busy: boolean;
  handlers: FollowUpActionHandlers;
  why?: boolean;
  groupRef?: Ref<HTMLDivElement>;
}) {
  const [params] = useSearchParams();
  const suggestion = followUp.suggestion;
  if (!suggestion || followUp.status !== "waiting") return null;

  const question = (
    <span>
      Continued in{" "}
      <SessionName title={suggestion.title} deleted={false} search={originSearch(params, { type: "session", sessionId: suggestion.session_id })} />?
    </span>
  );
  const buttons = canAct && (
    <>
      <HintTip
        text={why ? "Links that session and moves this to Done. You can undo the link." : `Links ${suggestion.title} and moves this to Done. Undo link is then on the row under Done.`}
      >
        {(tipId) => (
          <button type="button" className={why ? "button button-primary" : "button"} disabled={busy} aria-describedby={tipId} onClick={() => handlers.onAccept(followUp)}>
            Yes, link it
          </button>
        )}
      </HintTip>
      <HintTip text={`Hides this ${why ? "suggestion" : "question"}. The follow-up stays Waiting.`}>
        {(tipId) => (
          <button type="button" className={`button ${styles.quiet}`} disabled={busy} aria-describedby={tipId} onClick={() => handlers.onDismiss(followUp)}>
            No, keep waiting
          </button>
        )}
      </HintTip>
    </>
  );

  if (why) {
    return (
      <div ref={groupRef} className={styles.box} role="group" aria-label="Continued in this session?" tabIndex={-1}>
        <b>{question}</b>
        <span>{whyText(suggestion)}</span>
        {buttons && <span className={styles.buttons}>{buttons}</span>}
      </div>
    );
  }
  return (
    <div className={styles.ask} role="group" aria-label="Continued in this session?">
      {question}
      {buttons}
      <HintTip text="Opens the trail of this follow-up, with the reason for the match." align="end">
        {(tipId) => (
          <Link to={{ search: followUpSearch(params, followUp.id).toString() }} state={{ focusSuggestion: true }} aria-describedby={tipId}>
            Why this match
          </Link>
        )}
      </HintTip>
    </div>
  );
}
