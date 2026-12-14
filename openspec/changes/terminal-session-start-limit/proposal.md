# Proposal: terminal-session-start-limit

## Why

The Terminals page lets a person start a session and resume one, but it never says how many sessions may run, does not stop the buttons at the limit, and starts every session in "Ask each time" mode. The start also shows nothing until the server answers, and a failure appears as an error line that loses the person's choices. This change covers slices 4 and 5 of issue 144, and the `running`, `max_running` and `permission_mode` fields of slice 1.

## What Changes

- The terminals list response gains `running` and `max_running`.
- New session and every Resume are disabled at the limit, with the sentence "You have reached the limit of running sessions. End one to start another." On the PC it is followed by a "Change the limit in Settings" link; below the limit the page says "N of M sessions running on this PC".
- Settings gets the fragment `#terminals`, so the link can open that section.
- The start request accepts a separate `permission_mode` (`default`, `acceptEdits`, `plan`, `bypassPermissions`); `mode` stays new or continue. The host passes it to the session at start. `bypassPermissions` is refused from any device but the PC.
- The New session dialog offers project, worktree (Project folder, existing, "+ new...") and "Ask before" with the four mode names; it starts new sessions only. The phone sheet has the same fields without Auto-approve.
- "Ask nothing" is renamed "Auto-approve" in the mode picker and everywhere a mode is named.
- A row appears the moment Start is pressed ("Starting...", spinner, Cancel). A failed start reopens the dialog with the choices and one sentence of reason.

No breaking change: a start request without `permission_mode` behaves as today.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: limit display and disabled controls, `permission_mode` on start, the New session dialog and phone sheet, the pending and failed-start rows, the mode names. Five existing requirements are modified; the rest are added.
- `dashboard-settings`: one added requirement, the `#terminals` fragment.

## Impact

Backend: `api/app/schemas/terminals.py`, `api/app/routers/terminals.py`, `api/app/services/terminal_service.py`, `api/app/terminal_host/server.py` and `sessions.py`, with tests. Frontend: `web/src/pages/TerminalsPage.tsx`, `SettingsPage.tsx`, `web/src/components/terminals/` (`NewSessionSheet`, `ModePicker`, `ModeIcon`, `PhoneSessionList`), `web/src/components/sessions/` (Resume controls), `web/src/api/queries.ts` and `types.ts`. Wiki pages for the Terminals page, API routes, and live sessions.

Depends on: terminal-layout-shell, terminal-session-header, terminal-session-end-resume (the rail and the Resume bar the limit rules disable).

Unblocks: terminal-list-tags-and-legend (its phone limit banner reads the text and counts added here), terminal-missing-worktree (reuses the failed-start sentence for a missing folder).
