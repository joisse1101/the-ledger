import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { buildSessionRows, type SessionRow } from "../../lib/terminalRows";
import { SessionTags } from "./SessionTags";

function row(overrides: Partial<SessionRow> = {}): SessionRow {
  return {
    id: "s1",
    name: "docs-site",
    status: "idle",
    activity: "",
    activityAt: null,
    age: "--",
    branch: "",
    mode: null,
    model: null,
    taskCount: 0,
    onPc: true,
    autoApprove: false,
    changes: null,
    ...overrides,
  };
}

describe("SessionTags", () => {
  it("shows the model as a tag named for a screen reader once it is known", () => {
    render(<SessionTags row={row({ model: "claude-opus-4-5" })} />);

    const tag = screen.getByRole("img", { name: "Model Opus 4.5" });
    expect(tag).toHaveTextContent("Opus 4.5");
    expect(tag).toHaveAttribute("title", "claude-opus-4-5");
  });

  it("shows an unknown model id as sent", () => {
    render(<SessionTags row={row({ model: "mystery-model" })} />);

    expect(screen.getByRole("img", { name: "Model mystery-model" })).toHaveTextContent("mystery-model");
  });

  it("shows no model tag when the model key is missing or empty", () => {
    const { rerender } = render(<SessionTags row={{ ...row(), model: undefined } as unknown as SessionRow} />);

    expect(screen.queryByRole("img", { name: /^Model/ })).toBeNull();
    expect(screen.queryByText(/undefined/)).toBeNull();

    rerender(<SessionTags row={row({ model: "" })} />);

    expect(screen.queryByRole("img", { name: /^Model/ })).toBeNull();
  });

  it("shows no model tag and no placeholder while the model is unknown", () => {
    render(<SessionTags row={row({ model: null, taskCount: 0 })} />);

    expect(screen.queryByRole("img", { name: /^Model/ })).toBeNull();
    expect(screen.queryByText(/unknown/i)).toBeNull();
  });

  it("words one task as '1 task' and names it for a screen reader", () => {
    render(<SessionTags row={row({ taskCount: 1 })} />);

    expect(screen.getByRole("img", { name: "1 background task" })).toHaveTextContent("1 task");
  });

  it("words several tasks as 'N tasks'", () => {
    render(<SessionTags row={row({ taskCount: 3 })} />);

    expect(screen.getByRole("img", { name: "3 background tasks" })).toHaveTextContent("3 tasks");
  });

  it("shows no task tag at zero tasks", () => {
    render(<SessionTags row={row({ model: "Opus 5.5", taskCount: 0 })} />);

    expect(screen.queryByRole("img", { name: /background task/ })).toBeNull();
  });

  it("shows no task tag on an ended or crashed row, whatever the server counted", () => {
    const [ended, crashed] = buildSessionRows(
      [
        { ...base("e1"), exit_code: 0 },
        { ...base("c1"), exit_code: 1, ended_by: "crash" },
      ],
      [],
      Date.now(),
    );

    for (const over of [ended, crashed]) {
      const { unmount } = render(<SessionTags row={over} />);
      expect(screen.queryByRole("img", { name: /background task/ })).toBeNull();
      unmount();
    }
  });

  it("shows the branch, +/- lines and mode tags with their names", () => {
    render(
      <SessionTags
        row={row({ branch: "main", mode: "plan", changes: { files: 1, added: 2, removed: 3 } })}
      />,
    );

    expect(screen.getByRole("img", { name: "Branch main" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "2 lines added, 3 removed" })).toHaveTextContent("+2−3");
    expect(screen.getByRole("img", { name: "Plan only" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Runs on the PC" })).toBeInTheDocument();
  });
});

function base(id: string) {
  return {
    origin: "portal" as const,
    id,
    session_id: `session-${id}`,
    target_id: "t1",
    label: id,
    cwd: `C:\\mock\\${id}`,
    started_at: "2026-11-23T10:00:00",
    started_by: "local",
    viewers: 0,
    status: "exited" as const,
    exit_code: 0,
    ended_at: "2026-11-23T10:30:00",
    ended_by: null,
    crash_tool: null,
    folder_exists: true,
    permission_mode: null,
    model: "Opus 5.5",
    task_count: 4,
    worktree: null,
    changes: null,
  };
}
