import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { CardClaude, ClaudeRun, TimelineCard as Card } from "../../api/types";
import { SummariseDialog } from "./ClaudeActions";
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
  summariseEstimate?: () => Promise<Response> | Response;
}

function stub(api: Api = {}) {
  const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
    if (input === "/api/meta") return json({ refreshed_at: null, is_local: api.isLocal ?? true, remote_mode: { enabled: false } });
    if (input.endsWith("/checkpoints/estimate"))
      return (api.summariseEstimate ?? (() => json({ model: "haiku", input_tokens: 6800, reply_cap_tokens: 300 })))();
    if (input.endsWith("/checkpoints/summarise"))
      return json({ run: { action: "summarise", state: "running", model: "haiku" } }, 202);
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The card with the confirmation held beside it, as the Timeline view holds it. */
function Harness({ shown }: { shown: Card }) {
  const [summarising, setSummarising] = useState(false);
  const [nothingNew, setNothingNew] = useState<string>();
  return (
    <>
      <TimelineCard card={shown} now={new Date(2026, 11, 15, 8, 0)} onOpenSession={vi.fn()} onSummarise={() => setSummarising(true)} nothingNew={nothingNew} />
      {summarising && <SummariseDialog card={shown} onNothingNew={setNothingNew} onClose={() => setSummarising(false)} />}
    </>
  );
}

function show(over: Partial<Card> = {}, api: Api = {}) {
  const fetchMock = stub(api);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <Harness shown={card(over)} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const calls = (fetchMock: ReturnType<typeof stub>, suffix: string) =>
  fetchMock.mock.calls.filter((c) => String(c[0]).endsWith(suffix));

afterEach(() => vi.unstubAllGlobals());

const run = (over: Partial<ClaudeRun>): ClaudeRun => ({ action: "handover", state: "running", model: "sonnet", ...over });

/** Chooses Summarise from the card's menu. */
async function chooseSummarise() {
  // The meta answer arrives after the first draw; the menu is opened once it has.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  fireEvent.click(screen.getByRole("button", { name: "More actions for Mock session" }));
  await waitFor(() => expect(screen.getByRole("menuitem", { name: "Summarise" })).not.toHaveAttribute("aria-disabled"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Summarise" }));
}

describe("the Summarise confirmation", () => {
  it("shows the estimate and runs only after Summarise is pressed, then gives the focus back", async () => {
    const fetchMock = show();
    await chooseSummarise();
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toHaveTextContent("Sends about 6,800 tokens of new transcript lines and the last summary and replies with up to about 300. Model: Claude Haiku."));
    expect(dialog).toHaveTextContent("Summarise with Claude Haiku?");
    expect(calls(fetchMock, "/checkpoints/summarise")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Summarise" }));
    await waitFor(() => expect(calls(fetchMock, "/checkpoints/summarise")).toHaveLength(1));
    expect(JSON.parse(String(calls(fetchMock, "/checkpoints/summarise")[0][1]?.body))).toEqual({ confirmed: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "More actions for Mock session" })).toHaveFocus();
  });

  it("Cancel runs nothing", async () => {
    const fetchMock = show();
    await chooseSummarise();
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toHaveTextContent("6,800"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls(fetchMock, "/checkpoints/summarise")).toHaveLength(0);
  });

  it("when the estimate fails says nothing was sent and Retry asks again", async () => {
    let attempts = 0;
    const fetchMock = show(
      {},
      {
        summariseEstimate: () => {
          attempts += 1;
          return attempts === 1 ? json({ error: "estimate_failed", message: "no" }, 500) : json({ model: "haiku", input_tokens: 6800, reply_cap_tokens: 300 });
        },
      },
    );
    await chooseSummarise();
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The estimate could not be worked out. Nothing was sent to Claude.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(dialog).toHaveTextContent("6,800"));
    expect(calls(fetchMock, "/checkpoints/estimate")).toHaveLength(2);
  });

  it("says on the card that nothing is new, with the time", async () => {
    show(
      { latest_checkpoint: { id: 1, created_at: "2026-12-15T03:05:00", state: "ok", source: "ledger", summary: "Mock" } },
      { summariseEstimate: () => json({ model: "haiku", input_tokens: 0, reply_cap_tokens: 0, nothing_new: true }) },
    );
    await chooseSummarise();

    expect(await screen.findByText("Nothing new was said since the last summary at 03:05, so there is nothing to summarise.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the run lines on the card", () => {
  it("shows Running for the handover with the model", async () => {
    show({ claude: claude({ run: run({}) }) });
    expect(await screen.findByText("Writing the handover with Claude Sonnet. You can leave this page.")).toBeInTheDocument();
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

  it("shows Failed for the summary with the reason and a Retry that reopens the estimate", async () => {
    const fetchMock = show({
      claude: claude({ run: run({ action: "summarise", model: "haiku", state: "failed", error: "Claude did not answer in time. Retry later." }) }),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t write the summary");
    expect(screen.getByRole("alert")).toHaveTextContent("Claude did not answer.");
    const retry = await screen.findByRole("button", { name: "Retry" });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    expect(await screen.findByText("Summarise with Claude Haiku?")).toBeInTheDocument();
    await waitFor(() => expect(calls(fetchMock, "/checkpoints/estimate")).toHaveLength(1));
  });

  it("keeps the specific reason when Claude Code was not found", async () => {
    const reason = "Claude Code was not found. Install it and sign in, then Retry.";
    show({ claude: claude({ run: run({ action: "summarise", model: "haiku", state: "failed", error: reason }) }) });
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
  });

  it("shows a failed handover as one alert, not as a run line", async () => {
    show({
      handover_failure: { created_at: "2026-12-15T03:05:00", error: "Claude did not answer." },
      claude: claude({ run: run({ state: "failed", error: "Claude did not answer." }) }),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t write the handover (03:05)Claude did not answer.");
    expect(screen.queryByRole("status")).toBeNull();
  });
});
