import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FollowUp, FollowUpFlag, FollowUpStep, LinkedIssue, Note } from "../../api/types";
import { FollowUpsView } from "./FollowUpsView";

const iso = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();

const ORIGIN = {
  session_id: "mock-a", title: "Release lib", deleted: false, status: "ended" as const, status_label: "Ended",
  folder: "C:\\work\\alpha", folder_exists: true, how: "you" as const, at: iso(14, 9),
};

const BY_HAND = { ...ORIGIN, session_id: "mock-b", title: "Day two", how: "hand" as const, at: iso(15, 8) };

const HANDOVER = {
  created_at: iso(14, 23, 58), pointer: "h.md", resume_prompt: "Read the handover", session_id: "mock-a",
  session_deleted: false, session_status: null, session_status_label: null, folder: "C:\\work\\alpha", folder_exists: true,
};

function step(over: Partial<FollowUpStep> = {}): FollowUpStep {
  return {
    id: 1, action_id: "a1", kind: "linked", how: "hand", at: iso(15, 8), session_id: "mock-b", session_title: "Day two",
    session_deleted: false, session_status: null, session_status_label: null, pointer: "", undoable: true, ...over,
  };
}

function issue(over: Partial<LinkedIssue> & { id: number; number: number; url: string }): LinkedIssue {
  return {
    provider: "github", host: "github.com", repo: "alice/mock-app", label: `alice/mock-app#${over.number}`,
    status: "not-checked", title: "", error: "", checked_at: null, ...over,
  };
}

function followUp(over: Partial<FollowUp> = {}): FollowUp {
  return {
    id: 14, kind: "handover", title: "Backup task retries", note: "Retries work.", project: "alpha", status: "waiting",
    issues: [], created_at: iso(14, 23, 58), updated_at: iso(14, 23, 58), flagged_in: ORIGIN, current_session: null,
    steps: [], flags: [], notes: [], handover: HANDOVER, ...over,
  };
}

const PICKED = followUp({
  kind: "fix-later", handover: null, status: "picked-up", current_session: { ...BY_HAND, how: "prompt" },
  steps: [step({ kind: "picked_up", how: "prompt" })],
});

/** A small server: an action changes the follow-up, and Undo or Restore puts the earlier one back. */
function stubApi(item: FollowUp, { isLocal = true, noteStatus = 200 } = {}) {
  let current = item;
  let before = item;
  const calls: { url: string; body: unknown }[] = [];
  const change = (over: Partial<FollowUp>) => {
    before = current;
    current = { ...current, ...over };
    return current;
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const respond = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (input === "/api/meta") return respond({ refreshed_at: null, is_local: isLocal, remote_mode: { enabled: false } });
      if (input.includes("/handover")) {
        calls.push({ url: input, body: undefined });
        return noteStatus === 200
          ? respond({ ...HANDOVER, id: 1, text: "Where it stopped: retries work." })
          : respond({ detail: "No handover" }, noteStatus);
      }
      if (init?.method === "POST") {
        calls.push({ url: input, body: init.body ? JSON.parse(String(init.body)) : undefined });
        if (input.endsWith("/done")) return respond({ follow_up: change({ status: "done" }), action_id: "a-done" });
        if (input.endsWith("/dismiss")) return respond({ follow_up: change({ suggestion: null }), action_id: "a-no" });
        if (input.endsWith("/link")) return respond({ follow_up: change({ status: "done", current_session: BY_HAND, suggestion: null }), action_id: "a-link" });
        if (input.endsWith("/reopen")) {
          return respond({ follow_up: change({ status: "waiting", current_session: null }), action_id: "a-re" });
        }
        current = before;
        return respond({ follow_up: current });
      }
      return respond({ follow_ups: [current] });
    }),
  );
  return calls;
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderTrail(url = "/sessions?view=followups&followup=14") {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <FollowUpsView />
        <Search />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const card = () => screen.findByRole("article", { name: "Backup task retries" });
const steps = (within_: HTMLElement) =>
  within(within(within_).getByRole("list", { name: "Trail" })).getAllByRole("listitem").map((li) => li.textContent);
const buttons = (within_: HTMLElement) => within(within_).queryAllByRole("button").map((b) => b.textContent);
const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 8, 30));
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the trail", () => {
  it("Waiting: where it was handed over and the two steps to come", async () => {
    stubApi(followUp());
    renderTrail();

    const trail = await card();
    expect(steps(trail)).toEqual([
      "Handed over in Release libMon 14 Dec 23:58 · by you", "Not continued yet", "Not done yet",
    ]);
    expect(within(trail).getByText("FU-14")).toBeInTheDocument();
    await within(trail).findByRole("button", { name: "Continue" });
    expect(buttons(trail)).toEqual(["Continue", "I continued this in…", "Mark done", "Read handover"]);
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("marks each step with its own icon, happened or not", async () => {
    stubApi(followUp());
    renderTrail();

    const items = within(within(await card()).getByRole("list", { name: "Trail" })).getAllByRole("listitem");
    expect(items.map((li) => li.querySelector("path")?.getAttribute("d"))).toEqual([
      "M5 21V4M5 4h11l-2 4 2 4H5", "M5 12h14M13 6l6 6-6 6", "M5 12.5l4.5 4.5L19 7.5",
    ]);
  });

  it("starts the tooltips at the button", async () => {
    stubApi(followUp());
    renderTrail();

    const trail = await card();
    await within(trail).findByRole("button", { name: "Continue" });
    const tips = within(trail).getAllByRole("tooltip", { hidden: true });
    expect(tips.filter((tip) => /end/i.test(tip.className))).toEqual([]);
  });

  it("a bookmark from a message: quotes it and opens the session there", async () => {
    const flag: FollowUpFlag = {
      type: "message", flag_id: 1, session_id: "mock-a", session_title: "Release lib", session_deleted: false,
      excerpt: "Address already in use", note: "", flagged_at: iso(14, 2), message_index: 7, role: "assistant",
      kind: "text", message_at: null,
    };
    stubApi(followUp({ kind: "bookmark", handover: null, flags: [flag] }));
    renderTrail();

    const trail = await card();
    expect(within(trail).getByText("“Address already in use”").tagName).toBe("BLOCKQUOTE");
    const open = within(trail).getByRole("link", { name: "Open session" });
    expect(open).toHaveAttribute("href", "/sessions?view=followups&followup=14&session=mock-a&message=7");
    expect(open).toHaveAccessibleDescription("Opens Release lib at the bookmarked message. Nothing changes.");
  });

  it("goes back to the list with the chosen status and kind", async () => {
    stubApi(followUp({ status: "done", current_session: BY_HAND }));
    renderTrail("/sessions?view=followups&status=done&kind=handover&followup=14");

    await card();
    expect(screen.getByRole("link", { name: "Back to Follow-ups" })).toHaveAttribute(
      "href", "/sessions?view=followups&status=done&kind=handover",
    );
  });

  it("Picked up: names the session and who linked it", async () => {
    stubApi(PICKED);
    renderTrail();

    const trail = await card();
    expect(steps(trail).slice(1)).toEqual(["Continued in Day twoTue 15 Dec 08:00 · linked by the Ledger", "Not done yet"]);
    await within(trail).findByRole("button", { name: "Undo link" });
  });

  it("Done by a link: linked by you, and done because it was picked up", async () => {
    stubApi(followUp({ status: "done", current_session: BY_HAND, steps: [step()] }));
    renderTrail();

    const trail = await card();
    expect(steps(trail).slice(1)).toEqual([
      "Continued in Day twoTue 15 Dec 08:00 · linked by you", "DoneTue 15 Dec 08:00 · because it was picked up",
    ]);
    await within(trail).findByRole("button", { name: "Undo link" });
    expect(buttons(trail)).toEqual(["Reopen", "Undo link", "Read handover"]);
  });

  it("Done by the user: says so after Mark done and focuses that line", async () => {
    stubApi(followUp({ kind: "fix-later", handover: null, steps: [] }));
    renderTrail();
    await press("Mark done");

    const line = (await screen.findByText("Marked done: Backup task retries. It is under Done now.")).closest<HTMLElement>('[role="status"]');
    await waitFor(() => expect(line).toHaveFocus());
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("Done by the user: a closed handover has no middle step", async () => {
    stubApi(followUp({ status: "done", steps: [step({ kind: "done", how: "you", session_id: null })] }));
    renderTrail();

    expect(steps(await card())).toEqual(["Handed over in Release libMon 14 Dec 23:58 · by you", "DoneTue 15 Dec 08:00 · by you"]);
  });

  it("after Undo: says it is back and focuses that line", async () => {
    const calls = stubApi(followUp());
    renderTrail();
    await press("Mark done");
    await press("Undo");

    const line = (await screen.findByText("Undone. It is Waiting again.")).closest<HTMLElement>('[role="status"]');
    await waitFor(() => expect(line).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(calls.map((c) => c.url)).toEqual(["/api/follow-ups/14/done", "/api/follow-ups/14/undo"]);
  });

  it("reopened: shows the steps to come again, and Undo takes the reopen back", async () => {
    const calls = stubApi(followUp({ status: "done", current_session: BY_HAND, steps: [step()] }));
    renderTrail();
    await press("Reopen");

    expect(await screen.findByText("Reopened: Backup task retries. It is Waiting again.")).toBeInTheDocument();
    expect(steps(await card()).slice(1)).toEqual(["Not continued yet", "Not done yet"]);
    await press("Undo");
    await screen.findByText("Undone. It is Done again.");
    expect(calls.at(-1)).toEqual({ url: "/api/follow-ups/14/undo", body: { action_id: "a-re" } });
  });

  it("the handover note: its time, file name and text, and the way back", async () => {
    const calls = stubApi(followUp());
    renderTrail();
    await press("Read handover");

    expect(await screen.findByLabelText("Handover text")).toHaveTextContent("Where it stopped: retries work.");
    const trail = await card();
    expect(trail).toHaveTextContent("Written Mon 14 Dec 23:58 · h.md in the project memory folder");
    expect(within(trail).queryByRole("list", { name: "Trail" })).toBeNull();
    expect(buttons(trail)).toEqual(["Continue", "Back to the trail"]);
    expect(calls).toEqual([{ url: "/api/sessions/mock-a/handover?file=h.md", body: undefined }]);

    await press("Back to the trail");
    expect(steps(await card())).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Read handover" })).toHaveFocus();
  });

  it("the handover note: says when it is gone", async () => {
    stubApi(followUp(), { noteStatus: 404 });
    renderTrail();
    await press("Read handover");

    expect(await screen.findByText("The handover note is gone. There is nothing to read.")).toBeInTheDocument();
  });

  it("a deleted session: no link and no note", async () => {
    stubApi(followUp({ flagged_in: { ...ORIGIN, deleted: true }, handover: null }));
    renderTrail();

    const trail = await card();
    expect(steps(trail)[0]).toContain("Release lib (session deleted)");
    expect(within(trail).queryByRole("link", { name: "Release lib" })).toBeNull();
    expect(trail).toHaveTextContent("The handover note was deleted with its session.");
    expect(within(trail).queryByRole("button", { name: "Read handover" })).toBeNull();
  });

  it("several flags on an older follow-up: each with its note and link, then its notes and issues", async () => {
    const flag = (id: number, over: object): FollowUpFlag =>
      ({
        type: "message", flag_id: id, session_id: "mock-a", session_title: "Release lib", session_deleted: false,
        excerpt: "", note: `Flag note ${id}`, flagged_at: iso(14, id), message_index: id, role: "user", kind: "text",
        message_at: null, ...over,
      }) as FollowUpFlag;
    const note: Note = {
      id: 5, session_id: "mock-a", follow_up_id: 14, kind: "log", text: "Check the cron line", next_action: "Run it at 02:00",
      remind_at: null, done_at: null, created_at: iso(14, 12), updated_at: iso(14, 12),
    } as Note;
    stubApi(
      followUp({
        kind: "fix-later", handover: null, notes: [note],
        issues: [
          issue({ id: 1, number: 12, url: "https://example.com/alice/mock-app/issues/12" }),
          issue({ id: 2, provider: "gitlab", host: "gitlab.example.com", number: 7, url: "https://gitlab.example.com/alice/mock-app/-/issues/7" }),
        ],
        flags: [flag(1, {}), flag(2, {}), flag(3, { session_id: "mock-c", session_title: null, session_deleted: true })],
      }),
    );
    renderTrail();

    const trail = await card();
    const flagged = steps(trail).slice(0, 3);
    expect(flagged[0]).toContain("Flag note 1");
    expect(flagged[2]).toContain("a session (session deleted)");
    expect(within(trail).getAllByRole("link", { name: "Release lib" })[1]).toHaveAttribute(
      "href", "/sessions?view=followups&followup=14&session=mock-a&message=2",
    );
    expect(within(trail).getByRole("article", { name: /^Note by you/ })).toHaveTextContent("Next action: Run it at 02:00");
    const links = within(trail).getAllByRole("link", { name: / issue #/ });
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["GitHub issue #12", "https://example.com/alice/mock-app/issues/12"],
      ["GitLab issue #7", "https://gitlab.example.com/alice/mock-app/-/issues/7"],
    ]);
  });

  it("on another device shows no action, says why, and still lets it read the note", async () => {
    const calls = stubApi(followUp(), { isLocal: false });
    renderTrail();

    expect(await screen.findByText(/^Read only on this device/)).toBeInTheDocument();
    const trail = await card();
    expect(buttons(trail)).toEqual(["Read handover"]);
    expect(within(trail).getByText("Only on the PC the Ledger runs on can you act on this.")).toBeVisible();
    expect(within(trail).queryByRole("link", { name: "Open session" })).toBeNull();

    await press("Read handover");
    expect(await screen.findByLabelText("Handover text")).toHaveTextContent("Where it stopped: retries work.");
    expect(trail).toHaveTextContent("Written Mon 14 Dec 23:58 · h.md in the project memory folder");
    expect(within(trail).getByRole("heading", { level: 2 })).toHaveTextContent("Backup task retries: handover note");
    expect(buttons(trail)).toEqual(["Back to the trail"]);
    await press("Back to the trail");
    expect(steps(await card())).toHaveLength(3);
    // Only the read route was called: never a prompt, never a change.
    expect(calls).toEqual([{ url: "/api/sessions/mock-a/handover?file=h.md", body: undefined }]);
  });

  it("says an unknown number does not exist and links to the list", async () => {
    stubApi(followUp());
    renderTrail("/sessions?view=followups&followup=99");

    expect(await screen.findByRole("heading", { name: "There is no follow-up FU-99" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Back to Follow-ups" }));
    expect(screen.getByTestId("search").textContent).toBe("?view=followups");
  });
});

describe("a suggestion on the trail", () => {
  const SUGGESTION = { session_id: "mock-b", title: "Day two", started_at: iso(15, 8, 25), shared_file: "backup_history.py", shared_count: 3 };
  const group = () => screen.findByRole("group", { name: "Continued in this session?" });

  it("says why, with the number of shared files, and what Mark done does", async () => {
    stubApi(followUp({ suggestion: SUGGESTION }));
    renderTrail();

    const box = await group();
    expect(box).toHaveTextContent("Tue 15 Dec 08:25. Why: same project, started after the handover, and it edited 3 of the same files, among them backup_history.py.");
    expect(await within(box).findByRole("button", { name: "Yes, link it" })).toHaveAccessibleDescription(
      "Links that session and moves this to Done. You can undo the link.",
    );
    expect(screen.getByRole("button", { name: "Mark done" })).toHaveAccessibleDescription(
      "Moves this to Done now. Also links Day two. You can undo it.",
    );
    expect(box).not.toHaveFocus();
  });

  it("Yes links it and focuses the line that says so", async () => {
    const calls = stubApi(followUp({ suggestion: SUGGESTION }));
    renderTrail();
    await press("Yes, link it");

    const line = (await screen.findByText("Linked to Day two and marked done.")).closest('[role="status"]');
    await waitFor(() => expect(line).toHaveFocus());
    expect(calls.find((c) => c.url === "/api/follow-ups/14/link")?.body).toEqual({ session_id: "mock-b" });
  });

  it("No says so in its place, with Undo among the buttons", async () => {
    stubApi(followUp({ suggestion: SUGGESTION }));
    renderTrail();
    await press("No, keep waiting");

    const line = (await screen.findByText("Suggestion removed. Still Waiting.")).closest('[role="status"]');
    await waitFor(() => expect(line).toHaveFocus());
    expect(screen.queryByRole("group", { name: "Continued in this session?" })).toBeNull();
    await press("Undo");

    expect(await group()).toHaveTextContent("Continued in Day two?");
    const undone = await screen.findByText("Undone. It is Waiting again.");
    await waitFor(() => expect(undone.closest('[role="status"]')).toHaveFocus());
  });

  it("is not shown on another device", async () => {
    stubApi(followUp({ suggestion: SUGGESTION }), { isLocal: false });
    renderTrail();

    await screen.findByText(/^Read only on this device/);
    expect(screen.queryByRole("group", { name: "Continued in this session?" })).toBeNull();
  });
});

describe("a link made by Mark done, and a linked bookmark", () => {
  it("says the session was linked when you marked it done", async () => {
    const steps_ = [step({ action_id: "a-done" }), step({ id: 2, action_id: "a-done", kind: "done", how: "you", session_id: null })];
    stubApi(followUp({ status: "done", current_session: BY_HAND, steps: steps_ }));
    renderTrail();

    expect(steps(await card()).slice(1)).toEqual([
      "Continued in Day twoTue 15 Dec 08:00 · linked when you marked it done", "DoneTue 15 Dec 08:00 · by you",
    ]);
  });

  it("has Undo link among its buttons while the bookmark is Waiting", async () => {
    stubApi(followUp({ kind: "bookmark", handover: null, current_session: BY_HAND, steps: [step()] }));
    renderTrail();

    const trail = await card();
    expect(await within(trail).findByRole("button", { name: "Undo link" })).toHaveAccessibleDescription(
      "Removes this link. The bookmark keeps its place in the list, and both sessions stay.",
    );
    expect(buttons(trail)).toContain("Mark done");
  });
});


describe("the trail on a narrow screen", () => {
  const LINE = "Open this on a wider screen to see the session.";

  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  it("names its sessions as text, says where to open them once, and keeps every action", async () => {
    stubApi(followUp());
    renderTrail();

    const trail = await card();
    await within(trail).findByRole("button", { name: "Continue" });
    expect(steps(trail)[0]).toBe("Handed over in Release libMon 14 Dec 23:58 · by you");
    expect(within(trail).queryByRole("link", { name: "Release lib" })).toBeNull();
    expect(within(trail).getAllByText(LINE)).toHaveLength(1);
    expect(buttons(trail)).toEqual(["Continue", "I continued this in…", "Mark done", "Read handover"]);
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("on another device says both lines and offers only the note", async () => {
    stubApi(followUp(), { isLocal: false });
    renderTrail();

    expect(await screen.findByText(/^Read only on this device/)).toBeInTheDocument();
    const trail = await card();
    expect(within(trail).getByText(LINE)).toBeInTheDocument();
    expect(within(trail).getByText("Only on the PC the Ledger runs on can you act on this.")).toBeInTheDocument();
    expect(buttons(trail)).toEqual(["Read handover"]);
  });
});
