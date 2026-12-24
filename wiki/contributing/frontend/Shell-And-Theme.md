# Frontend: shell and theme

This page explains how the app shell (navigation, layout classes, server banner), the Settings page and the light/dark theme are built. Read it before changing them.

> Requirements live in `openspec/specs/responsive-layout/spec.md`. This page describes how the code meets them, not what it must do.

## Shell

Files: `web/src/components/AppShell.tsx`, `Nav.tsx`, `RefreshControl.tsx`, `ServerBanner.tsx`, `ThemeToggle.tsx`.

### Viewport classes

`AppShell` picks a `useViewportClass()` of `narrow`, `medium` or `wide`. It uses matchMedia at 640 and 1024px (`web/src/hooks/useViewportClass.ts`). The boundaries live only in `web/src/lib/breakpoints.ts`.

The stylesheets write `@media (--narrow)`, `(--medium-up)` and `(--wide-up)`. `web/build/mediaAliases.ts`, a PostCSS plugin wired in `vite.config.ts`, swaps those for the real queries at build time.

### Page width

The page area (`main.content`) is capped at 100rem and centred on every page. The header's inner row (`.topbar-inner`) uses the same cap and the same side padding, `--page-gutter-x` in `tokens.css` (the normal `--gutter` on narrow, 1.5rem on medium, 2rem on wide), so brand, page title, tables and the right-hand controls share one left and one right edge on every page. The first and last cells of a table drop their own side padding so table text sits on that edge too.

`--font-heading-1` (1.4rem) is the page title (h1) size. Small text has a floor: `--font-xs` is 12px and `--font-sm` about 13px, raised in rem on wide screens to cancel the 80% desktop root. Chart labels use `MIN_CHART_TEXT_PX` (12) from `web/src/lib/uiScale.ts`. `--danger-text` is the red used on its own tint (the Needs compact chip) and meets 4.5:1 in both themes. `--color-warning` (the Needs you badge and the due-reminder border) also meets 4.5:1 on the page background in both themes. Text and number inputs share the `.field` class in `app.css`.

### Navigation

`AppShell` renders `Nav` as a top bar at medium and wide, or as a fixed bottom tab bar at narrow. At narrow, `viewport !== "narrow"` puts the nav in the header instead. Below wide, links use their short labels (`labelMobile`) and the refresh caption drops its label. The top links are plain tabs with no fill: the active one has a 2px accent underline and the hovered one a faint underline; the bottom bar is one row for any number of tabs. Manage Projects and Manage Sessions are `desktopOnly` entries, so the phone bar (narrow) leaves them out and shows only Live, Overview and, when allowed, Files and Settings (the bar never hides, since no page takes the whole screen); they stay in the top bar at medium and wide.

`DesktopOnly` (`web/src/components/DesktopOnly.tsx`) guards those two pages at their routes: in a narrow window it draws a notice and mounts nothing, so nothing is fetched. For Sessions (`followUps`) it lets `view=followups` through, and its notice also links there. `SessionsPage` then draws only the Follow-ups view, headed "Follow-ups", with no view switch and no session card. The phone's way in is the Follow-ups row that `LiveList` draws above the live sessions, with the number that are Waiting from `useWaitingFollowUpCount`; the way out is the Live tab of the bottom bar.

There is no Terminals entry. An address under `/terminals` falls through to the catch-all route and redirects to Live, as any unknown address does.

### Server banner

`ServerBanner` shows a dismissible-by-retry notice above the page when a query is failing, and keeps the page's last data visible underneath. When the problem is `unauthorized`, `AppShell` instead swaps the whole `<Outlet/>` for `SignInNeeded`, which points back at the printed URL or QR.

## Settings

Files: `web/src/pages/SettingsPage.tsx` and `web/src/pages/FolderListCard.tsx`, route `/settings`.

### Visibility

`Nav` entries can be `remoteOnly` (Files), `desktopOnly` (Projects, Sessions) or `localOnly`. Settings is `localOnly`, so it shows only while `useMeta().data.is_local` is true, meaning a browser on the machine running the app, with or without Remote mode. The page renders `<Navigate to="/">` for any other device, without asking for the settings. The server refuses the routes regardless, so hiding is only UX.

### Which copy this is

`/api/meta` reports `instance: {role, version, commit}`, read from the release manifest by `api/app/core/instance.py`. Version and commit are `null` for a dev copy (a checkout or worktree). `Brand` in `web/src/components/Nav.tsx` draws the app name in the header from `useMeta().data.instance`. A dev copy gets a small `dev` pill (`.dev-pill` in `app.css`) beside the name on every page, so it cannot be mistaken for the installed stable copy. The stable copy has no pill; its version shows as the app name's tooltip (`Version 1.4.0`), and the tooltip is left out when the manifest records no version.

The first card on the Settings page is "About this copy". It is read-only (a heading, a one-sentence summary and a `dl` of Version and Commit, with no button, input or link) and draws from the same `useMeta().data.instance`. `describeInstance` in `web/src/lib/instanceCopy.ts` maps the instance to three states: a `dev` role is a source checkout ("Not versioned", "None recorded"); a `stable` role with a version is the installed release (the version gets a leading "v" only when it starts with a digit, so `pr-98-425056d` shows as it is, and the commit is cut to 7 characters); a `stable` role with no version is an installed release whose `ledger-release.json` could not be read (Version and Commit show "Unknown", with the note "ledger-release.json is unreadable" beside the version, so the state is in words and not only colour). The page renders nothing until the instance data has loaded, so no state is guessed. The `dl` is two columns on desktop and one column at the phone breakpoint (`--narrow`), each label above its value.

The page's main part, after that card, is two folder-list cards, Worktree folders and Scratch folders. Both are the page-local `FolderListCard` component (it shares `SettingsPage.module.css`), given a title, a tooltip, a hint, the folders and the save mutation. Only the worktree card passes a built-in row: `.claude/worktrees` is listed with a "Built in" label and no Remove button. <!-- docs-check: ignore --> Every user folder, in either card, has Remove, and an input adds one. The scratch card starts with `.scratch` (removable) and says that sessions started in `<repo>/<folder>/<name>` count under the repo's project, shown as `scratch <name>`. The scratch card's add input and button are named "Add a scratch folder" and "Add scratch folder", so they stay distinct from the worktree card's "Add a folder" and "Add". The add form appears once the settings have loaded, so an add never replaces a list that has not been seen.

The Settings page also has a "Session status" card with one number, "Quiet after (1 to 240 minutes)", saved on its own by `useSaveQuietMinutes` as `session_status.quiet_minutes` (default 30). It sets when a working session shows the amber Quiet warning.

Every add or remove sends the whole list to `PUT /api/settings` at once: `useSaveSettings` sends `worktree_folders`, `useSaveScratchFolders` sends `scratch_folders`. The controls are disabled and "Saving..." shows while the server re-files sessions. If a folder is refused, its reason shows inline (for a folder already in the other list, the server says so) and the input and list stay as they were. On success the transcripts, session, overview, projects and live queries reload.

### Desktop widget section

The page is a single column of full-width cards (one per topic: Worktree folders, Scratch folders, Desktop widget, Break workouts, Remote mode, MCP keys), the same at every screen size. Each heading or field label carries a `Tooltip` "?" with the longer explanation, so the card shows at most one short sentence. The tooltip text is plain (no inline code), with folder names in quotes.

Next to the folders, a "Desktop widget" card holds the widget's settings. Each Save sends only its own field, and the server saves it without re-filing sessions, so nothing else is reloaded. Each form is `noValidate`, so a rejected number shows the server's reason inline (same as a refused folder) and the typed value stays.

The fields are:

- A number input (1 to 10, 5 until set) for how many projects the widget's Ledger-button tooltip lists. Save sends `{widget: {max_projects}}` (`useSaveWidgetMaxProjects`).
- "AFK minutes (1 to 240)", 30 until set, for how long the widget's AFK switch stays on. Save sends `{widget: {afk_minutes}}` (`useSaveWidgetAfkMinutes`).
- "Break minutes (1 to 240)", 60 until set, in the "Break workouts" block: the minutes of work before the widget opens its break window. Save sends `{widget: {break_minutes}}` (`useSaveWidgetBreakMinutes`).

The projects field follows the saved number until the user types, and saving folders leaves it alone. A new AFK number applies the next time the switch is turned on. A line above the break input says the widget takes a new break length within about 30 seconds.

Below the break input, the "Break workouts" block shows the personal workouts folder's path, which is the ignored `mine` folder under the widget's `workouts` folder, created on first open. An Open folder button (`useOpenWorkoutsFolder`, `POST /api/widget/workouts/open`) opens it. If opening fails, the server's message, which names the folder, shows inline.

### Remote mode section

A "Remote mode" card holds "Remote hours (1 to 24)", 8 until set: how long Remote mode stays on once it becomes ready. Save sends `{remote: {duration_hours}}` to `PUT /api/settings` (`useSaveRemoteDuration`) and reloads nothing. Like the widget fields, the form is `noValidate`, so a rejected number shows the server's reason inline and the stored number stays as it was. The tooltip says a new number applies the next time Remote mode is turned on, because a Remote mode already on keeps its original expiry.

### MCP keys section

The last card, "MCP keys", manages the keys that let an MCP client on another device read sessions through the gateway. The routes are local-only, so `useMcpKeys(isLocal)` asks only on the PC. The list shows each key's name, created time and last used time (`never` when null). Revoke opens a `ConfirmDialog`, and `useRevokeMcpKey` (`DELETE /api/mcp-keys/{id}`) runs only after the user confirms.

A "Key name" field and a Create key button send `useCreateMcpKey` (`POST /api/mcp-keys`). An empty name is refused in the page with "Give the key a name." and sends nothing. A duplicate name comes back as a 422, and its reason shows inline. Nothing is added in either case.

On success `McpKeyDialog` (`web/src/components/McpKeyDialog.tsx`) shows the key once, with a copy button (`navigator.clipboard.writeText`; the codebase has no clipboard helper). It also shows the command `claude mcp add --transport http ledger <gateway>/api/mcp --header "Authorization: Bearer <key>"`, a note that the key won't be shown again, a note that network use needs Remote mode on, and a note that the other device must trust the gateway's certificate. The gateway address is the first address of `useRemoteQr`, read only while the dialog is open and Remote mode is on. Otherwise the command carries the placeholder `https://<this PC's address>:<gateway port>`.

The new key's value lives only in the page's `useState`. It is not in the query cache (`useCreateMcpKey` reloads only the list, which never holds a value), and it is not written to storage. Dismissing the dialog (Done, Esc or a backdrop click) clears it and unmounts the dialog body, so the page cannot show it again.

## Theme

### Choosing and applying

The theme code is `web/src/theme/theme.ts`. It sets `data-theme` on `<html>`, seeded from `localStorage` (guarded try/catch, for private windows etc.) and otherwise from `prefers-color-scheme`. It is applied before React even mounts.

A module-level store, not per-component `useState`, notifies every subscriber via `useSyncExternalStore`. The subscribers are the toggle button and every chart that needs to recolor on theme change. `useViewportClass` uses the same pattern. A live media-query listener keeps the store in sync with the OS if nothing has been explicitly chosen yet.

The theme is chosen per device, not shared server-side. Each browser picks up `prefers-color-scheme` until it toggles the switch itself, then remembers that choice in its own `localStorage`.

### Tokens (`web/src/theme/tokens.css`)

`tokens.css` holds the light and dark CSS variables. The palette (backgrounds, text, brand, borders, feedback, syntax, shadows, inputs) and the font families are a manual copy of `@joisse1101/ui-library`'s theme variables under that library's own names, such as `--bg-main`, `--text-main`, `--brand-accent`, `--brand-text` and `--syntax-keyword`. Provenance and version are in the file's header comment. Components copied from the library therefore work unchanged. <!-- docs-check: ignore -->

The package is **not** a dependency. Refresh by re-copying the variable blocks from the package's `dist/ui-library.css` (not in this repo). <!-- docs-check: ignore -->

App-only tokens with no library equivalent stay alongside:

- The 8-slot categorical palette (`--cat-0`..`--cat-7`). Its slot order is fixed so a chart's `chartColors()` or `themeColors()` (see [Frontend overview](Overview-Page.md)) never has to duplicate a hex value.
- `--muted-ink`.
- `--warn-bg` and `--warn-text`.

### Fonts

Fonts (Figtree, Urbanist, JetBrains Mono) load from Google Fonts via `index.html`, falling back to system fonts offline. The heading, link and code rules in `app.css` mirror the library's `_core_theme.scss`.

Form fields (`.field`, filter buttons, sort select) use the darker `--input-border` token, not `--border-subtle`, so their edges reach 3:1 contrast.
