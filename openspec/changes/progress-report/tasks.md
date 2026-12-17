## 1. Backend

- [ ] 1.1 `RepoCli.pr_for_branch` and the cached outcome lookup (`outcome_service`), with `GET /api/sessions/{id}/outcome`
- [ ] 1.2 `domain/progress_report.py` (structure and Markdown) and `progress_report_service`; `GET /api/progress-report`
- [ ] 1.3 MCP tool `get_progress_report`
- [ ] 1.4 Tests with a fake `gh` (repo_cli, report domain, routes, MCP)

## 2. Web

- [ ] 2.1 Types and queries; `ReportView` with Copy as text, preview, per-project sections and empty states; replace the Group by Project notice
- [ ] 2.2 Result row on Ended Timeline cards
- [ ] 2.3 Styles and component tests

## 3. Docs and verification

- [ ] 3.1 Update wiki API-Routes, MCP-Server, Sessions-Page and the specs; run `python scripts/check_docs.py` and `openspec validate progress-report`
- [ ] 3.2 Targeted tests, web build, ui-reviewer against SessionsReport.html at 1440 px
