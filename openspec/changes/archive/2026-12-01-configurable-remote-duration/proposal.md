# Proposal

## Why

Remote mode turns itself off after a fixed 8 hours. Someone who wants a shorter window, for safety, or a longer one, to cover a full day away from the PC, has to edit code. The Settings page already holds the other tunable durations (AFK and break minutes), so Remote mode's length belongs there too.

## What Changes

The length of a Remote mode session becomes a setting, in whole hours from 1 to 24, with 8 as the default so nothing changes for anyone who never touches it. The Settings page gets a "Remote mode" card with one number field, a Save button and a tooltip, in the same style as the AFK and break fields.

The value is read at the moment Remote mode becomes ready. A new number therefore applies the next time Remote mode is turned on, and a session already running keeps its original expiry.

Today the 8-hour constant is defined twice, once for the timer that turns the gateway off and once for the `expires_at` shown in the UI and the prompt gate. Both would read the one setting, so the countdown the user sees cannot drift from the moment the gateway really closes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `dashboard-settings`: adds a Remote mode duration setting, its range and default, how an invalid value is refused, and that it applies the next time Remote mode turns on.
- `remote-session-control`: Remote mode turns itself off after the configured number of hours (8 by default) instead of a fixed 8.
- `desktop-widget`: the line that says Remote mode "expires after 8 hours" now says after the configured time.

## Impact

- **Backend (`api/app/`):** a validator in `core/`, load and save in `repositories/settings_store.py`, the service and router for `/api/settings`, the settings schema, and `deps.make_remote`. `RemoteGateway` and `PendingDecisions` take their lifetime from the setting instead of each holding its own constant.
- **Frontend (`web/src/`):** the settings types and query hook in `api/`, and a new card on `pages/SettingsPage.tsx`. The comment in `api/types.ts` that says "8 hours" is updated.
- **Docs:** the wiki pages `Backend/Security.md`, `Backend/Live-Sessions-And-Prompts.md`, `Backend/API-Routes.md` and `Services/Gateway.md`.
- **Compatibility:** the settings file gains one optional key. A file without it behaves exactly as before, so no migration is needed.
