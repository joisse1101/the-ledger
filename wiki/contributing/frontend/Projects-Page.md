# Frontend: projects page

This page explains how the Projects page (titled "Manage Projects", like its navigation label) is built: the project list, the detail panel under it, and delete. Read it before changing them.

> Requirements live in `openspec/specs/web-dashboard/spec.md`. This page describes how the code meets them, not what it must do.

## Where the code is

- `web/src/components/projects/ProjectsList.tsx` is the list.
- `web/src/components/projects/ProjectDetailPanel.tsx` is the panel.
- `web/src/pages/ProjectsPage.tsx` is the page.

## Desktop only

The `/projects` route in `web/src/App.tsx` is wrapped in `web/src/components/DesktopOnly.tsx`. Under 640px (the `narrow` class from `useViewportClass`) it renders a notice instead of the page: "Projects is desktop only", "Reopen this page on a desktop to view it." and a link to `/` labelled "Back to Live sessions". The page is not mounted there, so it requests no data. It returns, with its filters and selection reset, when the window widens; the width cut-off is the only test, not the device. `Nav` also leaves the Projects entry out of the phone bar.

## The list

`ProjectsList` renders every field from `useProjects()` through the same `ResponsiveList` the Sessions lists use. The fields are:

- Name and path.
- Trust.
- Last session.
- Version.
- Last cost (right-aligned).
- Last start.
- Lines +/- (right-aligned).
- MCP servers.

It is a selection-only list (`selectedPath`/`onSelect`, `row-selected` class). A row click selects on every device and never deletes.

### Selection in the URL

Like Sessions, the selection lives in the URL (`?project=<path>`, via `useSearchParams` in `ProjectsPage`), so a reload or shared link reopens it. A `?project=` that is not a known project (deleted, or stale) is dropped once the list has loaded.

### Source, Issues and PRs columns

`ProjectsList` also joins in `useProjectRepos()` (`GET /api/projects/repos`) by path to fill the Source, Issues and PRs columns. It is its own query so the table never waits on `git` or `gh`. Anything unknown shows `--`.

Source is a new-tab link to the repo's web page. Its click stops propagation so it does not toggle the row. On a narrow card, where the card is itself a button, it is plain text via the column's `renderCard`.

### OpenSpec and Docs columns

`ProjectsList` joins `useProjectInitStatus()` (`GET /api/projects/init-status`) by path to fill the OpenSpec and Docs columns after PRs. Like repo info it is its own query with the same 300 s stale time (`PROJECT_REPOS_STALE_MS`), so the table never waits on the toolkit's check. Both columns are low priority, so narrow layouts drop them first.

One map, `INIT_STATUS_LABELS`, turns each status into text: Up to date, Outdated, Not set up, Unknown, and for `not-applicable` "No OpenSpec" (OpenSpec column) or "No wiki" (Docs column). A project with no entry, a query still loading and a failed request all show `--`, with the rest of the table intact. The refresh mutation (`useRefresh`) invalidates the init-status key together with the repos key, and stays pending until both refetches settle.

## The detail panel

The page renders `ProjectDetailPanel` under the list with `key={project.path}`. That resets its time range (`TimeRangeSelector`, default "All time") for every newly selected project, so a fresh query never shows the previous project's charts. Selecting a project scrolls the panel into view.

The panel feeds `useOverview(range, {project, groupBy: "worktree"})` into `GroupDonutChart`, `GroupBarChart` (both `groupLabel="worktree"`) and `ActivityLineChart`. For an empty range it says no sessions were found. These charts are described in [Frontend overview](Overview-Page.md).

A session counts under its worktree (`wt <name>`) when it ran in a Claude Code worktree, and otherwise under the last branch recorded in its transcript. The Branches and Worktrees counts sit in the stat grid's Volume group.

When the most expensive or cheapest session has an estimated cost, a short note under the stat grid explains the asterisk (`CostEstimateNote`, described in [Frontend overview](Overview-Page.md)).

The panel title is an h2, so the panel passes `headingLevel={3}` to `GroupBarChart` and `ActivityLineChart`. Their titles are h3 headings under it.

The panel's "Open project" link uses the same URL as Source. It sits left of Delete, with clear space between them, and, unlike Delete, shows on every device.

### Init status section

The panel reads the same `useProjectInitStatus()` query. When any block of the project is `stale` or `missing`, it shows an "Init status" section (h3) with an "OpenSpec" and a "Docs" sub-list (h4). Each line is the file, the section in parentheses when it has one, and the state. A command with no stale or missing block gets no sub-list, and the whole section is hidden when neither has one. It is not gated on `is_local`, because it only reads.

## Delete

The panel owns delete. A "Delete project" button, shown only when `useMeta().is_local` (the API refuses remote deletes anyway), opens a `ConfirmDialog` naming the exact path and that it cannot be undone. The dialog is titled "Delete <project name>?" and its confirm button says "Delete project".

Confirming calls `useDeleteProject`. Its `onSuccess` already invalidates the `projects`, `transcripts` and `overview` queries, and the panel's `["overview", ...]` query key shares that prefix. On success the page clears `?project=`. On failure the error stays in the dialog and the confirm button becomes "Retry".
