## 1. API: status model

- [x] 1.1 Add `api/app/domain/session_status.py`: `SessionStatus` enum, `status_from_registry`, precedence, labels; unit tests over the full table
- [x] 1.2 Parse `waitingFor` into `ClaudeSession.waiting_for` in `claude_sessions.py`; test
- [x] 1.3 Quiet: newest mtime of transcript and subagent transcripts, threshold from settings; in `live_snapshot.py`; tests with injected clock and mtimes
- [x] 1.4 `/api/live` items gain `status`, `status_label`, `status_raw`, `waiting_for`, `quiet_minutes`; relay prompt sets `needs-you` in `prompt_service`; tests
- [x] 1.5 MCP `list_live_sessions` description and output; test

## 2. API: Quiet setting

- [x] 2.1 Validate, store, serve and save `session_status.quiet_minutes` (settings core, store, service, router, schema); tests

## 3. Clients

- [x] 3.1 Web types, `LiveList.tsx` (badge, label, Quiet line, no raw word), `terminalRows.ts`, other readers of `status`; tests
- [x] 3.2 Web Settings page: Session status section with the Quiet number; tests
- [x] 3.3 Widget types, `view.ts` tints and icons, styles; tests

## 4. Docs and verification

- [x] 4.1 Update wiki pages and specs touched; run `python scripts/check_docs.py`
- [x] 4.2 Run Python tests, web test and build, widget test and build, one at a time
- [x] 4.3 Run ui-reviewer against `SessionStatuses.html` and fix findings
