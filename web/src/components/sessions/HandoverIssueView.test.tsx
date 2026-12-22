import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FlaggedIssue, HandoverEvidence, IssueTraceEvent, LiveStatus } from "../../api/types";
import { SessionsPage } from "../../pages/SessionsPage";

const iso = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();
const OPTIONS = { projects: ["alpha"], versions: [], branches: [], worktrees: [] };
const COUNTS = { working: 0, "working-in-background": 0, "needs-you": 0, "your-turn": 0, "handed-over": 0, ended: 0 };
const PROMPT =
  "Resume the work from the handover in my project memory:\n~/.claude/projects/p/memory/handover-flaky.md\nIssue: Resume: Flaky widget (Ledger issue #153). Read the handover, then continue where it stops.";
const TITLE = "Resume: Flaky widget";

function event(over: Partial<IssueTraceEvent> & Pick<IssueTraceEvent, "id" | "label_kind" | "at">): IssueTraceEvent {
  return {
    kind: over.label_kind, how: "ledger", session_id: "mock-a", session_title: "Flaky widget", session_deleted: false,
    session_status: "ended", session_status_label: "Handed over", pointer: "", removable: false, ...over,
  };
}

const WRITTEN = event({ id: 1, label_kind: "handover_written", at: iso(15, 3, 12), pointer: "handover-flaky.md" });

function carrier(over: Partial<NonNullable<FlaggedIssue["trace"]>["current_session"]> = {}) {
  return {
    session_id: "mock-b", title: "Flaky widget, day two", status: "working" as LiveStatus, status_label: "Working",
    deleted: false, how: "prompt", folder: "C:\\work\\alpha", folder_exists: true, ...over,
  };
}

function handoverEvidence(over: Partial<HandoverEvidence> = {}): HandoverEvidence {
  return {
    type: "handover", flag_id: null, event_id: 1, session_id: "mock-a", session_title: "Flaky widget",
    file: "handover-flaky.md", excerpt: "", note: "", evidence_note: "", flagged_at: iso(15, 3, 12),
    added_at: iso(15, 3, 12), session_deleted: false, ...over,
  };
}

function handoverIssue(over: Partial<FlaggedIssue> = {}): FlaggedIssue {
  return {
    id: 153, kind: "issue", title: TITLE, description: "", repo: "alpha", status: "handed-over", created_at: iso(15, 3, 12),
    updated_at: iso(15, 3, 12), issue_url: "", sessions: [], found_in: "mock-a", evidence: [handoverEvidence()],
    evidence_count: 1, notes: [], added_by_user: false, next_action: "", handover: true, events: [],
    resume: { session_id: "mock-a", created_at: iso(15, 3, 12), pointer: "handover-flaky.md", resume_prompt: PROMPT, resume_prompt_reason: "" },
    trace: {
      current_session: carrier({ session_id: "mock-a", title: "Flaky widget", status: "ended", status_label: "Handed over" }),
      now_in: false, hint: null, events: [WRITTEN],
    },
    ...over,
  };
}

function resumedIn(session: string, title: string, over: Partial<IssueTraceEvent> = {}) {
  return event({ id: 2, label_kind: "resumed", at: iso(15, 8, 20), session_id: session, session_title: title, how: "prompt", session_status: "working", ...over });
}

interface Api {
  issues: FlaggedIssue[];
  linkStatus?: number;
}

function stubApi(api: Api) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url: input, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (input === "/api/meta") return respond({ refreshed_at: null, is_local: true, remote_mode: { enabled: false } });
      if (input.startsWith("/api/timeline")) return respond({ cards: [], counts: COUNTS, range: "week", months: [] });
      if (input.startsWith("/api/transcripts")) return respond({ items: [], total: 0, options: OPTIONS });
      if (input.startsWith("/api/notes")) return respond({ notes: [] });
      if (input === "/api/live") {
        return respond({ sessions: [{ session_id: "mock-b", title: "Flaky widget, day two", name: "n", project: "alpha", status: "working", status_label: "Working" }] });
      }
      if (input === "/api/issues/153/sessions" && method === "POST") {
        return api.linkStatus ? respond({ detail: "Session not found." }, api.linkStatus) : respond(api.issues[0]);
      }
      if (input.startsWith("/api/issues/153/events/") && method === "DELETE") return respond(api.issues[0]);
      if (input === "/api/issues/153/reopen" && method === "POST") return respond(api.issues[0]);
      if (input.startsWith("/api/sessions/mock-a/handover")) {
        return respond({ id: 1, session_id: "mock-a", created_at: iso(15, 3, 12), pointer: "handover-flaky.md", text: "## Goal\nShip the widget" });
      }
      if (input.startsWith("/api/issues")) return respond({ issues: api.issues });
      return respond({ sessions: [] });
    }),
  );
  return calls;
}

function renderIssues(issues: FlaggedIssue[], extra: Partial<Api> = {}) {
  const calls = stubApi({ issues, ...extra });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/sessions?view=issues&issue=153"]}>
        <SessionsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 16, 8, 10));
  window.localStorage.clear();
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function card() {
  return within(await screen.findByRole("article", { name: TITLE }));
}

async function panel() {
  return within(await screen.findByRole("complementary", { name: "Issue trace" }));
}

describe("a handover issue (HandoverIssue board)", () => {
  it("state 1: not resumed yet offers the resume actions and the next step", async () => {
    renderIssues([handoverIssue()]);
    const issue = await card();

    expect(await issue.findByRole("button", { name: "Copy resume prompt" })).toBeEnabled();
    for (const name of ["Copy resume command", "Open session card", "Link a live session", "Mark resolved"]) {
      expect(issue.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(issue.getByText(/Resume from the handover/)).toBeInTheDocument();
    expect((await panel()).getByText("Handover written")).toBeInTheDocument();
    expect((await panel()).getByText("Evidence · 1 item")).toBeInTheDocument();
  });

  it("copies the server's resume prompt with Copied and an inline status, and shows no toast", async () => {
    renderIssues([handoverIssue()]);
    const issue = await card();

    await act(async () => {
      fireEvent.click(await issue.findByRole("button", { name: "Copy resume prompt" }));
    });

    expect(writeText).toHaveBeenCalledWith(PROMPT);
    expect(issue.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(issue.getAllByRole("status").some((s) => s.textContent === "Resume prompt copied. Paste it into Claude Code.")).toBe(true);
    expect(screen.queryByText("Prompt copied")).toBeNull();
  });

  it("state 2: Resumed shows Now in with the carrier's real status, not Handed over", async () => {
    const trace = { current_session: carrier(), now_in: true, hint: null, events: [WRITTEN, resumedIn("mock-b", "Flaky widget, day two")] };
    renderIssues([handoverIssue({ status: "resumed", trace })]);
    const side = await panel();

    expect(side.getByText("Now in:")).toBeInTheDocument();
    expect(side.getByRole("button", { name: "Flaky widget, day two" })).toBeInTheDocument();
    expect(side.getByText("Working")).toBeInTheDocument();
    expect(side.getByText("Resumed in Flaky widget, day two (live now)")).toBeInTheDocument();
    expect(side.getByText(/found automatically from the resume prompt/)).toBeInTheDocument();
    expect(side.queryByText("Handed over")).toBeNull();
  });

  it("state 3: a carrier that ended shows the resolve hint and Write handover again", async () => {
    const trace = {
      current_session: carrier({ status: "ended", status_label: "Ended" }),
      now_in: true,
      hint: "carrier_ended" as const,
      events: [WRITTEN, resumedIn("mock-b", "Flaky widget, day two", { session_status: "ended" })],
    };
    renderIssues([handoverIssue({ status: "resumed", trace })]);
    const issue = await card();

    expect(await issue.findByText("The session that carried this issue ended. Resolve it if the work is finished.")).toBeInTheDocument();
    expect(issue.getByRole("button", { name: "Write handover again" })).toBeInTheDocument();
    expect((await panel()).getByText("Resumed in Flaky widget, day two (ended)")).toBeInTheDocument();
  });

  it("state 4: handed over again shows Last carrier and two Handover items", async () => {
    const again = event({ id: 3, label_kind: "handed_over_again", at: iso(15, 10, 45), session_id: "mock-b", session_title: "Flaky widget, day two", pointer: "handover-flaky-2.md" });
    const trace = { current_session: carrier({ status: "ended", status_label: "Handed over" }), now_in: false, hint: null, events: [WRITTEN, resumedIn("mock-b", "Flaky widget, day two"), again] };
    const second = handoverEvidence({ event_id: 3, session_id: "mock-b", session_title: "Flaky widget, day two", file: "handover-flaky-2.md" });
    renderIssues([handoverIssue({ trace, evidence: [handoverEvidence(), second], evidence_count: 2 })]);
    const side = await panel();

    expect(side.getByText("Last carrier:")).toBeInTheDocument();
    expect(side.getByText("Handed over again")).toBeInTheDocument();
    expect(side.getByText("Evidence · 2 items")).toBeInTheDocument();
    expect(side.getAllByRole("button", { name: "Read handover" })).toHaveLength(2);
  });

  it("state 5: Link a live session lists live sessions and links the chosen one", async () => {
    const calls = renderIssues([handoverIssue()]);
    fireEvent.click(await (await card()).findByRole("button", { name: "Link a live session" }));
    const dialog = await screen.findByRole("dialog", { name: "Link a live session" });

    fireEvent.click(await within(dialog).findByRole("radio", { name: /Flaky widget, day two/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Link session" }));

    await waitFor(() => expect(calls.find((c) => c.url === "/api/issues/153/sessions")?.body).toMatchObject({ session_id: "mock-b" }));
  });

  it("state 5: a session that was deleted meanwhile says so and offers Try again", async () => {
    renderIssues([handoverIssue()], { linkStatus: 404 });
    fireEvent.click(await (await card()).findByRole("button", { name: "Link a live session" }));
    const dialog = await screen.findByRole("dialog", { name: "Link a live session" });
    fireEvent.click(await within(dialog).findByRole("radio", { name: /Flaky widget, day two/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Link session" }));

    expect(await within(dialog).findByText("Session not found. It may have ended or been deleted. Pick another one.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("state 5: a link made by hand shows Linked by hand and Remove link", async () => {
    const linked = event({ id: 2, label_kind: "linked", at: iso(15, 8, 21), session_id: "mock-b", session_title: "Flaky widget, day two", how: "hand", removable: true });
    const trace = { current_session: carrier(), now_in: true, hint: null, events: [WRITTEN, linked] };
    const calls = renderIssues([handoverIssue({ status: "resumed", trace })]);
    const side = await panel();

    expect(side.getByText("Linked by hand")).toBeInTheDocument();
    fireEvent.click(side.getByRole("button", { name: "Remove link" }));

    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url === "/api/issues/153/events/2")).toBe(true));
  });

  it("state 6: a deleted session disables both copy actions with the reason and keeps the text", async () => {
    const gone = event({ id: 1, label_kind: "handover_written", at: iso(15, 3, 12), pointer: "handover-flaky.md", session_deleted: true });
    const trace = { current_session: carrier({ session_id: "mock-a", title: "Flaky widget", deleted: true, status: null, status_label: null }), now_in: false, hint: null, events: [gone] };
    renderIssues([handoverIssue({ trace, evidence: [handoverEvidence({ session_deleted: true })] })]);
    const issue = await card();

    expect(await issue.findByRole("button", { name: "Copy resume prompt" })).toBeDisabled();
    expect(issue.getByRole("button", { name: "Copy resume command" })).toBeDisabled();
    expect(issue.queryByRole("button", { name: "Open session card" })).toBeNull();
    expect(issue.getAllByText("Session deleted. There is nothing to resume.").length).toBeGreaterThan(0);
    const side = await panel();
    expect(side.getByText(/session deleted, the text stays/)).toBeInTheDocument();
    expect(side.getByRole("button", { name: "Read handover" })).toBeDisabled();
  });

  it("state 7: Resolved offers Reopen and no resume action", async () => {
    const resolved = event({ id: 4, label_kind: "resolved", at: iso(15, 11, 2), session_id: null, how: "you", session_title: "" });
    const trace = { current_session: carrier({ session_id: "mock-a", title: "Flaky widget" }), now_in: false, hint: null, events: [WRITTEN, resolved] };
    const calls = renderIssues([handoverIssue({ status: "closed", trace })]);
    const issue = await card();

    expect(await issue.findByRole("button", { name: "Reopen" })).toBeInTheDocument();
    for (const name of ["Copy resume prompt", "Copy resume command", "Link a live session", "Mark resolved"]) {
      expect(issue.queryByRole("button", { name })).toBeNull();
    }
    fireEvent.click(issue.getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/issues/153/reopen" && c.method === "POST")).toBe(true));
  });

  it("state 8: resumed in the same session names that session as Now in and in For tools", async () => {
    const trace = {
      current_session: carrier({ session_id: "mock-a", title: "Flaky widget" }),
      now_in: true,
      hint: null,
      events: [WRITTEN, resumedIn("mock-a", "Flaky widget", { how: "session_id" })],
    };
    renderIssues([handoverIssue({ status: "resumed", trace })]);
    const side = await panel();

    expect(side.getByText("(the same session, resumed by its id)")).toBeInTheDocument();
    expect(side.getByText(/found automatically from the session id/)).toBeInTheDocument();
    const text = side.getByLabelText("Trace as text").textContent ?? "";
    expect(text).toContain("current session: mock-a");
    expect(text).toContain("- Resumed in session mock-a,");
    expect(text).toContain("- Handover written, session mock-a,");
  });

  it("state 9: a gone folder disables Copy resume command with its reason and keeps Copy resume prompt on", async () => {
    const trace = { current_session: carrier({ session_id: "mock-a", title: "Flaky widget", folder_exists: false }), now_in: false, hint: null, events: [WRITTEN] };
    renderIssues([handoverIssue({ trace })]);
    const issue = await card();

    expect(await issue.findByRole("button", { name: "Copy resume command" })).toBeDisabled();
    expect(issue.getByText("Folder no longer exists")).toBeInTheDocument();
    expect(issue.getByRole("button", { name: "Copy resume prompt" })).toBeEnabled();
  });

  it("disables Copy resume prompt with the reason when no handover file was saved", async () => {
    const resume = { session_id: "mock-a", created_at: iso(15, 3, 12), pointer: "", resume_prompt: null, resume_prompt_reason: "No handover file was saved" };
    renderIssues([handoverIssue({ resume })]);
    const issue = await card();

    expect(await issue.findByRole("button", { name: "Copy resume prompt" })).toBeDisabled();
    expect(issue.getByText("No handover file was saved")).toBeInTheDocument();
  });

  it("the For tools panel copies the text with Copied and no toast", async () => {
    renderIssues([handoverIssue()]);
    const side = await panel();

    expect(side.getByText("proposed")).toBeInTheDocument();
    expect(side.getByText("get_issue_trace")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(side.getByRole("button", { name: "Copy as text" }));
    });

    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied.split("\n").slice(0, 3)).toEqual([`issue: ${TITLE} (#153)`, "status: Handed over", "current session: mock-a"]);
    expect(side.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("Read handover opens the text of that handover", async () => {
    renderIssues([handoverIssue()]);
    const side = await panel();

    fireEvent.click(side.getByRole("button", { name: "Read handover" }));

    expect(await side.findByLabelText("Handover text")).toHaveTextContent("Ship the widget");
    expect(side.queryByRole("link", { name: /Open handover issue/ })).toBeNull();
  });
});
