import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { CardClaude, HandoverPoint, LiveStatus, TimelineCard as Card } from "../../api/types";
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

const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });

function stub(isLocal = true) {
  const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
    if (input === "/api/meta") return json({ is_local: isLocal, remote_mode: { enabled: false } });
    if (input.includes("/messages?"))
      return json({ messages: [{ index: 7, role: "assistant", kind: "text", time: "2026-12-15T02:00:00", text: "Mock failing step", flag: null }] });
    if (input.endsWith("/checkpoints"))
      return json({ checkpoints: [{ id: 3, created_at: "2026-12-15T02:00:00", summary: "Mock checkpoint text", source: "ledger", state: "ok" }] });
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function show(over: Partial<Card>, { isLocal = true } = {}) {
  stub(isLocal);
  const handlers = { onFlag: vi.fn(), onContinue: vi.fn(), onSummarise: vi.fn(), onLink: vi.fn(), onOpenSession: vi.fn() };
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <TimelineCard
          card={card(over)}
          now={new Date(2026, 11, 15, 8, 0)}
          {...handlers}
          onFlag={isLocal ? handlers.onFlag : undefined}
          onContinue={isLocal ? handlers.onContinue : undefined}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  if (isLocal) await screen.findByRole("button", { name: /^Flag/ });
  return handlers;
}

const openMenu = () => fireEvent.click(screen.getByRole("button", { name: "More actions for Mock session" }));
const item = (name: string) => screen.getByRole("menuitem", { name });

const HANDOVER = { created_at: "2026-12-15T03:12:00", pointer: "handover-flaky.md", follow_up: { id: 9, title: "A", status: "waiting" as const }, follow_up_error: "", resume_prompt: "Resume", resume_prompt_reason: "" };

afterEach(() => vi.unstubAllGlobals());

describe("the buttons and menu of a card", () => {
  it.each<LiveStatus>(["your-turn", "ended"])("offers Hand over…, Open session and Flag on %s", async (status) => {
    const claude: CardClaude = { summarise: { enabled: true, reason: "" }, write_handover: { enabled: true, reason: "", again: false }, run: null };
    const handlers = await show({ status, claude });

    fireEvent.click(screen.getByRole("button", { name: "Hand over…" }));
    expect(handlers.onFlag).toHaveBeenCalledWith(
      { type: "session", sessionId: "mock-1", session: expect.objectContaining({ title: "Mock session", status }) },
      { initialChoice: "handover" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Open session" }));
    expect(handlers.onOpenSession).toHaveBeenCalledWith("mock-1");
    openMenu();
    expect(screen.getAllByRole("menuitem").map((b) => b.querySelector("span")?.textContent)).toEqual(["Copy resume command", "Summarise", "Add note"]);
  });

  it("offers Continue, and the handover's items in the menu, on a Handed over card", async () => {
    const handlers = await show({ status: "handed-over", handover: HANDOVER });

    expect(screen.queryByRole("button", { name: "Hand over…" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(handlers.onContinue).toHaveBeenCalledWith(expect.objectContaining({ id: 9, kind: "handover" }));
    openMenu();
    fireEvent.click(item("I continued this in…"));
    expect(handlers.onLink).toHaveBeenCalledWith({ id: 9 });
    openMenu();
    expect(item("Read handover")).toBeInTheDocument();
  });

  it.each<[LiveStatus, string]>([
    ["working", "A turn is running. Wait until it ends."],
    ["working-in-background", "A turn is running. Wait until it ends."],
    ["needs-you", "Answer the question first."],
  ])("turns Hand over… and Summarise off with the server's reason on %s", async (status, reason) => {
    const claude: CardClaude = { summarise: { enabled: false, reason }, write_handover: { enabled: false, reason, again: false }, run: null };
    await show({ status, claude });

    expect(screen.getByRole("button", { name: "Hand over…" })).toBeDisabled();
    expect(screen.getByText(reason)).toBeInTheDocument();
    openMenu();
    expect(item("Summarise")).toHaveAttribute("aria-disabled", "true");
    expect(item("Summarise")).toHaveTextContent(reason);
    if (status !== "needs-you") expect(item("Copy resume command")).toHaveTextContent("No resume command while this session is working.");
  });

  it("asks for the Summarise confirmation from the menu", async () => {
    const claude: CardClaude = { summarise: { enabled: true, reason: "" }, write_handover: { enabled: true, reason: "", again: false }, run: null };
    const handlers = await show({ claude });

    openMenu();
    fireEvent.click(item("Summarise"));

    expect(handlers.onSummarise).toHaveBeenCalled();
  });

  it("says the folder is gone and turns only the resume command off", async () => {
    await show({ folder_exists: false });

    expect(screen.getByText("Folder no longer exists. Only the resume command is off.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hand over…" })).toBeEnabled();
    openMenu();
    expect(item("Copy resume command")).toHaveTextContent("Folder no longer exists.");
  });

  it("only reads on another device", async () => {
    await show({ claude: { summarise: { enabled: true, reason: "" }, write_handover: { enabled: true, reason: "", again: false }, run: null } }, { isLocal: false });

    expect(screen.queryByRole("button", { name: "Hand over…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Flag" })).toBeNull();
    openMenu();
    expect(item("Summarise")).toHaveTextContent("Only on the PC the Ledger runs on.");
    expect(screen.queryByRole("menuitem", { name: "Add note" })).toBeNull();
  });
});

describe("where the session's work went", () => {
  const other = { id: 9, session_id: "mock-2", title: "Mock day two", deleted: false };

  it.each([
    ["Continued in", { waiting: null, continued_in: other, continues: null }],
    ["Continues", { waiting: null, continued_in: null, continues: other }],
  ])("says %s with a link", async (lead, follow_up) => {
    await show({ follow_up });

    expect(screen.getByText(lead, { exact: false, selector: "span" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mock day two" })).toHaveAttribute("href", "/?view=followups&followup=9");
  });
});

describe("a failed handover", () => {
  function failed(point: HandoverPoint | null): Partial<Card> {
    return {
      status: "your-turn",
      handover_failure: { created_at: "2026-12-15T03:05:00", error: "Claude did not answer." },
      claude: {
        summarise: { enabled: true, reason: "" },
        write_handover: { enabled: true, reason: "", again: false },
        run: { action: "handover", state: "failed", model: "sonnet", error: "Claude did not answer.", request: { note: "Mock note", point } },
      },
    };
  }

  const retry = async (handlers: { onFlag: ReturnType<typeof vi.fn> }) => {
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(handlers.onFlag).toHaveBeenCalled());
    return handlers.onFlag.mock.calls[0];
  };

  it("keeps Try again off while the session is Working again", async () => {
    const reason = "A turn is running. Wait until it ends.";
    const over = failed(null);
    await show({ ...over, status: "working", claude: { ...over.claude!, write_handover: { enabled: false, reason, again: false } } });

    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
  });

  it("says why once, with a chip and Try again", async () => {
    await show(failed(null));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t write the handover (03:05)");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.getByText("Handover failed")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("tries again for the message with the note", async () => {
    const [source, prefill] = await retry(await show(failed({ message_index: 7 })));

    expect(source).toMatchObject({ type: "message", index: 7, text: "Mock failing step" });
    expect(prefill).toEqual({ initialChoice: "handover", initialNote: "Mock note" });
  });

  it("tries again for the checkpoint", async () => {
    const [source] = await retry(await show(failed({ checkpoint_id: 3 })));

    expect(source).toMatchObject({ type: "checkpoint", checkpointId: 3, text: "Mock checkpoint text" });
  });

  it("keeps the point on the whole session when its text cannot be found", async () => {
    const [source, prefill] = await retry(await show(failed({ message_index: 99 })));

    expect(source).toMatchObject({ type: "session" });
    expect(prefill).toEqual({ initialChoice: "handover", initialNote: "Mock note", initialPoint: { message_index: 99 } });
  });

  it("tries the whole session with an empty note after a restart", async () => {
    const [source, prefill] = await retry(await show({ ...failed(null), claude: undefined }));

    expect(source).toMatchObject({ type: "session", sessionId: "mock-1" });
    expect(prefill).toEqual({ initialChoice: "handover", initialNote: undefined });
  });
});

describe("Checkpoint history button", () => {
  it("is shown for a session with a start time and no checkpoints, so its Started row can be flagged", async () => {
    await show({ started_at: "2026-12-15T07:00:00" });

    expect(screen.getByRole("button", { name: "Show checkpoints" })).toBeInTheDocument();
  });

  it("is hidden when the session has no start time and no checkpoints", async () => {
    await show({});

    expect(screen.queryByRole("button", { name: "Show checkpoints" })).toBeNull();
  });
});


const summaryOf = (id: number, summary: string, state: "ok" | "failed", error = "") => ({ id, created_at: "2026-12-15T02:00:00", summary, state, source: "ledger" as const, error });
const CLAUDE: CardClaude = { summarise: { enabled: true, reason: "" }, write_handover: { enabled: true, reason: "", again: false }, run: null };

describe("a card whose summary failed", () => {
  it("keeps the last good summary under Result, with the chip and the alert", async () => {
    await show({ claude: CLAUDE, latest_checkpoint: summaryOf(2, "", "failed", "Claude did not answer."), last_summary: summaryOf(1, "Mock good summary", "ok") });

    expect(screen.getByText("Mock good summary")).toBeInTheDocument();
    expect(screen.queryByText("Finished without a summary.")).toBeNull();
    expect(screen.getByText("Summary failed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t write the summary");
  });

  it("uses the same chip and alert right after a failed run", async () => {
    const run = { action: "summarise" as const, state: "failed" as const, model: "haiku", error: "Claude did not answer.", finished_at: "2026-12-15T03:00:00" };
    await show({ claude: { ...CLAUDE, run }, latest_checkpoint: summaryOf(1, "Mock good summary", "ok") });

    expect(screen.getByText("Summary failed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t write the summary");
    expect(screen.queryByText(/The summary could not be written/)).toBeNull();
  });

  it("leaves Continue the only primary button of a handed over card", async () => {
    await show({ status: "handed-over", handover: HANDOVER, claude: CLAUDE, latest_checkpoint: summaryOf(2, "", "failed", "Claude did not answer.") });

    expect(screen.getByRole("button", { name: "Retry" })).not.toHaveClass("button-primary");
    expect(screen.getByRole("button", { name: "Continue" })).toHaveClass("button-primary");
  });
});

describe("what the menu of a card opens", () => {
  const menuButton = () => screen.getByRole("button", { name: "More actions for Mock session" });

  it("shows the handover note with the focus on it, closed by Hide or Escape", async () => {
    await show({ status: "handed-over", handover: HANDOVER });

    openMenu();
    fireEvent.click(item("Read handover"));
    const note = screen.getByRole("region", { name: "Handover" });
    expect(note).toHaveFocus();
    fireEvent.keyDown(note, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Handover" })).toBeNull();
    expect(menuButton()).toHaveFocus();
    // Its tooltip stays shut, so it does not open over the card.
    expect(menuButton()).toHaveAttribute("data-quiet-tip");

    openMenu();
    fireEvent.click(item("Read handover"));
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("region", { name: "Handover" })).toBeNull();
    expect(menuButton()).toHaveFocus();
  });

  it("puts the focus in the note field, which Escape closes while it is empty", async () => {
    await show({});

    openMenu();
    fireEvent.click(item("Add note"));
    const field = screen.getByRole("textbox", { name: "Note on Mock session" });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "Mock" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field).toBeInTheDocument();
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Note on Mock session" })).toBeNull();
    expect(menuButton()).toHaveFocus();
  });
});
