import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { LiveStatus, TimelineCard as Card } from "../../api/types";
import { TimelineCard } from "./TimelineCard";

function card(over: Partial<Card>): Card {
  return {
    session_id: "mock-1",
    title: "Mock session",
    project: "alpha",
    git_branch: "main",
    worktree: null,
    started_at: null,
    updated_at: null,
    why: "Add a story index",
    status: "ended",
    status_label: "Ended",
    quiet_minutes: null,
    latest_checkpoint: null,
    checkpoint_count: 0,
    flag_count: 0,
    handover: null,
    handover_failure: null,
    folder: "C:\\work\\alpha",
    folder_exists: true,
    ...over,
  };
}

function show(over: Partial<Card>) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <TimelineCard card={card(over)} now={new Date(2026, 11, 15, 8, 0)} onOpenSession={vi.fn()} onFlag={vi.fn()} />
    </QueryClientProvider>,
  );
}

describe("Checkpoint history button", () => {
  it("is shown for a session with a start time and no checkpoints, so its Started row can be flagged", () => {
    show({ started_at: "2026-12-15T07:00:00", checkpoint_count: 0 });

    expect(screen.getByRole("button", { name: "Show checkpoints" })).toBeInTheDocument();
  });

  it("is hidden when the session has no start time and no checkpoints", () => {
    show({ started_at: null, checkpoint_count: 0 });

    expect(screen.queryByRole("button", { name: "Show checkpoints" })).toBeNull();
  });
});

describe("Copy resume command on a Timeline card", () => {
  it.each<LiveStatus>(["needs-you", "your-turn", "handed-over", "ended"])("is shown for %s", (status) => {
    show({ status });

    expect(screen.getByRole("button", { name: "Copy resume command" })).toBeEnabled();
  });

  it.each<LiveStatus>(["working", "working-in-background"])("is hidden for %s", (status) => {
    show({ status });

    expect(screen.queryByRole("button", { name: "Copy resume command" })).toBeNull();
  });

  it("is the first button in the action row", () => {
    show({ status: "ended" });

    const buttons = screen.getAllByRole("button");
    expect(buttons[0]).toHaveTextContent("Copy resume command");
    expect(buttons[1]).toHaveTextContent("Open session card");
  });

  it("is disabled with Folder no longer exists when the folder is gone", () => {
    show({ status: "ended", folder_exists: false });

    expect(screen.getByRole("button", { name: "Copy resume command" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Folder no longer exists");
  });
});
