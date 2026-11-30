# Design

## Context

The app already has a `useViewportClass` hook returning `narrow` (under 640 px), `medium` or `wide`, which updates live. `Nav` builds its entries from a `PAGES` list that already filters on `remoteOnly` and `localOnly`; `App.tsx` declares the routes. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**
- One definition of "mobile" (the `narrow` class) shared by the nav and the route guard.
- A phone never mounts or fetches the two pages.

**Non-Goals:**
- Removing the now-unreachable card layouts and phone sort control (a separate cleanup).
- Detecting devices by user agent or touch; width alone decides.

## Decisions

- **A `desktopOnly` flag on the `PAGES` entries**, filtered when the viewport is `narrow`, next to the existing `remoteOnly`/`localOnly` filters. Alternative: a separate list for the bottom bar; rejected as a second place to keep in sync.
- **A `DesktopOnly` wrapper component around the two route elements** in `App.tsx`. It reads `useViewportClass`; on `narrow` it renders the notice, otherwise its children. Alternatives: redirect to `/` (silent, and surprising when a desktop window is narrowed) and CSS hiding (the page would still mount and fetch). Rejected for those reasons.
- **Notice content:** heading "`<Page>` is desktop only", the line "Reopen this page on a desktop to view it.", and a `Link` to `/` labelled "Back to Live sessions". Without the link a phone user has nothing to tap besides the nav.
- **Page state is not preserved across a narrow/wide round trip.** The page unmounts when the window goes narrow; filters and an open detail view reset when it widens again. Accepted: a narrow window cannot show the page anyway.

## Risks / Trade-offs

- [Narrowing a desktop window below 640 px hides the page] → Intended; widening restores it.
- [Dead card code stays in the tree] → Noted in the proposal; remove in a follow-up.
- [Tablets in portrait under 640 px lose the pages] → Matches the chosen cut-off.
