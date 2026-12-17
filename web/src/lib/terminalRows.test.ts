import { describe, expect, it } from "vitest";
import type { ExternalTerminalRow, LiveSession, PortalTerminalRow } from "../api/types";
import { SESSION_GROUPS, buildSessionRows, countWaiting, formatAge } from "./terminalRows";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const AGO_48_S = "2026-12-08T11:59:12Z";
const AGO_12_MIN = "2026-12-08T11:48:00Z";

function portalRow(overrides: Partial<PortalTerminalRow> = {}): PortalTerminalRow {
  return {
    id: "p1",
    origin: "portal",
    target_id: "t1",
    label: "acme-billing",
    cwd: "C:/mock/acme",
    started_at: "2026-12-08T09:00:00Z",
    started_by: "local",
    viewers: 0,
    status: "running",
    exit_code: null,
    ended_at: null,
    ended_by: null,
    crash_tool: null,
    session_id: "s1",
    folder_exists: true,
    permission_mode: "acceptEdits",
    model: null,
    task_count: 0,
    worktree: null,
    changes: { files: 2, added: 4, removed: 1 },
    ...overrides,
  };
}

function externalRow(overrides: Partial<ExternalTerminalRow> = {}): ExternalTerminalRow {
  return {
    id: "s2",
    origin: "terminal",
    session_id: "s2",
    label: "field-notes",
    status: "running",
    started_at: "2026-12-08T08:00:00Z",
    ended_at: null,
    folder_exists: true,
    model: null,
    task_count: 0,
    changes: null,
    ...overrides,
  };
}

function liveItem(overrides: Partial<LiveSession> = {}): LiveSession {
  return {
    session_id: "s1",
    pid: 1,
    name: "billing live",
    project: "acme",
    title: "",
    status: "your-turn", status_label: "Your turn", status_raw: "idle", waiting_for: "", quiet_minutes: null,
    kind: "interactive",
    started_at: null,
    updated_at: AGO_48_S,
    last_message: "Fixed the rounding",
    first_prompt: "",
    git_branch: "fix-tax-rounding",
    context: null,
    compact: null,
    pending_decision: null,
    auto_approve: false,
    auto_approve_by: null,
    last_auto_approved: null,
    ...overrides,
  };
}

describe("buildSessionRows", () => {
  it("marks a session needs-you when its live item has a pending decision", () => {
    const live = liveItem({ pending_decision: { id: "d1", tool_name: "Bash", tool_input: {} } });
    const [row] = buildSessionRows([portalRow()], [live], NOW);
    expect(row.status).toBe("needs-you");
    expect(row.activity).toBe("Wants to use Bash");
  });

  it("marks a session working when its live status is busy", () => {
    const [row] = buildSessionRows([portalRow()], [liveItem({ status: "working" })], NOW);
    expect(row.status).toBe("working");
  });

  it("marks a session working while background work runs, never idle", () => {
    const [row] = buildSessionRows([portalRow()], [liveItem({ status: "working-in-background" })], NOW);
    expect(row.status).toBe("working");
  });

  it("marks a session that needs you from its status alone, without a relay prompt", () => {
    const [row] = buildSessionRows([portalRow()], [liveItem({ status: "needs-you" })], NOW);
    expect(row.status).toBe("needs-you");
  });

  it("shows an unknown status as idle, neither working nor an error", () => {
    const [row] = buildSessionRows([portalRow()], [liveItem({ status: "unknown", status_raw: "sleeping" })], NOW);
    expect(row.status).toBe("idle");
  });

  it("marks a live session that is not busy as idle", () => {
    const [row] = buildSessionRows([portalRow()], [liveItem()], NOW);
    expect(row.status).toBe("idle");
  });

  it("marks an exited row as ended even when a decision is still pending", () => {
    const live = liveItem({ pending_decision: { id: "d1", tool_name: "Bash", tool_input: {} } });
    const [row] = buildSessionRows([portalRow({ status: "exited", exit_code: 0 })], [live], NOW);
    expect(row.status).toBe("ended");
    expect(row.onPc).toBe(false);
  });

  it("marks an exited row that crashed as crashed, not on the PC", () => {
    const [row] = buildSessionRows([portalRow({ status: "exited", exit_code: 1, ended_by: "crash" })], [], NOW);
    expect(row).toMatchObject({ status: "crashed", onPc: false, activity: "Crashed, exit code 1" });
  });

  it("marks an exited row stopped by the user as ended and says You ended it", () => {
    const [row] = buildSessionRows([portalRow({ status: "exited", exit_code: 0, ended_by: "user" })], [], NOW);
    expect(row).toMatchObject({ status: "ended", activity: "You ended it" });
  });

  it("joins the live item's name, branch, message and age", () => {
    const [row] = buildSessionRows([portalRow()], [liveItem()], NOW);
    expect(row).toMatchObject({
      id: "p1",
      name: "billing live",
      branch: "fix-tax-rounding",
      activity: "Fixed the rounding",
      activityAt: AGO_48_S,
      age: "48 s",
      mode: "acceptEdits",
      onPc: true,
      changes: { files: 2, added: 4, removed: 1 },
    });
  });

  it("joins a portal row by its terminal id when the session id is not known", () => {
    const live = liveItem({ session_id: "other", terminal_id: "p1", status: "working" });
    const [row] = buildSessionRows([portalRow({ session_id: null })], [live], NOW);
    expect(row.status).toBe("working");
  });

  it("falls back to the start time and the row's label with no live match", () => {
    const [row] = buildSessionRows([externalRow({ started_at: AGO_12_MIN })], [], NOW);
    expect(row).toMatchObject({
      name: "field-notes",
      status: "idle",
      activity: "",
      activityAt: AGO_12_MIN,
      age: "12 min",
      branch: "",
      mode: null,
      changes: null,
    });
  });

  it("falls back to the end time and exit code for an ended row with no live match", () => {
    const ended = portalRow({ status: "exited", exit_code: 0, ended_at: AGO_12_MIN });
    const [row] = buildSessionRows([ended], [], NOW);
    expect(row).toMatchObject({ status: "ended", activity: "Ended, exit code 0", age: "12 min" });
  });

  it("carries the model and the task count of a running portal row", () => {
    const [row] = buildSessionRows([portalRow({ model: "claude-opus-4-5", task_count: 2 })], [liveItem()], NOW);
    expect(row).toMatchObject({ model: "claude-opus-4-5", taskCount: 2 });
  });

  it("gives a null model and no tasks for a terminal row the portal does not run", () => {
    const [row] = buildSessionRows([externalRow()], [], NOW);
    expect(row).toMatchObject({ model: null, taskCount: 0 });
  });

  it("keeps the model but counts no tasks on an ended row", () => {
    const ended = portalRow({ status: "exited", exit_code: 0, model: "claude-opus-4-5", task_count: 3 });
    const [row] = buildSessionRows([ended], [], NOW);
    expect(row).toMatchObject({ status: "ended", model: "claude-opus-4-5", taskCount: 0 });
  });

  it("counts no tasks on a crashed row", () => {
    const crashed = portalRow({ status: "exited", exit_code: 1, ended_by: "crash", task_count: 3 });
    const [row] = buildSessionRows([crashed], [], NOW);
    expect(row).toMatchObject({ status: "crashed", taskCount: 0 });
  });

  it("says Crashed without an exit code for a crashed external-style row", () => {
    const crashed = portalRow({ status: "exited", exit_code: null, ended_by: "crash" });
    const [row] = buildSessionRows([crashed], [], NOW);
    expect(row.activity).toBe("Crashed");
  });

  it("treats an exited row with no ended_by as ended, not crashed", () => {
    const [row] = buildSessionRows([portalRow({ status: "exited", exit_code: 0, ended_by: null })], [], NOW);
    expect(row).toMatchObject({ status: "ended", activity: "Ended, exit code 0" });
  });

  it("keeps the order of the rows it is given", () => {
    const rows = buildSessionRows([externalRow(), portalRow()], [], NOW);
    expect(rows.map((r) => r.id)).toEqual(["s2", "p1"]);
  });
});

describe("SESSION_GROUPS", () => {
  const groupOf = (status: string) => SESSION_GROUPS.find((g) => g.statuses.some((s) => s === status))?.title;

  it("puts crashed with ended and idle, and working in Working", () => {
    expect(groupOf("crashed")).toBe("Idle and ended");
    expect(groupOf("ended")).toBe("Idle and ended");
    expect(groupOf("working")).toBe("Working");
  });
});

describe("countWaiting", () => {
  it("counts only the sessions that need the user", () => {
    const decision = { id: "d1", tool_name: "Bash", tool_input: {} };
    const live = [
      liveItem({ session_id: "a", pending_decision: decision }),
      liveItem({ session_id: "b", pending_decision: decision }),
      liveItem({ session_id: "c", status: "working" }),
    ];
    const rows = buildSessionRows(
      [
        portalRow({ id: "1", session_id: "a" }),
        portalRow({ id: "2", session_id: "b" }),
        portalRow({ id: "3", session_id: "c" }),
        portalRow({ id: "4", session_id: "d", status: "exited" }),
      ],
      live,
      NOW,
    );
    expect(countWaiting(rows)).toBe(2);
  });

  it("is zero when nothing waits", () => {
    expect(countWaiting(buildSessionRows([portalRow()], [liveItem()], NOW))).toBe(0);
  });
});

describe("formatAge", () => {
  it("shows now, seconds, minutes, hours, yesterday and days", () => {
    const at = (ms: number) => new Date(NOW - ms).toISOString();
    expect(formatAge(at(2_000), NOW)).toBe("now");
    expect(formatAge(at(48_000), NOW)).toBe("48 s");
    expect(formatAge(at(12 * 60_000), NOW)).toBe("12 min");
    expect(formatAge(at(3 * 3_600_000), NOW)).toBe("3 h");
    expect(formatAge(at(30 * 3_600_000), NOW)).toBe("yesterday");
    expect(formatAge(at(4 * 86_400_000), NOW)).toBe("4 d");
  });

  it("shows -- for a missing or unreadable time", () => {
    expect(formatAge(null, NOW)).toBe("--");
    expect(formatAge("not a date", NOW)).toBe("--");
  });
});
