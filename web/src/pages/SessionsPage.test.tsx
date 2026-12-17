import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { SessionsPage } from "./SessionsPage";

vi.mock("../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

const OPTIONS = { projects: ["alpha", "beta"], versions: [], branches: ["main"], worktrees: [] };

function stubApi(openIssues = 3) {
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
      if (input.startsWith("/api/progress-report")) return respond({ range_label: "", markdown: "", projects: [], completed_count: 0, ongoing_count: 0 });
      if (input.startsWith("/api/timeline")) return respond({ cards: [], counts: {}, range: "week", months: [] });
      if (input.startsWith("/api/transcripts")) return respond({ items: [], total: 0, options: OPTIONS });
      if (input.startsWith("/api/issues")) return respond({ issues: Array.from({ length: openIssues }, (_, id) => ({ id })) });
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
  it("shows the title, the view switch and the open-issue count", async () => {
    stubApi(3);
    renderPage();

    expect(screen.getByRole("heading", { name: "Manage Sessions" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "All sessions" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: /^Timeline/ })).toBeInTheDocument();
    expect(await screen.findByRole("radio", { name: /^Issues\s*3/ })).toBeInTheDocument();
  });

  it("switches to the Timeline and Issues views and keeps the choice in the URL", async () => {
    stubApi();
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: /^Timeline/ }));

    expect(await screen.findByRole("region", { name: "Timeline" })).toBeInTheDocument();
    expect(search()).toBe("?view=timeline");
    fireEvent.click(screen.getByRole("radio", { name: /^Issues/ }));
    expect(await screen.findByRole("region", { name: "Issues" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "All sessions" }));
    expect(await screen.findByRole("region", { name: "All sessions" })).toBeInTheDocument();
    expect(search()).toBe("");
  });

  it("opens straight on the view named in the URL", async () => {
    stubApi();
    renderPage("/sessions?view=issues");
    expect(await screen.findByRole("region", { name: "Issues" })).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole("radio", { name: "Completed" }));
    fireEvent.click(screen.getByRole("button", { name: "Flagged only" }));

    expect(screen.getByText("Past day · All projects · Completed · Flagged only")).toBeInTheDocument();
    expect(screen.getByLabelText("3 filters set")).toBeInTheDocument();
    expect(search()).toBe("?view=timeline&range=day&status=completed&flagged=1");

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

  it("lists bare month names under a legend for each year", async () => {
    stubApi();
    renderPage("/sessions?view=timeline");
    fireEvent.click(await screen.findByRole("button", { name: /^Filters/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Months" }));
    const dialog = screen.getByRole("dialog", { name: "Choose months" });

    const groups = dialog.querySelectorAll("fieldset");
    expect(groups.length).toBeGreaterThanOrEqual(1);
    expect(groups[0].querySelector("legend")?.textContent).toMatch(/^\d{4}$/);
    expect(dialog.querySelectorAll("input")).toHaveLength(12);
    dialog.querySelectorAll(".fl-month span").forEach((cell) => expect(cell.textContent).toMatch(/^[A-Z][a-z]{2}$/));
  });

  it("shows Group by beside the bar on the Timeline, and Clear keeps it", async () => {
    stubApi();
    renderPage("/sessions?view=timeline&group=project&status=ongoing");

    expect(await screen.findByRole("radio", { name: "Project" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(search()).toBe("?view=timeline&group=project");
  });

  it("offers no Range on the All sessions list and keeps the filters across views", async () => {
    stubApi();
    renderPage("/sessions?status=ongoing");
    fireEvent.click(await screen.findByRole("button", { name: /^Filters/ }));
    expect(screen.queryByRole("radio", { name: "Past week" })).toBeNull();
    expect(screen.getByRole("radio", { name: "Ongoing" })).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByRole("radio", { name: /^Timeline/ }));
    expect(await screen.findByText("Past week · All projects · Ongoing")).toBeInTheDocument();
  });
});
