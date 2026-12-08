# Design

## Context

See proposal.md (Why) for the problem. A session is placed in a project in three places today, and
each one works the same way for worktrees:

- **At scan time**, `api/app/repositories/db/scanner.py` sets `project` and `worktree` from the
  session's first working directory through `parse_worktree` (`api/app/core/worktrees.py`).
  Without a match, it falls back to the last folder of the working directory.
- **For membership and delete**, `paths.project_folder` maps a transcript to its project's
  `~/.claude/projects/` folder name. For a worktree session it strips the worktree's sanitized suffix
  from the transcript's folder (`repo_folder_of_worktree`).
- **For the durable history**, `history.correct_worktree_rows` reconciles stored rows from their
  recorded `cwd` at every start and on every save of the worktree-folder list.

`parse_worktree` matches `^<repo>/<folder>/<name>(/|$)` with a lazy repo group, so the leftmost
listed folder in the path wins. Sanitizing turns every character other than an ASCII letter or
digit into `-`, so a transcript folder name cannot be turned back into a path. That is why
membership strips a known suffix instead of parsing the name.

## Goals / Non-Goals

**Goals:**

- Treat a scratch session through the same three paths as a worktree session, with one matcher
  deciding which kind a path is.
- Keep existing worktree behaviour and every current label unchanged.

**Non-Goals:**

- No scratch filter on the Sessions page, and no `scratch` field in session JSON or MCP tool
  output. The project name in those responses becomes correct on its own. A filter can follow if
  it is ever needed.
- No hiding or excluding of scratch sessions from counts. That was option 3 in the exploration and
  was not chosen.
- No change to how the terminal pages create or recognise worktrees.

## Decisions

### One matcher for both lists, leftmost folder wins

Add `parse_placement(cwd, worktree_folders, scratch_folders)` to `api/app/core/worktrees.py`. It
returns `Placement(kind, repo_root, name, folder)`, where `kind` is `worktree` or `scratch`, or
`None` when nothing matches. It builds one regex from both lists, longest folder first, with the
same lazy repo group, and reads the kind from which list the matched folder came from. The
specs' precedence rule (the folder closer to the repo root wins) then follows from the regex.
Overlap is impossible, because validation keeps a folder out of both lists.

The alternative was two passes, worktree first and then scratch. That gets
`<repo>/.scratch/mock-app/.trees/fix` wrong: today's worktree regex would read it as worktree `fix`
of the repo `<repo>/.scratch/mock-app`.

`parse_worktree` stays as it is for the terminal code, which only cares about worktrees.

### A separate `scratch` column, not a reused `worktree` column

Add `scratch TEXT NOT NULL DEFAULT ''` to the shared `transcripts` table shape. `ledger.db` is
rebuilt every start. `history.db` gets the column through the existing additive `ALTER TABLE` list
in `connection.ensure_history_schema`. `project` is set to the repo's name for both kinds, and at
most one of `worktree` and `scratch` is non-empty.

Reusing `worktree` with a kind flag was rejected. `worktree` already feeds the Sessions page filter,
the Overview "worktrees" figure, the session JSON and the MCP tools, so scratch names would leak
into all of them as fake worktrees.

### Membership maps the transcript folder by prefix, not suffix

Claude Code names a scratch session's transcript folder after where the session started. That can
be deeper than the run (`.scratch/perm-check/cases/ctl-a`), so the worktree trick of stripping a
known suffix does not work. Add `repo_folder_of_scratch(folder, scratch, scratch_folders)` to
`api/app/repositories/db/paths.py` instead. It finds the first occurrence of
`sanitize("/<scratch folder>/<scratch>")` that ends the name or is followed by `-`, and returns the
part before it. When no listed folder fits, `project_folder` falls back to parsing `cwd`, as it does
for worktrees. `project_folder` gains a `scratch` argument, and its callers (`ClaudeTranscript`
and the `_member_rows` and delete queries) select the new column.

### One reconcile pass for both columns

Replace `history.correct_worktree_rows` with `correct_placement_rows`, which reads both lists once
and sets `(worktree, scratch, project)` per row in one pass:

- A row whose stored worktree still maps through its transcript folder keeps it, as today.
- A row whose stored scratch run still maps through its transcript folder keeps it.
- Otherwise the row is re-placed from `cwd` with `parse_placement`.
- With no match, a row that had a worktree or scratch run reverts to that name as its project.

One pass keeps the result independent of the order the two lists are applied in. A second pass
changes nothing.

### Settings: a `scratch_folders` key whose absence means the default

`settings_store` reads `scratch_folders`. A missing key yields `(".scratch",)`, and a present list,
even an empty one, is used as saved, so a removed default stays removed. `GET /api/settings` adds
`scratch_folders` in the same `{path, built_in}` shape as `worktree_folders`, always with
`built_in: false`. `PUT` accepts an optional `scratch_folders`. Validation reuses `normalize_folder`
and rejects a folder that is in the other list. That list is the one sent in the same request, or
else the saved one.

`settings_service` applies either list the way it applies worktree folders today, under
`refresh.lock`: save, `correct_placement_rows`, then `snapshot.refresh()`. Saving both lists in one
request reconciles once.

### Charts and the Projects list

In `overview_stats.GROUP_KEYS["worktree"]`, return `scratch <name>` when `scratch` is set. Worktree
and scratch are exclusive, so the order of the two checks does not matter. `scanner.scan_projects`
skips a `~/.claude.json` entry that `parse_placement` matches, of either kind, not only worktrees.

### Frontend: extract the folder-list card

`SettingsPage.tsx` already has the worktree-folder card. A second list is the second real use, so
extract a `FolderListCard` component with a title, a hint, an items list, add and remove
callbacks, and an error. Use it for both lists. Only the worktree list passes built-in rows.
`types.ts` and `queries.ts` gain `scratch_folders`.

## Risks / Trade-offs

- [The prefix search mis-maps a repo whose own path contains the sanitized scratch segment, such
  as a repo folder named `x.scratch-y`] → Only the first occurrence followed by the run name is
  taken, and the result is used only when it is a known transcript folder. Otherwise the `cwd`
  fallback applies. A test covers a repo name with dashes.
- [On upgrade the default `.scratch` merges fake projects at once, so the user's Overview numbers
  change without them touching Settings] → This is the point of the change. The Settings page shows
  the list, and removing `.scratch` restores the old numbers.
- [A live session with no transcript row yet still shows the last folder as its project for the
  first refresh] → The same gap already exists for worktrees. It closes at the next snapshot
  refresh.
- [Scanning `cwd` against a longer regex on every transcript] → The regex is cached per folder
  tuple, as today, so the cost is unchanged in practice.

## Migration Plan

The change is additive. On the first start after upgrade:

1. `ensure_history_schema` adds the `scratch` column to `history.db`.
2. `correct_placement_rows` places existing rows in the default `.scratch` folder.
3. The snapshot rebuilds.

Rolling back to an older build is safe. It ignores the extra column and the `scratch_folders` key,
and its own worktree reconcile leaves `scratch` untouched.
