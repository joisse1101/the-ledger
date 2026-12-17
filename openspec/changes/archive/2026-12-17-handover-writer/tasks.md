## 1. Fix outside the change

- [x] 1.1 Make the MCP `list_sessions` tool return the typed status fields; both failing tests pass

## 2. Setting

- [x] 2.1 Add `core/handover_settings.py`, store, service, router and schema for `handover.after_minutes`; tests
- [x] 2.2 Settings card control with the plan-usage note; Vitest

## 3. Status

- [x] 3.1 Add `handover_is_current`, set `handed-over` in the live snapshot and the Timeline rule; tests
- [x] 3.2 Add the `handover_failures` table and store functions; tests

## 4. Writer

- [x] 4.1 Add `services/handover_service.py` (select, Sonnet call, memory file, failure, retry); tests with a fake model and a throwaway memory folder
- [x] 4.2 Add `handover_loop.py` and start it in the lifespan; tests

## 5. Routes

- [x] 5.1 Add the retry route and the resume-from-handover route, local only; route tests with a fake host

## 6. UI

- [x] 6.1 Failed-handover state with Retry, Resume from handover button on cards with a handover; Vitest
- [x] 6.2 Run ui-reviewer at 1440 px against the design files and fix

## 7. Docs and verification

- [x] 7.1 Update wiki pages and specs; run `python scripts/check_docs.py` and `openspec validate handover-writer`
- [x] 7.2 Run the targeted tests
