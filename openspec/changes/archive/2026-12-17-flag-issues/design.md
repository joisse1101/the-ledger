## Context

Change 2 stores flagged issues (`open`, `started`, `written`, `closed`) and links them to sessions. Change 3 left the Issues view as a placeholder under the shared Filters bar. The terminal start path (`terminal_service.start_session`, start targets, new worktree) and `RepoCli` exist already.

## Decisions

**The prompt and the issue draft are deterministic.** `domain/issue_draft.py` builds both from the note and the session's title, project, branch and time. No model is called. `POST /api/issues/draft` returns them so the dialog can show and edit them before anything runs.

**The flag is saved on the last click.** Cancel keeps nothing. Start session and Create issue first save the flag (`POST /api/issues`), then run the action. If the action fails the flag stays as `open` and the dialog shows why, so nothing typed is lost.

**Start session reuses the portal start path.** `terminal_service.start_seeded` starts in a start target id (never a path) and sends the prompt as the first message, as Resume from handover does. The issue becomes `started`. A new session has no Claude session id yet, so the portal id is saved in `issue_portal_starts`; listing the issues links the Claude session (role `working`) once the host reports its id.

**Write an issue runs `gh issue create` in the folder of a start target.** The folder comes from the server's target list, never the request. A second write for an issue already `written` is a 409. A failed or signed-out `gh` is a 409 with a plain message and the issue is unchanged. Tests inject a fake `run`; real GitHub is never called.

**Bookmark is a tag, not a state.** Bookmark saves kind `bookmark`, status `open`. The Issues view shows the tag. Every other action is offered on any unresolved issue.

**Status labels.** `open` Open, `started` In a session, `written` Filed as issue, `closed` Resolved. The Open filter shows everything except Resolved; All shows all.

## Deviations

- No "Prompt ready" status: the prompt is not stored, so the store has no such state.
- Existing branch means an existing folder (the project or one of its worktrees) from the start targets, not an arbitrary branch name.
- The issue number in the Done state is read from the URL `gh` prints; the repo shown is the start target's label.
- The chips under Carried by show the linked session's current status.
- Bookmark is chosen in the dialog; it is not a separate button per issue row.
