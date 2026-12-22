import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { ProgressReport, ReportRun } from "../../api/types";
import { SessionsPage } from "../../pages/SessionsPage";

const REPORT: ProgressReport = {
  range_label: "Past week, 8 Dec to 15 Dec 2026",
  markdown: "# Progress report\n",
  completed_count: 2,
  ongoing_count: 1,
  status_counts: { all: 3, ongoing: 1, "handed-over": 0, ended: 2 },
  missing_notes: { count: 2, session_ids: ["mock-1", "mock-2"] },
  run: null,
  projects: [
    {
      name: "alpha",
      completed: [
        { session_id: "mock-1", title: "Fix the login", why: "Login fails", project: "alpha", git_branch: "main", completed_at: null, when: "Mon 14 Dec, 16:40", status: "ended", outcome: null, outcome_text: "" },
        { session_id: "mock-2", title: "Wiki pages for MCP keys", why: "", project: "alpha", git_branch: "main", completed_at: null, when: "Mon 14 Dec, 12:00", status: "ended", outcome: null, outcome_text: "" },
        { session_id: "mock-4", title: "Has a summary", why: "", project: "alpha", git_branch: "main", completed_at: null, when: "Mon 14 Dec, 10:00", status: "ended", outcome: null, outcome_text: "" },
      ],
      ongoing: [
        { session_id: "mock-3", title: "Add the index", project: "alpha", git_branch: "feat", status: "working", status_label: "Working", quiet_minutes: null, note: "" },
      ],
    },
  ],
};

const ESTIMATE = { model: "haiku", input_tokens: 13600, reply_cap_tokens: 600, sessions: 2, total_missing: 2, nothing_new: false };
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

function runOf(over: Partial<ReportRun>): ReportRun {
  return {
    action: "summarise-missing",
    state: "running",
    model: "haiku",
    progress: { done: 0, total: 2, failed: [] },
    ...over,
  };
}

interface Api {
  isLocal?: boolean;
  report?: Partial<ProgressReport>;
  estimate?: () => Response | Promise<Response>;
}

function stub(api: Api = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
    if (input === "/api/meta") return json({ refreshed_at: null, is_local: api.isLocal ?? true, remote_mode: { enabled: false } });
    if (input.startsWith("/api/progress-report/summarise-missing/estimate")) return (api.estimate ?? (() => json(ESTIMATE)))();
    if (input.startsWith("/api/progress-report/summarise-missing")) return json({ run: runOf({}) }, 202);
    if (input.startsWith("/api/progress-report")) return json({ ...REPORT, ...api.report });
    if (input.startsWith("/api/transcripts")) return json({ items: [], total: 0, options: { projects: ["alpha"], versions: [], branches: [], worktrees: [] } });
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function show(api: Api = {}) {
  const fetchMock = stub(api);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/sessions?view=timeline&group=project"]}>
        <SessionsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const posts = (fetchMock: ReturnType<typeof stub>, suffix: string) =>
  fetchMock.mock.calls.filter((c) => String(c[0]).endsWith(suffix) && c[1]?.method === "POST");

async function pressSummarise() {
  const button = await screen.findByRole("button", { name: "Summarise missing notes" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

afterEach(() => vi.unstubAllGlobals());

describe("Summarise missing notes", () => {
  it("marks finished rows without a summary and says waiting sessions are never summarised", async () => {
    show();

    const alpha = await screen.findByRole("region", { name: "alpha" });
    expect(within(alpha).getAllByText("No summary yet")).toHaveLength(2);
    expect(screen.getByText("Waiting sessions stay under Still going and are never summarised here.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Summarise missing notes" })).toBeEnabled();
  });

  it("shows the estimating state with the confirm button off, sending nothing", async () => {
    const fetchMock = show({ estimate: () => new Promise<Response>(() => {}) });

    await pressSummarise();

    expect(await screen.findByText("Working out the estimate…")).toBeInTheDocument();
    expect(screen.getByText("Summarise sessions with Claude Haiku?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Summarise" })).toBeDisabled();
    expect(posts(fetchMock, "/summarise-missing")).toHaveLength(0);
  });

  it("shows one combined estimate, and confirming starts the batch with the confirmed flag", async () => {
    const fetchMock = show();

    await pressSummarise();

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Summarise 2 sessions with Claude Haiku?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Sends about 13,600 tokens in total and replies with up to about 600. Model: Claude Haiku.");
    expect(dialog).toHaveTextContent("This counts against your Claude plan.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Summarise 2 sessions" }));

    await waitFor(() => expect(posts(fetchMock, "/summarise-missing")).toHaveLength(1));
    const body = JSON.parse(String(posts(fetchMock, "/summarise-missing")[0][1]?.body));
    expect(body.confirmed).toBe(true);
    expect(body.session_ids).toBeUndefined();
  });

  it("says the 10 newest of N and that the rest remain when more are missing", async () => {
    show({ estimate: () => json({ ...ESTIMATE, sessions: 10, total_missing: 14 }) });

    await pressSummarise();

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Summarise the 10 newest of 14 sessions with Claude Haiku?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("The other 4 stay without a summary");
    expect(within(dialog).getByRole("button", { name: "Summarise 10 sessions" })).toBeInTheDocument();
  });

  it("runs nothing when the dialog is cancelled", async () => {
    const fetchMock = show();

    await pressSummarise();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(fetchMock, "/summarise-missing")).toHaveLength(0);
  });

  it("offers Retry on a failed estimate and says nothing was sent", async () => {
    show({ estimate: () => json({ error: "estimate_failed", message: "A transcript could not be read." }, 500) });

    await pressSummarise();

    expect(await screen.findByText("The estimate could not be worked out. Nothing was sent to Claude.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows Running k of N and turns the button off while the batch works", async () => {
    show({ report: { run: runOf({ progress: { done: 1, total: 2, failed: [] } }) } });

    expect(await screen.findByText("Running: 1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Summarise missing notes" })).toBeDisabled();
  });

  it("says Done when every session worked", async () => {
    show({
      report: {
        missing_notes: { count: 0, session_ids: [] },
        run: runOf({ state: "done", finished_at: "2026-12-15T08:00:00Z", progress: { done: 2, total: 2, failed: [] } }),
      },
    });

    expect(await screen.findByText("Done. Summaries were added to the sessions, and the rows above show them.")).toBeInTheDocument();
  });

  it("shows the board's short reason when the whole batch failed with Claude giving no answer", async () => {
    show({
      report: {
        missing_notes: { count: 2, session_ids: ["a", "b"] },
        run: runOf({
          state: "failed",
          error: "Claude could not be reached. Sign in to Claude Code, then Retry. (exit 1: boom)",
          finished_at: "2026-12-15T08:00:00Z",
        }),
      },
    });
    expect(await screen.findByText("Claude did not answer.")).toBeInTheDocument();
  });

  it("names the failed session, keeps the other, and Retry failed ones estimates only the failed ids", async () => {
    const fetchMock = show({
      report: {
        missing_notes: { count: 1, session_ids: ["mock-2"] },
        run: runOf({
          state: "done",
          finished_at: "2026-12-15T08:00:00Z",
          progress: { done: 2, total: 2, failed: [{ session_id: "mock-2", title: "Wiki pages for MCP keys", reason: "Claude did not answer" }] },
        }),
      },
      estimate: () => json({ ...ESTIMATE, input_tokens: 6800, reply_cap_tokens: 300, sessions: 1, total_missing: 1 }),
    });

    expect(await screen.findByText("1 of 2 failed: Wiki pages for MCP keys. The 1 that worked is saved.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry failed ones" }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Summarise 1 session with Claude Haiku?")).toBeInTheDocument();
    const estimateCall = posts(fetchMock, "/summarise-missing/estimate")[0];
    expect(JSON.parse(String(estimateCall[1]?.body)).session_ids).toEqual(["mock-2"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Summarise 1 session" }));
    await waitFor(() => expect(posts(fetchMock, "/summarise-missing")).toHaveLength(1));
    expect(JSON.parse(String(posts(fetchMock, "/summarise-missing")[0][1]?.body))).toMatchObject({ session_ids: ["mock-2"], confirmed: true });
  });

  it("turns the button off and says why when nothing is missing", async () => {
    show({ report: { missing_notes: { count: 0, session_ids: [] } } });

    expect(await screen.findByText("Every finished session already has a summary.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Summarise missing notes" })).toBeDisabled();
    expect(screen.queryByText("No summary yet")).toBeNull();
  });

  it("turns the button off with the PC-only text on another device", async () => {
    show({ isLocal: false });

    expect(await screen.findByText("Only on the PC the Ledger runs on.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Summarise missing notes" })).toBeDisabled();
  });
});
