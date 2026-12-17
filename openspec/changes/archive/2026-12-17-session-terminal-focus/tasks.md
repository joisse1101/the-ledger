## 1. Hook and installer

- [x] 1.1 Add the terminal-link job and `-TerminalsFile`/`-StartPid` parameters to `Register-SessionLineage.ps1`; test it in `api/tests/test_lineage_hook.py`
- [x] 1.2 Add `Focus-VSCodeWindow.ps1` (parameters, exit codes, `-DryRun` for tests)
- [x] 1.3 Bake `-TerminalsFile` in `Install-ClaudeHooks.ps1` and `Install-Ledger.ps1`; hook install test

## 2. Backend

- [x] 2.1 `paths.session_terminals_path`, `repositories/session_terminals.py`, `infra/window_focus.py`
- [x] 2.2 `services/terminal_focus_service.py` and `POST /api/sessions/{id}/focus-terminal`, with a log event
- [x] 2.3 Tests: service, route (200, 404, 409 reasons, 403 remote, CSRF), window host choice

## 3. Web

- [x] 3.1 `useFocusTerminal` in `api/queries.ts`; Open in terminal button and fallback in `TimelineCard`/`TimelineView`; styles
- [x] 3.2 Component tests: button shown, hidden remote and Completed, 200, 409 fallback

## 4. Docs and verification

- [x] 4.1 Update wiki Hooks, Security, API-Routes, Logging, Sessions-Page and the specs; `python scripts/check_docs.py`, `openspec validate session-terminal-focus`
- [x] 4.2 Targeted tests and web build; ui-reviewer at 1440 px against FlowTimeline.html
