# Proposal

## Why

The Projects and Sessions management pages carry too much information to work on a phone, and their narrow-screen layouts do not fix that. They should be desktop-only, so a phone user sees a clear message instead of a cramped page.

## What Changes

- The bottom navigation bar on narrow screens (under 640 px) no longer lists Projects or Sessions. Medium and wide screens keep both entries.
- Opening `/projects` or `/sessions` on a narrow screen (typed address, bookmark, shared link) shows a notice instead of the page: "`<Page>` is desktop only", "Reopen this page on a desktop to view it.", and a link back to Live sessions.
- The notice follows the window width live: narrowing a window shows it, widening brings the page back. On a narrow screen the page is not mounted, so it fetches nothing.
- The card layouts for the Projects and All sessions lists, and the phone sort control, can no longer appear. Their requirement is dropped from the spec; the code is left for a later cleanup.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `responsive-layout`: the list-card requirement now covers only the Live list on narrow screens; the navigation requirement lists only the pages that work on a phone; Projects and Sessions are added as desktop-only on narrow screens.
- `web-dashboard`: the "three pages with persistent navigation" requirement gains an exception for Projects and Sessions on narrow screens.

## Impact

- `web/src/components/Nav.tsx` (hide the two entries on narrow) and `web/src/App.tsx` (wrap the two routes), plus a new `DesktopOnly` component and its tests.
- `wiki/contributing/frontend/Shell-And-Theme.md`, `Projects-Page.md` and `Sessions-Page.md` updated in the same change.
- No API, dependency or data changes.
