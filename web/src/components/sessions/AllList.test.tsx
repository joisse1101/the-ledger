import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { SessionHelpersResponse, SubagentNode, TranscriptItem } from "../../api/types";
import { useSessionFilters } from "../../hooks/useSessionFilters";
import { AllList } from "./AllList";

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
    folder: "C:\\work\\alpha",
    folder_exists: true,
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

const REMOTE_OFF = { enabled: false, expires_at: null, state: "off", step: null, reason: null };

/** jsdom has no matchMedia; every query "matches", so the list renders as the wide table. */
function stubApi(
  items: TranscriptItem[] = [item("a", "add-wiki-docs", "estimated"), item("b", "")],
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

function ListWithFilters({ onSelect, onReadHandover }: { onSelect: (session: TranscriptItem) => void; onReadHandover?: (session: TranscriptItem) => void }) {
  return <AllList onSelect={onSelect} onReadHandover={onReadHandover} filterState={useSessionFilters()} />;
}

function renderList(onSelect: (session: TranscriptItem) => void = () => undefined, onReadHandover?: (session: TranscriptItem) => void) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<ListWithFilters onSelect={onSelect} onReadHandover={onReadHandover} />} />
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

    expect(await screen.findByText(/^\* Estimated cost\./)).toBeInTheDocument();
  });

  it("omits the estimated cost note when no listed session has an estimated cost", async () => {
    stubApi([item("a", "add-wiki-docs"), item("b", "")]);
    renderList();

    await screen.findAllByRole("row");
    expect(screen.queryByText(/^\* Estimated cost\./)).toBeNull();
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

  it("badges each session with its typed status, an ended session included", async () => {
    stubApi([typed("a", "working", "Working", 32), typed("b", "your-turn", "Your turn"), typed("c", "ended", "Ended")]);
    renderList();

    expect(await screen.findByText("Working")).toBeInTheDocument();
    expect(screen.getByText("Your turn")).toBeInTheDocument();
    expect(screen.getByText("Quiet for 32 min")).toBeInTheDocument();
    expect(document.querySelector(".status-ended")).toHaveTextContent("Ended");
  });

  it("shows no badge for a session whose status could not be read", async () => {
    stubApi([{ ...item("a", ""), live: true }]);
    renderList();

    await screen.findByText("title-a");
    expect(document.querySelector(".status-badge")).toBeNull();
    expect(screen.queryByText("Live")).toBeNull();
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
  it("has no resume control, play icon or Terminals link on any row", async () => {
    stubApi([item("a", ""), item("b", "")]);
    renderList();

    await screen.findByText("title-a");
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Resume/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /in Terminals/ })).toBeNull();
    expect(screen.queryByText("In Terminals")).toBeNull();
    expect(screen.queryByText(/play icon resumes/)).toBeNull();
  });

  it("asks for no Live or Terminals list", async () => {
    stubApi();
    renderList();
    await screen.findByText("title-a");

    const urls = vi.mocked(fetch).mock.calls.map((call) => call[0] as string);
    expect(urls.some((url) => url.startsWith("/api/terminals") || url === "/api/live")).toBe(false);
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
    stubApi([parent], {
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
    stubApi([parent], { "mock-parent": { children: [child] } });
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
    stubApi([withHelpers("mock-parent", 2, 0)], {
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
    stubApi([parent], {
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
    stubApi([parent], { "mock-parent": { children: [child] } });
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "Helpers of title-mock-parent" }));

    const total = (await screen.findByText("Total with children")).closest("tr") as HTMLElement;
    await waitFor(() => expect(within(total).getByText("$2.40")).toBeInTheDocument());
  });

  it("shows no Total with children row when the session started subagents only", async () => {
    stubApi([withHelpers("mock-parent", 1, 0)], {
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

describe("the All list's Actions column", () => {
  const withStatus = (id: string, status: NonNullable<TranscriptItem["status"]>, over: Partial<TranscriptItem> = {}) => ({
    ...item(id, ""),
    status,
    status_label: status,
    ...over,
  });
  const copyButtons = () => screen.queryAllByRole("button", { name: "Copy resume command" });

  it("shows Copy resume command on an ended row and hides it on working rows", async () => {
    stubApi([
      withStatus("ended-1", "ended"),
      withStatus("work-1", "working", { live: true }),
      withStatus("bg-1", "working-in-background", { live: true }),
    ]);
    renderList();

    await screen.findAllByRole("row");
    expect(copyButtons()).toHaveLength(1);
    expect(within(rowOf("title-ended-1")).getByRole("button", { name: "Copy resume command" })).toBeEnabled();
  });

  it("shows it on a row waiting for you", async () => {
    stubApi([withStatus("wait-1", "needs-you", { live: true })]);
    renderList();

    await screen.findAllByRole("row");
    expect(copyButtons()).toHaveLength(1);
  });

  it("hides it on a live row that has no typed status, and shows it on an idle one", async () => {
    stubApi([item("idle-1", ""), { ...item("live-1", ""), live: true }]);
    renderList();

    await screen.findAllByRole("row");
    expect(within(rowOf("title-idle-1")).getByRole("button", { name: "Copy resume command" })).toBeInTheDocument();
    expect(within(rowOf("title-live-1")).queryByRole("button", { name: "Copy resume command" })).toBeNull();
  });

  it("shows Continue on a handed-over row with an open handover follow-up and on no other row", async () => {
    const handover = { created_at: "2026-12-15T03:12:00Z", pointer: "h.md", follow_up: { id: 9, title: "Retries", status: "waiting" as const } };
    stubApi([
      withStatus("handed-1", "handed-over", { handover }),
      withStatus("ended-1", "ended"),
      withStatus("handed-2", "handed-over", { handover: { ...handover, follow_up: { id: 8, title: "Old", status: "done" } } }),
    ]);
    renderList();

    await screen.findAllByRole("row");
    expect(within(rowOf("title-ended-1")).queryByRole("button", { name: "Continue" })).toBeNull();
    expect(within(rowOf("title-handed-2")).queryByRole("button", { name: "Continue" })).toBeNull();
    fireEvent.click(await within(rowOf("title-handed-1")).findByRole("button", { name: "Continue" }));
    expect(screen.getByRole("dialog", { name: "Continue: Retries", hidden: true })).toBeInTheDocument();
  });

  it("prints what a row means for resuming: In your terminal and no command while working, Folder gone, copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    stubApi([withStatus("work-1", "working", { live: true }), withStatus("gone-1", "ended", { folder_exists: false }), withStatus("ended-1", "ended")]);
    renderList();

    await screen.findAllByRole("row");
    const working = rowOf("title-work-1");
    expect(within(working).getByText("In your terminal")).toBeInTheDocument();
    expect(within(working).getByText("No resume command while this session is working.")).toBeInTheDocument();
    expect(within(rowOf("title-gone-1")).getByText("Folder no longer exists", { selector: ".rs" })).toBeInTheDocument();
    fireEvent.click(within(rowOf("title-ended-1")).getByRole("button", { name: "Copy resume command" }));
    expect(await within(rowOf("title-ended-1")).findByText("Resume command copied. Paste it in a terminal.", { selector: ".rs" })).toBeInTheDocument();
  });

  it("offers a Read handover link on a handed-over row that opens the card with the handover", async () => {
    const onSelect = vi.fn();
    const onReadHandover = vi.fn();
    const handover = { created_at: "2026-12-15T03:12:00Z", pointer: "h.md", resume_prompt: "Resume the work", resume_prompt_reason: "" };
    stubApi([withStatus("handed-1", "handed-over", { handover }), withStatus("ended-1", "ended")]);
    renderList(onSelect, onReadHandover);

    await screen.findAllByRole("row");
    expect(within(rowOf("title-ended-1")).queryByRole("button", { name: "Read handover" })).toBeNull();
    fireEvent.click(within(rowOf("title-handed-1")).getByRole("button", { name: "Read handover" }));
    expect(onReadHandover).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("disables it when the folder is gone", async () => {
    stubApi([withStatus("gone-1", "ended", { folder_exists: false })]);
    renderList();

    await screen.findAllByRole("row");
    expect(copyButtons()[0]).toBeDisabled();
    expect(within(rowOf("title-gone-1")).getByRole("status")).toHaveTextContent("Folder no longer exists");
  });

  it("does not open the session card when pressed", async () => {
    const onSelect = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    stubApi([withStatus("ended-1", "ended")]);
    renderList(onSelect);

    await screen.findAllByRole("row");
    fireEvent.click(copyButtons()[0]);

    expect(onSelect).not.toHaveBeenCalled();
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('cd "C:\\work\\alpha"\nclaude --resume ended-1'));
  });
});
