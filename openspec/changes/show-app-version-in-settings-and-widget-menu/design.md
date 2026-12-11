# Design

## Context

See proposal.md. `/api/meta` returns `instance: { role: "stable"|"dev", version, commit }`; `useMeta()` already feeds the Settings page. An unreadable release file gives role `stable` with null version and commit (`api/app/core/instance.py`). The widget knows its own role from its config (release manifest present or not), reads `/api/meta` in `widget/src/main/api.ts`, and its More menu is a separate window whose page (`menuApp.ts`) receives pushed state over the preload bridge (as AFK and opacity are) and reports its own height.

## Goals / Non-Goals

**Goals:** show copy kind, version and commit in two places; three clearly worded states; no backend change.

**Non-Goals:** branch or commit for a checkout; making the menu line interactive; changing the brand-name tooltip.

## Decisions

- **State from role and version.** `dev` is a checkout; `stable` with a version is installed; `stable` with no version is unreadable. A small pure function in each of web and widget maps `InstanceInfo` to the wording, so it can be unit-tested. Alternative: a new backend field for the state. Rejected: it duplicates what role and version already say.
- **Settings card** is a plain card with a description list (`dl`), placed before the existing cards, using the existing card styles; labels stack via the page's phone breakpoint. The unreadable note is text beside the value, so state never depends on colour.
- **Display format.** The release builder writes the version without a "v" (`1.4.0`, or `pr-98-425056d` for a PR build) and the full commit. The helpers add "v" only when the version starts with a digit, and cut the commit to 7 characters. Both web and widget use the same rule.
- **Widget gets the version from main, not the page.** Add `fetchInstance()` to the widget `Api` (reads `/api/meta`; null on failure), and cache the last instance it saw. Main pushes `{ role, version, commit }` on a new menu channel: at once on open with the cached value (or none yet), then again when the fetch finishes. The role comes from the widget's own config (`config.role`), so a checkout reads correctly with the backend down; if the backend's role differs, the config's role wins for the "Installed"/"Checkout" word. The menu page cannot fetch for itself (its CSP is `default-src 'none'`).
- **First open.** `menuWindow.ts` creates the window on first use and replays only the cached AFK and opacity on `did-finish-load`. It gets a `sendInstance` and a cached `lastInstance`, replayed there, so the first push is not lost.
- **Matches the approved canvas** (Settings, Settings phone, Desktop widget and Widget usage boards; the phone card is one column with each label above its value, the desktop card two columns): the widget line is a dot (filled green when installed, an empty ring for a checkout, so shape as well as colour tells them apart), the kind in muted text, then the version in the monospace font, after a `separator` rule; the tooltips read "Installed copy, v1.0.0, commit 4491750", "Source checkout, not the installed release" and "Installed copy, its release file could not be read"; the Settings note reads "ledger-release.json is unreadable". The canvas gives the line `role="note"`; we use `role="none"` because a note is not a valid child of a menu.
- **The line is a non-focusable element after `#status`** with no tabindex. `.menu` has `role="menu"`, so the rule is `role="separator"` and the line is `role="none"`. Its `title` holds the short commit for an installed copy. Text colour is the existing muted token (about 6:1 light, 7.6:1 dark). Long text is ellipsised with the full text in `title`.
- **Height:** the line is in the `.menu` flow, so `reportHeight()` counts it, and the page calls it again whenever the line's text changes. `INITIAL_HEIGHT` in `menuWindow.ts` and its comment are updated for the extra row.

## Risks / Trade-offs

- [Version is stale if the backend restarts into a new release while the menu is open] → refetch on every open; the menu is short-lived.
- [Text lengthens the 240px menu] → short strings, `text-overflow: ellipsis` with the full text in `title`.
- [Height changes after the menu is visible when the fetch finishes] → the cached value is shown at once, and the line has a fixed one-row height whatever its text.
