import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { HandoverView, TimelineCard as Card } from "../../api/types";
import { CopyResumePrompt } from "./CopyResumePrompt";
import { HandoverIssueLine, ISSUE_FAILED_TEXT } from "./HandoverIssueLine";
import { TimelineCard } from "./TimelineCard";

const PROMPT = "Resume the work from the handover in my project memory:\n~/x/h.md\nIssue: Resume: A (Ledger issue #9). Read the handover, then continue where it stops.";
const HANDOVER: HandoverView = {
  created_at: "2026-12-15T03:12:00Z", pointer: "h.md", issue: { id: 9, title: "Resume: A", status: "handed-over" },
  issue_failed: false, resume_prompt: PROMPT, resume_prompt_reason: "",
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
    show({ handover: HANDOVER, handover_issue: { id: 9, title: "Resume: A", status: "handed-over", role: "origin" } });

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

describe("the card's handover issue lines", () => {
  it("shows the issue and its status, and opens it in the Issues view", () => {
    const onShowIssue = show({ handover: HANDOVER, handover_issue: { id: 9, title: "Resume: A", status: "resumed", role: "origin" } });

    expect(screen.getByText(/Resumed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resume: A" }));
    expect(onShowIssue).toHaveBeenCalledWith(9);
  });

  it("shows the chip Resumes issue: <issue title> on a session that carries the issue", () => {
    show({ status: "working", status_label: "Working", handover_issue: { id: 9, title: "Resume: A", status: "resumed", role: "carrier" } });

    expect(screen.getByText("Resumes issue: Resume: A")).toBeInTheDocument();
  });

  it("says the issue failed, offers Read handover, and Retry creating the issue posts to the issue route", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ issue: { id: 9, title: "Resume: A", status: "handed-over" } }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <HandoverIssueLine sessionId="mock-1" handover={{ ...HANDOVER, issue: null, issue_failed: true }} issue={null} canAct />
      </QueryClientProvider>,
    );

    expect(screen.getByText(ISSUE_FAILED_TEXT)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry creating the issue" }));
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/sessions/mock-1/handover/issue");
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe("POST");
  });

  it("offers no Retry to a device that is not the PC", () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <HandoverIssueLine sessionId="mock-1" handover={{ ...HANDOVER, issue: null, issue_failed: true }} issue={null} canAct={false} />
      </QueryClientProvider>,
    );

    expect(screen.queryByRole("button", { name: "Retry creating the issue" })).toBeNull();
  });
});
