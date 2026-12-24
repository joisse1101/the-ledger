import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { HandoverView, TimelineCard as Card } from "../../api/types";
import { CopyResumePrompt } from "./CopyResumePrompt";
import { HandoverIssueLine, FOLLOW_UP_FAILED_TEXT } from "./HandoverIssueLine";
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

function show(over: Partial<Card>, onShowIssue = vi.fn()) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ is_local: true }), { status: 200, headers: { "content-type": "application/json" } })));
  render(
    <QueryClientProvider client={createQueryClient()}>
      <TimelineCard card={card(over)} now={new Date(2026, 11, 15, 8, 0)} onOpenSession={vi.fn()} onShowIssue={onShowIssue} />
    </QueryClientProvider>,
  );
  return onShowIssue;
}

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("Copy resume prompt", () => {
  it("is absent on a card with no handover", () => {
    show({ handover: null });

    expect(screen.queryByRole("button", { name: "Copy resume prompt" })).toBeNull();
  });

  it("copies the server's prompt and reads Copied with the inline status", async () => {
    show({ handover: HANDOVER, handover_follow_up: { id: 9, title: "A", status: "waiting", role: "origin" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy resume prompt" }));
    });

    expect(writeText).toHaveBeenCalledWith(PROMPT);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByText("Resume prompt copied. Paste it into Claude Code.")).toBeInTheDocument();
  });

  it("is disabled with the reason when there is no file", () => {
    render(<CopyResumePrompt handover={{ resume_prompt: null, resume_prompt_reason: "No handover file was saved" }} />);

    expect(screen.getByRole("button", { name: "Copy resume prompt" })).toBeDisabled();
    expect(screen.getByText("No handover file was saved")).toBeInTheDocument();
  });

  it("says when the copy fails", async () => {
    writeText.mockRejectedValue(new Error("no clipboard"));
    render(<CopyResumePrompt handover={HANDOVER} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy resume prompt" }));
    });

    expect(screen.getByText(/Could not copy the prompt/)).toBeInTheDocument();
  });
});

describe("the card's handover follow-up lines", () => {
  it("shows the follow-up and its status, and opens it in the Issues view", () => {
    const onShowIssue = show({ handover: HANDOVER, handover_follow_up: { id: 9, title: "A", status: "done", role: "origin" } });

    expect(screen.getByText(/· Done/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "A" }));
    expect(onShowIssue).toHaveBeenCalledWith(9);
  });

  it("shows the chip Resumes follow-up: <title> on a session that carries it", () => {
    show({ status: "working", status_label: "Working", handover_follow_up: { id: 9, title: "A", status: "done", role: "carrier" } });

    expect(screen.getByText("Resumes follow-up: A")).toBeInTheDocument();
  });

  it("says the follow-up failed, and Retry creating it posts to the follow-up route", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ follow_up: { id: 9, title: "A", status: "waiting" } }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <HandoverIssueLine sessionId="mock-1" handover={{ ...HANDOVER, follow_up: null, follow_up_error: "missing" }} followUp={null} canAct />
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
        <HandoverIssueLine sessionId="mock-1" handover={{ ...HANDOVER, follow_up: null, follow_up_error: "missing" }} followUp={null} canAct={false} />
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("button", { name: "Retry creating the follow-up" })).toBeNull();
  });
});
