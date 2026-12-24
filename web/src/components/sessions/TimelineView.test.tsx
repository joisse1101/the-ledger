import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { Note, TimelineCard, TimelineResponse } from "../../api/types";
import { SessionsPage } from "../../pages/SessionsPage";
import { LAST_VISIT_KEY } from "../../lib/timeline";

const iso = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();

function card(over: Partial<TimelineCard>): TimelineCard {
  return {
    session_id: "mock-1",
    title: "Mock session",
    project: "alpha",
    git_branch: "main",
    worktree: null,
    started_at: iso(15, 6, 40),
    updated_at: iso(15, 7, 40),
    why: "Add a story index",
    status: "working",
    status_label: "Working",
    quiet_minutes: null,
    latest_checkpoint: null,
    checkpoint_count: 0,
    flag_count: 0,
    handover: null,
    handover_failure: null,
    folder: "C:\\work\\alpha",
    folder_exists: true,
    claude: { summarise: { enabled: true, reason: "" }, write_handover: { enabled: true, reason: "", again: false }, run: null },
    ...over,
  };
}

const COUNTS = { working: 0, "working-in-background": 0, "needs-you": 0, "your-turn": 0, "handed-over": 0, ended: 0 };
const OPTIONS = { projects: ["alpha", "beta"], versions: [], branches: [], worktrees: [] };

function stubApi(cards: TimelineCard[], counts: Partial<typeof COUNTS> = {}, opts: { isLocal?: boolean; estimate?: Response; run?: Response; notes?: Note[]; due?: Note[] } = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  const response: TimelineResponse = { cards, counts: { ...COUNTS, ...counts }, status_counts: { all: 0, ongoing: 0, "handed-over": 0, ended: 0 }, range: "week", months: [] };
  const fetchMock = vi.fn(async (input: string) => {
    const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
    if (input === "/api/meta") return respond({ refreshed_at: null, is_local: opts.isLocal ?? true, remote_mode: { enabled: false } });
    if (input.startsWith("/api/timeline")) return respond(response);
    if (input.startsWith("/api/transcripts")) return respond({ items: [], total: 0, options: OPTIONS });
    if (input.startsWith("/api/follow-ups")) return respond({ follow_ups: [] });
    if (input === "/api/notes/due") return respond({ notes: opts.due ?? [] });
    if (input === "/api/notes") return respond({ notes: opts.notes ?? [] });
    if (input.endsWith("/handover/estimate")) return opts.estimate ?? respond({ model: "sonnet", input_tokens: 14200, reply_cap_tokens: 2000 });
    if (input.endsWith("/checkpoints/estimate")) return opts.estimate ?? respond({ model: "haiku", input_tokens: 6800, reply_cap_tokens: 300 });
    if (input.endsWith("/handover/write") || input.endsWith("/checkpoints/summarise")) {
      return opts.run ?? new Response(JSON.stringify({ run: { action: "handover", state: "running", model: "sonnet" } }), { status: 202, headers: { "content-type": "application/json" } });
    }
    if (input.endsWith("/checkpoints")) {
      return respond({
        checkpoints: [
          { id: 2, session_id: "mock-1", created_at: iso(15, 7, 40), summary: "Writing the index", source: "ledger", state: "ok", through_line: 9, error: "" },
          { id: 1, session_id: "mock-1", created_at: iso(15, 6, 55), summary: "Planned the index", source: "session", state: "ok", through_line: 3, error: "" },
        ],
      });
    }
    if (input.endsWith("/handover")) return respond({ id: 1, session_id: "mock-1", created_at: iso(15, 3, 5), pointer: "", text: "Goal: fix the flake" });
    if (input.endsWith("/outcome")) return respond({ outcome: { kind: "pull-request", number: 12, state: "merged", url: "https://example.com/pr/12" } });
    if (input.startsWith("/api/session")) return respond({});
    return respond({ sessions: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function noteOf(over: Partial<Note>): Note {
  return { id: 1, kind: "thought", text: "A loose thought", session_id: null, follow_up_id: null, next_action: "", remind_at: null, done_at: null, created_at: iso(15, 8, 5), updated_at: "", ...over };
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderTimeline(url = "/sessions?view=timeline") {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <SessionsPage />
        <Search />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 8, 10));
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the Timeline view", () => {
  it("groups cards into Now, Since you left and earlier days under a marker", async () => {
    window.localStorage.setItem(LAST_VISIT_KEY, new Date(2026, 11, 14, 23, 40).toISOString());
    stubApi(
      [
        card({ session_id: "a", title: "Working one" }),
        card({ session_id: "b", title: "Finished one", status: "ended", status_label: "Ended", updated_at: iso(15, 0, 15) }),
        card({ session_id: "c", title: "Old one", status: "ended", status_label: "Ended", updated_at: iso(14, 9, 0) }),
      ],
      { working: 1, ended: 2 },
    );
    renderTimeline();

    const now = await screen.findByRole("region", { name: "Now" });
    expect(within(now).getByRole("heading", { name: "Working one" })).toBeInTheDocument();
    const since = screen.getByRole("region", { name: "Since you left (Mon 23:40)" });
    expect(within(since).getByRole("heading", { name: "Finished one" })).toBeInTheDocument();
    expect(within(since).getByText("Ended")).toBeInTheDocument();
    expect(screen.getByText("You were last here at Mon 23:40")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Yesterday" })).getByRole("heading", { name: "Old one" })).toBeInTheDocument();
  });

  it("shows the summary strip with the counts and no Since you left band on a first visit", async () => {
    stubApi([card({})], { working: 3, "needs-you": 1, "handed-over": 2, ended: 2 });
    renderTimeline();

    const strip = await screen.findByRole("list", { name: "Summary" });
    const tiles = within(strip).getAllByRole("listitem").map((li) => li.textContent);
    expect(tiles[0]).toContain("3Working");
    expect(tiles[2]).toContain("1Needs you");
    expect(tiles[4]).toContain("2Ended");
    expect(screen.queryByRole("region", { name: /Since you left/ })).toBeNull();
  });

  it("says nothing is new since the last visit when no card is newer", async () => {
    window.localStorage.setItem(LAST_VISIT_KEY, new Date(2026, 11, 15, 8, 0).toISOString());
    stubApi([card({})], { working: 1 });
    renderTimeline();

    expect(await screen.findByText("Nothing new since 08:00")).toBeInTheDocument();
  });

  it("explains a Timeline with no sessions", async () => {
    stubApi([]);
    renderTimeline();
    expect(await screen.findByText("No sessions in the Timeline yet")).toBeInTheDocument();
  });

  it("names the filters when nothing matches and Clear filters resets them", async () => {
    stubApi([], { ended: 2 });
    renderTimeline("/sessions?view=timeline&status=completed&flagged=1");

    expect(await screen.findByText("No ended sessions are flagged")).toBeInTheDocument();
    expect(screen.getAllByText("Past week · All projects · Ended · Flagged only").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toBe("?view=timeline"));
  });

  it("asks the API with the shared filters", async () => {
    const fetchMock = stubApi([card({})], { working: 1 });
    renderTimeline("/sessions?view=timeline&range=day&project=alpha&status=ongoing&flagged=1");
    await screen.findByRole("region", { name: "Now" });
    const url = fetchMock.mock.calls.map((c) => c[0] as string).find((u) => u.startsWith("/api/timeline"))!;
    expect(url).toBe("/api/timeline?range=day&project=alpha&status=ongoing&flagged_only=true");
  });
});

describe("a Timeline card", () => {
  it("says there is no summary yet and that Summarise writes one on request", async () => {
    stubApi([card({ started_at: iso(15, 7, 52), updated_at: iso(15, 8, 0) })], { working: 1 });
    renderTimeline();
    expect(await screen.findByText(/No summary yet\. Press Summarise when you want one\./)).toBeInTheDocument();
    expect(screen.queryByText(/First summary by the Ledger/)).toBeNull();
    expect(screen.getByRole("button", { name: "Show checkpoints" })).toBeInTheDocument();
    expect(screen.getByText("Add a story index")).toBeInTheDocument();
  });

  it("shows the Quiet warning, amber and with words", async () => {
    stubApi([card({ quiet_minutes: 32 })], { working: 1 });
    renderTimeline();
    expect(await screen.findByText("Quiet for 32 min")).toBeInTheDocument();
  });

  it("opens a card's checkpoint history when the URL names that session and checkpoint", async () => {
    stubApi([card({ checkpoint_count: 2 })], { working: 1 });
    renderTimeline("/sessions?view=timeline&checkpoint_session=mock-1&checkpoint=1");
    expect(await screen.findByText("Planned the index", { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide checkpoints" })).toHaveAttribute("aria-expanded", "true");
  });

  it("gives a local PC a flag button on every history row", async () => {
    stubApi([card({ checkpoint_count: 2 })], { working: 1 });
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Show checkpoints" }));
    await screen.findByText("Planned the index", { exact: false });
    expect(await screen.findAllByRole("button", { name: /^Flag checkpoint/ })).toHaveLength(3);
  });

  it("gives a remote device no flag button on the history rows", async () => {
    stubApi([card({ checkpoint_count: 2 })], { working: 1 }, { isLocal: false });
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Show checkpoints" }));
    await screen.findByText("Planned the index", { exact: false });
    expect(screen.queryByRole("button", { name: /^Flag checkpoint/ })).toBeNull();
  });

  it("shows the latest checkpoint and expands the history oldest first", async () => {
    stubApi(
      [card({ checkpoint_count: 2, latest_checkpoint: { id: 2, created_at: iso(15, 7, 40), summary: "Writing the index", state: "ok", source: "ledger" } })],
      { working: 1 },
    );
    renderTimeline();
    expect(await screen.findByText("Writing the index")).toBeInTheDocument();
    expect(screen.getByText("Checkpoint 07:40 · by the Ledger")).toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show checkpoints" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);

    await screen.findByText("Planned the index", { exact: false });
    const items = screen.getAllByRole("listitem").filter((li) => li.classList.contains("lg-cp"));
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining("Started"),
      expect.stringContaining("Planned the index"),
      expect.stringContaining("Writing the index"),
    ]);
    expect(items[1].textContent).toContain("Note from the session");
    expect(screen.getByRole("button", { name: "Hide checkpoints" })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Hide checkpoints" }));
    expect(screen.queryByText("Planned the index")).toBeNull();
  });

  it("reads the handover of a handed-over card", async () => {
    stubApi(
      [card({ status: "handed-over", status_label: "Handed over", handover: { created_at: iso(15, 3, 5), pointer: "" } })],
      { "handed-over": 1 },
    );
    window.localStorage.setItem(LAST_VISIT_KEY, new Date(2026, 11, 14, 20, 0).toISOString());
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Read handover" }));
    expect(await screen.findByLabelText("Handover text")).toHaveTextContent("Goal: fix the flake");
    expect(screen.getByRole("button", { name: "Hide handover" })).toBeInTheDocument();
  });

  it("shows a failed handover with a chip, the reason and a Retry that goes through the confirmation", async () => {
    const failure = { created_at: iso(15, 1, 0), error: "Sign in to Claude Code, then Retry." };
    const fetchMock = stubApi(
      [card({ status: "your-turn", status_label: "Your turn", handover_failure: failure })],
      { "your-turn": 1 },
    );
    renderTimeline();
    expect(await screen.findByText("Handover failed")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t write the handover (01:00)");
    expect(screen.getByRole("alert")).toHaveTextContent("Sign in to Claude Code, then Retry.");
    expect(screen.getByRole("alert")).toHaveTextContent("the session is untouched");
    fireEvent.click(await within(screen.getByRole("alert")).findByRole("button", { name: "Retry" }));
    // Retry opens the estimate; nothing is written until it is confirmed.
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/sessions/mock-1/handover/estimate", expect.objectContaining({ method: "POST" })),
    );
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith("/handover/write"))).toBe(false);
    expect(await screen.findByText("Write a handover with Claude Sonnet?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Write it" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/sessions/mock-1/handover/write", expect.objectContaining({ method: "POST" })),
    );
  });

  it("shows a failed handover whose Claude run gave no answer as the board's short reason", async () => {
    const failure = { created_at: iso(15, 1, 0), error: "Claude could not be reached. Sign in to Claude Code, then Retry. (exit 1: boom)" };
    stubApi([card({ status: "your-turn", status_label: "Your turn", handover_failure: failure })], { "your-turn": 1 });
    renderTimeline();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Claude did not answer. Nothing was saved");
    expect(alert).not.toHaveTextContent("boom");
  });

  it("shows why a confirmed handover could not start", async () => {
    const failure = { created_at: iso(15, 1, 0), error: "Claude did not answer in time. Retry later." };
    const refused = new Response(JSON.stringify({ detail: "Claude is signed out" }), { status: 409, headers: { "content-type": "application/json" } });
    stubApi([card({ status: "your-turn", status_label: "Your turn", handover_failure: failure })], { "your-turn": 1 }, { run: refused });
    renderTimeline();
    fireEvent.click(await within(await screen.findByRole("alert")).findByRole("button", { name: "Retry" }));
    fireEvent.click(await screen.findByRole("button", { name: "Write it" }));
    expect(await screen.findByText("Claude is signed out")).toBeInTheDocument();
  });

  it("offers no resume-from-handover or resume-session button, even with a handover", async () => {
    stubApi(
      [card({ status: "handed-over", status_label: "Handed over", handover: { created_at: iso(15, 3, 5), pointer: "h.md" } })],
      { "handed-over": 1 },
    );
    window.localStorage.setItem(LAST_VISIT_KEY, new Date(2026, 11, 14, 20, 0).toISOString());
    renderTimeline();
    expect(await screen.findByRole("button", { name: "Read handover" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Resume/ })).toBeNull();
  });

  it("shows no Retry button to a remote device", async () => {
    stubApi(
      [card({ status: "your-turn", status_label: "Your turn", handover_failure: { created_at: iso(15, 1, 0), error: "x" }, handover: { created_at: iso(15, 3, 5), pointer: "" } })],
      { "your-turn": 1 },
      { isLocal: false },
    );
    window.localStorage.setItem(LAST_VISIT_KEY, new Date(2026, 11, 14, 20, 0).toISOString());
    renderTimeline();
    await screen.findByText("Handover failed");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows a failed summary as a notice", async () => {
    stubApi(
      [card({ checkpoint_count: 1, latest_checkpoint: { id: 3, created_at: iso(15, 7, 0), summary: "", state: "failed", source: "ledger" } })],
      { working: 1 },
    );
    renderTimeline();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t write the summary (07:00)");
  });

  it("shows the summary failure reason and a Retry that asks for the estimate first", async () => {
    const failed = { id: 3, created_at: iso(15, 7, 0), summary: "", state: "failed" as const, source: "ledger" as const, error: "Sign in to Claude Code, then Retry." };
    const fetchMock = stubApi([card({ status: "your-turn", status_label: "Your turn", checkpoint_count: 1, latest_checkpoint: failed })], { "your-turn": 1 });
    renderTimeline();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Sign in to Claude Code, then Retry.");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/sessions/mock-1/checkpoints/estimate", expect.objectContaining({ method: "POST" })),
    );
    expect(await screen.findByText("Summarise with Claude Haiku?")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith("/checkpoints/summarise"))).toBe(false);
  });

  it("closes the estimate into the card's Nothing new line when there is nothing to summarise", async () => {
    const ok = { id: 3, created_at: iso(15, 8, 7), summary: "Fixing tests", state: "ok" as const, source: "ledger" as const };
    const none = new Response(JSON.stringify({ model: "haiku", input_tokens: 0, reply_cap_tokens: 300, nothing_new: true }), { status: 200, headers: { "content-type": "application/json" } });
    stubApi([card({ status: "your-turn", status_label: "Your turn", checkpoint_count: 1, latest_checkpoint: ok })], { "your-turn": 1 }, { estimate: none });
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Summarise" }));
    expect(await screen.findByText(/Nothing new was said since the last summary at 08:07/)).toBeInTheDocument();
  });

  it("opens the session detail card from the button and the URL names the session", async () => {
    stubApi([card({})], { working: 1 });
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Open session card" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toBe("?view=timeline&session=mock-1"));
  });

  it("draws the flag button, filled when the session already has a flagged issue, and no Resume without a handover", async () => {
    stubApi([card({ flag_count: 2 })], { working: 1 });
    renderTimeline();
    await screen.findByRole("region", { name: "Now" });
    expect(screen.getByRole("button", { name: "Flag (2 already flagged)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Resume/ })).toBeNull();
  });
});

describe("a card's flags", () => {
  it("reads 1 flagged beside the status for a bookmark, with no follow-up line and no 'issues flagged' line", async () => {
    stubApi([card({ flag_count: 1 })], { working: 1 });
    renderTimeline();
    const article = await screen.findByRole("article", { name: "Mock session" });
    expect(within(article).getByText("1 flagged")).toBeInTheDocument();
    expect(within(article).queryByText(/Bookmark:|Fix later:/)).toBeNull();
    expect(within(article).queryByText(/issues? flagged/)).toBeNull();
  });

  it("shows no line when the latest flag is a bookmark", async () => {
    stubApi([card({ flag_count: 1, latest_follow_up: { id: 4, title: "Kept for later", status: "waiting", kind: "bookmark" } })], { working: 1 });
    renderTimeline();
    const article = await screen.findByRole("article", { name: "Mock session" });
    expect(within(article).queryByText("Kept for later")).toBeNull();
  });

  it("reads 2 flagged and names the latest flagged Fix later", async () => {
    stubApi([card({ flag_count: 2, latest_follow_up: { id: 4, title: "Widget tests need port 8501", status: "waiting", kind: "fix-later" } })], { working: 1 });
    renderTimeline();
    const article = await screen.findByRole("article", { name: "Mock session" });
    expect(within(article).getByText("2 flagged")).toBeInTheDocument();
    expect(within(article).getByRole("button", { name: "Widget tests need port 8501" })).toBeInTheDocument();
  });

  it("opens the trail of that follow-up when its name on the card is pressed", async () => {
    stubApi([card({ flag_count: 2, latest_follow_up: { id: 4, title: "Widget tests need port 8501", status: "waiting", kind: "fix-later" } })], { working: 1 });
    renderTimeline();
    const article = await screen.findByRole("article", { name: "Mock session" });
    fireEvent.click(within(article).getByRole("button", { name: "Widget tests need port 8501" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toContain("view=followups&followup=4"));
  });

  it("says so, with a way to clear the filters, when an opened checkpoint's session is hidden", async () => {
    stubApi([card({ session_id: "mock-1" })], { working: 1 });
    renderTimeline("/sessions?view=timeline&status=ended&checkpoint_session=mock-gone&checkpoint=3");
    expect(await screen.findByText("The session you opened is not on the Timeline with these filters.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters to show it" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).not.toContain("status="));
  });

  it("shows no tag on an unflagged card", async () => {
    stubApi([card({})], { working: 1 });
    renderTimeline();
    const article = await screen.findByRole("article", { name: "Mock session" });
    expect(within(article).queryByText(/flagged$/)).toBeNull();
  });

  it("asks only for sessions with a flag when Flagged only is on", async () => {
    const fetchMock = stubApi([card({ flag_count: 1 })], { working: 1 });
    renderTimeline("/sessions?view=timeline&flagged=1");
    const article = await screen.findByRole("article", { name: "Mock session" });
    expect(within(article).getByText("1 flagged")).toBeInTheDocument();
    const url = fetchMock.mock.calls.map((c) => c[0] as string).find((u) => u.startsWith("/api/timeline"))!;
    expect(url).toContain("flagged_only=true");
  });
});

describe("a card's actions and pull request", () => {
  const live = [card({ session_id: "mock-1", title: "Live one" }), card({ session_id: "mock-2", title: "Done one", status: "ended", status_label: "Ended" })];

  it("has no Open in terminal button on a live or an ended card, on the PC or a remote device", async () => {
    for (const isLocal of [true, false]) {
      stubApi(live, { working: 1, ended: 1 }, { isLocal });
      const { unmount } = renderTimeline();

      await screen.findByRole("article", { name: "Live one" });
      expect(screen.queryByRole("button", { name: "Open in terminal" })).toBeNull();
      unmount();
    }
  });

  it("shows the pull request of an Ended card under its Result, and none on a live card", async () => {
    stubApi([card({ session_id: "mock-e", title: "Done one", status: "ended", status_label: "Ended" }), card({ session_id: "mock-w", title: "Live one" })], { working: 1, ended: 1 });
    renderTimeline();

    const done = await screen.findByRole("article", { name: "Done one" });
    const link = await within(done).findByRole("link", { name: "#12" });
    expect(link).toHaveAttribute("href", "https://example.com/pr/12");
    expect(done).toHaveTextContent("merged");
    expect(within(screen.getByRole("article", { name: "Live one" })).queryByText(/Pull request/)).toBeNull();
  });
});

describe("notes in the Timeline", () => {
  const last = () => window.localStorage.setItem(LAST_VISIT_KEY, new Date(2026, 11, 14, 23, 40).toISOString());

  it("puts each note in its band between the sessions, in time order", async () => {
    last();
    stubApi(
      [card({ session_id: "a", title: "Working one", updated_at: iso(15, 8, 0) }), card({ session_id: "b", title: "Finished one", status: "ended", status_label: "Ended", updated_at: iso(15, 0, 15) })],
      { working: 1, ended: 1 },
      { notes: [noteOf({ id: 1, text: "Note in Now", session_id: "a", created_at: iso(15, 8, 5) }), noteOf({ id: 2, text: "Note since", created_at: iso(15, 6, 0) })] },
    );
    renderTimeline();
    const now = await screen.findByRole("region", { name: "Now" });
    const noteNow = await within(now).findByText("Note in Now");
    const titleNow = within(now).getByRole("heading", { name: "Working one" });
    expect(titleNow.compareDocumentPosition(noteNow) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    const since = screen.getByRole("region", { name: /Since you left/ });
    const text = since.textContent ?? "";
    expect(text.indexOf("Note since")).toBeGreaterThan(-1);
    expect(text.indexOf("Note since")).toBeLessThan(text.indexOf("Finished one"));
    expect(since).toHaveTextContent("1 note");
    expect(screen.queryByRole("region", { name: "Notes" })).not.toBeInTheDocument();
  });

  it("lists a due reminder under Due today only, once, with Done and Snooze", async () => {
    const dueNote = noteOf({ id: 7, text: "Check the changelog", remind_at: iso(15, 8, 0) });
    stubApi([card({ session_id: "a" })], { working: 1 }, { notes: [dueNote], due: [dueNote] });
    renderTimeline();
    const section = await screen.findByRole("region", { name: "Due today" });
    expect(await within(section).findByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(screen.getAllByText("Check the changelog")).toHaveLength(1);
  });

  it("hides the notes while a status filter or Flagged only is on", async () => {
    stubApi([card({ session_id: "a", status: "ended", status_label: "Ended" })], { ended: 1 }, { notes: [noteOf({ id: 1, text: "Hidden note" })] });
    renderTimeline("/sessions?view=timeline&status=ended");
    await screen.findByRole("region", { name: /Today|Since|Now/ });
    expect(screen.queryByText("Hidden note")).not.toBeInTheDocument();
  });

  it("still lists notes when there are no sessions at all", async () => {
    stubApi([], {}, { notes: [noteOf({ id: 1, text: "A note with no sessions", created_at: iso(14, 9, 0) })] });
    renderTimeline();
    expect(await screen.findByText("A note with no sessions")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "No sessions in the Timeline yet" })).toBeInTheDocument();
  });

  it("says No notes yet with Add note when there are no notes and no reminders", async () => {
    stubApi([card({ session_id: "a" })], { working: 1 });
    renderTimeline();
    expect(await screen.findByRole("heading", { name: "No notes yet" })).toBeInTheDocument();
  });
});

describe("flagging from the Timeline", () => {
  it("opens the flag dialog from a card's Flag", async () => {
    stubApi([card({})], { working: 1 });
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Flag" }));
    expect(screen.getByRole("dialog", { name: "Flag this session" })).toBeInTheDocument();
  });

  it("gives a remote device no flag button", async () => {
    stubApi([card({})], { working: 1 }, { isLocal: false });
    renderTimeline();
    await screen.findByRole("region", { name: "Now" });
    expect(screen.queryByRole("button", { name: "Flag" })).toBeNull();
  });
});
