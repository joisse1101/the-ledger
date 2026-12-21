## Why

Today the Terminals list and an open session are two separate pages. On a tablet or desktop the user has to go back to the list to switch sessions, the empty list says only "No sessions to show.", and a device that cannot use terminals gets a one-line note or is silently sent to the home page. The redesign in issue 144 shows one shell: a sessions rail on the left and the session on the right on a desktop, a slim strip of status dots that opens as a drawer on a tablet, and explicit screens for the cases where terminals are not available. This change builds that shell and those screens, so the later changes (header, end and resume, tasks, changes tab) have a place to put their parts.

## What changes

- A desktop two-column shell (width 1024 px and up): the sessions rail on the left stays visible beside an open session.
- A tablet shell (640 to 1023 px): a slim strip of status dots on the left edge that opens as a drawer over the session. The phone (under 640 px) keeps today's list page and full-screen session page.
- The route structure becomes nested: one layout route `/terminals` renders the rail and an outlet, with children for "nothing open", `devices` and `:id`. The URLs do not change.
- Empty state "No terminals yet" with a New session button and a "Resume a past session in Manage Sessions" link, and "Pick a session" when sessions exist but none is open.
- Unpaired device screen ("This device isn't paired yet", "Pair this device") and Remote-off screen ("Remote access is off", "Back to Live"). A browser that is not recognised as the PC itself, with Remote mode off, also gets a "Turn on in Settings" link instead of a silent redirect.
- No backend work. The screens use data the app already has.

Covers issue 144: the page-shell part of slice 9 and the device screens of slice 8. The Chat/Changes tabs are change 10; this change builds only the shell and the drawer.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: MODIFIED "Other devices reach portal sessions only while Remote mode is ready" and "Live and recently ended sessions are listed"; ADDED requirements for the two-column shell, the tablet drawer, the empty and pick-a-session states, and the unpaired and Remote-off screens.

## Impact

- `web/src/App.tsx` (route tree), `web/src/pages/TerminalsLayout.tsx`, `TerminalsPage.tsx`, `TerminalViewPage.tsx`, new rail and drawer components under `web/src/components/terminals/`, `web/src/components/AppShell.tsx` (the phone's in-session check), and the page's tests.
- `wiki/contributing/frontend/Terminals-Page.md` and `wiki/contributing/frontend/Shell-And-Theme.md` if the shell notes change.

## Depends on / Unblocks

Depends on: nothing (first change of the series).

Unblocks: terminal-session-header, terminal-session-end-resume, terminal-session-start-limit (the rail and the New session button), terminal-tasks-view, terminal-changes-tab (the tab strip lives in the session column), terminal-list-tags-and-legend (the rail rows).
