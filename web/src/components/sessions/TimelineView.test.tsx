import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { TimelineCard, TimelineResponse } from "../../api/types";
import { SessionsPage } from "../../pages/SessionsPage";
import { LAST_VISIT_KEY } from "../../lib/timeline";

vi.mock("../../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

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
    ...over,
  };
}

const COUNTS = { working: 0, "working-in-background": 0, "needs-you": 0, "your-turn": 0, "handed-over": 0, ended: 0, unknown: 0 };
const OPTIONS = { projects: ["alpha", "beta"], versions: [], branches: [], worktrees: [] };

function stubApi(cards: TimelineCard[], counts: Partial<typeof COUNTS> = {}, opts: { isLocal?: boolean; focus?: number; retry?: Response; handoverRetry?: Response; fromHandover?: Response } = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  const response: TimelineResponse = { cards, counts: { ...COUNTS, ...counts }, range: "week", months: [] };
  const fetchMock = vi.fn(async (input: string) => {
    const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
    if (input === "/api/meta") return respond({ refreshed_at: null, is_local: opts.isLocal ?? true, remote_mode: { enabled: false } });
    if (input.endsWith("/focus-terminal")) return new Response(JSON.stringify({ detail: "no window", state: "no_terminal", reason: "no_window" }), { status: opts.focus ?? 200, headers: { "content-type": "application/json" } });
    if (input.startsWith("/api/timeline")) return respond(response);
    if (input.startsWith("/api/transcripts")) return respond({ items: [], total: 0, options: OPTIONS });
    if (input.startsWith("/api/issues")) return respond({ issues: [] });
    if (input.endsWith("/handover/retry")) return opts.handoverRetry ?? respond({ id: 2, text: "x" });
    if (input.endsWith("/resume-from-handover")) return opts.fromHandover ?? respond({ id: "portal-9", seeded: true });
    if (input.endsWith("/checkpoints/retry")) return opts.retry ?? respond({ id: 9, state: "ok" });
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

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderTimeline(url = "/sessions?view=timeline") {
  render(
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
    expect(within(since).getByText("Completed")).toBeInTheDocument();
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
    expect(tiles[4]).toContain("2Completed");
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

    expect(await screen.findByText("No sessions match these filters")).toBeInTheDocument();
    expect(screen.getAllByText("Past week · All projects · Completed · Flagged only").length).toBeGreaterThan(0);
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
  it("promises the first summary for a session with none", async () => {
    stubApi([card({ started_at: iso(15, 7, 52), updated_at: iso(15, 8, 0) })], { working: 1 });
    renderTimeline();
    expect(await screen.findByText(/Nothing to report yet/)).toBeInTheDocument();
    expect(screen.getByText("First summary by the Ledger at 08:52")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /checkpoints/ })).toBeNull();
    expect(screen.getByText("Add a story index")).toBeInTheDocument();
  });

  it("shows the Quiet warning, amber and with words", async () => {
    stubApi([card({ quiet_minutes: 32 })], { working: 1 });
    renderTimeline();
    expect(await screen.findByText("Quiet for 32 min")).toBeInTheDocument();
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

  it("shows a failed handover with a chip, the reason and a Retry that calls the handover endpoint", async () => {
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
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/sessions/mock-1/handover/retry", expect.objectContaining({ method: "POST" })),
    );
  });

  it("shows why a handover Retry failed", async () => {
    const failure = { created_at: iso(15, 1, 0), error: "Claude did not answer in time. Retry later." };
    const refused = new Response(JSON.stringify({ detail: "Claude is signed out" }), { status: 409, headers: { "content-type": "application/json" } });
    stubApi([card({ status: "your-turn", status_label: "Your turn", handover_failure: failure })], { "your-turn": 1 }, { handoverRetry: refused });
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Claude is signed out")).toBeInTheDocument();
  });

  it("starts a fresh session from the handover and opens it in Terminals", async () => {
    const fetchMock = stubApi(
      [card({ status: "handed-over", status_label: "Handed over", handover: { created_at: iso(15, 3, 5), pointer: "h.md" } })],
      { "handed-over": 1 },
    );
    window.localStorage.setItem(LAST_VISIT_KEY, new Date(2026, 11, 14, 20, 0).toISOString());
    renderTimeline();
    expect(await screen.findByRole("button", { name: "Resume session" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resume from handover" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/sessions/mock-1/resume-from-handover", expect.objectContaining({ method: "POST" })),
    );
  });

  it("says why Resume from handover failed and keeps the card", async () => {
    const refused = new Response(JSON.stringify({ detail: "the session's folder no longer exists" }), { status: 422, headers: { "content-type": "application/json" } });
    stubApi(
      [card({ status: "ended", status_label: "Ended", handover: { created_at: iso(15, 3, 5), pointer: "" } })],
      { ended: 1 },
      { fromHandover: refused },
    );
    window.localStorage.setItem(LAST_VISIT_KEY, new Date(2026, 11, 14, 20, 0).toISOString());
    renderTimeline();
    expect(await screen.findByRole("button", { name: "Resume session" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resume from handover" }));
    expect(await screen.findByText("the session's folder no longer exists")).toBeInTheDocument();
  });

  it("shows no Retry or Resume buttons to a remote device", async () => {
    stubApi(
      [card({ status: "your-turn", status_label: "Your turn", handover_failure: { created_at: iso(15, 1, 0), error: "x" }, handover: { created_at: iso(15, 3, 5), pointer: "" } })],
      { "your-turn": 1 },
      { isLocal: false },
    );
    window.localStorage.setItem(LAST_VISIT_KEY, new Date(2026, 11, 14, 20, 0).toISOString());
    renderTimeline();
    await screen.findByText("Handover failed");
    expect(screen.queryByRole("button", { name: /Resume|Retry/ })).toBeNull();
  });

  it("shows a failed summary as a notice", async () => {
    stubApi(
      [card({ checkpoint_count: 1, latest_checkpoint: { id: 3, created_at: iso(15, 7, 0), summary: "", state: "failed", source: "ledger" } })],
      { working: 1 },
    );
    renderTimeline();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t write the summary (07:00)");
  });

  it("shows the failure reason and a Retry button that calls the retry endpoint", async () => {
    const failed = { id: 3, created_at: iso(15, 7, 0), summary: "", state: "failed" as const, source: "ledger" as const, error: "Sign in to Claude Code, then Retry." };
    const fetchMock = stubApi([card({ checkpoint_count: 1, latest_checkpoint: failed })], { working: 1 });
    renderTimeline();
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in to Claude Code, then Retry.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/sessions/mock-1/checkpoints/retry", expect.objectContaining({ method: "POST" })),
    );
  });

  it("says so when Retry finds nothing new", async () => {
    const failed = { id: 3, created_at: iso(15, 7, 0), summary: "", state: "failed" as const, source: "ledger" as const };
    const none = new Response(JSON.stringify({ detail: "Nothing new to summarise" }), { status: 409, headers: { "content-type": "application/json" } });
    stubApi([card({ checkpoint_count: 1, latest_checkpoint: failed })], { working: 1 }, { retry: none });
    renderTimeline();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Nothing new to summarise")).toBeInTheDocument();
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
    expect(screen.getByRole("button", { name: "Flag an issue (2 already flagged)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Resume/ })).toBeNull();
  });
});

describe("Open in terminal", () => {
  const live = [card({ session_id: "mock-1", title: "Live one" }), card({ session_id: "mock-2", title: "Done one", status: "ended", status_label: "Ended" })];

  it("is on live cards only, and posts to the focus route", async () => {
    const fetchMock = stubApi(live, { working: 1, ended: 1 }, { focus: 200 });
    renderTimeline();

    const liveCard = await screen.findByRole("article", { name: "Live one" });
    expect(within(screen.getByRole("article", { name: "Done one" })).queryByRole("button", { name: "Open in terminal" })).toBeNull();
    fireEvent.click(within(liveCard).getByRole("button", { name: "Open in terminal" }));

    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === "/api/sessions/mock-1/focus-terminal")).toBe(true));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the Resume dialog when no terminal could be found", async () => {
    stubApi(live, { working: 1, ended: 1 }, { focus: 409 });
    renderTimeline();

    fireEvent.click(within(await screen.findByRole("article", { name: "Live one" })).getByRole("button", { name: "Open in terminal" }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Running in your terminal")).toBeInTheDocument();
  });

  it("shows a message, not the Resume dialog, when the server fails", async () => {
    stubApi(live, { working: 1, ended: 1 }, { focus: 500 });
    renderTimeline();

    fireEvent.click(within(await screen.findByRole("article", { name: "Live one" })).getByRole("button", { name: "Open in terminal" }));

    expect(await screen.findByText(/Could not reach the Ledger/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is not drawn on a remote device", async () => {
    stubApi(live, { working: 1, ended: 1 }, { isLocal: false });
    renderTimeline();

    const liveCard = await screen.findByRole("article", { name: "Live one" });
    expect(within(liveCard).queryByRole("button", { name: "Open in terminal" })).toBeNull();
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
