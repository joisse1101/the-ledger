import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FlaggedIssue, CheckpointEvidence, MessageEvidence, TimelineCard } from "../../api/types";
import { SessionsPage } from "../../pages/SessionsPage";

const iso = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();
const OPTIONS = { projects: ["alpha", "beta"], versions: [], branches: [], worktrees: [] };
const COUNTS = { working: 1, "working-in-background": 0, "needs-you": 0, "your-turn": 0, "handed-over": 0, ended: 0 };

const CARD: TimelineCard = {
  session_id: "mock-1", title: "Release lib", project: "alpha", git_branch: "main", worktree: null,
  started_at: iso(15, 6, 40), updated_at: iso(15, 7, 40), why: "Ship it", status: "working", status_label: "Working",
  quiet_minutes: null, latest_checkpoint: null, checkpoint_count: 0, flag_count: 0, latest_issue: null, handover: null, handover_failure: null,
  folder: "C:\\work\\alpha", folder_exists: true,
};

function issue(over: Partial<FlaggedIssue> = {}): FlaggedIssue {
  return {
    id: 1, kind: "issue", title: "Focus ring missing", description: "Keyboard focus is invisible.", repo: "alpha",
    status: "open", created_at: iso(14, 9, 0), updated_at: iso(14, 9, 0), issue_url: "",
    sessions: [{ session_id: "mock-1", role: "found", linked_at: iso(14, 9, 0), title: "Release lib", status: "working", status_label: "Working", project: "alpha" }],
    found_in: "mock-1", evidence: [], evidence_count: 0, notes: [], added_by_user: false, next_action: "", ...over,
  };
}

const TARGETS = {
  targets: [
    { id: "t-alpha", label: "alpha", kind: "project", path: "C:\\work\\alpha", project_path: "C:\\work\\alpha" },
    { id: "t-beta", label: "beta", kind: "project", path: "C:\\work\\beta", project_path: "C:\\work\\beta" },
  ],
};

interface Api {
  issues: FlaggedIssue[];
  isLocal?: boolean;
  writeStatus?: number;
  notes?: unknown[];
}

function stubApi(api: Api) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: input, method, body });
    const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (input === "/api/meta") return respond({ refreshed_at: null, is_local: api.isLocal ?? true, remote_mode: { enabled: false } });
    if (input.startsWith("/api/timeline")) return respond({ cards: [CARD], counts: COUNTS, range: "week", months: [] });
    if (input.startsWith("/api/transcripts")) return respond({ items: [], total: 0, options: OPTIONS });
    if (input.startsWith("/api/notes")) return respond({ notes: api.notes ?? [] });
    if (input === "/api/repo-targets") return respond(TARGETS);
    if (input === "/api/issues/draft") {
      return respond({ title: "Focus ring missing", prompt: "Fix it please", issue_body: "## What happens\nBody" });
    }
    if (input === "/api/issues" && method === "POST") return respond(issue({ id: 7, title: body.title, kind: body.kind }));
    if (input === "/api/issues/7/write" || input === "/api/issues/1/write") {
      if (api.writeStatus) return respond({ detail: "The issue could not be created. Check that the GitHub CLI is installed and signed in." }, api.writeStatus);
      return respond(issue({ id: 7, status: "written", issue_url: "https://example.com/acme/app/issues/12" }));
    }
    if (input.startsWith("/api/issues/") && method === "PATCH") return respond(issue({ status: body.status }));
    if (input.startsWith("/api/issues")) return respond({ issues: api.issues });
    return respond({ sessions: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderPage(url: string) {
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

async function openDialog() {
  fireEvent.click(await screen.findByRole("button", { name: "Flag an issue" }));
  return screen.findByRole("dialog", { name: "Flag an issue" });
}

function typeNote(text = "Focus ring is missing. Keyboard focus is invisible.") {
  fireEvent.change(screen.getByLabelText("What did you notice?"), { target: { value: text } });
}

describe("the Flag an issue dialog", () => {
  it("keeps the primary button disabled until a next step is chosen", async () => {
    stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    expect(within(dialog).getByRole("button", { name: "Save flag" })).toBeDisabled();
    expect(within(dialog).getByText("Choose a next step first.")).toBeInTheDocument();
  });

  it("is not offered to a remote device", async () => {
    stubApi({ issues: [], isLocal: false });
    renderPage("/sessions?view=timeline");
    await screen.findByRole("heading", { name: "Release lib" });
    expect(screen.queryByRole("button", { name: "Flag an issue" })).not.toBeInTheDocument();
  });

  it("saves a bookmark and says so", async () => {
    const calls = stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Just bookmark/));
    const save = await within(dialog).findByRole("button", { name: "Save bookmark" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByText("Bookmark saved")).toBeInTheDocument();
    const posted = calls.find((c) => c.url === "/api/issues" && c.method === "POST");
    expect(posted?.body).toMatchObject({ kind: "bookmark", title: "Focus ring missing", session_id: "mock-1", repo: "alpha" });
  });

  it("shows the draft, saves the flag and copies the prompt", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const calls = stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Copy a prompt/));
    const prompt = await within(dialog).findByLabelText("Prompt for a new session");
    await waitFor(() => expect(prompt).toHaveValue("Fix it please"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy prompt" }));

    expect(await screen.findByText("Prompt copied")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("Fix it please");
    // The prompt keeps only a flag, saved as a bookmark so that it never shows under Issues.
    expect(calls.find((c) => c.url === "/api/issues" && c.method === "POST")?.body).toMatchObject({ kind: "bookmark" });
    expect(calls.some((c) => c.url.endsWith("/start-session"))).toBe(false);
  });

  it("offers no Start a new session step and no worktree choice", async () => {
    stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Copy a prompt/));
    await within(dialog).findByLabelText("Prompt for a new session");

    expect(within(dialog).queryByLabelText(/Start a new session/)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Start session" })).toBeNull();
    expect(within(dialog).queryByText("Worktree")).toBeNull();
  });

  it("writes an issue in the chosen repo and names it", async () => {
    const calls = stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Write an issue/));
    await waitFor(() => expect(within(dialog).getByLabelText("Title")).toHaveValue("Focus ring missing"));
    fireEvent.change(within(dialog).getByLabelText("Repo for the issue"), { target: { value: "C:\\work\\beta" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create issue" }));

    expect(await screen.findByText("Issue #12 created in beta")).toBeInTheDocument();
    expect(calls.find((c) => c.url === "/api/issues/7/write")?.body).toMatchObject({ target_id: "t-beta", title: "Focus ring missing" });
  });

  it("keeps the flag and offers Retry when the issue could not be written", async () => {
    const calls = stubApi({ issues: [], writeStatus: 409 });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Write an issue/));
    await waitFor(() => expect(within(dialog).getByLabelText("Title")).toHaveValue("Focus ring missing"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create issue" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("GitHub CLI");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The flag is saved under Issues");
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/issues/7/write")).toHaveLength(2));
    expect(calls.filter((c) => c.url === "/api/issues" && c.method === "POST")).toHaveLength(1);
  });

  it("saves nothing when cancelled", async () => {
    const calls = stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Flag an issue" })).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("a card bookmark and a card prompt leave only a flag: no issue is made and Show in Issues is not offered", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    let dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Just bookmark/));
    expect(within(dialog).getByText("Only the flag is kept. It is not an issue.")).toBeInTheDocument();
    const save = await within(dialog).findByRole("button", { name: "Save bookmark" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    expect(await screen.findByText(/It is not an issue, so it does not appear under Issues/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show in Issues" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Copy a prompt/));
    await waitFor(() => expect(within(dialog).getByLabelText("Prompt for a new session")).toHaveValue("Fix it please"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy prompt" }));
    expect(await screen.findByText(/No issue was made: the flag is kept on its own, with no issue\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show in Issues" })).toBeNull();
  });

  it("Show in Issues switches the view after an issue was written", async () => {
    stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Write an issue/));
    await waitFor(() => expect(within(dialog).getByLabelText("Title")).toHaveValue("Focus ring missing"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create issue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show in Issues" }));
    expect(screen.getByTestId("search")).toHaveTextContent("view=issues");
  });
});

describe("the Issues view", () => {
  it("lists an issue with its repo, where it was found and the sessions that carry it", async () => {
    stubApi({
      issues: [issue({ sessions: [issue().sessions[0], { session_id: "mock-2", role: "working", linked_at: iso(14, 11, 0), title: "Fix ring", status: "ended", status_label: "Ended", project: "alpha" }], status: "handed-over" })],
    });
    renderPage("/sessions?view=issues");
    const row = await screen.findByRole("article", { name: "Focus ring missing" });
    expect(within(row).getByText("Handed over")).toBeInTheDocument();
    expect(within(row).getByText("alpha")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Release lib" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /Fix ring/ })).toHaveTextContent("Ended");
  });

  it("shows every issue, resolved too, under All, with a count on each chip", async () => {
    stubApi({
      issues: [issue(), issue({ id: 2, title: "Old one", status: "closed" }), issue({ id: 3, title: "Paused one", status: "handed-over" })],
    });
    renderPage("/sessions?view=issues");
    await screen.findByRole("article", { name: "Focus ring missing" });
    expect(screen.getByRole("article", { name: "Old one" })).toBeInTheDocument();
    const chips = within(screen.getByRole("radiogroup", { name: "Issue status" }));
    expect(chips.getByRole("radio", { name: /^All/ })).toHaveTextContent("3");
    expect(chips.getByRole("radio", { name: /^Open/ })).toHaveTextContent("1");
    expect(chips.getByRole("radio", { name: /^Handed over/ })).toHaveTextContent("1");
    expect(chips.getByRole("radio", { name: /^Resumed/ })).toHaveTextContent("0");
    expect(chips.getByRole("radio", { name: /^Resolved/ })).toHaveTextContent("1");
  });

  it("filters to one status under its chip and keeps it in the URL", async () => {
    stubApi({ issues: [issue(), issue({ id: 2, title: "Old one", status: "closed" })] });
    renderPage("/sessions?view=issues");
    await screen.findByRole("article", { name: "Focus ring missing" });
    fireEvent.click(screen.getByRole("radio", { name: /^Resolved/ }));
    expect(screen.queryByRole("article", { name: "Focus ring missing" })).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Old one" })).toBeInTheDocument();
    expect(screen.getByTestId("search")).toHaveTextContent("issue_status=closed");
  });

  it("says no issue has that status for an empty chip", async () => {
    stubApi({ issues: [issue()] });
    renderPage("/sessions?view=issues&issue_status=resumed");
    expect(await screen.findByText("No issues are resumed")).toBeInTheDocument();
  });

  it("does not filter by the status of the session an issue was found in", async () => {
    stubApi({ issues: [issue()] });
    renderPage("/sessions?view=issues&status=ended");
    expect(await screen.findByRole("article", { name: "Focus ring missing" })).toBeInTheDocument();
  });

  it("explains the five statuses and never says In a session", async () => {
    stubApi({ issues: [issue()] });
    renderPage("/sessions?view=issues");
    const legend = await screen.findByRole("region", { name: "Issue statuses" });
    expect(within(legend).getByText("Flagged, nobody is working on it yet.")).toBeInTheDocument();
    expect(within(legend).getByText(/^Handover issues only: a handover was written and the work is paused\./)).toBeInTheDocument();
    expect(within(legend).getByText(/^Handover issues only: the work was resumed\./)).toBeInTheDocument();
    expect(within(legend).getByText("Written up in the repo's tracker.")).toBeInTheDocument();
    expect(within(legend).getByText("You marked it done.")).toBeInTheDocument();
    expect(screen.queryByText(/^In a session$/i)).not.toBeInTheDocument();
  });

  it("opens on the first issue so its trace shows, names the tab and offers View issue #N", async () => {
    stubApi({ issues: [issue({ status: "written", issue_url: "https://example.com/acme/app/issues/9", updated_at: iso(14, 12, 0) })] });
    renderPage("/sessions?view=issues");
    expect(await screen.findByRole("complementary", { name: "Issue trace" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View issue #9" })).toHaveAttribute("href", "https://example.com/acme/app/issues/9");
    expect(screen.getByRole("radio", { name: /^Issues.*not resolved/ })).toBeInTheDocument();
    expect(screen.getByText(/issues you add yourself\. Select one to see where it came from/)).toBeInTheDocument();
  });

  it("shows the trace of a selected issue", async () => {
    stubApi({ issues: [issue({ status: "written", issue_url: "https://example.com/acme/app/issues/9", updated_at: iso(14, 12, 0) })] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Focus ring missing" }));
    const panel = screen.getByRole("complementary", { name: "Issue trace" });
    expect(within(panel).getByText("Keyboard focus is invisible.")).toBeInTheDocument();
    expect(within(panel).getByText("Filed as issue #9.")).toBeInTheDocument();
  });

  it("lists message evidence of a live session and Open message opens the card at that message", async () => {
    const item: MessageEvidence = {
      type: "message", flag_id: 5, session_id: "mock-1", session_title: "Release lib", message_index: 7, role: "assistant",
      kind: "tool_result", message_at: iso(15, 2, 38), excerpt: "Address already in use", note: "", evidence_note: "The port is taken.",
      flagged_at: iso(15, 2, 39), added_at: iso(15, 2, 40), session_deleted: false,
    };
    stubApi({ issues: [issue({ evidence: [item], evidence_count: 1 })] });
    renderPage("/sessions?view=issues");
    expect(await screen.findByText("1 evidence item")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Focus ring missing" }));
    const evidence = within(screen.getByRole("complementary", { name: "Issue trace" })).getByRole("region", { name: "Evidence" });
    expect(within(evidence).getByRole("heading", { name: "Evidence · 1 item" })).toBeInTheDocument();
    expect(within(evidence).getByText("Release lib")).toBeInTheDocument();
    expect(within(evidence).getByText(/From a message .* tool result · flagged by you 02:39/)).toBeInTheDocument();
    expect(within(evidence).getByText("The port is taken.")).toBeInTheDocument();
    expect(within(evidence).getByText("Address already in use")).toBeInTheDocument();
    fireEvent.click(within(evidence).getByRole("button", { name: "Open message" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toContain("session=mock-1&message=7"));
  });

  it("keeps the text of evidence from a deleted session and disables Open message with its reason", async () => {
    const item: MessageEvidence = {
      type: "message", flag_id: 6, session_id: "mock-gone", session_title: null, message_index: 2, role: "user",
      kind: "text", message_at: iso(15, 2, 38), excerpt: "Why does it fail", note: "Kept note", evidence_note: "",
      flagged_at: iso(15, 2, 39), added_at: iso(15, 2, 40), session_deleted: true,
    };
    stubApi({ issues: [issue({ evidence: [item], evidence_count: 1 })] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Focus ring missing" }));
    const evidence = within(screen.getByRole("complementary", { name: "Issue trace" })).getByRole("region", { name: "Evidence" });
    expect(within(evidence).getByText("Why does it fail")).toBeInTheDocument();
    expect(within(evidence).getByText("Kept note")).toBeInTheDocument();
    expect(within(evidence).getByRole("button", { name: "Open message" })).toBeDisabled();
    expect(within(evidence).getByText("Session deleted. The text stays.")).toBeInTheDocument();
  });

  it("lists checkpoint evidence and Open checkpoint opens the Timeline history at that row", async () => {
    const item: CheckpointEvidence = {
      type: "checkpoint", flag_id: 8, session_id: "mock-1", session_title: "Release lib", checkpoint_id: 3, row_kind: "checkpoint",
      row_at: iso(15, 7, 50), excerpt: "2 web tests fail", note: "", evidence_note: "Same port error.", flagged_at: iso(15, 8, 12),
      added_at: iso(15, 8, 13), session_deleted: false,
    };
    stubApi({ issues: [issue({ evidence: [item], evidence_count: 1 })] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Focus ring missing" }));
    const evidence = within(screen.getByRole("complementary", { name: "Issue trace" })).getByRole("region", { name: "Evidence" });
    expect(within(evidence).getByText(/Checkpoint .*07:50 · flagged by you 08:12/)).toBeInTheDocument();
    expect(within(evidence).getByText("Same port error.")).toBeInTheDocument();
    fireEvent.click(within(evidence).getByRole("button", { name: "Open checkpoint" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toContain("view=timeline"));
    expect(screen.getByTestId("search").textContent).toContain("checkpoint_session=mock-1&checkpoint=3");
  });

  it("Open checkpoint leaves Group by Project, which draws a report with no cards", async () => {
    const item: CheckpointEvidence = {
      type: "checkpoint", flag_id: 8, session_id: "mock-1", session_title: "Release lib", checkpoint_id: 3, row_kind: "checkpoint",
      row_at: iso(15, 7, 50), excerpt: "2 web tests fail", note: "", evidence_note: "", flagged_at: iso(15, 8, 12),
      added_at: iso(15, 8, 13), session_deleted: false,
    };
    stubApi({ issues: [issue({ evidence: [item], evidence_count: 1 })] });
    renderPage("/sessions?view=issues&group=project");
    fireEvent.click(await screen.findByRole("button", { name: "Focus ring missing" }));
    fireEvent.click(screen.getByRole("button", { name: "Open checkpoint" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toContain("view=timeline"));
    expect(screen.getByTestId("search").textContent).not.toContain("group=");
  });

  it("See how, on an issue with no evidence, opens the Timeline where checkpoints are flagged", async () => {
    stubApi({ issues: [issue()] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Focus ring missing" }));
    fireEvent.click(screen.getByRole("button", { name: "See how" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toContain("view=timeline"));
    expect(screen.getByTestId("search").textContent).not.toContain("issue=");
  });

  it("disables Open checkpoint with its reason for a deleted session and still shows the text", async () => {
    const item: CheckpointEvidence = {
      type: "checkpoint", flag_id: 9, session_id: "mock-gone", session_title: null, checkpoint_id: null, row_kind: "started",
      row_at: iso(15, 4, 0), excerpt: "Rebuild the composer", note: "Kept note", evidence_note: "", flagged_at: iso(15, 8, 12),
      added_at: iso(15, 8, 13), session_deleted: true,
    };
    stubApi({ issues: [issue({ evidence: [item], evidence_count: 1 })] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Focus ring missing" }));
    const evidence = within(screen.getByRole("complementary", { name: "Issue trace" })).getByRole("region", { name: "Evidence" });
    expect(within(evidence).getByText("Rebuild the composer")).toBeInTheDocument();
    expect(within(evidence).getByRole("button", { name: "Open checkpoint" })).toBeDisabled();
    expect(within(evidence).getByText("Session deleted. The text stays.")).toBeInTheDocument();
  });

  it("says there is no evidence yet for an issue with none", async () => {
    stubApi({ issues: [issue()] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Focus ring missing" }));
    const panel = screen.getByRole("complementary", { name: "Issue trace" });
    expect(within(panel).getByRole("heading", { name: "Evidence · 0 items" })).toBeInTheDocument();
    expect(within(panel).getByText("No evidence yet. Flag a checkpoint or a message in a session and tag it to this issue.")).toBeInTheDocument();
    expect(screen.getAllByText("No evidence yet").length).toBeGreaterThan(0);
  });

  it("marks an issue resolved", async () => {
    const calls = stubApi({ issues: [issue()] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Mark resolved" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "closed" }));
  });

  it("acts on an existing issue: Copy a prompt saves no new flag and has no Start a session", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const calls = stubApi({ issues: [issue()] });
    renderPage("/sessions?view=issues");
    expect(screen.queryByRole("button", { name: "Start a session" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Copy a prompt for this issue" }));
    const dialog = await screen.findByRole("dialog", { name: "Act on this issue" });
    const prompt = await within(dialog).findByLabelText("Prompt for a new session");
    await waitFor(() => expect(prompt).toHaveValue("Fix it please"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy prompt" }));
    expect(await screen.findByText("Prompt copied")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("Fix it please");
    expect(calls.some((c) => c.url === "/api/issues" && c.method === "POST")).toBe(false);
  });

  it("gives a remote device the list and the trace but no actions", async () => {
    stubApi({ issues: [issue()], isLocal: false });
    renderPage("/sessions?view=issues");
    await screen.findByRole("article", { name: "Focus ring missing" });
    expect(screen.queryByRole("button", { name: "Copy a prompt for this issue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write an issue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark resolved" })).not.toBeInTheDocument();
  });

  it("counts issues that are not resolved in the header", async () => {
    stubApi({ issues: [issue(), issue({ id: 2, status: "handed-over" }), issue({ id: 3, status: "closed" })] });
    renderPage("/sessions?view=issues");
    await waitFor(() => expect(screen.getByRole("radio", { name: /^Issues/ })).toHaveTextContent("2"));
  });

  it("joins a note on the issue to the trace with its next action, session and reminder", async () => {
    const note = { id: 5, kind: "log", text: "Dark ring ships in 2.2", session_id: "mock-1", issue_id: 1, next_action: "Put the 2.2 date on the issue", remind_at: new Date(2026, 11, 16, 8, 0).toISOString(), done_at: null, created_at: new Date(2026, 11, 15, 8, 9).toISOString(), updated_at: "" };
    stubApi({ issues: [issue({ notes: [note as never] })] });
    renderPage("/sessions?view=issues&issue=1");
    const trace = await screen.findByRole("region", { name: "What happened since" });
    const card = within(trace).getByRole("article", { name: "Note by you, Log" });
    expect(card).toHaveTextContent("Next action: Put the 2.2 date on the issue");
    expect(card).toHaveTextContent("From: Release lib");
    expect(card).toHaveTextContent("Remind Wed 16 Dec");
    // The note spans the whole row: it is not squeezed into the 1.25rem rail column of the other rows.
    expect(card.closest("li")?.className).toMatch(/noteRow/);
    const css = readFileSync("src/components/sessions/IssuesView.module.css", "utf8");
    expect(css).toMatch(/\.trace li\.noteRow \{ display: block; \}/);
  });

  it("shows an Issue note as an Open issue added by you, with its next action first", async () => {
    stubApi({ issues: [issue({ id: 3, title: "Icons differ in size", added_by_user: true, next_action: "Compare the icon files", sessions: [], found_in: null, repo: "ui-library" })] });
    renderPage("/sessions?view=issues");
    const row = await screen.findByRole("article", { name: "Icons differ in size" });
    expect(within(row).getByText("Added by you")).toBeInTheDocument();
    expect(within(row).getByText("Open")).toBeInTheDocument();
    const labels = Array.from(row.querySelectorAll("dt")).map((dt) => dt.textContent);
    expect(labels[0]).toBe("Next action");
    expect(row).toHaveTextContent("Compare the icon files");
    expect(row).toHaveTextContent("Added by you, ");
    expect(row).toHaveTextContent("None yet");
  });
});
