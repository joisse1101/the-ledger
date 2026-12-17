import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { SessionHelpersResponse, SubagentNode, TranscriptItem } from "../../api/types";
import { useSessionFilters } from "../../hooks/useSessionFilters";
import { AllList } from "./AllList";

// jsdom has no IndexedDB: a stand-in for the device key store (nothing paired), which the terminal
// routes read before they ask the server.
vi.mock("../../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

function item(id: string, worktree: string, costSource: TranscriptItem["cost_source"] = "exact"): TranscriptItem {
  return {
    session_id: id,
    project: "the-ledger",
    title: `title-${id}`,
    started_at: null,
    updated_at: null,
    message_count: 1,
    cost: 0,
    cost_source: costSource,
    unpriced_models: [],
    cost_state_flagged: false,
    context: null,
    model: "",
    used_openspec: false,
    version: "",
    git_branch: "main",
    worktree,
    live: false,
    parent_session_id: null,
    subagent_count: 0,
    child_count: 0,
  };
}

function subagent(id: string, type: string, cost: number, children: SubagentNode[] = []): SubagentNode {
  return {
    agent_id: id,
    agent_type: type,
    description: `${type} work`,
    model: "claude-sonnet-5-5",
    started_at: "2026-12-02T13:12:40",
    updated_at: "2026-12-02T13:20:00",
    message_count: 3,
    cost,
    unpriced_models: [],
    depth: 0,
    children,
  };
}

interface Known {
  /** Live items: a `terminal_id` means a portal session runs it. */
  live: { session_id: string; terminal_id?: string }[];
  /** Terminals-list rows, which say whether a session's folder exists. */
  terminals: { session_id: string; folder_exists: boolean }[];
  /** The list's running count and the limit; leave out for a list below its limit. */
  counts?: { running: number; max_running: number };
}

const REMOTE_OFF = { enabled: false, expires_at: null, state: "off", step: null, reason: null };

/** jsdom has no matchMedia; every query "matches", so the list renders as the wide table. */
function stubApi(
  items: TranscriptItem[] = [item("a", "add-wiki-docs", "estimated"), item("b", "")],
  known: Known = { live: [], terminals: [] },
  helpers: Record<string, Partial<SessionHelpersResponse>> = {},
) {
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
      if (input === "/api/meta") return respond({ refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF });
      if (input === "/api/live") return respond({ sessions: known.live });
      if (input === "/api/terminals") return respond({ sessions: known.terminals, running: 1, max_running: 4, ...known.counts });
      const helpersMatch = /^\/api\/sessions\/([^/]+)\/helpers$/.exec(input);
      if (helpersMatch) return respond({ session_id: helpersMatch[1], subagents: [], children: [], ...helpers[helpersMatch[1]] });
      const body = {
        items,
        total: items.length,
        options: { projects: ["the-ledger"], versions: [], branches: ["main"], worktrees: ["add-wiki-docs"] },
      };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
}

function ListWithFilters({ onSelect }: { onSelect: (session: TranscriptItem) => void }) {
  return <AllList onSelect={onSelect} filterState={useSessionFilters()} />;
}

function renderList(onSelect: (session: TranscriptItem) => void = () => undefined) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<ListWithFilters onSelect={onSelect} />} />
          <Route path="/terminals/:id" element={<div>terminal view</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const lastUrl = () => {
  const calls = vi.mocked(fetch).mock.calls.map((call) => call[0] as string);
  return new URL(calls.filter((url) => url.startsWith("/api/transcripts")).at(-1)!, "http://x");
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the All list's table", () => {
  it("puts the row's select button in the Title cell, not the Project cell", async () => {
    stubApi();
    renderList();

    const rows = await screen.findAllByRole("row");
    const cells = within(rows[1]).getAllByRole("cell");
    expect(within(cells[1]).getByRole("button", { name: "title-a" })).toBeInTheDocument();
    expect(within(cells[0]).queryByRole("button")).toBeNull();
  });

  it("explains the asterisk with an estimated cost note", async () => {
    stubApi();
    renderList();

    expect(await screen.findByText("* Estimated cost.")).toBeInTheDocument();
  });

  it("omits the estimated cost note when no listed session has an estimated cost", async () => {
    stubApi([item("a", "add-wiki-docs"), item("b", "")]);
    renderList();

    await screen.findAllByRole("row");
    expect(screen.queryByText("* Estimated cost.")).toBeNull();
  });

  it("marks the default sort on the Updated header and none on the others", async () => {
    stubApi();
    renderList();

    expect(await screen.findByRole("columnheader", { name: /Updated/ })).toHaveAttribute("aria-sort", "descending");
    expect(screen.getByRole("columnheader", { name: /Project/ })).toHaveAttribute("aria-sort", "none");
  });
});

describe("the All list's Worktree column", () => {
  it("shows the worktree name, or -- when the session ran in none", async () => {
    stubApi();
    renderList();

    const rows = await screen.findAllByRole("row");
    const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((c) => c.textContent);
    expect(cells(rows[1])).toContain("add-wiki-docs");
    expect(cells(rows[2])).not.toContain("add-wiki-docs");
    expect(cells(rows[2]).filter((c) => c === "--").length).toBeGreaterThan(0);
    expect(screen.getByRole("columnheader", { name: /Worktree/ })).toBeInTheDocument();
  });

  it("sorts by worktree when its header is clicked", async () => {
    stubApi();
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: /Worktree/ }));

    await waitFor(() => expect(lastUrl().searchParams.get("sort")).toBe("worktree"));
  });

  it("filters by the chosen worktree", async () => {
    stubApi();
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: /^Filters/ }));
    fireEvent.click(await screen.findByText("Worktree"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "add-wiki-docs" }));

    await waitFor(() => expect(lastUrl().searchParams.getAll("worktree")).toEqual(["add-wiki-docs"]));
  });
});

describe("the Status column", () => {
  const typed = (id: string, status: TranscriptItem["status"], label: string, quiet: number | null = null) => ({
    ...item(id, ""),
    status,
    status_label: label,
    quiet_minutes: quiet,
  });

  it("badges each session with its typed status and leaves an ended session blank", async () => {
    stubApi([typed("a", "working", "Working", 32), typed("b", "your-turn", "Your turn"), typed("c", "ended", "Ended")]);
    renderList();

    expect(await screen.findByText("Working")).toBeInTheDocument();
    expect(screen.getByText("Your turn")).toBeInTheDocument();
    expect(screen.getByText("Quiet for 32 min")).toBeInTheDocument();
    expect(screen.queryByText("Ended")).toBeNull();
  });

  it("asks the API for the chosen status and flagged filters", async () => {
    stubApi([typed("a", "working", "Working")]);
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: /^Filters/ }));
    fireEvent.click(await screen.findByRole("radio", { name: "Ongoing" }));
    fireEvent.click(screen.getByRole("button", { name: "Flagged only" }));

    await waitFor(() => expect(lastUrl().searchParams.get("flagged_only")).toBe("true"));
    expect(lastUrl().searchParams.get("status")).toBe("ongoing");
    expect(lastUrl().searchParams.has("range")).toBe(false);
  });
});

describe("the Actions column", () => {
  it("offers Resume on a session that runs nowhere", async () => {
    stubApi([item("a", "")]);
    renderList();

    expect(await screen.findByRole("button", { name: "Resume title-a in Terminals" })).toBeEnabled();
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
  });

  it("shows an open arrow, not Resume, for a session the portal already runs", async () => {
    stubApi([item("a", "")], { live: [{ session_id: "a", terminal_id: "a" }], terminals: [] });
    renderList();

    const link = await screen.findByRole("link", { name: "Open title-a in Terminals" });
    expect(link).toHaveAttribute("href", "/terminals/a");
    expect(screen.queryByRole("button", { name: /^Resume/ })).toBeNull();
  });

  it("badges a session the portal runs as In Terminals, and none that it does not", async () => {
    stubApi([item("a", ""), item("b", "")], { live: [{ session_id: "a", terminal_id: "a" }], terminals: [] });
    renderList();

    await screen.findByRole("link", { name: "Open title-a in Terminals" });
    expect(screen.getAllByText("In Terminals")).toHaveLength(1);
  });

  it("explains the play icon and the arrow under the table", async () => {
    stubApi([item("a", "")]);
    renderList();

    expect(
      await screen.findByText("The play icon resumes a session in Terminals; the arrow opens one already there."),
    ).toBeInTheDocument();
  });

  it("disables Resume with a reason when the folder is gone", async () => {
    stubApi([item("a", "")], { live: [], terminals: [{ session_id: "a", folder_exists: false }] });
    renderList();

    const name = "Resume title-a in Terminals";
    await waitFor(() => expect(screen.getByRole("button", { name })).toBeDisabled());
    expect(screen.getByRole("button", { name })).toHaveAttribute("title", "Folder is gone");
    expect(screen.getByText("Folder is gone")).toBeInTheDocument();
  });

  describe("at the session limit", () => {
    const LIMIT = "You have reached the limit of running sessions. End one to start another.";
    const AT_LIMIT = { running: 4, max_running: 4 };
    const name = "Resume title-a in Terminals";

    it("disables Resume with the limit sentence as its reason, and a click sends no request", async () => {
      stubApi([item("a", "")], { live: [], terminals: [], counts: AT_LIMIT });
      renderList();

      await waitFor(() => expect(screen.getByRole("button", { name })).toBeDisabled());
      expect(screen.getByRole("button", { name })).toHaveAttribute("title", LIMIT);
      fireEvent.click(screen.getByRole("button", { name }));

      const urls = vi.mocked(fetch).mock.calls.map((call) => call[0] as string);
      expect(urls.some((url) => url.includes("/api/terminals/resume"))).toBe(false);
    });

    it("keeps the folder-gone reason first when both reasons apply", async () => {
      stubApi([item("a", "")], {
        live: [],
        terminals: [{ session_id: "a", folder_exists: false }],
        counts: AT_LIMIT,
      });
      renderList();

      await waitFor(() => expect(screen.getByRole("button", { name })).toBeDisabled());
      expect(screen.getByRole("button", { name })).toHaveAttribute("title", "Folder is gone");
    });

    it("leaves the open arrow of a session the portal already runs enabled", async () => {
      stubApi([item("a", "")], { live: [{ session_id: "a", terminal_id: "a" }], terminals: [], counts: AT_LIMIT });
      renderList();

      expect(await screen.findByRole("link", { name: "Open title-a in Terminals" })).toHaveAttribute(
        "href",
        "/terminals/a",
      );
    });
  });

  it("does not select the row when Resume or the open arrow is pressed", async () => {
    const onSelect = vi.fn();
    stubApi([item("a", ""), item("b", "")], { live: [{ session_id: "b", terminal_id: "b" }], terminals: [] });
    renderList(onSelect);

    const open = await screen.findByRole("link", { name: "Open title-b in Terminals" });
    fireEvent.click(screen.getByRole("button", { name: "Resume title-a in Terminals" }));
    fireEvent.click(open);

    expect(onSelect).not.toHaveBeenCalled();
  });

  it("shows the transfer dialog's reassurance as a quiet note, not an alert", async () => {
    stubApi([item("a", "")]);
    const listFetch = vi.mocked(fetch);
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input === "/api/terminals/resume") return json({ state: "running_elsewhere", session_id: "a" }, 409);
        if (input.endsWith("/state")) {
          return json({ state: "running_elsewhere", folder_exists: true, running: 0, max_running: 5 });
        }
        return listFetch(input, init);
      }),
    );
    renderList();

    fireEvent.click(await screen.findByRole("button", { name: "Resume title-a in Terminals" }));

    const note = await screen.findByText("Your conversation is kept. Nothing is lost by exiting.");
    expect(note).not.toHaveAttribute("role", "alert");
  });

  it("does not ask the state route for every row on load", async () => {
    stubApi();
    renderList();
    await screen.findAllByRole("button", { name: /^Resume/ });

    const urls = vi.mocked(fetch).mock.calls.map((call) => call[0] as string);
    expect(urls.some((url) => url.includes("/state"))).toBe(false);
  });
});

describe("the All list's columns", () => {
  it("shows Project, Title, Updated, Messages, Cost, Context, Model, Branch, Worktree, Status and Actions only", async () => {
    stubApi();
    renderList();

    await screen.findAllByRole("row");
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent?.replace(/[▲▼]/g, ""));
    expect(headers).toEqual([
      "Project",
      "Title",
      "Updated",
      "Messages",
      "Cost",
      "Context",
      "Model",
      "Branch",
      "Worktree",
      "Status",
      "Actions",
    ]);
    expect(screen.queryByRole("columnheader", { name: /Session ID|Started|Version/ })).toBeNull();
  });
});

function withHelpers(id: string, subagentCount: number, childCount: number, cost = 2): TranscriptItem {
  return { ...item(id, ""), cost, subagent_count: subagentCount, child_count: childCount };
}

const rowOf = (text: string) => screen.getByText(text).closest("tr") as HTMLElement;
const cellTexts = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent);

describe("expanding a session in the All list", () => {
  const parent = withHelpers("mock-parent", 2, 1, 2);
  const child = { ...withHelpers("mock-child", 0, 0, 0.4), title: "Child session title", model: "claude-haiku-5-5" };

  it("shows each helper beneath the session with its cost, model and start time", async () => {
    stubApi([parent], undefined, {
      "mock-parent": {
        subagents: [subagent("mock-agent-a", "Explore", 0.31), subagent("mock-agent-b", "Plan", 0.55)],
        children: [child],
      },
    });
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Helpers of title-mock-parent" }));

    await screen.findByText("Explore");
    const explore = rowOf("Explore");
    expect(within(explore).getByText("$0.31*")).toBeInTheDocument();
    expect(cellTexts(explore)).toContain("claude-sonnet-5-5");
    expect(cellTexts(explore).some((text) => /^Started \d\d:\d\d:\d\d$/.test(text ?? ""))).toBe(true);
    expect(rowOf("Plan")).toBeInTheDocument();
    const childRow = rowOf("Child session title");
    expect(within(childRow).getByText("$0.40")).toBeInTheDocument();
    expect(cellTexts(childRow)).toContain("claude-haiku-5-5");
  });

  it("keeps the session's own cost on its row, not a sum with its children", async () => {
    stubApi([parent], undefined, { "mock-parent": { children: [child] } });
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Helpers of title-mock-parent" }));

    await screen.findByText("Child session title");
    expect(cellTexts(rowOf("title-mock-parent"))).toContain("$2.00");
  });

  it("shows no expand control for a session with no helpers", async () => {
    stubApi([withHelpers("mock-plain", 0, 0)]);
    renderList();

    await screen.findByText("title-mock-plain");
    expect(screen.queryByRole("button", { name: /^Helpers of/ })).toBeNull();
  });

  it("shows a nested subagent beneath its parent subagent with no expand control of its own", async () => {
    stubApi([withHelpers("mock-parent", 2, 0)], undefined, {
      "mock-parent": { subagents: [subagent("mock-agent-a", "Explore", 0.3, [subagent("mock-agent-b", "Plan", 0.1)])] },
    });
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Helpers of title-mock-parent" }));

    const nested = await screen.findByText("Plan");
    const rows = screen.getAllByRole("row");
    expect(rows.indexOf(nested.closest("tr") as HTMLElement)).toBe(rows.indexOf(rowOf("Explore")) + 1);
    expect(within(nested.closest("tr") as HTMLElement).queryByRole("button", { name: /^Helpers of/ })).toBeNull();
  });

  it("shows a child's own subagent beneath it once the child is expanded", async () => {
    const childWithAgent = { ...child, subagent_count: 1 };
    stubApi([parent], undefined, {
      "mock-parent": { children: [childWithAgent] },
      "mock-child": { subagents: [subagent("mock-agent-c", "Explore", 0.09)] },
    });
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Helpers of title-mock-parent" }));
    expect(screen.queryByText("Explore")).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "Helpers of Child session title" }));

    expect(await screen.findByText("Explore")).toBeInTheDocument();
  });

  it("adds the child's cost to the session's in a Total with children row", async () => {
    stubApi([parent], undefined, { "mock-parent": { children: [child] } });
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Helpers of title-mock-parent" }));

    const total = (await screen.findByText("Total with children")).closest("tr") as HTMLElement;
    await waitFor(() => expect(within(total).getByText("$2.40")).toBeInTheDocument());
  });

  it("shows no Total with children row when the session started subagents only", async () => {
    stubApi([withHelpers("mock-parent", 1, 0)], undefined, {
      "mock-parent": { subagents: [subagent("mock-agent-a", "Explore", 0.3)] },
    });
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Helpers of title-mock-parent" }));

    await screen.findByText("Explore");
    expect(screen.queryByText("Total with children")).toBeNull();
  });

  it("does not open the session card when the expand control is clicked", async () => {
    const onSelect = vi.fn();
    stubApi([parent]);
    renderList(onSelect);

    fireEvent.click(await screen.findByRole("button", { name: "Helpers of title-mock-parent" }));

    expect(onSelect).not.toHaveBeenCalled();
  });
});
