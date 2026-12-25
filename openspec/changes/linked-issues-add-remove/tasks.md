# Tasks

All tests use mock data: placeholder repos such as `alice/mock-app`, hosts such as `gitlab.example.com`, and a fake `git`.

## 1. Reading links and numbers

Satisfies: follow-ups (Only issue links of GitHub and GitLab are accepted, A number means the project's own repo, An issue is linked to a follow-up once, Linking asks no server).

- [ ] 1.1 Add `parse` to `api/app/core/linked_issue.py` (design D1). Verify with `test_linked_issue.py`: each accepted form, a query and an anchor, every refusal and its exact words, a user name in the link, odd characters, a part that starts with `-`, `..`, zero and a too large number, mixed entries, and both GitLab forms as one issue.
- [ ] 1.2 Add `api/app/services/linked_issue_service.py` with `repo_of_project` (design D2). Verify with a new `api/tests/services/test_linked_issue_service.py`: GitHub, GitLab, another server, no origin, no such project, two projects of one name with one repo and with two, and that only `git` was run.

## 2. Add, remove and put back

Satisfies: follow-ups (The user can link existing issues to a follow-up, A linked issue can be removed and put back, Linking asks no server).

- [ ] 2.1 Add `remove` and `restore` to `linked_issue_store.py` and the service functions for add, remove and restore, with the limit of 50 (design D3, D5). Verify with `test_linked_issue_store.py` and `test_linked_issue_service.py`: order and status after Undo, Undo twice, linked again meanwhile, an issue of another follow-up, unknown ids, every kind and status, and no new event or status change.
- [ ] 2.2 Add the five routes and their bodies (design D3). Verify with a new `api/tests/test_linked_issue_routes.py`: each answer, the too long text, and 403 from another device for every route but the `GET`.
- [ ] 2.3 Docs task: modified `wiki/contributing/backend/API-Routes.md`, modified `wiki/contributing/backend/Security.md` (the routes for this PC only, how a pasted link is checked), modified `wiki/contributing/backend/History-Store.md` (removed rows) and modified `wiki/contributing/backend/Logging.md` (records without links or titles). Verify with `python scripts/check_docs.py`.

## 3. Flag with linked issues

Satisfies: session-flags (A flag can be saved with linked issues).

- [ ] 3.1 Add `issue_links` to the session, message, checkpoint and note flag bodies and pass the refs to `NewFollowUp` (design D3, D4). Verify with `test_issue_actions.py`, `test_message_flag_routes.py`, `test_checkpoint_flag_routes.py` and `test_note_routes.py`: links of both hosts, one that is not valid with nothing saved, one given twice, and links with a created issue, accepted and refused by GitHub.
- [ ] 3.2 Docs task: modified `wiki/contributing/backend/API-Routes.md` (`issue_links` of the flag routes). Verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [ ] 4.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`. Verify every command it reports has exit code 0.
