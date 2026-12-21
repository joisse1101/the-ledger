# Tasks

## 1. Dependencies and the last SDK check

- [x] 1.1 Add `claude-agent-sdk==0.2.190` to `api/requirements.txt` and remove `pywinpty`, then install into `api/.venv` and verify `python -c "import claude_agent_sdk"` succeeds
- [x] 1.2 With a throwaway SDK session in a `.scratch/` folder, ask a multi-select AskUserQuestion and find how several chosen labels are passed in `answers`. Verify Claude echoes both choices, and record the shape in design.md's Open Questions as answered

## 2. Session limit setting (dashboard-settings, browser-terminal limit)

- [x] 2.1 Add `terminal_max_sessions` (whole number 1 to 10, 4 when unset) to `api/app/repositories/settings_store.py`, `api/app/services/settings_service.py`, `api/app/schemas/settings.py` and `api/app/routers/settings.py`, local-only like the other settings. Verify with new tests in `api/tests` for default, save, out-of-range and non-local refusal
- [x] 2.2 Add the "Terminals" card with "Sessions running at once (1 to 10)" to the Settings page, as on the `Settings` canvas board. Verify with a Vitest test for showing 4, saving 6 and showing the server's rejection
- [x] 2.3 Document the setting on the Settings docs page and run `python scripts/check_docs.py`. Verify it passes

## 3. One prompt store for portal sessions (remote-session-control)

- [x] 3.1 Add a `portal` flag to prompts in `api/app/domain/pending_decisions.py`. Portal prompts skip the max-age backstop and the transcript sweep, and are withdrawn when their wait is cancelled. Verify with unit tests for no expiry after the max age and withdrawal on cancel
- [x] 3.2 Let `POST /api/sessions/{id}/decisions` take `portal: true`, and make auto-approve available while a portal session runs. Verify with route tests, including that a relayed prompt still expires as before
- [x] 3.3 Make `hooks/ledgerScripts/Relay-PermissionRequest.ps1` exit without relaying when `LEDGER_PORTAL_SESSION` is set. Verify with a test in the hooks test suite that runs the script with and without the variable
- [x] 3.4 Update `wiki/contributing/backend/Live-Sessions-And-Prompts.md` for portal prompts and run `python scripts/check_docs.py`. Verify it passes

## 4. Session host on the Agent SDK (browser-terminal)

- [x] 4.1 Replace the pty in `api/app/terminal_host/sessions.py` with one `ClaudeSDKClient` per session, set up as design decision 1 describes (cwd, setting sources, guard settings, `resume`, `fork_session=False`, `LEDGER_PORTAL_SESSION=1`). Remove `pty_backend.py`. Verify with tests that drive a fake SDK client: start new, resume by id, and refusal when the running count reaches `max_running`
- [x] 4.2 Track the Claude session id from init messages and follow `ConversationResetMessage` with a `cleared` event (design decision 2). Verify with a fake-client test for `/clear`
- [x] 4.3 Turn `server.py`'s socket into the JSON event protocol of design decision 3: replay of the current turn's events, schema-checked inbound `send` / `interrupt` / `set_mode`, the 100 KB cap and `error` events. Verify with tests for each inbound type, an oversized message and an unknown frame
- [x] 4.4 Implement `can_use_tool` through the backend's decisions route, with the answer mapping of design decision 4 (allow, always allow, deny, AskUserQuestion answers, ExitPlanMode). The base URL comes from each control request. Verify with tests against a stub backend for each answer kind
- [x] 4.5 Implement end, and death mid-turn, as design decision 8 describes, including removal of the session's stale registry file after a pid check. Verify with tests: end stops a fake process tree, and death marks the session exited with an error and removes only a file whose pid matches
- [x] 4.6 Report `protocol: 2` in the host's info file and list answer. Make `api/app/infra/terminal_host_client.py` replace an older idle host and refuse starts beside a busy one (design decision 11). Verify with client tests for both cases

## 5. Backend routes and the one-process rule (browser-terminal)

- [x] 5.1 Add `session_state` to `api/app/services/terminal_service.py`: in portal, running elsewhere, or ended, where a dead pid counts as ended. Add `GET /api/terminals/sessions/{id}/state` with `folder_exists` and the limit. Verify with service and route tests, including the stale registry file case
- [x] 5.2 Make resume return the existing portal session, answer 409 when the session runs elsewhere, and pass `max_running` from the setting. Make continue resolve the folder's most recent session id and use the same path. Remove the `resume` start mode. Verify with route tests for each case and the limit message
- [x] 5.3 Link Live rows to portal sessions by Claude session id and delete the process-tree matching in `api/app/domain/terminal_link.py`. Verify that the Live list and terminals list tests pass with the new linking
- [x] 5.4 Add `GET /api/terminals/{id}/history` paging the saved conversation through `message_service.read_messages` (newest 200, `before` cursor). Verify with route tests on a fixture transcript of over 200 entries
- [x] 5.5 Update `wiki/contributing/backend/API-Routes.md` (and resolve its leftover merge-conflict markers) and the terminal WebSocket section of `wiki/contributing/backend/Security.md`, then run `python scripts/check_docs.py`. Verify it passes

## 6. Conversation view (browser-terminal)

- [x] 6.1 Change `web/src/api/terminalSocket.ts` to parse JSON events, with types shared with the server shape. Verify with Vitest tests for each event type and for an unknown message kind shown as an "unsupported entry"
- [x] 6.2 Build the conversation view in `web/src/pages/TerminalViewPage.tsx` from the `SessionPhone` board: entries with author and time, date breaks, wrapping with no sideways scroll, and expandable tool cards with failed commands open. Merge the history route with live events by uuid. Verify with Vitest tests for ordering, merging, expansion and the failed-command default
- [x] 6.3 Add the message box (100 KB cap, disabled when exited), the `/` list from the status event's `slash_commands` with the "/ Commands" chip on narrow screens, the Stop button and the mode picker. Verify with Vitest tests for each
- [x] 6.4 Add the permission card (description above command, Deny, Allow, "Always allow"), the question card and the plan card (Approve, "Keep planning" with a note). All answer through the existing answer route. Verify with Vitest tests that each control posts the right answer
- [x] 6.5 Hide the tab bar and show a back arrow inside a session on narrow screens, show the "Conversation cleared" marker, and keep the auto-approve switch. Verify with Vitest tests
- [x] 6.6 Remove `TerminalTextDialog`, the extra keys and the xterm packages from `web/package.json`. Verify that `cd web; npm test` and `npm run build` pass
- [x] 6.7 Rewrite `wiki/contributing/frontend/Terminals-Page.md` for the conversation view and run `python scripts/check_docs.py`. Verify it passes

## 7. Resume from Manage Sessions and the transfer dialog (browser-terminal)

- [x] 7.1 Add the Actions column to the Manage Sessions page with the Resume icon, the open arrow for a session already in the portal, and the disabled state with a reason when the folder is gone, as on the `SessionsResume` board. Verify with Vitest tests for the three states
- [x] 7.2 Add the transfer dialog from the `SessionsTransfer` board. It polls the state route every 2 s, offers "Check again", enables Resume once the session has ended, and shows the folder-gone and limit errors with links to Terminals and Settings. Verify with Vitest tests using a mocked state sequence (running, then ended)
- [x] 7.3 Route Resume and Continue in the Terminals list through the same dialog, and offer Resume on phones only for rows in the Terminals list. Remove the old "both would write" confirmations. Verify with Vitest tests
- [x] 7.4 Update the Manage Sessions docs page and run `python scripts/check_docs.py`. Verify it passes

## 8. Integration checks

- [x] 8.1 Run `cd api; pytest`, `cd web; npm test`, `cd web; npm run build` and `python scripts/check_docs.py`. Verify every one exits 0
- [x] 8.2 With the app running from this worktree and a throwaway project folder under `.scratch/`, start an interactive `claude` session there in a terminal, then choose Resume on it in Manage Sessions. Verify that the dialog waits, flips within a few seconds of `/exit`, and resumes the same session id in Terminals, with exactly one live process for that id
- [x] 8.3 In the same throwaway setup, check that a permission prompt in the conversation can be approved from the Live list, that killing the session's process mid-turn lists it as exited with an error (not as live) and lets it resume, and that `/clear` shows the marker and the new id. Verify each by its observable result, then delete the throwaway folder and its transcripts

## Workflow follow-up

- Remove the spike's leftovers: `.scratch/sdk-spike/`, its transcript folder under `~/.claude/projects/`, and its four plan files under `~/.claude/plans/` (with the user's OK, since they are in the home folder).
- Archive the change after review, updating the wiki pages named above.
