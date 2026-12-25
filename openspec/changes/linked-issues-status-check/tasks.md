# Tasks

All tests use a fake command runner and mock data. No test and no check of this change runs the real `gh` or `glab` against a server.

## 1. Asking the tools

Satisfies: follow-ups (A check contacts only servers the user is signed in to, One issue can fail without the others).

- [x] 1.1 Read the documentation or the source of `glab` for `auth status --hostname` (exit code without a sign-in, whether it contacts the server) and for how `glab api` reports 401, 404 and a failed connection. Verify that the answers, each with its source, are in the Context of design.md, and that D1 and D3 are corrected where they differ. Mark what stays unknown.
- [x] 1.2 Add `api/app/infra/issue_cli.py` (design D1, D2, D3). Verify with a new `api/tests/infra/test_issue_cli.py`: the exact argument lists, the environment `glab` gets when every variable of D2 is set, each kind of failure for each tool, a pull request, `not_planned` and `duplicate`, no issue request without a sign-in, a signed-in server that cannot be reached, no call for another GitHub server, and log records without server, repo, title or error text.
- [x] 1.3 Docs task: modified `wiki/contributing/backend/Logging.md` (the new records) and modified `wiki/contributing/Setup-And-Run.md` (`glab` is optional, one `glab auth login` per server, a token in the environment is not used). Verify with `python scripts/check_docs.py`.

## 2. The check

Satisfies: follow-ups (Linked issues are checked only when the user asks, A check saves each issue's status, title and time, One issue can fail without the others, Without a network the last known statuses stay).

- [x] 2.1 Add `save_results` to `linked_issue_store.py` and `check` to `linked_issue_service.py` (design D4). Verify with `test_linked_issue_store.py` and `test_linked_issue_service.py`: all saved, one failed with its last status kept, a failure cleared by a later check, all unreachable with nothing changed, some unreachable, an issue removed during the check, a second check at the same time, nothing linked, and an unchanged `updated_at`.
- [x] 2.2 Add `POST /api/follow-ups/{id}/check-issues` (design D5). Verify with `test_linked_issue_routes.py`: the answer, `reached` false, 403 from another device with no command run, and one test that calls every other follow-up route and the MCP tool and finds that the fake runner was never used.
- [x] 2.3 Verify that Mark done, Reopen, Undo and Restore leave status, title, reason and time as they were, with a test in `test_follow_up_service.py`.
- [x] 2.4 Docs task: modified `wiki/contributing/backend/API-Routes.md`, modified `wiki/contributing/backend/Security.md` (which servers a check may contact, and with what) and modified `wiki/contributing/backend/History-Store.md` (what a check writes). Verify with `python scripts/check_docs.py`.

## 3. Integration checks

- [x] 3.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`. Verify every command it reports has exit code 0.
