// The words for the issues a follow-up links to. The server reads what is typed, so no rule for links is here.

import type { LinkedIssue } from "../api/types";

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
