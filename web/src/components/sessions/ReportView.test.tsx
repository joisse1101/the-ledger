import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { ProgressReport } from "../../api/types";
import { SessionsPage } from "../../pages/SessionsPage";

const MARKDOWN = "# Progress report: Past week, 8 Dec to 15 Dec 2026\n\n## alpha\n\n1 completed, 1 ongoing\n";

const REPORT: ProgressReport = {
  range_label: "Past week, 8 Dec to 15 Dec 2026",
  markdown: MARKDOWN,
  completed_count: 1,
  ongoing_count: 1,
  status_counts: { all: 2, ongoing: 1, "handed-over": 0, ended: 1 },
  projects: [
    {
      name: "alpha",
      completed: [
        {
          session_id: "mock-1", title: "Fix the login", why: "Login fails", project: "alpha", git_branch: "feat/login",
          completed_at: "2026-12-14T16:40:00Z", when: "Mon 14 Dec, 16:40", status: "ended",
          outcome: { kind: "pull-request", number: 12, state: "merged", url: "https://example.com/pr/12" },
          outcome_text: "PR #12 merged",
        },
      ],
      ongoing: [
        {
          session_id: "mock-2", title: "Add the index", project: "alpha", git_branch: "feat/index", status: "working",
          status_label: "Working", quiet_minutes: null, note: "Halfway there",
        },
      ],
    },
    { name: "beta", completed: [], ongoing: [{ session_id: "mock-3", title: "Wait on npm", project: "beta", git_branch: "main", status: "needs-you", status_label: "Needs you", quiet_minutes: null, note: "" }] },
  ],
};

const OPTIONS = { projects: ["alpha", "beta"], versions: [], branches: [], worktrees: [] };

function stubApi(report: ProgressReport) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  const fetchMock = vi.fn(async (input: string) => {
    const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
    if (input === "/api/meta") return respond({ refreshed_at: null, is_local: true, remote_mode: { enabled: false } });
    if (input.startsWith("/api/progress-report")) return respond(report);
    if (input.startsWith("/api/transcripts")) return respond({ items: [], total: 0, options: OPTIONS });
    if (input.startsWith("/api/follow-ups")) return respond({ follow_ups: [] });
    return respond({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderReport(url = "/sessions?view=timeline&group=project") {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <SessionsPage />
        <Search />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const writeText = vi.fn(async () => {});

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => vi.unstubAllGlobals());

describe("the progress report (Group by Project)", () => {
  it("lists each project's completed tasks with time, why and outcome, and what is still going", async () => {
    const fetchMock = stubApi(REPORT);
    renderReport();

    const alpha = await screen.findByRole("region", { name: "alpha" });
    expect(within(alpha).getByText("Mon 14 Dec, 16:40")).toBeInTheDocument();
    expect(within(alpha).getByText("Fix the login")).toBeInTheDocument();
    expect(within(alpha).getByText("Why: Login fails")).toBeInTheDocument();
    expect(within(alpha).getByText("PR #12 merged")).toBeInTheDocument();
    expect(within(alpha).getByText("Still going")).toBeInTheDocument();
    expect(within(alpha).getByText("Working")).toBeInTheDocument();
    expect(screen.getByText("Past week, 8 Dec to 15 Dec 2026")).toBeInTheDocument();
    const url = fetchMock.mock.calls.map(([u]) => String(u)).find((u) => u.startsWith("/api/progress-report"));
    expect(url).toContain("include_ongoing=true");
  });

  it("says what Finished means, and marks a handed over line with its badge and where it is waiting", async () => {
    const handed = {
      ...REPORT.projects[0].completed[0], session_id: "mock-9", title: "Flaky test", status: "handed-over" as const,
      follow_up: { waiting: { id: 7, title: "Flaky follow-up" }, continued_in: null, continues: null },
    };
    stubApi({ ...REPORT, projects: [{ ...REPORT.projects[0], completed: [REPORT.projects[0].completed[0], handed] }, REPORT.projects[1]] });
    renderReport();

    const alpha = await screen.findByRole("region", { name: "alpha" });
    expect(screen.getByText("Finished means Ended or Handed over. Sessions still running are listed separately.")).toBeInTheDocument();
    expect(within(alpha).getAllByText("Handed over")).toHaveLength(1);
    expect(within(alpha).getByText("Waiting in Follow-ups")).toBeInTheDocument();
    fireEvent.click(within(alpha).getByRole("link", { name: "See the trail" }));
    expect(screen.getByTestId("search").textContent).toContain("view=followups");
    expect(screen.getByTestId("search").textContent).toContain("followup=7");
  });

  it("says where a finished line was continued, and counts the flags of each line", async () => {
    const continued = {
      ...REPORT.projects[0].completed[0], flag_count: 2,
      follow_up: { waiting: null, continued_in: { id: 7, session_id: "mock-8", title: "Mock day two", deleted: false }, continues: null },
    };
    stubApi({ ...REPORT, projects: [{ ...REPORT.projects[0], completed: [continued] }] });
    renderReport();

    const alpha = await screen.findByRole("region", { name: "alpha" });
    expect(within(alpha).getByRole("link", { name: "Mock day two" })).toBeInTheDocument();
    expect(within(alpha).getByText("Continued in", { exact: false, selector: "span" })).toBeInTheDocument();
    expect(within(alpha).getByText("2 flagged")).toBeInTheDocument();
  });

  it("copies the server's Markdown unchanged and shows it as a preview", async () => {
    stubApi(REPORT);
    renderReport();

    await screen.findByRole("region", { name: "alpha" });
    fireEvent.click(screen.getByRole("button", { name: "Copy as text" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(MARKDOWN));
    const toast = await screen.findByRole("status", { name: "Copied text preview" });
    expect(toast).toHaveTextContent("Copied 1 line as Markdown");
    expect(toast.querySelector("pre")?.textContent).toBe(MARKDOWN);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    fireEvent.click(within(toast).getByRole("button", { name: "Close preview" }));
    expect(screen.queryByRole("status", { name: "Copied text preview" })).toBeNull();
  });

  it("says when a project has no completed task and offers the next range", async () => {
    stubApi(REPORT);
    renderReport("/sessions?view=timeline&group=project&range=day");

    const beta = await screen.findByRole("region", { name: "beta" });
    expect(within(beta).getByText("No finished tasks in the past day")).toBeInTheDocument();
    expect(within(beta).getByText(/One session is still going/)).toBeInTheDocument();
    fireEvent.click(within(beta).getByRole("button", { name: "Try Past week" }));
    expect(screen.getByTestId("search").textContent).not.toContain("range=day");
  });

  it("clears the copied preview when the filters change", async () => {
    const fetchMock = stubApi(REPORT);
    renderReport();
    await screen.findByRole("region", { name: "alpha" });
    fireEvent.click(await screen.findByRole("button", { name: "Copy as text" }));
    await screen.findByRole("status", { name: "Copied text preview" });

    fireEvent.click(screen.getByRole("button", { name: "Try Past month" }));

    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.includes("range=month"))).toBe(true));
    expect(await screen.findByRole("button", { name: "Copy as text" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Copied text preview" })).toBeNull();
  });

  it("disables Copy as text and says why when nothing was completed", async () => {
    stubApi({ ...REPORT, completed_count: 0, projects: [REPORT.projects[1]] });
    renderReport();

    expect(await screen.findByRole("button", { name: "Copy as text" })).toBeDisabled();
    expect(await screen.findByText("Nothing to copy: no finished sessions in this range.")).toBeInTheDocument();
  });

  it("shows an empty state with a way back when no session matches", async () => {
    stubApi({ ...REPORT, completed_count: 0, ongoing_count: 0, projects: [] });
    renderReport("/sessions?view=timeline&group=project&project=alpha");

    expect(await screen.findByText(/No sessions match these filters/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all sessions" }));
    expect(screen.getByTestId("search").textContent).not.toContain("project=alpha");
  });

  it("is not drawn on the time grouping", async () => {
    stubApi(REPORT);
    renderReport("/sessions?view=timeline");

    await screen.findByRole("region", { name: "Timeline" });
    expect(screen.queryByRole("region", { name: "Progress report" })).toBeNull();
  });
});

