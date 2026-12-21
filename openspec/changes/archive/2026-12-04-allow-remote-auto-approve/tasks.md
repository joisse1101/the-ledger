# Tasks

## 1. Auto-approve remembers who switched it on (domain)

- [x] 1.1 In `api/app/domain/pending_decisions.py`, store each auto-approve entry as expiry plus owner (`None` for the PC, else a device id). Add `owner` to `set_auto_approve` and an `auto_approve_owner(session_id)` reader. Verify with new cases in `api/tests/domain/test_pending_decisions.py`: the latest switch-on sets the owner and restarts the 8-hour limit, and switching off clears it.
- [x] 1.2 Drop device-owned entries when Remote mode is seen off: in `set_remote_mode(False)`, in `_remote_enabled()` on expiry, and in `set_remote_mode(True)` after it first observes expiry. Make `auto_approve_enabled()` return False for a device-owned entry while Remote mode is off. Verify with tests for switch-off, expiry, off-then-on, a PC-owned entry that survives, and `request_decision()` not approving after expiry.
- [x] 1.3 Add `clear_auto_approve_by(device_id)`, which removes only that device's entries. Verify with a test where entries owned by the PC and by another device stay.

## 2. Paired devices may switch it (backend)

- [x] 2.1 In `api/app/routers/auto_approve.py`, read the `x-ledger-device` header and replace the `is_local` check with `terminal_service.authorize(is_local(request), header)`. Pass the caller to `auto_approve_service.set_enabled`, which records `None` for `local` and the device id otherwise. Verify with route tests (new `api/tests/test_auto_approve_routes.py`, built like `test_terminal_routes.py` with its fakes): the PC is allowed, a paired device with a valid proof and Remote mode ready is allowed, and a token without a proof, a proof with Remote mode off, and an unknown device are each refused with the state unchanged. Extend `api/tests/services/test_auto_approve_service.py` to check the owner is recorded.
- [x] 2.2 Register `deps.decisions.clear_auto_approve_by` with `device_service.on_revoke` where `connect_device_events()` wires the terminal listener. Verify with a test in `api/tests/test_device_routes.py`: revoking a device switches off the auto-approve it set and leaves others on.
- [x] 2.3 In `prompt_service.live_with_prompts`, add `auto_approve_by` (the owning device's name, or null for the PC, for off, or for an unknown id). Verify with a test in `api/tests/test_api_data.py` covering a device owner, a PC owner and a revoked device.
- [x] 2.4 Update `wiki/contributing/backend/Live-Sessions-And-Prompts.md` (who may switch auto-approve, and when a device's switch ends) and `wiki/contributing/backend/API-Routes.md` (the route takes `x-ledger-device`, and `/api/live` has `auto_approve_by`). Run `python scripts/check_docs.py` and verify it passes.

## 3. The switch on paired devices and in the terminal view (frontend)

- [x] 3.1 Add `auto_approve_by: string | null` to `LiveSession` in `web/src/api/types.ts`. Make `useSetAutoApprove` in `web/src/api/queries.ts` send through `deviceAuth.terminalFetch`. Verify in `web/src/api/queries.test.tsx` that the header is sent when a pairing is stored and not sent on the PC, and update the existing 403 test's wording.
- [x] 3.2 In `web/src/components/sessions/AutoApproveControl.tsx`, show the switch when `useTerminalAccess()` is `ready` instead of when `meta.is_local`, keep the read-only caption otherwise, and add the owner's name to the caption and switch ("Auto-approve on (Pixel 8)"). Verify in `AutoApproveControl.test.tsx`: a paired device with Remote mode on gets the switch, an unpaired device gets only the caption, and the owner's name appears.
- [x] 3.3 In `web/src/pages/TerminalViewPage.tsx`, take the terminals row's `session_id`, find that session in `useLive({ auto: true, enabled: ready })`, and render `AutoApproveControl` in the header. Render nothing when the id is null or the session is not live. Verify in `TerminalViewPage.test.tsx`: the switch shows for a live session, is absent with a null session id and for an exited session, and shows the server's message on a refusal.
- [x] 3.4 Update `wiki/contributing/frontend/Terminals-Page.md` (the toolbar switch) and `wiki/contributing/frontend/Sessions-Page.md` (the switch on paired devices, and the owner in the caption). Note in the terminals page that the PC opened through its network address counts as another device. Run `python scripts/check_docs.py` and verify it passes.

## 4. Integration check

- [x] 4.1 Run `cd api; pytest`, `cd web; npm test` and `cd web; npm run build`. Verify each exits with code 0.
