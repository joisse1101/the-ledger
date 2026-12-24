import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { SessionsPage } from "./SessionsPage";

const STATUS_COUNTS = { all: 16, ongoing: 9, "handed-over": 2, ended: 5 };
const OPTIONS = { projects: ["alpha", "beta"], versions: [], branches: ["main"], worktrees: [] };

function followUp(id: number, over: Record<string, unknown> = {}) {
  return {
    id, kind: "fix-later", title: `Follow-up ${id}`, note: "", project: "alpha", status: "waiting", issue_url: "",
    created_at: "2026-12-14T08:00:00Z", updated_at: "2026-12-14T08:00:00Z", flagged_in: null, current_session: null,
    steps: [], flags: [], notes: [], handover: null, ...over,
  };
}

function stubApi(waiting = 3) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const respond = (data: unknown) =>
        new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
      if (input === "/api/meta") return respond({ refreshed_at: null, is_local: true, remote_mode: { enabled: false } });
      if (input.startsWith("/api/progress-report")) return respond({ range_label: "", markdown: "", projects: [], completed_count: 0, ongoing_count: 0, status_counts: STATUS_COUNTS });
      if (input.startsWith("/api/timeline")) return respond({ cards: [], counts: {}, status_counts: STATUS_COUNTS, range: "week", months: [] });
      if (input.startsWith("/api/transcripts")) return respond({ items: [], total: 0, options: OPTIONS, status_counts: STATUS_COUNTS });
      if (input.startsWith("/api/follow-ups")) {
        return respond({ follow_ups: [...Array.from({ length: waiting }, (_, id) => followUp(id + 1)), followUp(153, { status: "done" })] });
      }
      if (input.startsWith("/api/session")) return respond({});
      return respond({ sessions: [] });
    }),
  );
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderPage(url = "/sessions") {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <SessionsPage />
        <Search />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const search = () => screen.getByTestId("search").textContent;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Manage Sessions header", () => {
  it("shows the title, the view switch and the Waiting count", async () => {
    stubApi(3);
    renderPage();

    expect(screen.getByRole("heading", { name: "Manage Sessions" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "All sessions" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: /^Timeline/ })).toBeInTheDocument();
    expect(await screen.findByRole("radio", { name: /^Follow-ups\s*3/ })).toBeInTheDocument();
  });

  it("switches to the Timeline and Follow-ups views and keeps the choice in the URL", async () => {
    stubApi();
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: /^Timeline/ }));

    expect(await screen.findByRole("region", { name: "Timeline" })).toBeInTheDocument();
    expect(search()).toBe("?view=timeline");
    fireEvent.click(screen.getByRole("radio", { name: /^Follow-ups/ }));
    expect(await screen.findByRole("region", { name: "Follow-ups" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "All sessions" }));
    expect(await screen.findByRole("region", { name: "All sessions" })).toBeInTheDocument();
    expect(search()).toBe("");
  });

  it("opens straight on the view named in the URL", async () => {
    stubApi();
    renderPage("/sessions?view=followups");
    expect(await screen.findByRole("region", { name: "Follow-ups" })).toBeInTheDocument();
  });

  it("opens Follow-ups at the named item from an older Issues address, under that item's status", async () => {
    stubApi();
    renderPage("/sessions?view=issues&issue=153");

    const row = await screen.findByRole("listitem", { name: "Follow-up 153" });
    expect(within(row).getByRole("link", { name: "Follow-up 153" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("radio", { name: /^Done/ })).toHaveAttribute("aria-checked", "true");
  });

  it("shows no Filters bar on the Follow-ups view", async () => {
    stubApi();
    renderPage("/sessions?view=followups");

    expect(await screen.findByRole("region", { name: "Follow-ups" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Filters/ })).toBeNull();
  });
});

describe("the Filters bar", () => {
  it("starts collapsed with a one-line summary and no Clear", async () => {
    stubApi();
    renderPage("/sessions?view=timeline");

    const button = await screen.findByRole("button", { name: /^Filters/ });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Past week · All projects · All statuses")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Filters" })).toBeNull();
  });

  it("changes the summary and counts the filters as they are set, and Clear undoes them", async () => {
    stubApi();
    renderPage("/sessions?view=timeline");
    fireEvent.click(await screen.findByRole("button", { name: /^Filters/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Past day" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Ended/ }));
    fireEvent.click(screen.getByRole("button", { name: "Flagged only" }));

    expect(screen.getByText("Past day · All projects · Ended · Flagged only")).toBeInTheDocument();
    expect(screen.getByLabelText("3 filters set")).toBeInTheDocument();
    expect(search()).toBe("?view=timeline&range=day&status=ended&flagged=1");

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText("Past week · All projects · All statuses")).toBeInTheDocument();
    expect(search()).toBe("?view=timeline");
  });

  it("picks chosen months, which replace the range", async () => {
    stubApi();
    renderPage("/sessions?view=timeline");
    fireEvent.click(await screen.findByRole("button", { name: /^Filters/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Months" }));
    const dialog = screen.getByRole("dialog", { name: "Choose months" });
    fireEvent.click(dialog.querySelectorAll("input")[0]);

    await waitFor(() => expect(search()).toMatch(/months=\d{4}-\d{2}/));
    expect(screen.getByText("1 month chosen")).toBeInTheDocument();
  });

  it("lists the months of one year with year arrows, and keeps Done off until a month is ticked", async () => {
    stubApi();
    renderPage("/sessions?view=timeline");
    fireEvent.click(await screen.findByRole("button", { name: /^Filters/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Months" }));
    const dialog = screen.getByRole("dialog", { name: "Choose months" });

    expect(dialog.querySelector("legend")?.textContent).toMatch(/\d{4}/);
    expect(dialog.querySelectorAll("input")).toHaveLength(12);
    dialog.querySelectorAll(".fl-month span").forEach((cell) => expect(cell.textContent).toMatch(/^[A-Z][a-z]{2}$/));
    expect(screen.getByRole("button", { name: "Next year" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
    expect(screen.getByText(/Tick at least one month, then press Done/)).toBeInTheDocument();

    fireEvent.click(dialog.querySelectorAll("input")[0]);
    expect(screen.getByRole("button", { name: "Done" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous year" }));
    expect(screen.getByRole("button", { name: "Next year" })).toBeEnabled();
  });

  it("shows Group by beside the bar on the Timeline, and Clear keeps it", async () => {
    stubApi();
    renderPage("/sessions?view=timeline&group=project&status=ongoing&flagged=1");

    expect(await screen.findByRole("radio", { name: "Project" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(search()).toBe("?view=timeline&group=project");
  });

  it("offers no Range on the All sessions list and keeps the filters across views", async () => {
    stubApi();
    renderPage("/sessions?status=ongoing");
    fireEvent.click(await screen.findByRole("button", { name: /^Filters/ }));
    expect(screen.queryByRole("radio", { name: "Past week" })).toBeNull();
    expect(screen.getByRole("radio", { name: /^Ongoing/ })).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByRole("radio", { name: /^Timeline/ }));
    expect(await screen.findByText("Past week · All projects · Ongoing")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^Ongoing/ })).toHaveAttribute("aria-checked", "true");
  });
});

describe("the Status row", () => {
  it("is visible with the panel closed and shows the counts of each view's response", async () => {
    stubApi();
    renderPage();

    expect(await screen.findByRole("radio", { name: "All 16" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Ongoing 9" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Filters/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("is shown on the Timeline and the Report, and not on the Follow-ups view", async () => {
    stubApi();
    renderPage("/sessions?view=timeline");
    expect(await screen.findByRole("radio", { name: "Handed over 2" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Project" }));
    expect(await screen.findByRole("region", { name: "Progress report" })).toBeInTheDocument();
    expect(await screen.findByRole("radio", { name: "Ended 5" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: /^Follow-ups/ }));
    expect(await screen.findByRole("region", { name: "Follow-ups" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /^Ended/ })).toBeNull();
  });

  it("keeps the choice in the URL and shares it between the views", async () => {
    stubApi();
    renderPage("/sessions?view=timeline");
    fireEvent.click(await screen.findByRole("radio", { name: "Handed over 2" }));
    expect(search()).toBe("?view=timeline&status=handed-over");

    fireEvent.click(screen.getByRole("radio", { name: "All sessions" }));
    expect(await screen.findByRole("radio", { name: "Handed over 2" })).toHaveAttribute("aria-checked", "true");
  });

  it("is counted as a filter, and Clear resets it with the others", async () => {
    stubApi();
    renderPage("/sessions?view=timeline&status=ended&flagged=1");

    expect(await screen.findByLabelText("2 filters set")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(search()).toBe("?view=timeline");
    expect(screen.getByRole("radio", { name: "All 16" })).toHaveAttribute("aria-checked", "true");
  });

  it("offers Clear when only the Status is set", async () => {
    stubApi();
    renderPage("/sessions?view=timeline&status=ended");

    expect(await screen.findByRole("radio", { name: "Ended 5" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
  });
});
