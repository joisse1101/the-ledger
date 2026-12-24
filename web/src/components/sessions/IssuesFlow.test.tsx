import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { CheckpointFollowUpFlag, FollowUp, FollowUpStep, MessageFollowUpFlag, TimelineCard } from "../../api/types";
import { SessionsPage } from "../../pages/SessionsPage";

const iso = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();
const OPTIONS = { projects: ["alpha", "beta"], versions: [], branches: [], worktrees: [] };
const COUNTS = { working: 1, "working-in-background": 0, "needs-you": 0, "your-turn": 0, "handed-over": 0, ended: 0 };

const CARD: TimelineCard = {
  session_id: "mock-1", title: "Release lib", project: "alpha", git_branch: "main", worktree: null,
  started_at: iso(15, 6, 40), updated_at: iso(15, 7, 40), why: "Ship it", status: "working", status_label: "Working",
  quiet_minutes: null, latest_checkpoint: null, checkpoint_count: 0, flag_count: 0, latest_follow_up: null, handover: null, handover_failure: null,
  folder: "C:\\work\\alpha", folder_exists: true,
};

const ORIGIN = {
  session_id: "mock-1", title: "Release lib", deleted: false, status: "working" as const, status_label: "Working",
  folder: "C:\\work\\alpha", folder_exists: true, how: "you" as const, at: iso(14, 9, 0),
};

function step(over: Partial<FollowUpStep> = {}): FollowUpStep {
  return {
    id: 1, action_id: "a1", kind: "flagged", how: "you", at: iso(14, 9, 0), session_id: "mock-1", session_title: "Release lib",
    session_deleted: false, session_status: "working", session_status_label: "Working", pointer: "", undoable: false, ...over,
  };
}

function followUp(over: Partial<FollowUp> = {}): FollowUp {
  return {
    id: 1, kind: "fix-later", title: "Focus ring missing", note: "Keyboard focus is invisible.", project: "alpha",
    status: "waiting", created_at: iso(14, 9, 0), updated_at: iso(14, 9, 0), issue_url: "", flagged_in: ORIGIN,
    current_session: null, steps: [step()], flags: [], notes: [], handover: null, ...over,
  };
}

const TARGETS = {
  targets: [
    { id: "t-alpha", label: "alpha", kind: "project", path: "C:\\work\\alpha", project_path: "C:\\work\\alpha" },
    { id: "t-beta", label: "beta", kind: "project", path: "C:\\work\\beta", project_path: "C:\\work\\beta" },
  ],
};

interface Api {
  followUps: FollowUp[];
  isLocal?: boolean;
  writeStatus?: number;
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
    if (input.startsWith("/api/notes")) return respond({ notes: [] });
    if (input === "/api/repo-targets") return respond(TARGETS);
    if (input === "/api/follow-ups/draft") {
      return respond({ title: "Focus ring missing", prompt: "Fix it please", issue_body: "## What happens\nBody" });
    }
    if (input === "/api/follow-ups" && method === "POST") return respond({ follow_up: followUp({ id: 7, kind: body.kind }), action_id: "a7" }, 201);
    if (input === "/api/follow-ups/7/github-issue" || input === "/api/follow-ups/1/github-issue") {
      if (api.writeStatus) return respond({ detail: "The issue could not be created. Check that the GitHub CLI is installed and signed in." }, api.writeStatus);
      return respond({ follow_up: followUp({ id: 7, issue_url: "https://example.com/acme/app/issues/12" }) });
    }
    if (input.startsWith("/api/follow-ups/") && method === "POST") return respond({ follow_up: followUp(), action_id: "a9" });
    if (input.startsWith("/api/follow-ups")) return respond({ follow_ups: api.followUps });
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
    stubApi({ followUps: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    expect(within(dialog).getByRole("button", { name: "Save flag" })).toBeDisabled();
    expect(within(dialog).getByText("Choose a next step first.")).toBeInTheDocument();
  });

  it("is not offered to a remote device", async () => {
    stubApi({ followUps: [], isLocal: false });
    renderPage("/sessions?view=timeline");
    await screen.findByRole("heading", { name: "Release lib" });
    expect(screen.queryByRole("button", { name: "Flag an issue" })).not.toBeInTheDocument();
  });

  it("flags the session as a bookmark and says so", async () => {
    const calls = stubApi({ followUps: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Just bookmark/));
    const save = await within(dialog).findByRole("button", { name: "Save bookmark" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByText("Bookmark saved")).toBeInTheDocument();
    const posted = calls.find((c) => c.url === "/api/follow-ups" && c.method === "POST");
    expect(posted?.body).toEqual({
      session_id: "mock-1", kind: "bookmark", title: "Focus ring missing", note: "Focus ring is missing. Keyboard focus is invisible.",
    });
    expect(screen.getByRole("button", { name: "Show in Issues" })).toBeInTheDocument();
  });

  it("shows the draft, saves a bookmark and copies the prompt", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const calls = stubApi({ followUps: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Copy a prompt/));
    const prompt = await within(dialog).findByLabelText("Prompt for a new session");
    await waitFor(() => expect(prompt).toHaveValue("Fix it please"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy prompt" }));

    expect(await screen.findByText("Prompt copied")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("Fix it please");
    expect(calls.find((c) => c.url === "/api/follow-ups" && c.method === "POST")?.body).toMatchObject({ kind: "bookmark" });
    expect(calls.some((c) => c.url.endsWith("/start-session"))).toBe(false);
  });

  it("offers no Start a new session step and no worktree choice", async () => {
    stubApi({ followUps: [] });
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
    const calls = stubApi({ followUps: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Write an issue/));
    await waitFor(() => expect(within(dialog).getByLabelText("Title")).toHaveValue("Focus ring missing"));
    fireEvent.change(within(dialog).getByLabelText("Repo for the issue"), { target: { value: "C:\\work\\beta" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create issue" }));

    expect(await screen.findByText("Issue #12 created in beta")).toBeInTheDocument();
    expect(calls.find((c) => c.url === "/api/follow-ups" && c.method === "POST")?.body).toMatchObject({ kind: "fix-later" });
    expect(calls.find((c) => c.url === "/api/follow-ups/7/github-issue")?.body).toMatchObject({ target_id: "t-beta", title: "Focus ring missing" });
  });

  it("says the follow-up was saved and the GitHub issue was not, and Retry sends only the issue", async () => {
    const calls = stubApi({ followUps: [], writeStatus: 409 });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Write an issue/));
    await waitFor(() => expect(within(dialog).getByLabelText("Title")).toHaveValue("Focus ring missing"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create issue" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("GitHub CLI");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The follow-up was saved and the GitHub issue was not.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/follow-ups/7/github-issue")).toHaveLength(2));
    expect(calls.filter((c) => c.url === "/api/follow-ups" && c.method === "POST")).toHaveLength(1);
  });

  it("Write an issue saves a Fix later even with the Bookmark tag", async () => {
    const calls = stubApi({ followUps: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Bookmark" }));
    fireEvent.click(within(dialog).getByLabelText(/Write an issue/));
    await waitFor(() => expect(within(dialog).getByLabelText("Title")).toHaveValue("Focus ring missing"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create issue" }));
    await screen.findByText("Issue #12 created in alpha");
    expect(calls.find((c) => c.url === "/api/follow-ups" && c.method === "POST")?.body).toMatchObject({ kind: "fix-later" });
  });

  it("saves nothing when cancelled", async () => {
    const calls = stubApi({ followUps: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Flag an issue" })).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("Show in Issues switches the view after an issue was written", async () => {
    stubApi({ followUps: [] });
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

async function row(name = "Focus ring missing") {
  return within(await screen.findByRole("article", { name }));
}

async function panel() {
  return within(await screen.findByRole("complementary", { name: "Trace" }));
}

describe("the Issues view", () => {
  it("lists a follow-up with its kind, status, project, where it was flagged and who continues it", async () => {
    stubApi({ followUps: [followUp({ status: "picked-up", current_session: { ...ORIGIN, session_id: "mock-2", title: "Fix ring", status: "ended" } })] });
    renderPage("/sessions?view=issues");
    const item = await row();
    expect(item.getByText("Fix later")).toBeInTheDocument();
    expect(item.getByText("Picked up")).toBeInTheDocument();
    expect(item.getByText("alpha")).toBeInTheDocument();
    expect(item.getByRole("button", { name: "Release lib" })).toBeInTheDocument();
    expect(item.getByRole("button", { name: /Fix ring/ })).toHaveTextContent("Ended");
  });

  it("counts every follow-up per chip, Done ones under All", async () => {
    const list = [
      ...[1, 2, 3].map((id) => followUp({ id, title: `Waiting ${id}` })),
      followUp({ id: 4, title: "Taken", status: "picked-up" }),
      ...[5, 6, 7, 8].map((id) => followUp({ id, title: `Done ${id}`, status: "done" })),
    ];
    stubApi({ followUps: list });
    renderPage("/sessions?view=issues");
    await screen.findByRole("article", { name: "Waiting 1" });
    const chips = within(screen.getByRole("radiogroup", { name: "Follow-up status" }));
    expect(chips.getByRole("radio", { name: /^All/ })).toHaveTextContent("8");
    expect(chips.getByRole("radio", { name: /^Waiting/ })).toHaveTextContent("3");
    expect(chips.getByRole("radio", { name: /^Picked up/ })).toHaveTextContent("1");
    expect(chips.getByRole("radio", { name: /^Done/ })).toHaveTextContent("4");
    expect(screen.getByRole("radio", { name: /^Issues.*waiting/ })).toHaveTextContent("3");
  });

  it("filters to one status under its chip and keeps it in the URL", async () => {
    stubApi({ followUps: [followUp(), followUp({ id: 2, title: "Old one", status: "done" })] });
    renderPage("/sessions?view=issues");
    await screen.findByRole("article", { name: "Focus ring missing" });
    fireEvent.click(screen.getByRole("radio", { name: /^Done/ }));
    expect(screen.queryByRole("article", { name: "Focus ring missing" })).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Old one" })).toBeInTheDocument();
    expect(screen.getByTestId("search")).toHaveTextContent("issue_status=done");
  });

  it("says no follow-up has that status for an empty chip", async () => {
    stubApi({ followUps: [followUp()] });
    renderPage("/sessions?view=issues&issue_status=picked-up");
    expect(await screen.findByText("No follow-up is Picked up")).toBeInTheDocument();
  });

  it("does not filter by the session Status filter", async () => {
    stubApi({ followUps: [followUp()] });
    renderPage("/sessions?view=issues&status=ended");
    expect(await screen.findByRole("article", { name: "Focus ring missing" })).toBeInTheDocument();
  });

  it("explains the three statuses in the legend", async () => {
    stubApi({ followUps: [followUp()] });
    renderPage("/sessions?view=issues");
    const legend = within(await screen.findByRole("region", { name: "Statuses" }));
    expect(legend.getAllByRole("listitem").map((li) => li.querySelector("span")?.textContent)).toEqual(["Waiting", "Picked up", "Done"]);
  });

  it("offers Mark done, and Write an issue only while a Fix later has no GitHub link", async () => {
    stubApi({
      followUps: [
        followUp(),
        followUp({ id: 2, title: "Filed", issue_url: "https://example.com/acme/app/issues/9" }),
        followUp({ id: 3, title: "Kept", kind: "bookmark" }),
      ],
    });
    renderPage("/sessions?view=issues");
    expect((await row()).getByRole("button", { name: "Write an issue" })).toBeInTheDocument();
    for (const name of ["Focus ring missing", "Filed", "Kept"]) {
      expect((await row(name)).getByRole("button", { name: "Mark done" })).toBeInTheDocument();
    }
    const filed = await row("Filed");
    expect(filed.queryByRole("button", { name: "Write an issue" })).toBeNull();
    expect(filed.getByRole("link", { name: "View issue #9" })).toHaveAttribute("href", "https://example.com/acme/app/issues/9");
    expect((await row("Kept")).queryByRole("button", { name: "Write an issue" })).toBeNull();
  });

  it("offers no Write an issue step in the dialog of a bookmark", async () => {
    stubApi({ followUps: [followUp({ kind: "bookmark" })] });
    renderPage("/sessions?view=issues");
    fireEvent.click((await row()).getByRole("button", { name: "Copy a prompt for this follow-up" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Act on this follow-up" }));
    expect(dialog.getByRole("radio", { name: /Copy a prompt/ })).toBeInTheDocument();
    expect(dialog.queryByRole("radio", { name: /Write an issue/ })).toBeNull();
  });

  it("Mark done posts to the done route", async () => {
    const calls = stubApi({ followUps: [followUp()] });
    renderPage("/sessions?view=issues");
    fireEvent.click((await row()).getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/follow-ups/1/done" && c.method === "POST")).toBe(true));
  });

  it("offers Reopen and Undo on a follow-up marked done, and Undo sends its action", async () => {
    const done = step({ id: 2, action_id: "a2", kind: "done", session_id: null, undoable: true });
    const calls = stubApi({ followUps: [followUp({ status: "done", steps: [step(), done] })] });
    renderPage("/sessions?view=issues");
    const item = await row();
    expect(item.getByRole("button", { name: "Reopen" })).toBeInTheDocument();
    expect(item.queryByRole("button", { name: "Mark done" })).toBeNull();
    fireEvent.click(item.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/follow-ups/1/undo")?.body).toEqual({ action_id: "a2" }));
  });

  it("offers Undo link on a linked session", async () => {
    const linked = step({ id: 2, action_id: "a2", kind: "linked", how: "hand", session_id: "mock-2", undoable: true });
    const current = { ...ORIGIN, session_id: "mock-2", title: "Fix ring" };
    const calls = stubApi({ followUps: [followUp({ status: "picked-up", current_session: current, steps: [step(), linked] })] });
    renderPage("/sessions?view=issues");
    fireEvent.click((await row()).getByRole("button", { name: "Undo link" }));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/follow-ups/1/undo")?.body).toEqual({ action_id: "a2" }));
  });

  it("shows the steps of a selected follow-up, Reopened among them", async () => {
    stubApi({ followUps: [followUp({ steps: [step(), step({ id: 2, kind: "reopened", session_id: null, at: iso(14, 10) })] })] });
    renderPage("/sessions?view=issues");
    const steps = within((await panel()).getByRole("region", { name: "Steps" }));
    expect(steps.getByText("Flagged")).toBeInTheDocument();
    expect(steps.getByText("Reopened")).toBeInTheDocument();
  });

  it("lists every flag it came from, and Open message opens the card at that message", async () => {
    const message: MessageFollowUpFlag = {
      type: "message", flag_id: 5, session_id: "mock-1", session_title: "Release lib", message_index: 7, role: "assistant",
      kind: "tool_result", message_at: iso(15, 2, 38), excerpt: "Address already in use", note: "The port is taken.",
      flagged_at: iso(15, 2, 39), session_deleted: false,
    };
    const checkpoint = (flag_id: number): CheckpointFollowUpFlag => ({
      type: "checkpoint", flag_id, session_id: "mock-1", session_title: "Release lib", checkpoint_id: flag_id, row_kind: "checkpoint",
      row_at: iso(15, 7, 50), excerpt: `${flag_id} web tests fail`, note: "", flagged_at: iso(15, 8, 12), session_deleted: false,
    });
    stubApi({ followUps: [followUp({ flags: [message, checkpoint(8), checkpoint(9)] })] });
    renderPage("/sessions?view=issues");
    const evidence = within((await panel()).getByRole("region", { name: "Evidence" }));
    expect(evidence.getByRole("heading", { name: "Evidence · 3 items" })).toBeInTheDocument();
    expect(evidence.getByText(/From a message .* tool result · flagged by you 02:39/)).toBeInTheDocument();
    expect(evidence.getByText("The port is taken.")).toBeInTheDocument();
    fireEvent.click(evidence.getByRole("button", { name: "Open message" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toContain("session=mock-1&message=7"));
  });

  it("keeps the text of a flag from a deleted session and disables Open message", async () => {
    const message: MessageFollowUpFlag = {
      type: "message", flag_id: 6, session_id: "mock-gone", session_title: null, message_index: 2, role: "user",
      kind: "text", message_at: iso(15, 2, 38), excerpt: "Why does it fail", note: "Kept note",
      flagged_at: iso(15, 2, 39), session_deleted: true,
    };
    stubApi({ followUps: [followUp({ flags: [message] })] });
    renderPage("/sessions?view=issues");
    const evidence = within((await panel()).getByRole("region", { name: "Evidence" }));
    expect(evidence.getByText("Why does it fail")).toBeInTheDocument();
    expect(evidence.getByRole("button", { name: "Open message" })).toBeDisabled();
    expect(evidence.getByText("Session deleted. The text stays.")).toBeInTheDocument();
  });

  it("Open checkpoint opens the Timeline history at that row and leaves Group by Project", async () => {
    const checkpoint: CheckpointFollowUpFlag = {
      type: "checkpoint", flag_id: 8, session_id: "mock-1", session_title: "Release lib", checkpoint_id: 3, row_kind: "checkpoint",
      row_at: iso(15, 7, 50), excerpt: "2 web tests fail", note: "", flagged_at: iso(15, 8, 12), session_deleted: false,
    };
    stubApi({ followUps: [followUp({ flags: [checkpoint] })] });
    renderPage("/sessions?view=issues&group=project");
    fireEvent.click((await panel()).getByRole("button", { name: "Open checkpoint" }));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toContain("view=timeline"));
    expect(screen.getByTestId("search").textContent).toContain("checkpoint_session=mock-1&checkpoint=3");
    expect(screen.getByTestId("search").textContent).not.toContain("group=");
  });

  it("acts on an existing follow-up: Copy a prompt saves nothing new", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const calls = stubApi({ followUps: [followUp()] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Copy a prompt for this follow-up" }));
    const dialog = await screen.findByRole("dialog", { name: "Act on this follow-up" });
    const prompt = await within(dialog).findByLabelText("Prompt for a new session");
    await waitFor(() => expect(prompt).toHaveValue("Fix it please"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy prompt" }));
    expect(await screen.findByText("Prompt copied")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("Fix it please");
    expect(calls.some((c) => c.url === "/api/follow-ups" && c.method === "POST")).toBe(false);
  });

  it("gives a remote device the list and the trace but no actions", async () => {
    stubApi({ followUps: [followUp()], isLocal: false });
    renderPage("/sessions?view=issues");
    await screen.findByRole("article", { name: "Focus ring missing" });
    for (const name of ["Copy a prompt for this follow-up", "Write an issue", "Mark done"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("joins a note to the steps with its next action, session and reminder", async () => {
    const note = {
      id: 5, kind: "log" as const, text: "Dark ring ships in 2.2", session_id: "mock-1", follow_up_id: 1, next_action: "Put the 2.2 date on the list",
      remind_at: new Date(2026, 11, 16, 8, 0).toISOString(), done_at: null, created_at: new Date(2026, 11, 15, 8, 9).toISOString(), updated_at: "",
    };
    stubApi({ followUps: [followUp({ notes: [note] })] });
    renderPage("/sessions?view=issues&issue=1");
    const card = (await panel()).getByRole("article", { name: "Note by you, Log" });
    expect(card).toHaveTextContent("Next action: Put the 2.2 date on the list");
    expect(card).toHaveTextContent("From: Release lib");
    expect(card).toHaveTextContent("Remind Wed 16 Dec");
    // The note spans the whole row: it is not squeezed into the 1.25rem rail column of the other rows.
    expect(card.closest("li")?.className).toMatch(/noteRow/);
    const css = readFileSync("src/components/sessions/IssuesView.module.css", "utf8");
    expect(css).toMatch(/\.trace li\.noteRow \{ display: block; \}/);
  });
});
