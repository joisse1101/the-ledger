import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FollowUp, FollowUpStep, TimelineCard } from "../../api/types";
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
    expect(screen.getByTestId("search")).toHaveTextContent("view=followups");
  });
});
