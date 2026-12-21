# Tasks

Backend commands run from `api/` with `.venv\Scripts\python.exe -m pytest`. Frontend commands run from `web/`.

## 1. Store and validate the setting

- [x] 1.1 Add `api/app/core/remote_settings.py` with `DEFAULT_REMOTE_HOURS = 8`, `MIN_REMOTE_HOURS = 1`, `MAX_REMOTE_HOURS = 24` and `validate_remote_hours`, which rejects a bool, a non-integer and an out-of-range number with the same wording as the other validators. Verify with new tests in `api/tests/core/` covering 0, 1, 24, 25, `True`, `1.5` and `"3"`.
- [x] 1.2 Add the `remote_mode_hours` key to `api/app/repositories/settings_store.py`: load (default 8, with a logged warning when the stored value is invalid), save, and the field on `_Loaded`. Verify with tests in the existing settings-store test file: default when the file is missing or the value is invalid, a saved value survives a reload, and saving it keeps every other key.
- [x] 1.3 Add `get_remote_mode_hours()`, `get_remote_mode_seconds()` and a validated save path to `api/app/services/settings_service.py`, accepting an optional `raw_remote_hours` in `save_settings` and validating it before anything is written. Verify with service tests that a bad value raises `InvalidInput` and leaves the stored number and the other settings unchanged.
- [x] 1.4 Add the `remote: { duration_hours }` group to `api/app/schemas/settings.py` and `api/app/routers/settings.py` (GET body and an optional `remote` part on PUT, with an unchecked value like the widget part). Verify with route tests that GET returns 8 by default, PUT saves and returns the new number, a bad number returns 422 with the reason, and a non-local request is refused with 403 even with a valid token.
- [x] 1.5 Update `wiki/contributing/backend/API-Routes.md` for the new `remote` group and run `python scripts/check_docs.py` from the repo root. Verify it exits 0.

## 2. Make Remote mode use the setting

- [x] 2.1 Change `RemoteGateway` in `api/app/infra/remote_gateway.py` to take a function returning the lifetime in seconds, call it once in `_become_ready`, schedule the expiry with that value and pass it to `on_ready`. Remove its own `REMOTE_MODE_TTL_SECONDS`. Update the fakes and call sites in `api/tests/infra/test_remote_gateway.py` and `api/tests/test_api_data.py`. Verify with a new gateway test that a lifetime of 2 hours schedules the expiry at 2 hours and hands the same number to `on_ready`.
- [x] 2.2 Change `PendingDecisions.set_remote_mode` in `api/app/domain/pending_decisions.py` to take the lifetime when enabling, and remove its constructor argument `remote_mode_ttl` and its own `REMOTE_MODE_TTL_SECONDS`. Update `api/tests/domain/test_pending_decisions.py`. Verify that `expires_at` and the point where the gate closes both follow the lifetime passed in.
- [x] 2.3 Give `deps.make_remote` a `lifetime_seconds` parameter that `cli.py` and `main.py` fill with `settings_service.get_remote_mode_seconds` (`deps` may not import `services`), and call `decisions.set_remote_mode(True, lifetime)` from `on_ready`. Verify with an API-level test that saving 2 hours and then turning Remote mode on makes `/api/meta` report `expires_at` 2 hours ahead, and that saving 5 hours while Remote mode is on leaves that `expires_at` unchanged. Run `pytest` from `api/`, including `tests/test_layers.py`, and confirm it passes.
- [x] 2.4 Update `wiki/contributing/backend/Security.md`, `wiki/contributing/backend/Live-Sessions-And-Prompts.md` and `wiki/contributing/services/Gateway.md` where they say 8 hours, and the 8-hour mention in the header of `Start-Ledger.ps1`. Verify with `python scripts/check_docs.py` (exit 0) and a search that no "8 hours" remains that describes a fixed Remote mode length.

## 3. Settings page card

- [x] 3.1 Add `remote: { duration_hours: number }` to the settings type in `web/src/api/types.ts` and update its "8 hours" comment. Add `useSaveRemoteDuration` to `web/src/api/queries.ts`, modelled on `useSaveWidgetBreakMinutes`. Verify with a test in `queries.test.tsx` that it sends `{ remote: { duration_hours } }` as a PUT and refreshes the settings.
- [x] 3.2 Add a "Remote mode" card to `web/src/pages/SettingsPage.tsx`: a labelled number field "Remote hours (1 to 24)" with a Save button, a tooltip saying a new number applies the next time Remote mode is turned on, and the server's reason shown inline on error. Verify with tests in `SettingsPage.test.tsx`: the field shows the saved number, saving sends the new number, a rejected value shows its reason, and the stored number is unchanged afterwards.
- [x] 3.3 Update `wiki/contributing/frontend/Shell-And-Theme.md` or the page that documents the Settings page if one exists, and run `npm test` and `npm run build` in `web/`. Verify both exit 0, and run `python scripts/check_docs.py` to confirm exit 0.

## 4. Integration check

- [x] 4.1 Run `pytest` and `pytest ../scripts/tests` from `api/`, `npm test` and `npm run build` in `web/`, and `python scripts/check_docs.py` from the repo root. Verify every command exits 0 and `openspec validate configurable-remote-duration --strict` passes.

## Workflow follow-up

- Archive the change once review is complete; the archive step folds the three delta specs into `openspec/specs/`.
