// The Linked issues section of a follow-up's trail: the issues with their last known status, adding and removing
// them, the status check and the offer to mark it done. Titles come from the issue's server: they are text only.

import { useEffect, useRef, useState } from "react";
import { useAddIssues, useIssueRepo, useRemoveIssue, useRestoreIssue } from "../../api/queries";
import type { FollowUp, LinkedIssue } from "../../api/types";
import {
  NO_ISSUES,
  PROVIDER_NAMES,
  STATE_WORDS,
  addedText,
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
import { focusWithoutTip } from "../HintTip";
import { WarningIcon } from "./dialogIcons";
import { AllClosedOffer, CheckAlerts, CheckButton, Said, Tipped, type IssueActions } from "./IssueParts";
import { LinkIssuesField } from "./LinkIssuesField";
import { linkFailure } from "./useIssueCheck";
import parts from "./IssueParts.module.css";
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

export interface LinkedIssuesProps {
  followUp: FollowUp;
  now: Date;
  /** The issue removed last, which Undo puts back. Held by the trail, so that reading the note keeps it. */
  removed: LinkedIssue | null;
  onRemoved: (issue: LinkedIssue | null) => void;
  /** Left out on a device that only reads: no button shows then. */
  actions?: IssueActions;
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
                  className={parts.quiet}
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
        <div className={parts.line}>
          <span>{unlinkedText(removed)}</span>
          <Tipped tip="Puts the issue back in its place." align="end" data-undo disabled={changing} onClick={() => undoRemoval(removed)}>
            Undo
          </Tipped>
        </div>
      )}
      {failure && (
        <p className={parts.alert} role="alert" tabIndex={-1} data-failure>
          <WarningIcon />
          <span>{failure}</span>
        </p>
      )}
      {check && <CheckAlerts check={check} hasIssues={issues.length > 0} buttonRef={checkButton} />}
      {actions?.offer && <AllClosedOffer followUp={followUp} actions={actions} buttonRef={checkButton} />}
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
            <Tipped tip="Closes the field without linking anything." align="end" className={parts.quiet} disabled={add.isPending} onClick={() => closeField("[data-link]")}>
              Cancel
            </Tipped>
          }
        />
      )}
      {check && (
        <>
          <div className={parts.buttons}>
            {issues.length > 0 && <CheckButton check={check} buttonRef={checkButton} />}
            {!open && (
              <Tipped
                tip="Opens a field for issue links or numbers. Nothing is linked until you press Add."
                className={parts.quiet}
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
          <Said text={check.said} />
        </>
      )}
    </div>
  );
}
