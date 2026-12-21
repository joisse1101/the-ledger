# Guide: Settings

See which copy you are running, change how the dashboard groups worktree and scratch sessions, how the desktop widget behaves and which MCP keys exist.
The Settings page appears only in a browser on the PC that runs the Ledger. On any other device it is hidden and the address sends you home.

## Open the page

1. Open the dashboard on the PC that runs the Ledger.
2. Click **Settings** in the navigation.

## See which copy you are using

The first card, **About this copy**, tells you which copy of the Ledger is running. It is read only.

1. Open **Settings** and read the sentence under **About this copy**.
2. Read **Version** and **Commit** below it.
3. For the installed release, the sentence says "You are using the installed release.", the version looks like `v1.0.0` (a pull-request build such as `pr-98-425056d` shows as it is) and the commit is its first 7 characters.
4. For a source checkout, the sentence says it is not the installed release, Version reads "Not versioned" and Commit reads "None recorded".
5. If the installed release's file `ledger-release.json` cannot be read, the sentence says so, Version and Commit read "Unknown", and a note beside Version says the file is unreadable.

## Count worktree sessions under their repository

A worktree is a separate working copy of one repository, kept in a folder inside it, such as `.trees`.
A session started in `<repo>/<folder>/<name>` then counts toward its repository instead of showing up as a project of its own.

1. Find the **Worktree folders** list.
2. Read the entry marked **Built in**. It always stays and has no remove button.
3. Type a folder name in **Add a folder**, for example `.trees`.
4. Click **Add**.
5. Read "Saving and re-filing sessions…" while it saves. The change applies at once.
6. To undo it, click **Remove** beside the folder.
7. If the folder is not accepted, a message says why.

## Count scratch sessions under their repository

A scratch folder holds throwaway test or spike runs inside a repository, such as `.scratch`.
A session started in `<repo>/<folder>/<name>` counts toward its repository, and a project's charts show it as `scratch <name>`.
The list starts with `.scratch`, and unlike the worktree entry it can be removed.

1. Find the **Scratch folders** list.
2. Read the entries. Each one has a **Remove** button, including `.scratch`.
3. Type a folder name in **Add a scratch folder**, for example `tools/runs`. <!-- docs-check: ignore -->
4. Click **Add**. Its button is named "Add scratch folder".
5. Read "Saving and re-filing sessions…" while it saves. The change applies at once.
6. To undo it, click **Remove** beside the folder. If you remove them all, the list stays empty and no session counts as scratch.
7. If the folder is not accepted, a message says why. A folder cannot be in both the Worktree folders and the Scratch folders list, and the message says which list already has it.
8. If a path holds both kinds of folder, the one closer to the repository root decides. A `.scratch` run inside a worktree counts as a worktree session.

## Choose how many projects the widget lists

1. Find the **Desktop widget** section.
2. Enter a number in **Projects shown (1 to 10)**.
3. Click **Save**.
4. Wait up to a minute for the widget to pick it up.

## Choose how long AFK stays on

AFK is a widget switch that makes the chime sounds play even while you are at the keyboard. See [Notifications](../additional-services/Notifications.md).

1. Enter a number in **AFK minutes (1 to 240)**.
2. Click **Save**. Its button is named "Save AFK minutes".
3. Know that a new number applies the next time you turn AFK on, not to one already on.

## Choose the break length

1. Find the **Break workouts** section.
2. Enter a number in **Break minutes (1 to 240)**.
3. Click **Save**. Its button is named "Save break minutes".
4. Wait about 30 seconds for the widget to pick it up. See [Desktop widget](../additional-services/Widget.md).

## Add your own workouts

1. In **Break workouts**, find the folder path `widget/workouts/mine`. <!-- docs-check: ignore -->
   It is not in a fresh checkout until the widget creates it.
2. Click **Open folder**. It opens in your file manager and is created first if it is missing.
3. Put your own workout videos, or folders of images, in it. They join the starter workouts.
4. If it fails, a message appears.

## Make an MCP key for another device

An MCP key lets an MCP client on another device read your sessions through the gateway, only while Remote mode is on.

1. Find the **MCP keys** section.
2. Type a name in **Key name**, for example `laptop`. An empty name, or one another key already has, is refused with a message.
3. Click **Create key**.
4. Click **Copy** beside the key or the command. The key is shown only now, and the window says so.
5. Run the command on the other device. It needs Remote mode on and a device that trusts the gateway's certificate.
6. Click **Done**. The key can no longer be shown.

See [MCP server](../additional-services/MCP-Server.md) for connecting Claude Code, trusting the certificate and what to ask.

## Revoke an MCP key

1. In the **MCP keys** list, read each key's created time and last used time. A key never used says `never`.
2. Click **Revoke** beside the key.
3. Confirm in the window. The key is revoked only then, and its client is refused from its next request.

## Choose how many sessions run at once

The **Terminals** section sets how many sessions may run at once inside the Ledger. It counts only sessions started in the Ledger, not Claude Code running elsewhere.

1. Find the **Terminals** section, right after **Remote mode**.
2. Enter a whole number in **Sessions running at once (1 to 10)**. It shows 4 until you save another number. The hint under it reads "Default 4. Counts only sessions running inside the Ledger."
3. Click **Save**. Its button is named "Save sessions running at once". A number outside 1 to 10, or one that is not whole, is refused with a message next to the field and the saved number stays as it was.
4. Know that a new number applies to the next start or resume. Lowering it ends nothing already running.

The number is stored only on this PC, and the Settings page is the only place that changes it. When the limit is reached, the Terminals page shows a link on the PC that opens Settings at this section.

## Choose how often checkpoints are written

The **Checkpoints** section sets how often the Ledger writes a short summary of each session for the Timeline.

1. Find the **Checkpoints** section, after **Session status**.
2. Click **1 h** or **2 h** under "Write a checkpoint every". It shows 1 h until you pick another, and saving is immediate.
3. Know the cost. Each checkpoint sends the session's new transcript lines to Claude (Haiku) through your own Claude Code login and counts against your Claude plan usage. A longer interval spends less. The session itself spends nothing.

## Choose when a handover is written

The **Handovers** section sets how long a session waits for you before the Ledger writes a handover for it.

1. Find the **Handovers** section, after **Checkpoints**.
2. Type a whole number from 5 to 240 under "Write a handover after" and click **Save**. It shows 20 until you save another.
3. Know the cost. When a session has been waiting for you that long with nothing running, the Ledger sends its transcript to Claude (Sonnet) through your own Claude Code login and counts against your Claude plan usage. A handover reads the whole conversation, so it costs more than a checkpoint. A longer wait spends less. The session itself spends nothing.
4. Know the result. The handover is saved in your project's Claude Code memory folder and the session shows as Handed over on the Timeline. Press **Resume from handover** on its card to start a fresh session that begins from it.

## Checked and unchecked

- Checked: every header, label and button above against `SettingsPage.tsx` and `FolderListCard.tsx`, and the default and range of each number against `openspec/specs/dashboard-settings/spec.md`.
- Unchecked: the page was not run in a browser, so no saved value was seen reaching the widget.

## More detail

- [Frontend: Shell and theme](../../contributing/frontend/Shell-And-Theme.md) covers how the navigation hides this page.
- [Widget](../../contributing/services/Widget.md) explains how the widget reads these settings.
- `openspec/specs/dashboard-settings/spec.md` holds the requirements, including defaults.
