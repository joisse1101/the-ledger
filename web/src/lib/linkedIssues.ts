// The words and pure rules for the issues a follow-up links to. The server reads what is typed, so no rule for
// links is here.

import type { FollowUp, LinkedIssue } from "../api/types";
import { ageText } from "./followUps";

type Named = Pick<LinkedIssue, "provider" | "label">;

export const PROVIDER_NAMES: Record<LinkedIssue["provider"], string> = { github: "GitHub", gitlab: "GitLab" };

export const LINKS_LABEL = "Link existing issues (optional)";
export const LINKS_UNREACHABLE = "The Ledger could not be reached. Check that it is running, then try again.";
export const LINKED_NEXT = "Carry on with your work. Open the follow-up in Follow-ups when you want to check its issues.";

function issueName(issue: Named): string {
  return `${PROVIDER_NAMES[issue.provider]} ${issue.label}`;
}

/** The hint under the field; `repo` is the repo a plain number stands for, when the project has one. */
export function linkHint(repo: string | undefined): string {
  const takes = repo ? `A GitHub or GitLab issue link, or a number such as #123 for ${repo}.` : "A full GitHub or GitLab issue link.";
  return `${takes} Status is checked later, only when you ask.`;
}

/** Announced after an Add; `total` counts every issue in the list. */
export function addedText(added: Named[], total: number): string {
  return added.length ? `Added ${added.map(issueName).join(", ")}. ${total} linked.` : "";
}

export function removedText(issue: Named): string {
  return `Removed ${issueName(issue)}.`;
}

export function removeLabel(issue: Named): string {
  return `Remove ${PROVIDER_NAMES[issue.provider]} issue ${issue.label}`;
}

/** What the saved step says was linked; null when nothing was. */
export function linkedLine(count: number): string | null {
  if (count === 0) return null;
  return count === 1 ? "1 issue is linked." : `${count} issues are linked.`;
}

// ---- the status of linked issues

export type IssueState = LinkedIssue["status"] | "failed";

export const STATE_WORDS: Record<IssueState, string> = {
  "not-checked": "Not checked",
  open: "Open",
  closed: "Closed",
  "not-planned": "Closed as not planned",
  failed: "Couldn’t check",
};

export const NO_ISSUES = "No linked issues.";
export const UNREACHED = "Couldn’t reach GitHub or GitLab. The last known statuses are shown.";

/** A failed check outranks the status the issue had before it. */
export function issueState(issue: Pick<LinkedIssue, "status" | "error">): IssueState {
  return issue.error ? "failed" : issue.status;
}

/** Why the last check of an issue failed; empty when it did not. */
export function reasonWords(issue: Pick<LinkedIssue, "provider" | "error">): string {
  switch (issue.error) {
    case "":
      return "";
    case "not-found":
      return "No access, or the issue was not found.";
    case "no-cli":
      return `The ${PROVIDER_NAMES[issue.provider]} command-line tool is not installed or not signed in.`;
    case "unreachable":
      return "The server could not be reached.";
    case "failed":
      return "The check did not work. Try again later.";
  }
}

function isClosed(issue: LinkedIssue): boolean {
  const state = issueState(issue);
  return issue.checked_at !== null && (state === "closed" || state === "not-planned");
}

export function closedCount(issues: LinkedIssue[]): number {
  return issues.filter(isClosed).length;
}

/** There is at least one issue, and each was checked without a failure and is closed, in either way. */
export function isAllClosed(issues: LinkedIssue[]): boolean {
  return issues.length > 0 && issues.every(isClosed);
}

/** "1 of 2 closed.", only while every issue was checked without a failure and one of them is open. */
export function closedLine(issues: LinkedIssue[]): string | null {
  const checked = issues.every((issue) => issue.checked_at !== null && !issue.error);
  const closed = closedCount(issues);
  return checked && closed < issues.length ? `${closed} of ${issues.length} closed.` : null;
}

/** Whether to offer Mark done: everything is closed, it is not Done, and the page's last check gives no reason
 *  to hold the offer back. */
export function offersDone(
  followUp: Pick<FollowUp, "status" | "issues">,
  check: { busy: boolean; unreached: boolean; dismissed: boolean },
): boolean {
  return followUp.status !== "done" && !check.busy && !check.unreached && !check.dismissed && isAllClosed(followUp.issues);
}

export function allClosedText(count: number): string {
  return count === 1 ? "The 1 issue is closed." : `All ${count} issues are closed.`;
}

/** When the issues were checked, by the newest check of any of them. */
export function checkedLine(issues: LinkedIssue[], now: Date): string {
  const times = issues.flatMap((issue) => (issue.checked_at ? [issue.checked_at] : []));
  if (!times.length) return "Not checked yet";
  const newest = times.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
  return now.getTime() - Date.parse(newest) < 60_000 ? "Checked just now" : `Checked ${ageText(newest, now)} ago`;
}

/** The line of a follow-up's row: how many issues are linked, what the last check found and when it was.
 *  Takes at least one issue. */
export function issueLine(issues: LinkedIssue[], now: Date): string {
  const count = issues.length === 1 ? "1 issue" : `${issues.length} issues`;
  if (issues.every((issue) => !issue.checked_at)) return `${count} · not checked yet`;
  const states = issues.map(issueState);
  const tally = (...wanted: IssueState[]) => states.filter((state) => wanted.includes(state)).length;
  const parts = [
    [tally("open"), "open"],
    [tally("closed", "not-planned"), "closed"],
    [tally("failed"), "couldn’t check"],
    [tally("not-checked"), "not checked"],
  ]
    .filter(([found]) => found)
    .map(([found, words]) => `${found} ${words}`);
  return `${count}: ${parts.join(", ")} · ${checkedLine(issues, now).toLowerCase()}`;
}

/** Announced when the answer of a check is there. */
export function checkedSaid(issues: LinkedIssue[]): string {
  const failed = issues.filter((issue) => issue.error).length;
  if (failed) return `Checked. ${failed} ${failed === 1 ? "issue" : "issues"} couldn’t be checked.`;
  if (isAllClosed(issues)) return `Checked. ${allClosedText(issues.length)}`;
  return `Checked. ${closedCount(issues)} of ${issues.length} closed.`;
}

/** The line in place of a removed issue, beside its Undo. */
export function unlinkedText(issue: Named): string {
  return `Removed the link to ${issue.label}. Nothing changed on ${PROVIDER_NAMES[issue.provider]}.`;
}

/** The hint under the trail's field, where a number is only read when the project has a repo. */
export function numberHint(repo: string | undefined): string {
  return repo ? `A number is read as an issue of ${repo}.` : "Paste a full GitHub or GitLab issue link.";
}
