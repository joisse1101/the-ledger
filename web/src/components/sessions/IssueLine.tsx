// What a follow-up's row says about its linked issues: the counts of the last check, the check itself and the
// offer to mark it done. The trail has each issue and why one failed.

import { useRef } from "react";
import { Link, type To } from "react-router-dom";
import type { FollowUp } from "../../api/types";
import { issueLine } from "../../lib/linkedIssues";
import { AllClosedOffer, CheckAlerts, CheckButton, Said, type IssueActions } from "./IssueParts";
import parts from "./IssueParts.module.css";
import styles from "./IssueLine.module.css";

export interface IssueLineProps {
  followUp: FollowUp;
  now: Date;
  /** The follow-up's trail, where the reason of a failed check is. */
  trail: To;
  /** Left out on a device that only reads. */
  actions?: IssueActions;
}

export function IssueLine({ followUp, now, trail, actions }: IssueLineProps) {
  const checkButton = useRef<HTMLButtonElement>(null);
  const { issues, title } = followUp;
  if (issues.length === 0) return null;
  return (
    <div className={styles.issues}>
      <div className={styles.head}>
        <span className={styles.meta}>{issueLine(issues, now)}</span>
        {actions && <CheckButton check={actions.check} buttonRef={checkButton} className={parts.quiet} title={title} />}
      </div>
      {actions && <Said text={actions.check.said} />}
      {issues.some((issue) => issue.error) && (
        <p className={styles.meta}>
          <Link to={trail}>See why on the trail</Link>
        </p>
      )}
      {actions && <CheckAlerts check={actions.check} hasIssues buttonRef={checkButton} title={title} />}
      {actions?.offer && <AllClosedOffer followUp={followUp} actions={actions} buttonRef={checkButton} title={title} />}
    </div>
  );
}
