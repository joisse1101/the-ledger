## 1. Backend

- [ ] 1.1 `RepoCli.create_issue`; `domain/issue_draft.py`
- [ ] 1.2 `issue_service` (draft, write, start session, lazy session link), `terminal_service.start_seeded`, store additions, routes and schemas
- [ ] 1.3 Issue rows carry the linked sessions' title and status
- [ ] 1.4 Tests with a fake `gh` and the fake session host (repo_cli, draft, routes, remote 403)

## 2. Web

- [ ] 2.1 Types, queries, `FlagIssueDialog`, flag button on the card
- [ ] 2.2 `IssuesView` replacing the placeholder; Issues count; styles
- [ ] 2.3 Component tests

## 3. Docs and verification

- [ ] 3.1 Update wiki API-Routes, Security, Sessions-Page and the specs; run `python scripts/check_docs.py` and `openspec validate flag-issues`
- [ ] 3.2 Targeted tests, web build, ui-reviewer against FlagIssue.html and SessionsIssues.html at 1440 px
