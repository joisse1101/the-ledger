// The bodies of the flag dialog's result steps: writing, not written and saved.

import { SAVED_NEXT, type FlagChoice } from "../../lib/flagDialog";
import { issueNumber } from "../../lib/followUps";
import { LINKED_NEXT, linkedLine } from "../../lib/linkedIssues";
import type { GithubResult } from "../../api/types";
import { ArrowIcon, WarningIcon } from "./dialogIcons";
import styles from "./FlagDialog.module.css";

export function RunningStep({ sessionTitle }: { sessionTitle: string | undefined }) {
  return (
    <p role="status" data-step-focus>
      Claude is reading {sessionTitle}. You can leave this page. The follow-up appears when it finishes. If it fails after you
      leave, the session’s Timeline card says so, with Retry.
    </p>
  );
}

export function FailedStep({ reason }: { reason: string }) {
  return (
    <p className={styles.alert} role="alert" data-step-focus>
      <WarningIcon />
      <span>
        <b>The handover note was not written:</b> {reason}
      </span>
    </p>
  );
}

export interface SavedStepProps {
  kind: FlagChoice;
  github: GithubResult | null;
  /** How many existing issues were linked; a created issue is not counted. */
  linked: number;
  /** What the follow-up is named by; null says "The follow-up". */
  name: string | null;
  /** The repo a GitHub issue was asked for in. */
  repo: string | undefined;
  /** The handover was written, but its follow-up could not be made. */
  followUpLost?: boolean;
}

export function SavedStep({ kind, github, linked, name, repo, followUpLost }: SavedStepProps) {
  const issueError = github && "error" in github ? github.error : null;
  const issueUrl = github && "url" in github ? github.url : null;
  const number = issueUrl ? issueNumber(issueUrl) : null;
  const line = linkedLine(linked);
  if (followUpLost) {
    return (
      <div className={styles.form}>
        <p className={styles.alert} role="alert" data-step-focus>
          <WarningIcon />
          <span>Handover written. The follow-up could not be created. The handover still stands.</span>
        </p>
      </div>
    );
  }
  return (
    <div className={styles.form}>
      {kind === "fix-later" ? (
        <p>
          {name ? `“${name}” is Waiting.` : "The follow-up is Waiting."}
          {issueUrl && ` GitHub issue${number ? ` #${number}` : ""} was created in ${repo}.`}
          {line && ` ${line}`}
        </p>
      ) : (
        line && <p>{line}</p>
      )}
      {issueError !== null ? (
        <p className={styles.alert} role="alert" data-step-focus>
          <WarningIcon />
          <span>
            <b>Saved to Follow-ups. GitHub issue not created:</b> {issueError}
          </span>
        </p>
      ) : (
        <p className={styles.next} role="status">
          <ArrowIcon />
          <span>{line ? LINKED_NEXT : SAVED_NEXT[kind]}</span>
        </p>
      )}
    </div>
  );
}
