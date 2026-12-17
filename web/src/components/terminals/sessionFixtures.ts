import type { LiveSession, PortalTerminalRow } from "../../api/types";

/** Mock sessions for the tests of the rail, the empty state and the "Pick a session" screen. */
export function portalRow(id: string, label: string, overrides: Partial<PortalTerminalRow> = {}): PortalTerminalRow {
  return {
    origin: "portal",
    id,
    session_id: `session-${id}`,
    target_id: "t1",
    label,
    cwd: `C:\\mock\\${label}`,
    started_at: "2026-11-23T10:00:00",
    started_by: "local",
    viewers: 0,
    status: "running",
    exit_code: null,
    ended_at: null,
    ended_by: null,
    crash_tool: null,
    folder_exists: true,
    permission_mode: null,
    model: null,
    task_count: 0,
    worktree: null,
    changes: null,
    ...overrides,
  };
}

/** A live item for the portal row `id`; `waiting` gives it a pending permission prompt. */
export function liveItem(id: string, overrides: Partial<LiveSession> = {}): LiveSession {
  return {
    session_id: `session-${id}`,
    pid: 1,
    name: "",
    project: "mock",
    title: "",
    status: "your-turn",
    status_label: "Your turn",
    status_raw: "idle",
    waiting_for: "",
    quiet_minutes: null,
    kind: "interactive",
    started_at: null,
    updated_at: "2026-11-23T10:00:00",
    last_message: "",
    first_prompt: "",
    git_branch: "",
    context: null,
    compact: null,
    pending_decision: null,
    auto_approve: false,
    auto_approve_by: null,
    last_auto_approved: null,
    terminal_id: id,
    ...overrides,
  };
}

export const WAITING = { id: "d1", tool_name: "Bash", tool_input: {} };
