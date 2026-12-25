# Tasks

All tests use mock data: placeholder repos such as `alice/mock-app`, hosts such as `gitlab.example.com`, and a fake command runner.

## 1. Storage and upgrade

Satisfies: follow-ups (A follow-up holds a list of linked issues, An older single link becomes a linked issue).

- [ ] 1.1 Load the `jois-data-model-principles` skill and its SQLite reference. Add `api/app/domain/linked_issue.py` with `IssueRef`, `url`, `label` and `from_created_url` (design D3). Verify with a new `api/tests/domain/test_linked_issue.py`: github.com, another GitHub host, a link that is no issue, and the label with and without the server.
- [ ] 1.2 Add `follow_up_issues` and its indexes to `connection.py`, remove `issue_url` from `follow_ups`, and add `api/app/repositories/linked_issue_store.py` with `add` (optionally inside a caller's transaction) and `list_by_follow_ups` (design D1). Remove `issue_url` from `NewFollowUp`, `insert_follow_up` and `update_follow_up`, and change `note_store._is_untouched` (design D6). Verify with a new `api/tests/repositories/test_linked_issue_store.py`: order, duplicate refused in any letter case, an unknown status refused, and Undo of a note that keeps a follow-up with a linked issue in `test_note_store.py`.
- [ ] 1.3 Move the copy helpers to `api/app/repositories/db/store_copy.py`, add `linked_issue_upgrade.py`, call it from `ensure_log_schema`, and make `follow_up_upgrade.py` write linked issues (design D2). Verify with a new `api/tests/repositories/test_linked_issue_upgrade.py`, on stores made with the older table text: link moved, unreadable link in the note, second open, failure halfway, copy kept, two connections at once; and with `test_follow_up_upgrade.py` for a store from before follow-ups.
- [ ] 1.4 Dispatch the `data-model-reviewer` agent in the foreground on `connection.py`, `linked_issue_upgrade.py` and design D1. Verify that each finding is fixed or answered in design.md.
- [ ] 1.5 Docs task: modified `wiki/contributing/backend/History-Store.md` (the table, the upgrade, the copy and the way back) and modified `wiki/contributing/backend/Logging.md` (the upgrade's records). Verify with `python scripts/check_docs.py`.

## 2. Answers and created issues

Satisfies: follow-ups (A follow-up holds a list of linked issues), session-flags (A GitHub issue comes after the follow-up), mcp-server (get_follow_up_trace tool).

- [ ] 2.1 Return `issues` from `follow_up_service._views`, `message_flag_service`, `checkpoint_flag_service` and `trace`, without titles in `trace`, and add the issue lines to `trace_text` (design D4). Verify with `test_follow_up_service.py`, `test_message_flag_routes.py`, `test_checkpoint_flag_routes.py`, `test_mcp_tools.py` and `test_follow_up_trace.py`: two issues in order, an empty list, no `issue_url` anywhere, and no title in the tool's answer.
- [ ] 2.2 Let a created GitHub issue join the list and return its link from the `github-issue` route (design D5). Verify with `test_issue_actions.py`: a second issue is accepted, a refusal leaves the list as it was, and an unreadable link is named in the refusal.
- [ ] 2.3 Change `continue_service.py` and `handover_files.py` to a list of links with today's wording (design D6). Verify with `test_follow_up_prompt.py`: no issue, one and two.
- [ ] 2.4 Docs task: modified `wiki/contributing/backend/API-Routes.md`, modified `wiki/contributing/backend/MCP-Server.md` and modified `wiki/user-guide/additional-services/MCP-Server.md` (that `issues` replaces `issue_url`). Verify with `python scripts/check_docs.py`.

## 3. Page

Satisfies: follow-ups (A follow-up holds a list of linked issues).

- [ ] 3.1 Add `LinkedIssue` to `web/src/api/types.ts`, replace `issue_url` there, and use the list in `FollowUpTrail.tsx` (one link per issue) and the route's link in `FlagDialog.tsx` (design D4, D5, D6). Verify with `FollowUpTrail.test.tsx` (two links) and `FlagDialog.test.tsx` (Try again names the new issue), and a search that finds no `issue_url` in `web/src` or `api/app` outside the two upgrade modules.

## 4. Integration checks

- [ ] 4.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
