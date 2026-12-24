import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FollowUp, FollowUpStep, LiveStatus } from "../../api/types";
import { SessionsPage } from "../../pages/SessionsPage";

const iso = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();
const OPTIONS = { projects: ["alpha"], versions: [], branches: [], worktrees: [] };
const COUNTS = { working: 0, "working-in-background": 0, "needs-you": 0, "your-turn": 0, "handed-over": 0, ended: 0 };
const PROMPT =
  "Resume the work from the handover in my project memory:\n~/.claude/projects/p/memory/handover-flaky.md\nLedger follow-up FU-153. Read the handover, then continue where it stops.";
const TITLE = "Flaky widget";

function step(over: Partial<FollowUpStep> & Pick<FollowUpStep, "id" | "kind" | "at">): FollowUpStep {
  return {
    action_id: `a${over.id}`, how: "ledger", session_id: "mock-a", session_title: "Flaky widget", session_deleted: false,
    session_status: "handed-over", session_status_label: "Handed over", pointer: "", undoable: false, ...over,
  };
}

const WRITTEN = step({ id: 1, kind: "handover_written", at: iso(15, 3, 12), pointer: "handover-flaky.md" });

function session(over: Partial<NonNullable<FollowUp["current_session"]>> = {}): NonNullable<FollowUp["current_session"]> {
  return {
    session_id: "mock-b", title: "Flaky widget, day two", status: "working" as LiveStatus, status_label: "Working",
    deleted: false, how: "prompt", at: iso(15, 8, 20), folder: "C:\\work\\alpha", folder_exists: true, ...over,
  };
}

function handover(over: Partial<NonNullable<FollowUp["handover"]>> = {}): NonNullable<FollowUp["handover"]> {
  return {
    session_id: "mock-a", session_deleted: false, session_status: "handed-over", session_status_label: "Handed over",
    folder: "C:\\work\\alpha", folder_exists: true, created_at: iso(15, 3, 12), pointer: "handover-flaky.md",
    follow_up: { id: 153, title: TITLE, status: "waiting" }, follow_up_error: "", resume_prompt: PROMPT, resume_prompt_reason: "", ...over,
  };
}

const ORIGIN = session({ session_id: "mock-a", title: "Flaky widget", status: "handed-over", status_label: "Handed over", how: "ledger", at: iso(15, 3, 12) });

function followUp(over: Partial<FollowUp> = {}): FollowUp {
  return {
    id: 153, kind: "handover", title: TITLE, note: "", project: "alpha", status: "waiting", issue_url: "",
    created_at: iso(15, 3, 12), updated_at: iso(15, 3, 12), flagged_in: ORIGIN, current_session: null, steps: [WRITTEN],
    flags: [], notes: [], handover: handover(), ...over,
  };
}

function pickedUp(sessionId: string, title: string, over: Partial<FollowUpStep> = {}) {
  return step({ id: 2, kind: "picked_up", at: iso(15, 8, 20), session_id: sessionId, session_title: title, how: "prompt", session_status: "working", undoable: true, ...over });
}

interface Api {
  followUps: FollowUp[];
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
      if (input === "/api/follow-ups/153/link" && method === "POST") {
        return api.linkStatus ? respond({ detail: "Session not found." }, api.linkStatus) : respond({ follow_up: api.followUps[0], action_id: "a9" });
      }
      if (input.startsWith("/api/follow-ups/153/") && method === "POST") return respond({ follow_up: api.followUps[0], action_id: "a9" });
      if (input.startsWith("/api/sessions/mock-a/handover")) {
        return respond({ id: 1, session_id: "mock-a", created_at: iso(15, 3, 12), pointer: "handover-flaky.md", text: "## Goal\nShip the widget" });
      }
      if (input.startsWith("/api/follow-ups")) return respond({ follow_ups: api.followUps });
      return respond({ sessions: [] });
    }),
  );
  return calls;
}

function renderIssues(followUps: FollowUp[], extra: Partial<Api> = {}) {
  const calls = stubApi({ followUps, ...extra });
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
  return within(await screen.findByRole("complementary", { name: "Trace" }));
}

describe("a handover follow-up", () => {
  it("Waiting offers the resume actions, Mark done and the next step", async () => {
    renderIssues([followUp()]);
    const item = await card();

    expect(await item.findByRole("button", { name: "Copy resume prompt" })).toBeEnabled();
    for (const name of ["Copy resume command", "Open session card", "Link a live session", "Mark done"]) {
      expect(item.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(item.getByText(/Resume from the handover/)).toBeInTheDocument();
    expect((await panel()).getByText("Handover written")).toBeInTheDocument();
    expect((await panel()).getByText("Evidence · 1 item")).toBeInTheDocument();
  });

  it("copies the server's resume prompt with Copied and an inline status, and shows no toast", async () => {
    renderIssues([followUp()]);
    const item = await card();

    await act(async () => {
      fireEvent.click(await item.findByRole("button", { name: "Copy resume prompt" }));
    });

    expect(writeText).toHaveBeenCalledWith(PROMPT);
    expect(item.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(item.getAllByRole("status").some((s) => s.textContent === "Resume prompt copied. Paste it into Claude Code.")).toBe(true);
    expect(screen.queryByText("Prompt copied")).toBeNull();
  });

  it("Done by another session names it, offers Undo link and Reopen, and no resume action", async () => {
    const current = session();
    const calls = renderIssues([followUp({ status: "done", current_session: current, steps: [WRITTEN, pickedUp("mock-b", "Flaky widget, day two")] })]);
    const item = await card();

    expect(await item.findByRole("button", { name: /Flaky widget, day two/ })).toBeInTheDocument();
    expect(item.getByRole("button", { name: "Reopen" })).toBeInTheDocument();
    for (const name of ["Copy resume prompt", "Copy resume command", "Link a live session", "Mark done"]) {
      expect(item.queryByRole("button", { name })).toBeNull();
    }
    expect((await panel()).getByText("Picked up in Flaky widget, day two (live now)")).toBeInTheDocument();
    fireEvent.click(item.getByRole("button", { name: "Undo link" }));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/follow-ups/153/undo")?.body).toEqual({ action_id: "a2" }));
  });

  it("Done in the same session names that session", async () => {
    const current = session({ session_id: "mock-a", title: "Flaky widget", how: "session_id" });
    renderIssues([followUp({ status: "done", current_session: current, steps: [WRITTEN, pickedUp("mock-a", "Flaky widget", { how: "session_id" })] })]);
    const side = await panel();

    expect(side.getByText("Picked up in Flaky widget (live now)")).toBeInTheDocument();
    expect(side.getByText(/found automatically from the session id/)).toBeInTheDocument();
    expect(side.getByLabelText("Trace as text")).toHaveTextContent("current session: mock-a");
  });

  it("Done by the user offers Undo and Reopen", async () => {
    const done = step({ id: 4, kind: "done", at: iso(15, 11, 2), session_id: null, how: "you", undoable: true });
    const calls = renderIssues([followUp({ status: "done", steps: [WRITTEN, done] })]);
    const item = await card();

    fireEvent.click(await item.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/follow-ups/153/undo")?.body).toEqual({ action_id: "a4" }));
    fireEvent.click(item.getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/follow-ups/153/reopen" && c.method === "POST")).toBe(true));
  });

  it("handed over again lists both handovers", async () => {
    const again = step({ id: 3, kind: "handover_written", at: iso(15, 10, 45), pointer: "handover-flaky-2.md" });
    renderIssues([followUp({ steps: [WRITTEN, again] })]);
    const side = await panel();

    expect(side.getByText("Handed over again")).toBeInTheDocument();
    expect(side.getByText("Evidence · 2 items")).toBeInTheDocument();
    expect(side.getAllByRole("button", { name: "Read handover" })).toHaveLength(2);
  });

  it("Link a live session lists live sessions and links the chosen one", async () => {
    const calls = renderIssues([followUp()]);
    fireEvent.click(await (await card()).findByRole("button", { name: "Link a live session" }));
    const dialog = await screen.findByRole("dialog", { name: "Link a live session" });

    fireEvent.click(await within(dialog).findByRole("radio", { name: /Flaky widget, day two/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Link session" }));

    await waitFor(() => expect(calls.find((c) => c.url === "/api/follow-ups/153/link")?.body).toEqual({ session_id: "mock-b" }));
  });

  it("says a session that was deleted meanwhile was not found and offers Try again", async () => {
    renderIssues([followUp()], { linkStatus: 404 });
    fireEvent.click(await (await card()).findByRole("button", { name: "Link a live session" }));
    const dialog = await screen.findByRole("dialog", { name: "Link a live session" });
    fireEvent.click(await within(dialog).findByRole("radio", { name: /Flaky widget, day two/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Link session" }));

    expect(await within(dialog).findByText("Session not found. It may have ended or been deleted. Pick another one.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("a deleted session disables both copy actions with the reason and keeps the text", async () => {
    const gone = step({ id: 1, kind: "handover_written", at: iso(15, 3, 12), pointer: "handover-flaky.md", session_deleted: true });
    renderIssues([followUp({ steps: [gone], flagged_in: { ...ORIGIN, deleted: true, status: null, status_label: null }, handover: null })]);
    const item = await card();

    expect(await item.findByRole("button", { name: "Copy resume prompt" })).toBeDisabled();
    expect(item.getByRole("button", { name: "Copy resume command" })).toBeDisabled();
    expect(item.queryByRole("button", { name: "Open session card" })).toBeNull();
    expect(item.queryByRole("button", { name: "Link a live session" })).toBeNull();
    expect(item.getAllByText("Session deleted. There is nothing to resume.").length).toBeGreaterThan(0);
    const side = await panel();
    expect(side.getByText(/session deleted, the text stays/)).toBeInTheDocument();
    expect(side.getByRole("button", { name: "Read handover" })).toBeDisabled();
  });

  it("a gone folder disables Copy resume command with its reason and keeps Copy resume prompt on", async () => {
    renderIssues([followUp({ handover: handover({ folder_exists: false }) })]);
    const item = await card();

    expect(await item.findByRole("button", { name: "Copy resume command" })).toBeDisabled();
    expect(item.getByText("Folder no longer exists")).toBeInTheDocument();
    expect(item.getByRole("button", { name: "Copy resume prompt" })).toBeEnabled();
  });

  it("disables Copy resume prompt with the reason when no handover file was saved", async () => {
    renderIssues([followUp({ handover: handover({ pointer: "", resume_prompt: null, resume_prompt_reason: "No handover file was saved" }) })]);
    const item = await card();

    expect(await item.findByRole("button", { name: "Copy resume prompt" })).toBeDisabled();
    expect(item.getByText("No handover file was saved")).toBeInTheDocument();
  });

  it("the For tools panel copies the text with Copied and no toast", async () => {
    renderIssues([followUp()]);
    const side = await panel();

    expect(side.getByText("proposed")).toBeInTheDocument();
    expect(side.getByText("get_issue_trace")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(side.getByRole("button", { name: "Copy as text" }));
    });

    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied.split("\n").slice(0, 3)).toEqual([`follow-up: ${TITLE} (FU-153)`, "kind: Handover", "status: Waiting"]);
    expect(side.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("Read handover opens the text of that handover", async () => {
    renderIssues([followUp()]);
    const side = await panel();

    fireEvent.click(side.getByRole("button", { name: "Read handover" }));

    expect(await side.findByLabelText("Handover text")).toHaveTextContent("Ship the widget");
  });
});
