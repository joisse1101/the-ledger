import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { HandoverView, TimelineCard as Card } from "../../api/types";
import { FOLLOW_UP_FAILED_TEXT, FollowUpRetry } from "./FollowUpLine";
import { TimelineCard } from "./TimelineCard";

const PROMPT = "Resume the work from the handover in my project memory:\n~/x/h.md\nFollow-up: A (Ledger follow-up FU-9). Read the handover, then continue where it stops.";
const HANDOVER: HandoverView = {
  created_at: "2026-12-15T03:12:00Z", pointer: "h.md", follow_up: { id: 9, title: "A", status: "waiting" },
  follow_up_error: "", resume_prompt: PROMPT, resume_prompt_reason: "",
};

function card(over: Partial<Card>): Card {
  return {
    session_id: "mock-1", title: "Mock session", project: "alpha", git_branch: "main", worktree: null, started_at: null,
    updated_at: null, why: "Add a story index", status: "handed-over", status_label: "Handed over", quiet_minutes: null,
    latest_checkpoint: null, checkpoint_count: 0, flag_count: 0, handover: null, handover_failure: null,
    folder: "C:\\work\\alpha", folder_exists: true, ...over,
  };
}

function show(over: Partial<Card>, onContinue = vi.fn()) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ is_local: true, remote_mode: { enabled: false } }), { status: 200, headers: { "content-type": "application/json" } })));
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <TimelineCard card={card(over)} now={new Date(2026, 11, 15, 8, 0)} onOpenSession={vi.fn()} onContinue={onContinue} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("Continue on a handed-over card", () => {
  it("is only on a Handed over card", async () => {
    show({ status: "ended", status_label: "Ended" });

    expect(await screen.findByRole("button", { name: "Open session" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  });

  it("hands the handover's follow-up to the continue dialog", async () => {
    const onContinue = vi.fn();
    show({ handover: HANDOVER }, onContinue);

    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));

    expect(onContinue).toHaveBeenCalledWith({ id: 9, title: "A", status: "waiting", kind: "handover", project: "alpha" });
  });

  it.each<[string, HandoverView, string]>([
    ["is Done", { ...HANDOVER, follow_up: { id: 9, title: "A", status: "done" } }, "Its follow-up is Done."],
    ["could not be made", { ...HANDOVER, follow_up: null }, "The follow-up could not be created."],
  ])("is off with its reason when the follow-up %s", async (_, handover, reason) => {
    show({ handover });

    expect(await screen.findByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getByText(reason)).toBeInTheDocument();
  });
});

describe("the card's handover follow-up lines", () => {
  it("says a handed over session is Waiting in Follow-ups, with a link to its trail and the next step", () => {
    show({ handover: HANDOVER, follow_up: { waiting: { id: 9, title: "A" }, continued_in: null, continues: null } });

    expect(screen.getByText("Waiting in Follow-ups")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See the trail" })).toHaveAttribute("href", "/?view=followups&followup=9");
    expect(screen.getByText(/Next: press Continue and choose where to carry on. Handover note written Tue 15 Dec/)).toBeInTheDocument();
  });

  it("says the follow-up failed, and Retry creating it posts to the follow-up route", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ follow_up: { id: 9, title: "A", status: "waiting" } }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <FollowUpRetry sessionId="mock-1" handover={{ ...HANDOVER, follow_up: null, follow_up_error: "missing" }} canAct />
      </QueryClientProvider>,
    );

    expect(screen.getByText(FOLLOW_UP_FAILED_TEXT)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry creating the follow-up" }));
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/sessions/mock-1/handover/follow-up");
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe("POST");
  });

  it("offers no Retry to a device that is not the PC", () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <FollowUpRetry sessionId="mock-1" handover={{ ...HANDOVER, follow_up: null, follow_up_error: "missing" }} canAct={false} />
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("button", { name: "Retry creating the follow-up" })).toBeNull();
  });
});
