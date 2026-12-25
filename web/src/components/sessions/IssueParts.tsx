// What the trail's Linked issues section and a row's line about issues both draw: the check button, the lines of a
// check that failed, the offer to mark the follow-up done and the announcement.

import type { ButtonHTMLAttributes, ReactNode, RefObject } from "react";
import type { FollowUp } from "../../api/types";
import { actionTooltip } from "../../lib/followUps";
import { UNREACHED, allClosedText } from "../../lib/linkedIssues";
import { HintTip, focusWithoutTip } from "../HintTip";
import { WarningIcon } from "./dialogIcons";
import type { IssueCheck } from "./useIssueCheck";
import styles from "./IssueParts.module.css";

/** What a view that may act passes on. A device that only reads passes nothing, and no button shows. */
export interface IssueActions {
  check: IssueCheck;
  /** Every issue is closed, and Mark done is offered here and not among the other buttons. */
  offer: boolean;
  doneBusy: boolean;
  onDone: () => void;
}

/** A button with the tooltip every button of the view has. */
export function Tipped({ tip, align, className = "", children, ...button }: {
  tip: string;
  align?: "start" | "end";
  className?: string;
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "type">) {
  return (
    <HintTip text={tip} align={align}>
      {(tipId) => (
        <button type="button" className={`button ${className}`.trim()} aria-describedby={tipId} {...button}>
          {children}
        </button>
      )}
    </HintTip>
  );
}

/** Check status. It stays enabled while it runs, because a disabled button loses the focus. `title` names the
 *  follow-up where several are on the page. */
export function CheckButton({ check, buttonRef, className = "", title }: {
  check: IssueCheck;
  buttonRef: RefObject<HTMLButtonElement | null>;
  className?: string;
  title?: string;
}) {
  const name = title && `${check.busy ? "Checking status of" : "Check status of"} ${title}`;
  return (
    <HintTip text="Asks GitHub or GitLab for the status of every linked issue. Nothing changes there.">
      {(tipId) => (
        <button ref={buttonRef} type="button" className={`button ${className}`.trim()} aria-describedby={tipId} aria-label={name} aria-disabled={check.busy} aria-busy={check.busy} onClick={() => void check.check()}>
          {check.busy ? "Checking…" : "Check status"}
        </button>
      )}
    </HintTip>
  );
}

/** Why the last check got no answer, or that it reached no server, with Try again. */
export function CheckAlerts({ check, hasIssues, buttonRef, title }: {
  check: IssueCheck;
  hasIssues: boolean;
  /** Check status, which takes the focus once Try again is gone with its message. */
  buttonRef: RefObject<HTMLButtonElement | null>;
  title?: string;
}) {
  async function checkAgain() {
    await check.check();
    focusWithoutTip(buttonRef.current);
  }

  if (check.failure) {
    return (
      <p className={styles.alert} role="alert">
        <WarningIcon />
        <span>{check.failure}</span>
      </p>
    );
  }
  if (!check.unreached || !hasIssues) return null;
  return (
    <div className={styles.alert} role="alert">
      <WarningIcon />
      <span className={styles.retry}>
        <span>{UNREACHED}</span>
        <Tipped
          tip="Checks the issues again. Nothing changes on GitHub or GitLab."
          aria-label={title && `Try again: check status of ${title}`}
          aria-disabled={check.busy}
          onClick={checkAgain}
        >
          Try again
        </Tipped>
      </span>
    </div>
  );
}

/** Says that every issue is closed, with Mark done and Not now. */
export function AllClosedOffer({ followUp, actions, buttonRef, title }: {
  followUp: FollowUp;
  actions: IssueActions;
  /** Check status, which takes the focus once Not now is gone with the offer. */
  buttonRef: RefObject<HTMLButtonElement | null>;
  title?: string;
}) {
  return (
    <div className={styles.line}>
      <span>{allClosedText(followUp.issues.length)}</span>
      <span className={styles.buttons}>
        <Tipped
          tip={actionTooltip("done", followUp.suggestion?.title, followUp.kind)}
          aria-label={title && `Mark done: ${title}`}
          disabled={actions.doneBusy}
          onClick={actions.onDone}
        >
          Mark done
        </Tipped>
        <Tipped
          tip="Hides this offer until the next check. Nothing changes."
          align="end"
          className={styles.quiet}
          aria-label={title && `Not now: ${title}`}
          onClick={() => {
            actions.check.dismiss();
            focusWithoutTip(buttonRef.current);
          }}
        >
          Not now
        </Tipped>
      </span>
    </div>
  );
}

/** What a screen reader is told. It is drawn before its text changes, so that the change is announced. */
export function Said({ text }: { text: string }) {
  return (
    <p className={styles.said} role="status">
      {text}
    </p>
  );
}
