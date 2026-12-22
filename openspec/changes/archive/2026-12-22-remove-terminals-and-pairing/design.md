# Design

## Context

The audit behind this design is in the explore notes of this change (`.scratch/agents/remove-terminals-explore.md`). See proposal.md for motivation. What matters here:

- Terminals touch features that stay: auto-approve authorizes through a paired device (`terminal_service.authorize`); the flag dialog and Issues view start portal sessions and take their repo list from `terminal_target_service`; Timeline "Resume from handover" and Live "Resume" open a portal terminal.
- The focus-terminal action has one caller, Timeline "Open in terminal". No board draws it. "Open repo window" is a separate action and stays.
- The transcript store keeps the last working folder (`cwd`), which a `cd` can move below the started-in folder. Folder existence is not exposed to the web today.
- Sibling changes of issue 165 edit the same web and session log files later, so this change lands first and keeps edits to shared files to removals plus Copy resume command.

## Goals / Non-Goals

**Goals:**
- Remove the Terminals section, the session host and device pairing completely, leaving the sign-in QR and Remote mode working.
- Keep every surviving caller working through a smaller path (PC-only auto-approve, repo targets).
- Ship Copy resume command as the board draws it.

**Non-Goals:**
- Copy resume prompt, handover issue, flag a message, Claude on request, statuses.
- Dropping the `portal_starts` table or reshaping the session log schema.
- Renaming or restyling the surviving UI beyond what removal forces.

## Decisions

1. **Delete the focus chain.** `terminal_focus_service`, `session_terminals`, `infra/window_focus`, the focus route and the lineage hook's terminal-link step go. Alternative: keep them for a future "bring VS Code forward" button. Rejected: no board draws it and dead code with a platform-specific window API costs more to keep. The lineage hook keeps its parent-link job.
2. **Auto-approve is PC-only.** The route requires a local request; `caller`/owner and `auto_approve_by` go; remote devices see read-only text. Alternative: let a token holder switch it. Rejected: it widens remote control that pairing used to gate.
3. **Rename the surviving target list** to `repo_target_service` and `GET /api/repo-targets` (web: `repoTargets`). It keeps only what Write an issue needs: the list of repos. Worktree creation, `new_worktree`, guard roots and start modes are deleted. Alternative: keep the `terminals` names. Rejected: a `terminals` route after removal misleads readers.
4. **Remove the actions that cannot work.** Issues and flag dialog "Start a session", Timeline "Resume from handover", the Resume dialog and play icon, and Live "Open terminal" and "Resume" are deleted, not stubbed. The flag dialog keeps Copy prompt and Write an issue. Copy resume prompt comes in the handover change.
5. **Folder fields come from the server.** Each transcript and Timeline row gains `folder` and `folder_exists`. `folder` is the folder the session was started in, not the stored last `cwd`: reuse the project-folder helper that `queries.py` already uses (derived from the session's first working folder, worktree and scratch placement), and check `Path(folder).is_dir()` while building the payload. The web builds the command text from `folder` and the session id. Alternative: have the web call a per-row endpoint. Rejected: one extra request per row.
6. **Clipboard.** `navigator.clipboard.writeText`, with the same two-second `Copied` state everywhere via one shared hook and button, so the Timeline card, row and session card behave the same. No toast.
7. **Specs.** `browser-terminal` and `device-pairing` are removed requirement by requirement (REMOVED deltas generated from the main specs), so archive deletes the capabilities. Other specs get MODIFIED deltas with the whole requirement text. `session-status` is left for the statuses change.
8. **Legacy cleanup stays one release.** `Stop-Ledger.ps1` keeps a function that stops a leftover terminal host from `terminal-host.json`, labelled legacy, because an upgrade can leave the old process running. The installer's import skip list keeps its entries.
9. **Dependencies.** Remove `claude-agent-sdk` from `api/requirements.txt` after a search shows no import outside the session host. Check `websockets` (and `uvicorn[standard]`) the same way and keep it if anything else needs it; `test_runtime_requirements.py` guards the list.
10. **Old data is ignored, not migrated.** The `terminal_max_sessions` settings key, device files, `terminal-host.json` and `session-terminals.jsonl` stay on disk. Settings loading must tolerate the old key.

Deviations that stay:

- **Remote start failure message.** FlowRemote draws "Could not start Remote mode: Docker is not running. Start Docker Desktop, then turn it on again." The build shows the server's reason after the prefix "Could not start Remote mode:"; the server's own wording of the reason and its tip are not rewritten.
- **Remote time left on the PC.** Main shows the time left in the switch's tooltip on the PC, FlowRemote step 2 draws a caption; the tooltip is kept (the user accepted it). Other devices get the caption.
- **Settings card count.** Sitemap says "6 cards"; the page also keeps three older cards (Scratch folders, Session status, MCP keys) that the boards leave out.
- **Legacy host stop.** See decision 8: the scripts keep a labelled legacy step that stops a leftover terminal host.

## Risks / Trade-offs

- Remote mode or the QR code breaks while removing connection and token code in `deps.py` and `security.py` → keep the existing security, gateway and remote-mode tests green and add one test that a remote token request still works without a device header.
- A wrong started-in folder makes the copied command resume nothing → test a session that `cd`s into a subfolder and a worktree session.
- Deleting about 150 files hides a stray import → run the API and web suites and `tsc` once at the end; grep for `terminal`, `device_`, `pairing` as a final check.
- Settings or shared test helpers used by unrelated suites are deleted with the host fakes → remove fakes only after `conftest.py` stops importing them.
- Merge conflicts with sibling changes in shared files → this change lands first; edits there are removals plus the copy command only.
- A running old terminal host after upgrade → legacy cleanup in `Stop-Ledger.ps1`.
- Boards were reviewed from markup only → the `ui-reviewer` task runs against the named boards before the change is called done.

## Migration Plan

No data migration. On upgrade, `Stop-Ledger.ps1` stops a leftover terminal host once. Rollback is reverting the change; the on-disk files it ignores are untouched.
