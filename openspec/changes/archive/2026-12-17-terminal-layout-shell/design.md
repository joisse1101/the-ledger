## Context

This change gives the Terminals pages their new shell. Today `/terminals` (`TerminalsPage`, inside `TerminalsLayout`) and `/terminals/:id` (`TerminalViewPage`) are separate routes; the layout holds the heading and the Sessions/Devices tabs, and the session page is outside it. Known from the code: `useViewportClass` gives narrow (under 640 px), medium (640 to 1023) and wide (1024 and up); `useTerminalAccess` returns loading, ready, needs-pairing or unavailable; `AppShell` hides the phone's tab bar while a session is open by matching `/terminals/:id`.

It follows `Terminals.dc.html` (desktop: rail, empty state, session column), `SessionTablet.dc.html` (tablet: empty state, "Terminals" drawer content) and `TerminalStates.dc.html` frames 1 (no sessions), 6 (Pick a session) and 9 (unpaired, Remote off). The header, tasks bar, tabs, end dialog and quick replies drawn in those files belong to later changes.

## Decisions

### Nested route, same URLs

`/terminals` becomes one layout route whose element is the new shell. Its children are: the index (nothing open), `devices`, and `:id`. The static `devices` path wins over `:id` in React Router, as it does now. The URLs do not change, so links from Live and Manage Sessions keep working.

The shell reads the viewport class once. On wide it renders the rail and an outlet side by side. On medium it renders the dot strip and the outlet, with the rail in a drawer. On narrow it keeps today's behaviour, so nothing on the phone is rebuilt here: the index child renders the existing list page, and `:id` renders the full-screen session with the tab bar hidden, as `AppShell` does today. Keeping narrow on the current pages was chosen over a rewrite because the phone has its own change (change 12) and its screens already match the design closely.

Alternative considered: keep two top-level routes and render the rail inside both pages. Rejected because the rail would remount on every switch, losing its scroll position and flashing its rows.

### The rail owns the list; the pages own their content

The rail reuses `useTerminals`, `useLive` and `buildSessionRows` (rows, status and grouping), so tablet and desktop get the same data as the phone cards. The rail rows are plain here: dot, name, time, last line. Tags and legend come in change 12; the header and status words in changes 2 and 3. The shared "New session" flow (the dialog state now inside `TerminalsPage`) moves to a small hook or component so the rail, the empty state and the phone toolbar open the same dialog. Change 4 rebuilds that dialog, so this change only moves it.

### Devices tab and the heading

On wide and medium the Sessions/Devices tabs are dropped: the design shows a "Paired devices" link at the foot of the rail instead. The heading "Terminals" sits at the top of the rail. On narrow the heading and the two tabs stay as they are, because the phone design (`TerminalsPhone.dc.html`) keeps them. This differs from the issue, which says nothing about the tabs; the design file is followed.

### Tablet drawer

The strip is a narrow column of status dots plus a menu button. The drawer is the rail in a modal `<dialog>` slid from the left edge, the same pattern `SessionSheet` uses on the phone (`showModal()`, scrim, Esc closes). Reusing the pattern keeps focus handling and tests alike. The design says Chat and Changes switch as tabs on a tablet; those tabs are change 10.

### Empty state and "Pick a session"

The empty state shows when the list is loaded and empty. The "Pick a session" text shows at the index route when rows exist. "Open <name>" points at the first waiting row in the rail's order (the rail groups waiting sessions first), a simple deterministic rule; the design does not say which one when several wait.

### Device screens, and the PC with Remote mode off

`TerminalsLayout` no longer redirects when access is `unavailable`. It renders a screen with the design's text and a "Back to Live" button. `needs-pairing` renders the pairing screen with a "Pair this device" button linking to `/terminals/devices`; both pages today have an inline sentence, which is replaced.

A conflict with the brief and the existing spec is recorded here. The scope says the PC itself with Remote mode off should see "Turn on in Settings". In the code the PC's own browser (loopback with no forwarding headers, `is_local` in `api/app/core/security.py`) is always `ready`, so it never reaches that screen, and the spec says the PC's browser always has access. The only browser that can show this screen is one the server does not recognise as the PC, for example the PC opened through the gateway's address. The page cannot tell that apart from another device. The decision: the Remote-off screen shows the design's sentence for another device plus a quiet "Turn on in Settings" link to `/settings`, so a PC user on the gateway address has a way forward. The access rule is not changed. This is a small departure from the design, which draws two separate messages.

## Risks and open items

The two-column layout needs the session page to stop assuming it owns the whole window (its own header, keyboard-inset style, fixed heights). Checked in the code: `TerminalView.module.css` sets the view height for the full page; this has to become "fill the column". Checked only by reading, to be confirmed by resizing a real browser, as `web/CLAUDE.md` says there is no end-to-end harness.

The rail and the session each poll (`useTerminals` every three seconds, the socket for the session); the rail adds no polling beyond what the list does today.

Open question for the user: none that blocks the build.
