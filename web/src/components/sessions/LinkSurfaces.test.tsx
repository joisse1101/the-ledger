// "I continued this in…" outside the Follow-ups view: the picker says what happened itself, and the focus
// is somewhere after it closes, on the session card, the All sessions menu and the Timeline menu.

import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import { SessionsPage } from "../../pages/SessionsPage";

const iso = (day: number, h: number) => new Date(2026, 11, day, h).toISOString();
const TITLE = "Fix rounding";

/** A server with one handed-over session. Linking closes its follow-up, and `gone` then drops the session
 *  from the lists, as a status filter would. */
function stubApi({ gone = false } = {}) {
  let linked = false;
  const handover = () => ({
    created_at: iso(15, 3), pointer: "h.md", follow_up: { id: 9, title: TITLE, status: linked ? "done" : "waiting" }, follow_up_error: "",
  });
  const followUp = () => ({
    id: 9, kind: "handover", title: TITLE, note: "", project: "alpha", status: linked ? "done" : "waiting", issue_url: "",
    created_at: iso(15, 3), updated_at: iso(15, 3), flagged_in: null, steps: [], flags: [], notes: [], handover: null,
    current_session: linked ? { session_id: "s2", title: "Day two", deleted: false, how: "hand", at: iso(15, 8) } : null,
  });
  const listed = () => (gone && linked ? [] : ["s1"]);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
      if (init?.method === "POST") {
        linked = input.endsWith("/link");
        return respond({ follow_up: followUp(), action_id: "a-link" });
      }
      if (input === "/api/meta") return respond({ refreshed_at: null, is_local: true, remote_mode: { enabled: false } });
      if (input.startsWith("/api/follow-ups")) return respond({ follow_ups: [followUp()] });
      if (input.startsWith("/api/transcripts")) {
        const picker = input.includes("first_project");
        const row = (id: string, title: string) => ({
          session_id: id, title, project: "alpha", updated_at: iso(15, 7), started_at: iso(15, 6), message_count: 1, cost: 0,
          cost_source: "exact", unpriced_models: [], cost_state_flagged: false, context: null, model: "", used_openspec: false,
          version: "", git_branch: "main", worktree: "", folder: "C:\\work\\alpha", folder_exists: true,
          status: "handed-over", status_label: "Handed over", handover: handover(),
        });
        const items = picker ? [row("s2", "Day two")] : listed().map((id) => row(id, TITLE));
        return respond({ items, total: items.length, options: { projects: ["alpha"], versions: [], branches: [], worktrees: [] } });
      }
      if (input.startsWith("/api/timeline")) {
        const cards = listed().map((id) => ({
          session_id: id, title: TITLE, project: "alpha", git_branch: "main", worktree: null, started_at: iso(15, 2),
          updated_at: iso(15, 3), why: "Round prices", status: "handed-over", status_label: "Handed over", quiet_minutes: null,
          latest_checkpoint: null, checkpoint_count: 0, flag_count: 0, handover: handover(), handover_failure: null,
          folder: "C:\\work\\alpha", folder_exists: true,
          claude: { summarise: { enabled: true, reason: "" }, write_handover: { enabled: true, reason: "", again: false }, run: null },
        }));
        return respond({
          cards, counts: { working: 0, "working-in-background": 0, "needs-you": 0, "your-turn": 0, "handed-over": 1, ended: 0 },
          status_counts: { all: 1, ongoing: 0, "handed-over": 1, ended: 0 }, range: "week", months: [],
        });
      }
      if (input === "/api/sessions/s1") {
        return respond({
          session_id: "s1", live: false, readable: true, parent: null, subagents: [], children: [], total_with_children: null,
          status: "handed-over", status_label: "Handed over", handover: handover(), follow_up: null, flag_count: 0, recap: null, detail: null,
        });
      }
      if (input.includes("/messages")) return respond({ messages: [], total: 0, has_more: false, next_offset: 0, flagged_total: 0 });
      if (input.startsWith("/api/notes")) return respond({ notes: [] });
      return respond({ sessions: [], subagents: [], children: [] });
    }),
  );
}

function show(url: string) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <SessionsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const picker = () => screen.getByRole("dialog", { name: /Where did you continue this\?|Linked/, hidden: true });

async function linkThenClose() {
  fireEvent.click(await screen.findByRole("radio", { name: /Day two/, hidden: true }));
  fireEvent.click(within(picker()).getByRole("button", { name: "Link this session", hidden: true }));

  const result = await within(picker()).findByText("Linked to Day two and marked done.");
  expect(result.closest('[role="status"]')).toHaveFocus();
  expect(within(picker()).getByRole("button", { name: "Undo", hidden: true })).toBeEnabled();
  expect(within(picker()).getByRole("button", { name: "View in Follow-ups", hidden: true })).toBeEnabled();
  fireEvent.click(within(picker()).getByRole("button", { name: "Close", hidden: true }));
}

async function fromMenu() {
  await waitFor(async () => {
    fireEvent.click(await screen.findByRole("button", { name: `More actions for ${TITLE}` }));
    expect(screen.getByRole("menuitem", { name: /I continued this in…/ })).toBeInTheDocument();
  });
  fireEvent.click(screen.getByRole("menuitem", { name: /I continued this in…/ }));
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

describe("linking outside the Follow-ups view", () => {
  it("on the session card: says so, and Close leaves the focus on the card's Close button", async () => {
    stubApi();
    show("/sessions?view=timeline&session=s1");
    const card = await screen.findByRole("dialog", { name: "Session detail", hidden: true });
    const opener = await within(card).findByRole("button", { name: "I continued this in…", hidden: true });
    opener.focus();
    fireEvent.click(opener);

    await linkThenClose();

    // The follow-up is done now, so the button that opened the picker is off and cannot take the focus back.
    await waitFor(() => expect(opener).toBeDisabled());
    await waitFor(() => expect(card.querySelector(".session-dialog-close")).toHaveFocus());
  });

  it.each(["all", "timeline"])("from the %s menu: says so, and Close gives the … button the focus", async (view) => {
    stubApi();
    show(`/sessions?view=${view}`);
    await fromMenu();

    await linkThenClose();

    expect(screen.getByRole("button", { name: `More actions for ${TITLE}` })).toHaveFocus();
  });

  it("from the All sessions menu, with the row gone: the list takes the focus", async () => {
    stubApi({ gone: true });
    show("/sessions?view=all");
    await fromMenu();

    await linkThenClose();

    await waitFor(() => expect(screen.getByRole("region", { name: "All sessions" })).toHaveFocus());
  });

  it("from the Timeline menu, with the card gone: the focus does not stay on the page body", async () => {
    stubApi({ gone: true });
    show("/sessions?view=timeline");
    await fromMenu();

    await linkThenClose();

    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });
});
