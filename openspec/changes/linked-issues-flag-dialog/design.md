# Design

## Context

See proposal.md for why. The backend can read pasted text (`POST /api/issue-links/read`), name a project's repo (`GET /api/issue-repo`) and save `issue_links` with every flag, since `linked-issues-add-remove`.

`FlagDialog.tsx` holds the state and the calls, and `FlagForm.tsx` draws the first step with the issue controls as `children`. `FlagDialog` takes the first repo of the list when the project has none of its own, which the issue forbids.

The look comes from the design files of GitHub issue #183: `FlagIssue.dc.html` sections 33 to 36 at 1440 px and `followups-flag-default-mobile.dc.html` sections A to D at 390 x 844. They win over this text where layout, wording, states or interactions differ, and a difference is recorded here.

One difference is known already. The files still draw the `/handover` command for an open session and let Hand over be chosen while a turn runs. Both were removed on main (#184) after the files were made, so the code on main stays as it is there.

## Goals / Non-Goals

**Goals:** the field as drawn, and parts the trail can reuse in the next change.

**Non-Goals:** checking a status, and any change to the Hand over steps.

## Decisions

### D1. The server reads the text

Add sends the text with the project's name and the issues already added, and gets the read issues, the rest and the reason. So the page has no second set of rules for links. It is a request to the PC itself, not to GitHub, so it works offline. When the request itself fails, the text stays and the reason says that the Ledger could not be reached.

Alternative: read links in the page for a quicker answer. Rejected, because the rules would exist twice and could differ.

### D2. Parts

- `LinkIssuesField.tsx` draws the label, the list, the input with Add, the reason, the hint and the announcement. It takes the draft, the reason and the handlers, so the trail can use the input part.
- `lib/linkedIssues.ts` has the words: provider names, the hint, "Added …", "Removed …" and "n issues are linked.".
- `queries.ts` gets `useReadIssueLinks` and `useIssueRepo(project)`, which asks only while the field is shown.

The state (`issues`, `draft`, `reason`) lives in `FlagDialog`, so it survives a change of choice and a failed save.

### D3. Save

`save` first sends a draft that is not empty to the reader. Refused text stops it with the focus on the field. Then the links go as `issue_links`. The save button is off while this runs, so a double click saves once.

### D4. The repo of a new issue

The first project of the list is no longer the fallback. Without a project of the session's name, or when that project is known to have no GitHub repo, the choice starts at "Choose a repo", and pressing Save shows "Choose a repo." with the focus there. The button stays on, as drawn, because an off button could not say what is missing next to the field. The existing hint "Anyone who can see the repo can see the issue." stays, because the spec asks for it, although the design files leave it out.

### D5. The saved step

`SavedStep` adds "n issues are linked." and the next step "Carry on with your work. Open the follow-up in Follow-ups when you want to check its issues." when at least one is linked. The count leaves out the created issue, which has its own sentence.

## Risks / Trade-offs

- [The drawn sections name repos and hosts of the mock] → the UI check runs on mock data with the same names where the backend allows it.
- [A pasted text is long] → the server refuses more than 4,000 characters, and the reason is shown like any other.
