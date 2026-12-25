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
    expect(buttons(trail)).toEqual(["Link an issue", "Continue", "I continued this in…", "Mark done", "Read handover"]);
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
    expect(buttons(trail)).toEqual(["Link an issue", "Reopen", "Undo link", "Read handover"]);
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
    const links = within(trail).getAllByRole("link", { name: /^Git(Hub|Lab) · / });
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["GitHub · alice/mock-app#12", "https://example.com/alice/mock-app/issues/12"],
      ["GitLab · alice/mock-app#7", "https://gitlab.example.com/alice/mock-app/-/issues/7"],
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
    expect(buttons(trail)).toEqual(["Link an issue", "Continue", "I continued this in…", "Mark done", "Read handover"]);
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

// ---- the Linked issues section

const APP = issue({ id: 1, number: 12, url: "https://example.com/alice/mock-app/issues/12", label: "alice/mock-app #12" });
const API = issue({
  id: 2, number: 7, provider: "gitlab", host: "gitlab.example.com", repo: "bob/mock-api",
  url: "https://gitlab.example.com/bob/mock-api/-/issues/7", label: "gitlab.example.com/bob/mock-api #7",
});

/** An issue as a check two hours before the test's "now" left it. */
const checked = (of: LinkedIssue, status: LinkedIssue["status"], over: Partial<LinkedIssue> = {}): LinkedIssue => ({
  ...of, status, title: `Title ${of.number}`, checked_at: iso(15, 6, 30), ...over,
});

const fix = (issues: LinkedIssue[], over: Partial<FollowUp> = {}) => followUp({ kind: "fix-later", handover: null, issues, ...over });

type CheckAnswer = { issues?: LinkedIssue[]; reached?: boolean };

interface IssueServer {
  isLocal?: boolean;
  /** What the next check does to the issues; `reached: false` changes nothing. */
  check?: () => CheckAnswer | Promise<CheckAnswer>;
  /** What Add answers. */
  add?: { added?: LinkedIssue[]; left?: string[]; error?: string };
  /** A refusal of one kind of request: its status and reason. */
  refuse?: Partial<Record<"check" | "restore", [number, string]>>;
}

/** A server for one follow-up's issues. `down` makes every write fail as if the Ledger were away. */
function stubIssues(item: FollowUp, { isLocal = true, check, add, refuse = {} }: IssueServer = {}) {
  let current = item;
  let before = item;
  const server = { calls: [] as string[], bodies: [] as unknown[], down: false };
  const removed: { issue: LinkedIssue; at: number }[] = [];
  const respond = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  const set = (issues: LinkedIssue[]) => (current = { ...current, issues });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (input === "/api/meta") return respond({ refreshed_at: null, is_local: isLocal, remote_mode: { enabled: false } });
      if (input.startsWith("/api/issue-repo")) return respond({ repo: { provider: "github", label: "alice/mock-app" } });
      if (method === "GET") return respond({ follow_ups: [current] });
      server.calls.push(`${method} ${input}`);
      server.bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined);
      if (server.down) throw new TypeError("down");
      if (input.endsWith("/check-issues")) {
        if (refuse.check) return respond({ detail: refuse.check[1] }, refuse.check[0]);
        const answer = (await check?.()) ?? {};
        if (answer.reached !== false && answer.issues) set(answer.issues);
        return respond({ follow_up: current, reached: answer.reached !== false });
      }
      if (input.endsWith("/issues")) {
        const added = add?.added ?? [];
        set([...current.issues, ...added]);
        return respond({ follow_up: current, added: added.map((i) => i.id), left: add?.left ?? [], error: add?.error ?? null });
      }
      const issueId = Number(/issues\/(\d+)/.exec(input)?.[1]);
      if (method === "DELETE") {
        const at = current.issues.findIndex((i) => i.id === issueId);
        removed.push({ issue: current.issues[at], at });
        set(current.issues.filter((i) => i.id !== issueId));
        return respond({ follow_up: current });
      }
      if (input.includes("/issues/") && input.endsWith("/restore")) {
        if (refuse.restore) return respond({ detail: refuse.restore[1] }, refuse.restore[0]);
        const back = removed.pop()!;
        set([...current.issues.slice(0, back.at), back.issue, ...current.issues.slice(back.at)]);
        return respond({ follow_up: current });
      }
      if (input.endsWith("/done")) {
        before = current;
        current = { ...current, status: "done" };
        return respond({ follow_up: current, action_id: "a-done" });
      }
      current = { ...before, issues: current.issues };
      return respond({ follow_up: current });
    }),
  );
  return server;
}

const section = async () => within(await card()).findByRole("group", { name: "Linked issues" });
const rows = async () => within(await section()).queryAllByRole("listitem");
const texts = async () => (await rows()).map((row) => row.querySelector("span")?.textContent);
/** Waits for the section of a device that may act. */
const ready = async () => {
  await within(await card()).findByRole("button", { name: "Link an issue" });
  return section();
};
const markDones = () => screen.queryAllByRole("button", { name: "Mark done" });

describe("the linked issues of a trail", () => {
  it.each(["fix-later", "bookmark", "handover"] as const)("%s: each issue with its status in words, its title and a link", async (kind) => {
    stubIssues(
      followUp({
        kind, handover: kind === "handover" ? HANDOVER : null,
        issues: [
          APP,
          checked(API, "open", { id: 2 }),
          checked(APP, "closed", { id: 3 }),
          checked(APP, "not-planned", { id: 4 }),
          checked(API, "open", { id: 5, error: "no-cli" }),
        ],
      }),
    );
    renderTrail();

    const found = await ready();
    const lines = await rows();
    expect(await texts()).toEqual([
      "GitHub · alice/mock-app #12Not checked",
      "GitLab · gitlab.example.com/bob/mock-api #7Title 7Open",
      "GitHub · alice/mock-app #12Title 12Closed",
      "GitHub · alice/mock-app #12Title 12Closed as not planned",
      "GitLab · gitlab.example.com/bob/mock-api #7Title 7Couldn’t checkThe GitLab command-line tool is not installed or not signed in.",
    ]);
    const link = within(lines[0]).getByRole("link", { name: "GitHub · alice/mock-app #12" });
    expect(link).toHaveAttribute("href", APP.url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
    expect(found).toHaveTextContent("Checked 2 h ago");
    expect(within(lines[0]).getByRole("button", { name: "Remove GitHub issue alice/mock-app #12" })).toHaveAccessibleDescription(
      "Takes this issue off the follow-up. Nothing changes on GitHub, and you can undo it.",
    );
  });

  it("says that nothing is linked and offers only Link an issue", async () => {
    stubIssues(followUp());
    renderTrail();

    const found = await ready();
    expect(within(found).getByText("No linked issues.")).toBeInTheDocument();
    expect(buttons(found)).toEqual(["Link an issue"]);
  });

  it("on another device shows the statuses and links without any button", async () => {
    stubIssues(fix([checked(APP, "closed"), checked(API, "closed")]), { isLocal: false });
    renderTrail();

    await screen.findByText(/^Read only on this device/);
    const found = await section();
    expect(await texts()).toEqual([
      "GitHub · alice/mock-app #12Title 12Closed",
      "GitLab · gitlab.example.com/bob/mock-api #7Title 7Closed",
    ]);
    expect(within(found).getAllByRole("link")).toHaveLength(2);
    expect(found).toHaveTextContent("Checked 2 h ago");
    expect(within(found).queryAllByRole("button")).toEqual([]);
    expect(found).not.toHaveTextContent("All 2 issues are closed.");
    expect(markDones()).toEqual([]);
  });

  it("on another device leaves out how many are closed, as drawn", async () => {
    stubIssues(fix([checked(APP, "open"), checked(API, "closed")]), { isLocal: false });
    renderTrail();

    await screen.findByText(/^Read only on this device/);
    expect(await section()).not.toHaveTextContent("1 of 2 closed.");
  });

  it("on another device has no section without issues", async () => {
    stubIssues(followUp(), { isLocal: false });
    renderTrail();

    await screen.findByText(/^Read only on this device/);
    expect(within(await card()).queryByRole("group", { name: "Linked issues" })).toBeNull();
  });
});

describe("linking and removing issues on a trail", () => {
  const type = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Issue link or number" }), { target: { value } });

  it("adds an issue, closes the field, says so and focuses the new issue", async () => {
    const server = stubIssues(fix([APP]), { add: { added: [API] } });
    renderTrail();
    const found = await ready();

    await press("Link an issue");
    const field = screen.getByRole("textbox", { name: "Issue link or number" });
    await waitFor(() => expect(field).toHaveFocus());
    await waitFor(() => expect(field).toHaveAccessibleDescription("A number is read as an issue of alice/mock-app."));
    type(API.url);
    await press("Add");

    await waitFor(async () => expect((await rows())[1]).toHaveFocus());
    expect((await texts())[1]).toBe("GitLab · gitlab.example.com/bob/mock-api #7Not checked");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(found).toHaveTextContent("Added GitLab gitlab.example.com/bob/mock-api #7. 2 linked.");
    expect(server.calls).toEqual(["POST /api/follow-ups/14/issues"]);
    expect(server.bodies).toEqual([{ text: API.url }]);
  });

  it.each([
    ["an issue already linked", "#12", "GitHub alice/mock-app #12 is already added."],
    ["what is not an issue", "soon", "soon is not an issue link or number."],
  ])("keeps %s in the field with the reason", async (_name, text, error) => {
    stubIssues(fix([APP]), { add: { left: [text], error } });
    renderTrail();
    await ready();

    await press("Link an issue");
    type(text);
    await press("Add");

    expect(await screen.findByRole("alert")).toHaveTextContent(error);
    const field = screen.getByRole("textbox", { name: "Issue link or number" });
    expect(field).toHaveValue(text);
    expect(field).toHaveFocus();
    expect(await rows()).toHaveLength(1);
  });

  it("closes the field on Cancel and focuses Link an issue", async () => {
    const server = stubIssues(fix([APP]));
    renderTrail();
    await ready();

    await press("Link an issue");
    type("#31");
    await press("Cancel");

    await waitFor(() => expect(screen.getByRole("button", { name: "Link an issue" })).toHaveFocus());
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(server.calls).toEqual([]);
  });

  it("removes an issue with Undo, which puts it back in its place", async () => {
    const server = stubIssues(fix([checked(APP, "open"), checked(API, "closed")]));
    renderTrail();
    const found = await ready();

    await press("Remove GitHub issue alice/mock-app #12");
    await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toHaveFocus());
    expect(screen.getByText("Removed the link to alice/mock-app #12. Nothing changed on GitHub.")).toBeInTheDocument();
    expect(within(found).getByRole("status")).toHaveTextContent("Removed GitHub alice/mock-app #12.");
    expect(await rows()).toHaveLength(1);

    await press("Undo");
    await waitFor(() => expect(screen.getByRole("button", { name: "Remove GitHub issue alice/mock-app #12" })).toHaveFocus());
    expect((await texts())[0]).toBe("GitHub · alice/mock-app #12Title 12Open");
    expect(found).not.toHaveTextContent("Removed the link");
    expect(server.calls).toEqual(["DELETE /api/follow-ups/14/issues/1", "POST /api/follow-ups/14/issues/1/restore"]);
  });

  it("keeps the Undo and Link an issue when the last one is removed, without Check status", async () => {
    stubIssues(fix([APP]));
    renderTrail();
    const found = await ready();

    await press("Remove GitHub issue alice/mock-app #12");
    await screen.findByRole("button", { name: "Undo" });
    expect(buttons(found)).toEqual(["Undo", "Link an issue"]);
    expect(found).not.toHaveTextContent("No linked issues.");
  });

  it("says why an Undo was refused", async () => {
    stubIssues(fix([APP]), { refuse: { restore: [409, "This issue was linked again, so it cannot be put back."] } });
    renderTrail();
    await ready();

    await press("Remove GitHub issue alice/mock-app #12");
    await press("Undo");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This issue was linked again, so it cannot be put back.");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("checking the issues on a trail", () => {
  it("is busy while it runs, ignores a second press, then shows and announces the result", async () => {
    let answer: (value: CheckAnswer) => void = () => {};
    const server = stubIssues(fix([APP, API]), { check: () => new Promise<CheckAnswer>((resolve) => (answer = resolve)) });
    renderTrail();
    const found = await ready();
    const button = within(found).getByRole("button", { name: "Check status" });
    button.focus();

    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveTextContent("Checking…"));
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toBeEnabled();
    expect(await texts()).toEqual(["GitHub · alice/mock-app #12Not checked", "GitLab · gitlab.example.com/bob/mock-api #7Not checked"]);
    fireEvent.click(button);
    await waitFor(() => expect(server.calls).toHaveLength(1));
    answer({ issues: [checked(APP, "open"), checked(API, "closed")] });

    await waitFor(() => expect(within(found).getByText("Checked. 1 of 2 closed.")).toBeInTheDocument());
    expect(button).toHaveTextContent("Check status");
    expect(button).toHaveFocus();
    expect(found).toHaveTextContent("Checked 2 h ago");
    expect(within(found).getByText("1 of 2 closed.")).toBeInTheDocument();
    expect(server.calls).toEqual(["POST /api/follow-ups/14/check-issues"]);
  });

  it("says why one could not be checked, and shows the other's status", async () => {
    stubIssues(fix([APP, API]), {
      check: () => ({ issues: [checked(APP, "closed"), checked(API, "not-checked", { title: "", error: "not-found" })] }),
    });
    renderTrail();
    const found = await ready();

    await press("Check status");

    await waitFor(() => expect(found).toHaveTextContent("No access, or the issue was not found."));
    expect((await texts())[0]).toBe("GitHub · alice/mock-app #12Title 12Closed");
    expect(found).toHaveTextContent("Checked. 1 issue couldn’t be checked.");
    expect(found).not.toHaveTextContent("1 of 2 closed.");
    expect(within(found).queryByRole("button", { name: "Not now" })).toBeNull();
  });

  it("when no server is reached, keeps the statuses and time and offers Try again", async () => {
    let reached = false;
    const server = stubIssues(fix([checked(APP, "closed")]), { check: () => ({ reached }) });
    renderTrail();
    const found = await ready();

    await press("Check status");

    const alert = await within(found).findByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t reach GitHub or GitLab. The last known statuses are shown.");
    expect((await texts())[0]).toBe("GitHub · alice/mock-app #12Title 12Closed");
    expect(found).toHaveTextContent("Checked 2 h ago");
    expect(within(found).queryByRole("button", { name: "Not now" })).toBeNull();

    reached = true;
    await press("Try again");
    await waitFor(() => expect(within(found).queryByRole("alert")).toBeNull());
    await waitFor(() => expect(within(found).getByRole("button", { name: "Check status" })).toHaveFocus());
    expect(server.calls).toHaveLength(2);
  });

  it("drops the no network message when the last issue is removed", async () => {
    stubIssues(fix([APP]), { check: () => ({ reached: false }) });
    renderTrail();
    const found = await ready();
    await press("Check status");
    await within(found).findByRole("alert");

    await press("Remove GitHub issue alice/mock-app #12");

    await within(found).findByRole("button", { name: "Undo" });
    expect(within(found).queryByRole("alert")).toBeNull();
  });

  it("says when the Ledger does not answer, apart from no server being reached", async () => {
    const server = stubIssues(fix([checked(APP, "open")]));
    renderTrail();
    const found = await ready();
    server.down = true;

    await press("Check status");

    expect(await within(found).findByRole("alert")).toHaveTextContent(
      "The Ledger could not be reached. Check that it is running, then try again.",
    );
    expect((await texts())[0]).toBe("GitHub · alice/mock-app #12Title 12Open");
    expect(found).not.toHaveTextContent("Couldn’t reach GitHub or GitLab.");
    expect(within(found).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows the server's reason when a check runs already", async () => {
    stubIssues(fix([APP]), { refuse: { check: [409, "The issues of this follow-up are being checked already."] } });
    renderTrail();
    const found = await ready();

    await press("Check status");

    expect(await within(found).findByRole("alert")).toHaveTextContent("The issues of this follow-up are being checked already.");
  });

  it("starts no check on opening, loading again, focusing the window or reopening", async () => {
    const server = stubIssues(fix([checked(APP, "closed")]));
    const client = createQueryClient();
    const view = () => (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/sessions?view=followups&followup=14"]}>
          <FollowUpsView />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const first = render(view());
    await ready();
    await client.invalidateQueries();
    fireEvent(window, new Event("focus"));
    first.unmount();
    render(view());
    await ready();

    expect(server.calls).toEqual([]);
  });
});

describe("Mark done offered on a trail", () => {
  it.each(["closed", "not-planned"] as const)("shows when every issue is closed (%s), with the only Mark done", async (status) => {
    stubIssues(fix([checked(APP, "closed"), checked(API, status)]));
    renderTrail();
    const found = await ready();

    expect(within(found).getByText("All 2 issues are closed.")).toBeInTheDocument();
    expect(markDones()).toHaveLength(1);
    expect(found).toContainElement(markDones()[0]);
    expect(buttons(await card())).toEqual(expect.arrayContaining(["Continue", "Mark done", "Not now"]));
  });

  it.each([
    ["an open issue", [checked(APP, "closed"), checked(API, "open")], {}],
    ["an unchecked issue", [checked(APP, "closed"), API], {}],
    ["a failed one", [checked(APP, "closed"), checked(API, "closed", { error: "unreachable" })], {}],
    ["a Done follow-up", [checked(APP, "closed")], { status: "done" as const }],
  ])("does not show with %s", async (_name, issues, over) => {
    stubIssues(fix(issues, over));
    renderTrail();
    const found = await ready();

    expect(within(found).queryByRole("button", { name: "Not now" })).toBeNull();
    expect(within(found).queryByRole("button", { name: "Mark done" })).toBeNull();
  });

  it("is put off by Not now until the next check, also after going to the list and back", async () => {
    stubIssues(fix([checked(APP, "closed")]));
    renderTrail();
    const found = await ready();

    await press("Not now");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Not now" })).toBeNull());
    expect(within(found).getByRole("button", { name: "Check status" })).toHaveFocus();
    expect(markDones()).toHaveLength(1);
    expect(found).not.toContainElement(markDones()[0]);

    fireEvent.click(screen.getByRole("link", { name: "Back to Follow-ups" }));
    fireEvent.click(await screen.findByRole("link", { name: "Backup task retries" }));
    await ready();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();

    await press("Check status");
    expect(await screen.findByRole("button", { name: "Not now" })).toBeInTheDocument();
  });

  it("marks done with the usual message and Undo, and the issues keep their status and time", async () => {
    const server = stubIssues(fix([checked(APP, "closed")]));
    renderTrail();
    const found = await ready();

    fireEvent.click(within(found).getByRole("button", { name: "Mark done" }));

    expect(await screen.findByText("Marked done: Backup task retries. It is under Done now.")).toBeInTheDocument();
    expect(within(await section()).queryByRole("button", { name: "Not now" })).toBeNull();
    expect((await texts())[0]).toBe("GitHub · alice/mock-app #12Title 12Closed");
    expect(await section()).toHaveTextContent("Checked 2 h ago");
    await press("Undo");
    expect(await screen.findByRole("button", { name: "Not now" })).toBeInTheDocument();
    expect(server.calls).toEqual(["POST /api/follow-ups/14/done", "POST /api/follow-ups/14/undo"]);
  });

  it("names the suggested session in the tooltip and links it", async () => {
    const suggestion = { session_id: "mock-s", title: "Fix the retries", started_at: iso(15, 8), shared_file: "a.py", shared_count: 1 };
    const server = stubIssues(followUp({ issues: [checked(APP, "closed")], suggestion }));
    renderTrail();
    const found = await ready();

    const offer = within(found).getByRole("button", { name: "Mark done" });
    expect(offer).toHaveAccessibleDescription("Moves this to Done now. Also links Fix the retries. You can undo it.");
    fireEvent.click(offer);
    await waitFor(() => expect(server.bodies).toEqual([{ link_session_id: "mock-s" }]));
  });
});
