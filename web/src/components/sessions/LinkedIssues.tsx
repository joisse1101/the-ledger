// The Linked issues section of a follow-up's trail: the issues with their last known status, adding and removing
// them, the status check and the offer to mark it done. Titles come from the issue's server: they are text only.

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useAddIssues, useIssueRepo, useRemoveIssue, useRestoreIssue } from "../../api/queries";
import type { FollowUp, LinkedIssue } from "../../api/types";
import { actionTooltip } from "../../lib/followUps";
import {
  NO_ISSUES,
  PROVIDER_NAMES,
  STATE_WORDS,
  UNREACHED,
  addedText,
  allClosedText,
  checkedLine,
  closedLine,
  issueState,
  numberHint,
  reasonWords,
  removeLabel,
  removedText,
  unlinkedText,
  type IssueState,
} from "../../lib/linkedIssues";
import { HintTip, focusWithoutTip } from "../HintTip";
import { WarningIcon } from "./dialogIcons";
import { LinkIssuesField } from "./LinkIssuesField";
import { linkFailure, type IssueCheck } from "./useIssueCheck";
import styles from "./LinkedIssues.module.css";

const CIRCLE = "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z";

const STATE_MARKS: Record<IssueState, { path: string; tone: string }> = {
  "not-checked": { path: `${CIRCLE}M8 12h8`, tone: styles.muted },
  open: { path: `${CIRCLE}M12 12h.01`, tone: styles.open },
  closed: { path: `${CIRCLE}M8 12.5l3 3 5-6`, tone: styles.closed },
  "not-planned": { path: `${CIRCLE}M5.6 5.6l12.8 12.8`, tone: styles.muted },
  failed: { path: "M12 4 2 20h20zM12 10v4M12 17h.01", tone: styles.failed },
};

function IssueText({ issue }: { issue: LinkedIssue }) {
  const state = issueState(issue);
  const reason = reasonWords(issue);
  return (
    <span className={styles.main}>
      <a href={issue.url} target="_blank" rel="noreferrer">
        {PROVIDER_NAMES[issue.provider]} · {issue.label}
      </a>
      {issue.title && <span className={styles.meta}>{issue.title}</span>}
      <span className={styles.state}>
        <svg className={STATE_MARKS[state].tone} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={STATE_MARKS[state].path} />
        </svg>
        <span>{STATE_WORDS[state]}</span>
      </span>
      {reason && <span className={styles.meta}>{reason}</span>}
    </span>
  );
}

/** A button of the section with the tooltip every button of the view has. */
function Tipped({ tip, align, className = "", children, ...button }: {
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

export interface LinkedIssuesProps {
  followUp: FollowUp;
  now: Date;
  /** The issue removed last, which Undo puts back. Held by the trail, so that reading the note keeps it. */
  removed: LinkedIssue | null;
  onRemoved: (issue: LinkedIssue | null) => void;
  /** Left out on a device that only reads: no button shows then. */
  actions?: {
    check: IssueCheck;
    /** Every issue is closed, and Mark done is offered here and not among the trail's buttons. */
    offer: boolean;
    doneBusy: boolean;
    onDone: () => void;
  };
}

export function LinkedIssues({ followUp, now, removed, onRemoved, actions }: LinkedIssuesProps) {
  const { issues } = followUp;
  const add = useAddIssues();
  const remove = useRemoveIssue();
  const restore = useRestoreIssue();
  const changing = remove.isPending || restore.isPending;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [refused, setRefused] = useState("");
  const [failure, setFailure] = useState("");
  const repo = useIssueRepo(followUp.project, open).data?.repo?.label;
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);

  // What takes the place of a used control is drawn later: it gets the focus once it is there and can take it.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    const target = root.current?.querySelector<HTMLElement>(focusNext.current);
    if (!target || (target as HTMLButtonElement).disabled) return;
    focusNext.current = null;
    focusWithoutTip(target);
  });

  if (!actions && issues.length === 0) return null;
  const check = actions?.check;

  const fail = (error: Error) => {
    setFailure(linkFailure(error));
    focusNext.current = "[data-failure]";
  };

  function closeField(focus: string) {
    setOpen(false);
    setDraft("");
    setRefused("");
    focusNext.current = focus;
  }

  function addDraft() {
    if (!draft.trim() || add.isPending) return;
    setFailure("");
    setRefused("");
    add.mutate(
      { id: followUp.id, text: draft },
      {
        onSuccess: (answer) => {
          const added = answer.follow_up.issues.filter((issue) => answer.added.includes(issue.id));
          if (added.length) onRemoved(null);
          check?.say(addedText(added, answer.follow_up.issues.length));
          if (answer.error) {
            setDraft(answer.left.join(" "));
            setRefused(answer.error);
            input.current?.focus();
          } else closeField(added.length ? `[data-issue="${added[0].id}"]` : "[data-link]");
        },
        onError: (error) => {
          setRefused(linkFailure(error));
          input.current?.focus();
        },
      },
    );
  }

  function removeIssue(issue: LinkedIssue) {
    setFailure("");
    remove.mutate(
      { id: followUp.id, issueId: issue.id },
      {
        onSuccess: () => {
          onRemoved(issue);
          check?.say(removedText(issue));
          focusNext.current = "[data-undo]";
        },
        onError: fail,
      },
    );
  }

  function undoRemoval(issue: LinkedIssue) {
    setFailure("");
    restore.mutate(
      { id: followUp.id, issueId: issue.id },
      {
        onSuccess: () => {
          onRemoved(null);
          check?.say("");
          focusNext.current = `[data-issue="${issue.id}"] button`;
        },
        onError: (error) => {
          // A refusal stands: this Undo would be refused again. Without an answer it can be tried again.
          if ("status" in error) onRemoved(null);
          fail(error);
        },
      },
    );
  }

  async function checkAgain() {
    await check?.check();
    focusWithoutTip(checkButton.current);
  }

  // As drawn, a device that only reads gets the statuses without the count.
  const some = !check || check.unreached ? null : closedLine(issues);

  return (
    <div ref={root} className={styles.section} role="group" aria-label="Linked issues">
      <div className={styles.head}>
        <h3 className={styles.label}>Linked issues</h3>
        {issues.length > 0 && <span className={styles.meta}>{check?.busy ? "Checking…" : checkedLine(issues, now)}</span>}
      </div>
      {issues.length === 0 && !removed && <p className={styles.meta}>{NO_ISSUES}</p>}
      {issues.length > 0 && (
        <ul className={styles.list}>
          {issues.map((issue) => (
            <li key={issue.id} data-issue={issue.id} tabIndex={-1}>
              <IssueText issue={issue} />
              {actions && (
                <Tipped
                  tip={`Takes this issue off the follow-up. Nothing changes on ${PROVIDER_NAMES[issue.provider]}, and you can undo it.`}
                  align="end"
                  className={styles.quiet}
                  aria-label={removeLabel(issue)}
                  disabled={changing}
                  onClick={() => removeIssue(issue)}
                >
                  Remove
                </Tipped>
              )}
            </li>
          ))}
        </ul>
      )}
      {actions && removed && (
        <div className={styles.line}>
          <span>{unlinkedText(removed)}</span>
          <Tipped tip="Puts the issue back in its place." align="end" data-undo disabled={changing} onClick={() => undoRemoval(removed)}>
            Undo
          </Tipped>
        </div>
      )}
      {failure && (
        <p className={styles.alert} role="alert" tabIndex={-1} data-failure>
          <WarningIcon />
          <span>{failure}</span>
        </p>
      )}
      {check?.failure && (
        <p className={styles.alert} role="alert">
          <WarningIcon />
          <span>{check.failure}</span>
        </p>
      )}
      {check?.unreached && !check.failure && issues.length > 0 && (
        <div className={styles.alert} role="alert">
          <WarningIcon />
          <span className={styles.retry}>
            <span>{UNREACHED}</span>
            <Tipped tip="Checks the issues again. Nothing changes on GitHub or GitLab." aria-disabled={check.busy} onClick={checkAgain}>
              Try again
            </Tipped>
          </span>
        </div>
      )}
      {actions?.offer && (
        <div className={styles.line}>
          <span>{allClosedText(issues.length)}</span>
          <span className={styles.buttons}>
            <Tipped tip={actionTooltip("done", followUp.suggestion?.title, followUp.kind)} disabled={actions.doneBusy} onClick={actions.onDone}>
              Mark done
            </Tipped>
            <Tipped
              tip="Hides this offer until the next check. Nothing changes."
              align="end"
              className={styles.quiet}
              onClick={() => {
                actions.check.dismiss();
                focusWithoutTip(checkButton.current);
              }}
            >
              Not now
            </Tipped>
          </span>
        </div>
      )}
      {some && <p className={styles.meta}>{some}</p>}
      {actions && open && (
        <LinkIssuesField
          label="Issue link or number"
          hint={numberHint(repo)}
          draft={draft}
          reason={refused}
          said=""
          busy={add.isPending}
          inputRef={input}
          addTip="Links these issues to this follow-up. Status is checked only when you ask."
          onDraft={setDraft}
          onAdd={addDraft}
          actions={
            <Tipped tip="Closes the field without linking anything." align="end" className={styles.quiet} disabled={add.isPending} onClick={() => closeField("[data-link]")}>
              Cancel
            </Tipped>
          }
        />
      )}
      {check && (
        <>
          <div className={styles.buttons}>
            {issues.length > 0 && (
              <HintTip text="Asks GitHub or GitLab for the status of every linked issue. Nothing changes there.">
                {(tipId) => (
                  <button ref={checkButton} type="button" className="button" aria-describedby={tipId} aria-disabled={check.busy} aria-busy={check.busy} onClick={() => void check.check()}>
                    {check.busy ? "Checking…" : "Check status"}
                  </button>
                )}
              </HintTip>
            )}
            {!open && (
              <Tipped
                tip="Opens a field for issue links or numbers. Nothing is linked until you press Add."
                className={styles.quiet}
                data-link
                onClick={() => {
                  setOpen(true);
                  focusNext.current = "input";
                }}
              >
                Link an issue
              </Tipped>
            )}
          </div>
          <p className={styles.said} role="status">
            {check.said}
          </p>
        </>
      )}
    </div>
  );
}
