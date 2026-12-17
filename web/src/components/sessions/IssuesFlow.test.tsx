import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FlaggedIssue, TimelineCard } from "../../api/types";
import { SessionsPage } from "../../pages/SessionsPage";

vi.mock("../../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

const iso = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();
const OPTIONS = { projects: ["alpha", "beta"], versions: [], branches: [], worktrees: [] };
const COUNTS = { working: 1, "working-in-background": 0, "needs-you": 0, "your-turn": 0, "handed-over": 0, ended: 0, unknown: 0 };

const CARD: TimelineCard = {
  session_id: "mock-1", title: "Release lib", project: "alpha", git_branch: "main", worktree: null,
  started_at: iso(15, 6, 40), updated_at: iso(15, 7, 40), why: "Ship it", status: "working", status_label: "Working",
  quiet_minutes: null, latest_checkpoint: null, checkpoint_count: 0, flag_count: 0, handover: null, handover_failure: null,
};

function issue(over: Partial<FlaggedIssue> = {}): FlaggedIssue {
  return {
    id: 1, kind: "issue", title: "Focus ring missing", description: "Keyboard focus is invisible.", repo: "alpha",
    status: "open", created_at: iso(14, 9, 0), updated_at: iso(14, 9, 0), issue_url: "",
    sessions: [{ session_id: "mock-1", role: "found", linked_at: iso(14, 9, 0), title: "Release lib", status: "working", status_label: "Working", project: "alpha" }],
    found_in: "mock-1", ...over,
  };
}

const TARGETS = {
  targets: [
    { id: "t-alpha", label: "alpha", kind: "project", path: "C:\\work\\alpha", project_path: "C:\\work\\alpha", has_live_session: false },
    { id: "t-beta", label: "beta", kind: "project", path: "C:\\work\\beta", project_path: "C:\\work\\beta", has_live_session: false },
  ],
};

interface Api {
  issues: FlaggedIssue[];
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
    if (input === "/api/terminals/targets") return respond(TARGETS);
    if (input === "/api/issues/draft") {
      return respond({ title: "Focus ring missing", prompt: "Fix it please", issue_body: "## What happens\nBody" });
    }
    if (input === "/api/issues" && method === "POST") return respond(issue({ id: 7, title: body.title, kind: body.kind }));
    if (input === "/api/issues/7/write" || input === "/api/issues/1/write") {
      if (api.writeStatus) return respond({ detail: "The issue could not be created. Check that the GitHub CLI is installed and signed in." }, api.writeStatus);
      return respond(issue({ id: 7, status: "written", issue_url: "https://example.com/acme/app/issues/12" }));
    }
    if (input.endsWith("/start-session")) return respond({ session: { id: "portal-1", seeded: true }, issue: issue({ status: "started" }) });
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

  it("shows the draft, then starts a session in a new worktree after saving the flag", async () => {
    const calls = stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Start a new session/));
    const prompt = await within(dialog).findByLabelText("Prompt for the new session");
    await waitFor(() => expect(prompt).toHaveValue("Fix it please"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Start session" }));

    expect(await screen.findByText("Session started: Focus ring missing")).toBeInTheDocument();
    const start = calls.find((c) => c.url === "/api/issues/7/start-session");
    expect(start?.body).toMatchObject({ target_id: "t-alpha", prompt: "Fix it please", new_worktree: { name: "focus-ring-missing-7", type: "fix" } });
    expect(calls.findIndex((c) => c.url === "/api/issues" && c.method === "POST")).toBeLessThan(calls.indexOf(start as (typeof calls)[number]));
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

  it("Show in Issues switches the view", async () => {
    stubApi({ issues: [] });
    renderPage("/sessions?view=timeline");
    const dialog = await openDialog();
    typeNote();
    fireEvent.click(within(dialog).getByLabelText(/Just bookmark/));
    const save = await within(dialog).findByRole("button", { name: "Save bookmark" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    fireEvent.click(await screen.findByRole("button", { name: "Show in Issues" }));
    expect(screen.getByTestId("search")).toHaveTextContent("view=issues");
  });
});

describe("the Issues view", () => {
  it("lists an issue with its repo, where it was found and the sessions that carry it", async () => {
    stubApi({
      issues: [issue({ sessions: [issue().sessions[0], { session_id: "mock-2", role: "working", linked_at: iso(14, 11, 0), title: "Fix ring", status: "ended", status_label: "Ended", project: "alpha" }], status: "started" })],
    });
    renderPage("/sessions?view=issues");
    const row = await screen.findByRole("article", { name: "Focus ring missing" });
    expect(within(row).getByText("In a session")).toBeInTheDocument();
    expect(within(row).getByText("alpha")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Release lib" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /Fix ring/ })).toHaveTextContent("Completed");
  });

  it("hides resolved issues under Open and shows them under All", async () => {
    stubApi({ issues: [issue(), issue({ id: 2, title: "Old one", status: "closed" })] });
    renderPage("/sessions?view=issues");
    await screen.findByRole("article", { name: "Focus ring missing" });
    expect(screen.queryByRole("article", { name: "Old one" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(screen.getByRole("article", { name: "Old one" })).toBeInTheDocument();
  });

  it("says there are no open issues when all are resolved", async () => {
    stubApi({ issues: [issue({ status: "closed" })] });
    renderPage("/sessions?view=issues");
    expect(await screen.findByText("No open issues")).toBeInTheDocument();
  });

  it("shows the trace of a selected issue", async () => {
    stubApi({ issues: [issue({ status: "written", issue_url: "https://example.com/acme/app/issues/9", updated_at: iso(14, 12, 0) })] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Focus ring missing" }));
    const panel = screen.getByRole("complementary", { name: "Issue trace" });
    expect(within(panel).getByText("Keyboard focus is invisible.")).toBeInTheDocument();
    expect(within(panel).getByText("Filed as issue #9.")).toBeInTheDocument();
  });

  it("marks an issue resolved", async () => {
    const calls = stubApi({ issues: [issue()] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Mark resolved" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "closed" }));
  });

  it("acts on an existing issue: Start a session sends the draft prompt", async () => {
    const calls = stubApi({ issues: [issue()] });
    renderPage("/sessions?view=issues");
    fireEvent.click(await screen.findByRole("button", { name: "Start a session" }));
    const dialog = await screen.findByRole("dialog", { name: "Act on this issue" });
    const prompt = await within(dialog).findByLabelText("Prompt for the new session");
    await waitFor(() => expect(prompt).toHaveValue("Fix it please"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Start session" }));
    expect(await screen.findByText(/Session started/)).toBeInTheDocument();
    expect(calls.some((c) => c.url === "/api/issues" && c.method === "POST")).toBe(false);
    expect(calls.find((c) => c.url === "/api/issues/1/start-session")?.body).toMatchObject({ target_id: "t-alpha" });
  });

  it("gives a remote device the list and the trace but no actions", async () => {
    stubApi({ issues: [issue()], isLocal: false });
    renderPage("/sessions?view=issues");
    await screen.findByRole("article", { name: "Focus ring missing" });
    expect(screen.queryByRole("button", { name: "Start a session" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Write an issue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark resolved" })).not.toBeInTheDocument();
  });

  it("counts issues that are not resolved in the header", async () => {
    stubApi({ issues: [issue(), issue({ id: 2, status: "started" }), issue({ id: 3, status: "closed" })] });
    renderPage("/sessions?view=issues");
    await waitFor(() => expect(screen.getByRole("radio", { name: /^Issues/ })).toHaveTextContent("2"));
  });
});
