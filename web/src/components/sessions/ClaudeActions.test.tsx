import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { CardClaude, ClaudeRun, TimelineCard as Card } from "../../api/types";
import { TimelineCard } from "./TimelineCard";

const ON: CardClaude = {
  summarise: { enabled: true, reason: "" },
  write_handover: { enabled: true, reason: "", again: false },
  run: null,
};

function claude(over: Partial<CardClaude> = {}): CardClaude {
  return { ...ON, ...over };
}

function card(over: Partial<Card> = {}): Card {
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
    claude: ON,
    ...over,
  };
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

interface Api {
  isLocal?: boolean;
  handoverEstimate?: () => Promise<Response> | Response;
  summariseEstimate?: () => Promise<Response> | Response;
}

function stub(api: Api = {}) {
  const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
    if (input === "/api/meta") return json({ refreshed_at: null, is_local: api.isLocal ?? true, remote_mode: { enabled: false } });
    if (input.endsWith("/handover/estimate"))
      return (api.handoverEstimate ?? (() => json({ model: "sonnet", input_tokens: 14200, reply_cap_tokens: 2000 })))();
    if (input.endsWith("/checkpoints/estimate"))
      return (api.summariseEstimate ?? (() => json({ model: "haiku", input_tokens: 6800, reply_cap_tokens: 300 })))();
    if (input.endsWith("/handover/write") || input.endsWith("/checkpoints/summarise"))
      return json({ run: { action: "handover", state: "running", model: "sonnet" } }, 202);
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function show(over: Partial<Card> = {}, api: Api = {}) {
  const fetchMock = stub(api);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <TimelineCard card={card(over)} now={new Date(2026, 11, 15, 8, 0)} onOpenSession={vi.fn()} />
    </QueryClientProvider>,
  );
  return fetchMock;
}

const calls = (fetchMock: ReturnType<typeof stub>, suffix: string) =>
  fetchMock.mock.calls.filter((c) => String(c[0]).endsWith(suffix));

afterEach(() => vi.unstubAllGlobals());

const run = (over: Partial<ClaudeRun>): ClaudeRun => ({ action: "handover", state: "running", model: "sonnet", ...over });

describe("Summarise and Write handover on a Timeline card", () => {
  it("are normal buttons placed after Copy resume command", async () => {
    show();
    const summarise = await screen.findByRole("button", { name: "Summarise" });
    await waitFor(() => expect(summarise).toBeEnabled());
    const handover = screen.getByRole("button", { name: "Write handover" });
    expect(summarise.className).not.toContain("button-primary");
    expect(handover.className).not.toContain("button-primary");
    const names = screen.getAllByRole("button").map((b) => b.textContent);
    expect(names.indexOf("Copy resume command")).toBeLessThan(names.indexOf("Summarise"));
    expect(names.indexOf("Summarise")).toBeLessThan(names.indexOf("Write handover"));
  });

  it.each([
    ["working", "A turn is running. Wait until it ends."],
    ["working-in-background", "A turn is running. Wait until it ends."],
    ["needs-you", "Answer the question first."],
  ] as const)("are off with the reason as visible text on %s", async (status, reason) => {
    show({
      status,
      claude: claude({ summarise: { enabled: false, reason }, write_handover: { enabled: false, reason, again: false } }),
    });
    await screen.findByText(reason);
    expect(screen.getAllByText(reason)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Summarise" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Write handover" })).toBeDisabled();
  });

  it("turns Summarise off with the Nothing new line while Write handover stays on", async () => {
    const reason = "Nothing new was said since the last summary at 03:05, so there is nothing to summarise.";
    show({ claude: claude({ summarise: { enabled: false, reason } }) });
    await screen.findByText(reason);
    expect(screen.getByRole("button", { name: "Summarise" })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Write handover" })).toBeEnabled());
  });

  it("are off on another device with the PC-only text, in place of the status reasons", async () => {
    const reason = "A turn is running. Wait until it ends.";
    show(
      { status: "working", claude: claude({ summarise: { enabled: false, reason }, write_handover: { enabled: false, reason, again: false } }) },
      { isLocal: false },
    );
    await screen.findByText("Only on the PC the Ledger runs on.");
    expect(screen.queryByText(reason)).toBeNull();
    expect(screen.getByRole("button", { name: "Summarise" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Write handover" })).toBeDisabled();
  });

  it("offers Write handover again on a Handed over card", async () => {
    show({ status: "handed-over", claude: claude({ write_handover: { enabled: true, reason: "", again: true } }) });
    expect(await screen.findByRole("button", { name: "Write handover again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write handover" })).toBeNull();
  });

  it("shows no buttons when the server sent no claude field", () => {
    show({ claude: undefined });
    expect(screen.queryByRole("button", { name: "Summarise" })).toBeNull();
  });
});

describe("the confirmation behind each button", () => {
  async function press(name: string) {
    const button = await screen.findByRole("button", { name });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
  }

  it("shows the estimate loading with the confirm button off, then the numbers", async () => {
    let release: (r: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => (release = resolve));
    show({}, { handoverEstimate: () => pending });
    await press("Write handover");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Write a handover with Claude Sonnet?");
    expect(dialog).toHaveTextContent("Working out the estimate…");
    expect(within(dialog).getByRole("button", { name: "Write it" })).toBeDisabled();
    release(json({ model: "sonnet", input_tokens: 14200, reply_cap_tokens: 2000 }));
    await waitFor(() => expect(dialog).toHaveTextContent("Sends about 14,200 tokens of transcript and replies with up to about 2,000"));
    expect(within(dialog).getByRole("button", { name: "Write it" })).toBeEnabled();
  });

  it("confirms a summary with the Haiku wording and runs it only after Summarise is pressed", async () => {
    const fetchMock = show();
    await press("Summarise");
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toHaveTextContent("Sends about 6,800 tokens of new transcript lines and the last summary and replies with up to about 300. Model: Claude Haiku."));
    expect(dialog).toHaveTextContent("Summarise with Claude Haiku?");
    expect(calls(fetchMock, "/checkpoints/summarise")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Summarise" }));
    await waitFor(() => expect(calls(fetchMock, "/checkpoints/summarise")).toHaveLength(1));
    expect(JSON.parse(String(calls(fetchMock, "/checkpoints/summarise")[0][1]?.body))).toEqual({ confirmed: true });
  });

  it("Cancel runs nothing", async () => {
    const fetchMock = show();
    await press("Write handover");
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toHaveTextContent("14,200"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls(fetchMock, "/handover/write")).toHaveLength(0);
    expect(calls(fetchMock, "/checkpoints/summarise")).toHaveLength(0);
  });

  it("when the estimate fails says nothing was sent and Retry asks again", async () => {
    let attempts = 0;
    const fetchMock = show(
      {},
      {
        handoverEstimate: () => {
          attempts += 1;
          return attempts === 1 ? json({ error: "estimate_failed", message: "no" }, 500) : json({ model: "sonnet", input_tokens: 14200, reply_cap_tokens: 2000 });
        },
      },
    );
    await press("Write handover");
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The estimate could not be worked out. Nothing was sent to Claude.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(dialog).toHaveTextContent("14,200"));
    expect(calls(fetchMock, "/handover/estimate")).toHaveLength(2);
    expect(calls(fetchMock, "/handover/write")).toHaveLength(0);
  });
});

describe("the run lines on the card", () => {
  it("shows Running for the handover with the model", async () => {
    show({ claude: claude({ run: run({}) }) });
    expect(await screen.findByText("Writing the handover with Claude Sonnet. You can leave this page.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Write handover" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Summarise" })).toBeDisabled();
  });

  it("shows Running for the summary", async () => {
    show({ claude: claude({ run: run({ action: "summarise", model: "haiku" }) }) });
    expect(await screen.findByText("Summarising with Claude Haiku. You can leave this page.")).toBeInTheDocument();
  });

  it("shows Done for the handover", async () => {
    show({ claude: claude({ run: run({ state: "done", finished_at: "2026-12-15T03:05:00" }) }) });
    expect(await screen.findByText("Handover written.")).toBeInTheDocument();
    expect(screen.queryByText(/tokens sent/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("shows the follow-up a finished handover created", async () => {
    show({ claude: claude({ run: run({ state: "done", result: { handover: {}, follow_up: { id: 9, title: "Mock session", status: "waiting" } } }) }) });
    expect(await screen.findByText("Handover written. Follow-up created: Mock session")).toBeInTheDocument();
  });

  it("says the handover stands when only its follow-up failed", async () => {
    show({ claude: claude({ run: run({ state: "done", result: { handover: {}, follow_up: { error: "The follow-up could not be created." } } }) }) });
    expect(await screen.findByText("Handover written. The follow-up could not be created. The handover still stands.")).toBeInTheDocument();
  });

  it("shows the Write handover confirmation with the line about the follow-up, and the summary one without it", async () => {
    show();
    const write = await screen.findByRole("button", { name: "Write handover" });
    await waitFor(() => expect(write).toBeEnabled());
    fireEvent.click(write);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toHaveTextContent("14,200"));
    expect(dialog).toHaveTextContent("It also creates a follow-up to track resuming.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Summarise" }));
    const summary = await screen.findByRole("dialog");
    await waitFor(() => expect(summary).toHaveTextContent("6,800"));
    expect(summary).not.toHaveTextContent("track resuming");
  });

  it("shows Done for the summary with the checkpoint time and model, and Close hides it", async () => {
    show({
      claude: claude({
        run: run({ action: "summarise", model: "haiku", state: "done", input_tokens: 6800, result: { checkpoint: { created_at: "2026-12-15T08:30:00" } } }),
      }),
    });
    expect(
      await screen.findByText("Summary added to the card: checkpoint 08:30, written by Claude Haiku. About 6,800 tokens sent."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText(/Summary added to the card/)).toBeNull();
  });

  it("shows Failed for the handover with the reason, Nothing was saved, and Retry reopening the confirmation", async () => {
    const fetchMock = show({ claude: claude({ run: run({ state: "failed", error: "Claude could not be reached. Sign in to Claude Code, then Retry. (exit 1)" }) }) });
    expect(await screen.findByText("The handover could not be written: Claude did not answer. Nothing was saved.")).toBeInTheDocument();
    const retry = await screen.findByRole("button", { name: "Retry" });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    expect(await screen.findByText("Write a handover with Claude Sonnet?")).toBeInTheDocument();
    expect(calls(fetchMock, "/handover/write")).toHaveLength(0);
  });

  it("shows Failed for the summary with the reason and a Retry that reopens the estimate", async () => {
    const fetchMock = show({
      claude: claude({ run: run({ action: "summarise", model: "haiku", state: "failed", error: "Claude did not answer in time. Retry later." }) }),
    });
    expect(await screen.findByText("The summary could not be written: Claude did not answer. Try again.")).toBeInTheDocument();
    const retry = await screen.findByRole("button", { name: "Retry" });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    expect(await screen.findByText("Summarise with Claude Haiku?")).toBeInTheDocument();
    await waitFor(() => expect(calls(fetchMock, "/checkpoints/estimate")).toHaveLength(1));
  });

  it("keeps the specific reason when Claude Code was not found", async () => {
    const reason = "Claude Code was not found. Install it and sign in, then Retry.";
    show({ claude: claude({ run: run({ action: "summarise", model: "haiku", state: "failed", error: reason }) }) });
    expect(await screen.findByText(`The summary could not be written: ${reason}`)).toBeInTheDocument();
  });

  it("does not repeat a failure the run line already reports as a second alert", async () => {
    show({
      handover_failure: { created_at: "2026-12-15T03:05:00", error: "Claude did not answer." },
      claude: claude({ run: run({ state: "failed", error: "Claude did not answer." }) }),
    });
    await screen.findByText(/The handover could not be written/);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(await screen.findAllByRole("button", { name: "Retry" })).toHaveLength(1);
  });
});
