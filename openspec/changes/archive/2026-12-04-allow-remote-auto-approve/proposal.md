# Proposal

## Why

Auto-approve (the per-session switch that answers a live session's plain permission prompts on its
own) can only be switched from the PC's own browser. When the user is away from the PC on a device they
have already paired for terminals, they can watch a session in the browser terminal but cannot let it
carry on unattended. Pairing already proves the device is the user's, so it is a strong enough gate for
this switch too.

## What Changes

- A paired device that proves its key, while Remote mode is ready, SHALL be able to switch
  auto-approve on and off for a live session. A request with only the access token, or with Remote
  mode off, is still refused.
- The browser terminal's toolbar gets the auto-approve switch for the Claude session that terminal
  runs, on paired devices and on the PC. The switch on the Sessions page stays as it is.
- Auto-approve that a paired device switched on ends when Remote mode turns off (switched off or
  expired), and when that device is revoked. Auto-approve the PC switched on keeps today's limits
  (8 hours, backend restart, session no longer live).
- The app shows which device switched auto-approve on, next to its "on" state.
- Opening the dashboard on the PC through its network address goes through the gateway, so it counts
  as another device and needs pairing, as for terminals today. Nothing changes here; it is noted so
  the behaviour is expected.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `remote-session-control`: the "A live session can auto-approve its plain permission prompts"
  requirement changes who may switch it (the PC, or a paired device with a proof while Remote mode is
  ready), and when a device-set switch ends. The "Auto-approved prompts are visible" requirement adds
  which device switched it on.
- `device-pairing`: the "Only the PC revokes other devices" requirement adds that revoking a device
  ends the auto-approve it switched on.
- `browser-terminal`: the terminal view offers the auto-approve switch for the session it runs.

## Impact

- Backend: `api/app/routers/auto_approve.py` (the access check), `api/app/domain/pending_decisions.py`
  (who switched it on, ending with Remote mode), `api/app/services/auto_approve_service.py`,
  `api/app/services/prompt_service.py` (live payload gains who switched it on), a revoke listener
  wired like the terminal one.
- API: `POST /api/sessions/{id}/auto-approve` accepts the `x-ledger-device` header. `/api/live` rows
  gain `auto_approve_by` (additive).
- Frontend: `web/src/api/queries.ts` (`useSetAutoApprove` sends the device proof),
  `web/src/components/sessions/AutoApproveControl.tsx`, `web/src/pages/TerminalViewPage.tsx`,
  `web/src/api/types.ts`.
- Docs: `wiki/contributing/backend/Live-Sessions-And-Prompts.md`, `wiki/contributing/backend/API-Routes.md`,
  `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/frontend/Sessions-Page.md`.
- The desktop widget is unaffected: it talks to the backend on loopback and ignores the new field.
