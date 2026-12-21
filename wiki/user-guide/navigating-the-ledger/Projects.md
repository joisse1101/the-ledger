# Guide: Projects

Browse every project you have used Claude Code in, open a project's charts, jump to its repository and delete a project you no longer want.

## Browse the list

1. Open **Manage Projects** in the top bar (it is labelled Projects on a phone).
2. Read one row per project. The columns include Name, Path, Source, Issues, PRs, OpenSpec, Docs, Trusted, Last Session, Version, Last Cost, Last Started, Lines +/- and MCP Servers.
3. Read a `--` as "not known". Issues, PRs and Source need `git` and the GitHub CLI signed in on the PC. Without them they stay `--`.
4. Click the host name in the Source column to open the repository's web page in a new tab.
5. If the list is empty it says "No Claude projects found."

## Read the OpenSpec and Docs status

The OpenSpec and Docs columns say how current a project's OpenSpec and documentation files are against the templates of the Claude Code toolkit's `/jois-init:*` commands.

- **Up to date**: every block matches the current template.
- **Outdated**: some blocks are stale or missing. Open the project's panel to see which ones, under **Init status**, then rerun the matching `/jois-init:*` command in that project.
- **Not set up**: the project has not been through that command yet.
- **No OpenSpec** or **No wiki**: the project has no OpenSpec folder, or no wiki, so the check does not apply.
- **Unknown**: the check could not run or its answer could not be read.
- `--`: the status has not loaded yet, or the request failed.

The check is a script the toolkit installs. Without the toolkit (or with a version that has no check), every project reads **Unknown**. The Ledger only reads: it never changes a project. The **Refresh** button reruns the check, and the answer is otherwise kept for five minutes (one minute while any project reads Unknown, so a fresh toolkit install shows up quickly). The **Init status** section shows on every device.

## Open a project's charts

1. Click a project's row. Its panel opens directly below the row.
2. Pick a time range with the same buttons as the [Overview](Overview.md). A range with nothing in it is disabled.
3. Read the charts. They group sessions by work stream. A work stream is a worktree (shown as `wt <name>`, a worktree being a separate working copy of one repository), a scratch run (shown as `scratch <name>`, a throwaway run in a folder such as `.scratch`) or else the git branch. A scratch run never merges with a worktree or a branch of the same name. See [Settings](Settings.md) to make the Ledger count worktree folders and scratch folders under their repository.
4. Click the row again to close the panel. You can open several panels at once.
5. Copy the page address to reopen the same panels later. Which panels are open is kept in the address.

## Open the repository

1. Open a project's panel.
2. Click **Open project**. It appears only when the project has a remote repository.

## Delete a project

Only a browser on the PC that runs the Ledger shows this button.

1. Open a project's panel.
2. Click **Delete project**.
3. Read the confirmation, titled "Delete <project name>?". It says it removes the project from `~/.claude.json` and deletes its session transcripts.
4. Click **Delete project** to confirm, or **Cancel** (listed first) to keep everything. If the delete fails, the confirm button reads **Retry**.
5. Know that deleting cannot be undone.

## Checked and unchecked

- Checked: column headers, button names, the empty message and the confirmation wording against `ProjectsList.tsx`, `ProjectDetailPanel.tsx` and `ProjectsPage.tsx`.
- Checked: the Cancel button's name against `ConfirmDialog.tsx`.
- Unchecked: the page was not clicked through in a running browser.

## More detail

- [Frontend: projects page](../../contributing/frontend/Projects-Page.md) explains how the page is built.
- `openspec/specs/web-dashboard/spec.md` holds the requirements.
