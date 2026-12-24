import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SessionDetail, SessionRecap, SessionResponse, SubagentNode, TranscriptItem } from "../../api/types";
import { SessionDialog } from "./SessionDialog";

// The real chart needs Vega; stand in for it with one button per response that reports a selection.
vi.mock("./TokensChart", () => ({
  TokensChart: ({ turns, onSelect }: { turns: unknown[]; onSelect?: (response: number) => void }) => (
    <div>
      {turns.map((_, index) => (
        <button key={index} type="button" onClick={() => onSelect?.(index + 1)}>
          bar {index + 1}
        </button>
      ))}
    </div>
  ),
}));

let response: SessionResponse;
let isLocal = false;
const messagesSpy = vi.hoisted(() => vi.fn());

vi.mock("../../api/queries", () => ({
  LIVE_POLL_MS: 2000,
  useSession: () => ({ data: response, isPending: false, isError: false, refetch: () => {} }),
  useMeta: () => ({ data: { is_local: isLocal } }),
  MESSAGES_PAGE_SIZE: 100,
  useSessionMessages: (...args: unknown[]) => {
    messagesSpy(...args);
    return { data: { pages: [] }, isPending: false, isError: false, hasNextPage: false };
  },
  useMarkDone: () => ({ mutate: () => {}, isPending: false, isError: false, reset: () => {} }),
  useUndoFollowUp: () => ({ mutate: () => {}, isPending: false, isError: false }),
  useSessionOrigin: () => undefined,
  useRetryHandoverFollowUp: () => ({ mutate: () => {}, isPending: false, isError: false }),
  useFlagMessage: () => ({ mutateAsync: async () => ({}), isPending: false }),
  useDraftIssue: () => ({ mutate: () => {}, isPending: false, isError: false }),
  useFlagSession: () => ({ mutateAsync: async () => ({}), isPending: false }),
  useWriteIssue: () => ({ mutateAsync: async () => ({}), isPending: false }),
  useRepoTargets: () => ({ data: { targets: [] } }),
  useDeleteSession: () => ({ mutate: () => {}, isPending: false, isError: false }),
}));

const turn = (context: number) => ({
  message_id: `m${context}`,
  timestamp: null,
  new: 0,
  cache_read: context,
  cache_written: 0,
  output: 1,
  context,
  tools: [],
  cache_miss: false,
});

function detail(withBreakdown: boolean): SessionDetail {
  return {
    turns: [turn(10_000), turn(12_000)],
    compactions: [],
    attribution: { floor: 10_000, current: 12_000, by_tool: [], largest: [] },
    breakdown: withBreakdown
      ? {
          snapshots: [{ position: 0, categories: [{ name: "Skills", tokens: 2_000, items: [{ label: "review", tokens: 2_000 }] }] }],
          turns: [
            { snapshot: 0, growth: [], remainder: 8_000 },
            { snapshot: 0, growth: [{ tool: "Read", tokens: 2_000 }], remainder: 8_000 },
          ],
        }
      : null,
  };
}

const onOpenSession = vi.fn();

function open(withBreakdown: boolean, title?: string, overrides: Partial<SessionResponse> = {}) {
  const recap = title ? ({ title } as SessionRecap) : null;
  response = {
    session_id: "s1",
    live: false,
    recap,
    readable: true,
    detail: detail(withBreakdown),
    parent: null,
    subagents: [],
    children: [],
    total_with_children: null,
    ...overrides,
  };
  render(<SessionDialog sessionId="s1" onClose={() => {}} onOpenSession={onOpenSession} />);
}

function recapOf(overrides: Partial<SessionRecap>): SessionRecap {
  return {
    title: "Fix rounding",
    version: "2.4.1",
    last_message: "All tests pass.",
    first_prompt: "Find where totals are rounded.",
    started_at: "2026-12-02T13:05:44",
    updated_at: "2026-12-02T14:32:01",
    message_count: 142,
    cost: 2,
    cost_source: "exact",
    unpriced_models: [],
    cost_state_flagged: false,
    context: 94_000,
    avg_tokens_per_message: 662,
    folder: "C:\\work\\alpha",
    folder_exists: true,
    ...overrides,
  };
}

function subagent(id: string, type: string, cost: number): SubagentNode {
  return {
    agent_id: id,
    agent_type: type,
    description: `${type} work`,
    model: "claude-sonnet-5-5",
    started_at: "2026-12-02T13:12:40",
    updated_at: null,
    message_count: 2,
    cost,
    unpriced_models: [],
    depth: 0,
    children: [],
  };
}

const childSession: TranscriptItem = {
  session_id: "mock-child",
  project: "mock-project",
  title: "Regenerate fixtures",
  started_at: "2026-12-02T14:02:09",
  updated_at: "2026-12-02T14:10:44",
  message_count: 18,
  cost: 0.4,
  cost_source: "exact",
  unpriced_models: [],
  cost_state_flagged: false,
  context: null,
  model: "claude-haiku-5-5",
  used_openspec: false,
  version: "2.4.1",
  git_branch: "main",
  worktree: "",
  live: false,
  parent_session_id: "s1",
  subagent_count: 0,
  child_count: 0,
  folder: "C:\\work\\alpha",
  folder_exists: true,
};

beforeAll(() => {
  // jsdom has no <dialog> behavior.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

const panel = () => screen.queryByRole("region", { name: /Context breakdown for response/ });

describe("SessionDialog session id", () => {
  it("shows the session id under the title at any width", () => {
    open(false, "My session");

    expect(document.querySelector(".session-dialog-id")).toHaveTextContent("s1");
  });

  it("does not repeat the id when it is already the heading", () => {
    open(false);

    expect(document.querySelector(".session-dialog-id")).not.toBeInTheDocument();
  });
});

describe("SessionDialog messages", () => {
  it("lists the Messages section, starting at the page of a deep-linked message", () => {
    open(false, "My session", {});
    cleanup();
    render(<SessionDialog sessionId="s1" onClose={() => {}} onOpenSession={() => {}} focusMessage={342} />);

    expect(screen.getByRole("heading", { name: "Messages" })).toBeInTheDocument();
    expect(messagesSpy).toHaveBeenLastCalledWith("s1", 300);
  });

  it("leaves the Messages section out when the transcript could not be read", () => {
    open(false, "My session", { readable: false, detail: null });

    expect(screen.queryByRole("heading", { name: "Messages" })).not.toBeInTheDocument();
  });
});

describe("SessionDialog recap", () => {
  it("does not repeat the title: it appears once, as the heading", () => {
    open(false, "My session");

    expect(screen.queryByText("Session title")).not.toBeInTheDocument();
    expect(screen.getAllByText("My session")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "My session" })).toBeInTheDocument();
  });

  it("does not call a recap with only a title empty", () => {
    open(false, "My session");

    expect(screen.queryByText(/No information available/)).not.toBeInTheDocument();
  });
});

describe("SessionDialog context breakdown", () => {
  it("shows no panel until a bar is selected", () => {
    open(true);

    expect(panel()).not.toBeInTheDocument();
  });

  it("pins a panel for the selected response, with its categories collapsed", () => {
    open(true);

    fireEvent.click(screen.getByRole("button", { name: "bar 2" }));

    expect(panel()).toHaveAccessibleName("Context breakdown for response 2");
    expect(screen.getByText("Response 2: 12,000 tokens")).toBeInTheDocument();
    expect((screen.getByText("Skills").closest("details") as HTMLDetailsElement).open).toBe(false);
  });

  it("replaces the panel's response when another bar is selected, collapsing it again", () => {
    open(true);
    fireEvent.click(screen.getByRole("button", { name: "bar 2" }));
    (screen.getByText("Skills").closest("details") as HTMLDetailsElement).open = true;

    fireEvent.click(screen.getByRole("button", { name: "bar 1" }));

    expect(panel()).toHaveAccessibleName("Context breakdown for response 1");
    expect((screen.getByText("Skills").closest("details") as HTMLDetailsElement).open).toBe(false);
  });

  it("removes the panel when dismissed", () => {
    open(true);
    fireEvent.click(screen.getByRole("button", { name: "bar 1" }));

    fireEvent.click(screen.getByRole("button", { name: "Dismiss breakdown" }));

    expect(panel()).not.toBeInTheDocument();
  });

  it("shows no panel when the server sent no breakdown", () => {
    open(false);

    fireEvent.click(screen.getByRole("button", { name: "bar 1" }));

    expect(panel()).not.toBeInTheDocument();
    expect(screen.getByText("Tokens per response")).toBeInTheDocument();
  });
});

describe("SessionDialog session card", () => {
  it("shows the first prompt, the last message and the grouped stats above the token history", () => {
    open(false, "Fix rounding", { recap: recapOf({}) });

    expect(screen.getByText("Find where totals are rounded.")).toBeInTheDocument();
    expect(screen.getByText("All tests pass.")).toBeInTheDocument();
    for (const name of ["When", "Size", "Cost"]) expect(screen.getByRole("group", { name })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Size" })).getByText("2.4.1")).toBeInTheDocument();
    const stats = screen.getByRole("group", { name: "When" });
    const history = screen.getByText("Tokens per response");
    expect(stats.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("cuts a long first prompt to three lines and puts the full text in the tooltip", () => {
    const longPrompt = "Invoice totals are off by a cent on some orders. ".repeat(12).trim();
    open(false, "Fix rounding", { recap: recapOf({ first_prompt: longPrompt }) });

    const prompt = screen.getByText(longPrompt);
    expect(prompt).toHaveClass("clamp3");
    expect(prompt).toHaveAttribute("title", longPrompt);
  });

  it("makes the total with children the Cost headline, with the session's own cost beside it", () => {
    open(false, "Fix rounding", { recap: recapOf({}), children: [childSession], total_with_children: 2.4 });

    const cost = screen.getByRole("group", { name: "Cost" });
    expect(within(cost).getByText("Total with children").nextSibling).toHaveTextContent("$2.40");
    expect(within(cost).getByText("This session's cost").nextSibling).toHaveTextContent("$2.00");
  });

  it("shows a plain Cost headline when the session has no children", () => {
    open(false, "Fix rounding", { recap: recapOf({}), subagents: [subagent("mock-agent-a", "Explore", 0.3)] });

    const cost = screen.getByRole("group", { name: "Cost" });
    expect(within(cost).queryByText("Total with children")).toBeNull();
    expect(within(cost).getByText("Cost").nextSibling).toHaveTextContent("$2.00");
  });

  it("keeps Helpers folded until opened, then lists the subagents and the child session with their costs", () => {
    open(false, "Fix rounding", {
      recap: recapOf({}),
      subagents: [subagent("mock-agent-a", "Explore", 0.31), subagent("mock-agent-b", "Plan", 0.55)],
      children: [childSession],
      total_with_children: 2.4,
    });

    const section = screen.getByText(/^Helpers:/).closest("details") as HTMLDetailsElement;
    expect(section.open).toBe(false);
    section.open = true;
    const items = within(screen.getByRole("region", { name: "Helpers" })).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Explore");
    expect(items[0]).toHaveTextContent("$0.31*");
    expect(items[2]).toHaveTextContent("Regenerate fixtures");
    expect(items[2]).toHaveTextContent("$0.40");
  });

  it("opens the parent's card from a child's Started by link", () => {
    onOpenSession.mockClear();
    open(false, "Regenerate fixtures", {
      recap: recapOf({ title: "Regenerate fixtures" }),
      parent: { session_id: "mock-parent", title: "Fix rounding" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Fix rounding" }));

    expect(onOpenSession).toHaveBeenCalledWith("mock-parent");
  });

  it("shows no Started by link on a top-level session", () => {
    open(false, "Fix rounding", { recap: recapOf({}) });

    expect(screen.queryByText(/Started by/)).toBeNull();
  });

  it("says an estimated cost covers the session's subagents", () => {
    open(false, "Fix rounding", {
      recap: recapOf({ cost_source: "estimated" }),
      subagents: [subagent("mock-agent-a", "Explore", 0.3)],
    });

    const costTooltip = screen.getAllByRole("tooltip", { hidden: true })[0];
    expect(costTooltip).toHaveTextContent("main thread and its subagents");
    expect(within(screen.getByRole("group", { name: "Cost" })).getByText("$2.00*")).toBeInTheDocument();
  });
});

describe("SessionDialog Copy resume command", () => {
  const COMMAND = 'cd "C:\\work\\alpha"\nclaude --resume s1';

  it("shows the button and the exact command for a session that is not live", () => {
    open(false, "Fix rounding", { recap: recapOf({}) });

    expect(screen.getByRole("button", { name: "Copy resume command" })).toBeEnabled();
    expect(screen.getByLabelText("Command that Copy resume command copies").textContent).toBe(COMMAND);
  });

  it.each(["working", "working-in-background"] as const)("is hidden while the session is %s", (status) => {
    open(false, "Fix rounding", { live: true, status, recap: recapOf({}) });

    expect(screen.queryByRole("button", { name: "Copy resume command" })).toBeNull();
  });

  it.each(["your-turn", "needs-you"] as const)("is shown for a live session whose status is %s", (status) => {
    open(false, "Fix rounding", { live: true, status, recap: recapOf({}) });

    expect(screen.getByRole("button", { name: "Copy resume command" })).toBeEnabled();
  });

  it("is hidden for a live session with no readable status", () => {
    open(false, "Fix rounding", { live: true, recap: recapOf({}) });

    expect(screen.queryByRole("button", { name: "Copy resume command" })).toBeNull();
  });

  it("is disabled with Folder no longer exists, and shows no command, when the folder is gone", () => {
    open(false, "Fix rounding", { recap: recapOf({ folder_exists: false }) });

    expect(screen.getByRole("button", { name: "Copy resume command" })).toBeDisabled();
    expect(screen.getByText("Folder no longer exists")).toBeInTheDocument();
    expect(screen.queryByLabelText("Command that Copy resume command copies")).toBeNull();
  });
});

describe("SessionDialog Escape", () => {
  it("ignores Escape while a dialog opened from the card is up, and honours it otherwise", () => {
    open(false);
    const dialog = document.querySelector<HTMLDialogElement>("dialog.session-dialog") as HTMLDialogElement;
    const nested = document.createElement("dialog");
    nested.setAttribute("open", "");
    dialog.appendChild(nested);

    const blocked = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(true);

    nested.remove();
    const allowed = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(allowed);
    expect(allowed.defaultPrevented).toBe(false);
  });
});


describe("SessionDialog handover lines", () => {
  const handover = { created_at: "2026-12-15T03:12:00Z", pointer: "h.md", follow_up: { id: 9, title: "Fix rounding", status: "waiting" as const }, follow_up_error: "", resume_prompt: "Resume the work", resume_prompt_reason: "" };

  it("shows the follow-up line when the session has a handover", () => {
    open(false, "Fix rounding", {
      recap: recapOf({}), handover, handover_follow_up: { id: 9, title: "Fix rounding", status: "waiting", role: "origin" },
    });

    // This mock is another device, which cannot continue: the prompt writes a file.
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(screen.getByText(/Handover follow-up:/)).toBeInTheDocument();
  });

  it("shows the chip Resumes follow-up: <title> on a carrier and no Continue without a handover", () => {
    open(false, "Fix rounding", {
      recap: recapOf({}), handover: null, handover_follow_up: { id: 9, title: "Other", status: "done", role: "carrier" },
    });

    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(screen.getByText("Resumes follow-up: Other")).toBeInTheDocument();
  });
});

describe("the card header and the resume area, as the SessionDetail board draws them", () => {
  const handover = { created_at: "2026-12-15T03:12:00Z", pointer: "h.md", follow_up: null, follow_up_error: "", resume_prompt: "Resume the work", resume_prompt_reason: "" };

  it("shows the status badge and the N flagged tag in the header", () => {
    open(false, "Fix rounding", { recap: recapOf({}), status: "handed-over", status_label: "Handed over", flag_count: 3 });
    expect(screen.getByText("Handed over")).toBeInTheDocument();
    expect(screen.getByText("3 flagged")).toBeInTheDocument();
  });

  it("captions the two clipboard lines and puts Read handover in the handover actions", () => {
    open(false, "Fix rounding", { recap: recapOf({}), handover });
    expect(screen.getByText("Two lines go on the clipboard: cd first, then claude --resume.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Read handover" }).closest(".resume-actions")).not.toBeNull();
  });

  it("says there is no resume command while the session is working", () => {
    open(false, "Fix rounding", { recap: recapOf({}), live: true, status: "working", status_label: "Working" });
    expect(screen.getByText("No resume command while this session is working. It shows once the turn ends.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy resume command" })).toBeNull();
  });

  it("ends the handover follow-up line with the trace sentence", () => {
    open(false, "Fix rounding", {
      recap: recapOf({}), handover,
      handover_follow_up: { id: 9, title: "Fix rounding", status: "done", role: "origin" },
      handover_trace: { written_at: "2026-12-15T03:12:00", picked_up_in: { session_id: "s2", title: "Day two" }, picked_up_at: "2026-12-15T08:20:00" },
    });
    expect(screen.getByText(/Done, continued in Day two\. Trace: handover written Tue 15 Dec 03:12, picked up 08:20\./)).toBeInTheDocument();
  });
});

describe("SessionDialog keys", () => {
  it("gives the card's parts keys of their own on this PC", () => {
    const errors = vi.spyOn(console, "error");
    isLocal = true;
    try {
      open(false, "My session", { live: true });
    } finally {
      isLocal = false;
    }
    expect(errors.mock.calls.filter((call) => String(call[0]).includes("same key"))).toEqual([]);
    errors.mockRestore();
  });
});
