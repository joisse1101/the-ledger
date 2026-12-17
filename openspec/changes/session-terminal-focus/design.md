## Context

Claude Code gives hooks no terminal handle. A SessionStart hook is a child of the `claude` process, which is a child of the shell in a VS Code terminal, whose ancestors include the VS Code main process. That process owns every VS Code window's top-level handle.

## Decisions

**The lineage hook records the link** (a third job, guarded on its own like the other two) instead of a new hook script. It is already installed as the dashboard's SessionStart hook, so no second PowerShell start is added to each session. The terminals file is a new `-TerminalsFile` parameter the installer bakes in. Without it nothing is recorded.

**What is recorded.** One line per start: `{session, at, cwd, chain: [{pid, name, start}], vscode_pid}`. The chain walks up from the hook's own process through one `Win32_Process` query, at most 12 levels, stopping at a missing parent or a parent started after its child (a reused id). `start` is the creation time in UTC. `vscode_pid` comes from `VSCODE_PID` when set. The latest line per session wins, so a resumed session in another terminal replaces the old link.

**Finding the window.** The backend takes the topmost ancestor named like VS Code (`Code.exe`, `Code - Insiders.exe`), else `vscode_pid`. `Focus-VSCodeWindow.ps1 -ProcessId -StartTime -TitleHint` checks that the process still exists with that start time (pid reuse guard), lists its visible top-level windows, prefers the one whose title contains the folder name, then restores it if minimized and calls `SetForegroundWindow`. Exit codes: 0 focused, 2 process gone or changed, 3 no window. If several windows exist and none matches the folder, it focuses none (exit 3) rather than guess.

**Fallback.** Any non-zero result, a missing link or a session that is not live becomes 409 `{state: "no_terminal", reason}`. The card then calls the existing `useResumeFlow().openTransfer`, which shows the Resume dialog. The brief calls this "Resume in a new terminal".

**Local only.** The route calls `is_local` and refuses others with 403; the web hides the button when `meta.is_local` is false. CSRF is the existing `X-Requested-With` rule.

**Everything that touches the OS goes through `infra/window_focus.focus_window`**, a single function that runs the script with `NO_WINDOW`. Tests replace it; nothing in tests focuses a window.

## Deviations

- **The VS Code window is focused, not the terminal tab.** No extension exists to select a terminal inside a window.
- **No separate hook script.** The recording is part of the lineage hook, so it exists only where that hook is installed.
- **Windows only.** On other systems the hook records nothing and the route answers 409.
- **Other editors** (Cursor and so on) are not matched; they fall back to the Resume dialog.
- **Foreground rights.** Windows may refuse `SetForegroundWindow` for a background process; the script uses the Alt key trick and reports exit 3 if the window still is not in front.

## Risks

- The process names and the single-main-process behavior were checked on one machine; re-check after VS Code upgrades.
