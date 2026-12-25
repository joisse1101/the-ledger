import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FollowUp, FollowUpKind, FollowUpStep, LinkedIssue } from "../../api/types";
import { FollowUpsView } from "./FollowUpsView";

const iso = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).toISOString();

const ORIGIN = {
  session_id: "mock-a", title: "Release lib", deleted: false, status: "ended" as const, status_label: "Ended",
  folder: "C:\\work\\alpha", folder_exists: true, how: "you" as const, at: iso(14, 9),
};

const CONTINUING = { ...ORIGIN, session_id: "mock-b", title: "Day two", how: "prompt" as const };

function step(over: Partial<FollowUpStep> = {}): FollowUpStep {
  return {
    id: 1, action_id: "a1", kind: "linked", how: "hand", at: iso(15, 7), session_id: "mock-b", session_title: "Day two",
    session_deleted: false, session_status: null, session_status_label: null, pointer: "", undoable: true, ...over,
  };
}

function followUp(over: Partial<FollowUp> = {}): FollowUp {
  return {
    id: 1, kind: "fix-later", title: "Focus ring missing", note: "Keyboard focus is invisible.", project: "alpha",
    status: "waiting", issues: [], created_at: iso(15, 1, 10), updated_at: iso(15, 1, 10), flagged_in: ORIGIN,
    current_session: null, steps: [], flags: [], notes: [], handover: null, ...over,
  };
}

const HANDOVER = {
  created_at: iso(15, 3, 12), pointer: "h.md", resume_prompt: "Read the handover", session_id: "mock-a",
  session_deleted: false, session_status: null, session_status_label: null, folder: "C:\\work\\alpha", folder_exists: true,
};

interface Api {
  followUps: FollowUp[];
  isLocal?: boolean;
  listFails?: boolean;
  saveFails?: boolean;
  /** Every write is refused: the suggestion changed. */
  conflict?: boolean;
  /** What a check does to a follow-up's issues; `reached: false` changes nothing. */
  check?: (id: number) => CheckAnswer | Promise<CheckAnswer>;
  /** Every check is refused with this reason. */
  checkRefused?: string;
  /** Whether this device may act is never answered. */
  metaHangs?: boolean;
}

type CheckAnswer = { issues?: LinkedIssue[]; reached?: boolean };

/** A small server: an action changes the follow-up it names, so the list that is asked again agrees. */
function stubApi(api: Api) {
  let list = api.followUps;
  let before: FollowUp[] = list;
  const calls: { url: string; method: string; body: unknown }[] = [];
  const change = (id: number, over: Partial<FollowUp>) => {
    before = list;
    list = list.map((item) => (item.id === id ? { ...item, ...over } : item));
    return list.find((item) => item.id === id) as FollowUp;
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url: input, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const respond = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (input === "/api/meta" && api.metaHangs) return new Promise<Response>(() => {});
      if (input === "/api/meta") return respond({ refreshed_at: null, is_local: api.isLocal ?? true, remote_mode: { enabled: false } });
      if (input.startsWith("/api/transcripts")) {
        return respond({ items: [{ session_id: "mock-c", title: "Live one", project: "alpha", updated_at: iso(15, 8, 25) }], total: 1 });
      }
      if (input.endsWith("/prompt")) {
        return respond({ prompt: "Continue", reason: "", file: "h.md", folder: "C:\\work\\alpha", folder_exists: true, same_session: null });
      }
      if (method === "POST") {
        if (api.saveFails) throw new TypeError("offline");
        const [, id, action] = /follow-ups\/(\d+)\/(\w+)$/.exec(input) ?? [];
        if (api.conflict) return respond({ detail: "The suggestion is no longer this session." }, 409);
        if (input.endsWith("/check-issues")) {
          if (api.checkRefused) return respond({ detail: api.checkRefused }, 409);
          const checkedId = Number(/follow-ups\/(\d+)/.exec(input)?.[1]);
          const answer = (await api.check?.(checkedId)) ?? {};
          const reached = answer.reached !== false;
          const over = reached && answer.issues ? { issues: answer.issues } : {};
          return respond({ follow_up: change(checkedId, over), reached });
        }
        if (action === "done") {
          const linked = init?.body ? { current_session: { ...CONTINUING, title: "Day two", how: "hand" as const }, steps: [step()], suggestion: null } : {};
          return respond({ follow_up: change(Number(id), { status: "done", ...linked }), action_id: "a-done" });
        }
        if (action === "dismiss") return respond({ follow_up: change(Number(id), { suggestion: null }), action_id: "a-no" });
        if (action === "reopen") {
          return respond({ follow_up: change(Number(id), { status: "waiting", current_session: null }), action_id: "a-re" });
        }
        if (action === "link") {
          const linked = { status: "done" as const, current_session: { ...CONTINUING, title: "Live one" }, steps: [step()] };
          return respond({ follow_up: change(Number(id), linked), action_id: "a-link" });
        }
        const body = JSON.parse(String(init?.body));
        if (action === "restore" || ["a-done", "a-re", "a-link", "a-no"].includes(body.action_id)) {
          list = before;
          return respond({ follow_up: list.find((item) => item.id === Number(id)) });
        }
        return respond({ follow_up: change(Number(id), { status: "waiting", current_session: null, steps: [] }) });
      }
      if (api.listFails) return respond({ detail: "Broken" }, 500);
      return respond({ follow_ups: list });
    }),
  );
  return calls;
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderView(url = "/sessions?view=followups") {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <FollowUpsView />
        <Search />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const search = () => screen.getByTestId("search").textContent;
const row = (title = "Focus ring missing") => screen.findByRole("listitem", { name: title });
const button = (within_: HTMLElement, name: string) => within(within_).getByRole("button", { name });
const chip = (name: RegExp) => screen.getByRole("radio", { name });
const posts = (calls: { url: string; method: string }[]) => calls.filter((c) => c.method === "POST").map((c) => c.url);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 8, 10));
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the banner of old handovers", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const HOUR_MS = 60 * 60 * 1000;
  const waited = (id: number, ms: number) =>
    followUp({ id, title: `Handover ${id}`, kind: "handover", handover: HANDOVER, waiting_since: new Date(Date.now() - ms).toISOString() });
  const banner = () => screen.queryByRole("button", { name: "Review old handovers" });

  it("counts the handovers that have waited more than 7 days, for the kinds All and Handover only", async () => {
    stubApi({ followUps: [waited(1, 12 * DAY_MS), waited(2, 15 * DAY_MS), waited(3, 21 * DAY_MS), waited(4, 27 * DAY_MS), waited(5, DAY_MS)] });
    renderView();

    expect(await screen.findByText("4 handovers have waited more than 7 days.")).toBeInTheDocument();
    expect(banner()).toHaveAccessibleDescription("Opens a checklist. Nothing is marked done until you press the button there.");
    fireEvent.click(chip(/^Handover$/));
    expect(banner()).toBeInTheDocument();
    for (const name of [/^Bookmark$/, /^Fix later$/]) {
      fireEvent.click(chip(name));
      expect(banner()).toBeNull();
    }
    fireEvent.click(chip(/^All$/));
    fireEvent.click(chip(/^Done/));
    expect(banner()).toBeNull();
  });

  it("shows nothing at exactly 7 days", async () => {
    stubApi({ followUps: [waited(1, 7 * DAY_MS)] });
    renderView();

    await row("Handover 1");
    expect(banner()).toBeNull();
    expect(screen.queryByText(/waited more than 7 days/)).toBeNull();
  });

  it("counts one that has waited an hour longer, in the singular", async () => {
    stubApi({ followUps: [waited(1, 7 * DAY_MS + HOUR_MS)] });
    renderView();

    expect(await screen.findByText("1 handover has waited more than 7 days.")).toBeInTheDocument();
  });

  it("is not shown on another device, nor is the checklist", async () => {
    stubApi({ followUps: [waited(1, 9 * DAY_MS)], isLocal: false });
    renderView();

    await screen.findByText(/^Read only on this device/);
    await row("Handover 1");
    expect(screen.queryByText(/waited more than 7 days/)).toBeNull();
    expect(banner()).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the list", () => {
  const list = [
    followUp({ id: 3, title: "Newest", kind: "handover", handover: HANDOVER }),
    followUp({ id: 2, title: "Saved", kind: "bookmark" }),
    followUp(),
    followUp({ id: 4, title: "Old fix", status: "done" }),
  ];

  it("opens on the Waiting follow-ups of every kind, in the server's order, with a count per status", async () => {
    stubApi({ followUps: list });
    renderView();

    await row("Newest");
    expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("aria-label"))).toEqual([
      "Newest", "Saved", "Focus ring missing",
    ]);
    expect(chip(/^Waiting\s*3/)).toHaveAttribute("aria-checked", "true");
    expect(chip(/^Picked up\s*0/)).toBeInTheDocument();
    expect(chip(/^Done\s*1/)).toBeInTheDocument();
    expect(chip(/^All$/)).toHaveAttribute("aria-checked", "true");
  });

  it("lists and counts only the chosen kind, and keeps the choices in the URL", async () => {
    stubApi({ followUps: list });
    renderView();
    await row("Newest");

    fireEvent.click(chip(/^Handover$/));

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(chip(/^Waiting\s*1/)).toBeInTheDocument();
    expect(chip(/^Done\s*0/)).toBeInTheDocument();
    expect(search()).toBe("?view=followups&kind=handover");
    fireEvent.click(chip(/^Done/));
    expect(search()).toBe("?view=followups&status=done&kind=handover");
  });

  it("says nothing matches and what to change for a kind", async () => {
    stubApi({ followUps: list });
    renderView("/sessions?view=followups&status=done&kind=bookmark");

    expect(await screen.findByRole("heading", { name: "Nothing matches" })).toBeInTheDocument();
    expect(screen.getByText("Choose All under Kind, or another status.")).toBeInTheDocument();
  });

  it("says nothing is under a status when All kinds are chosen", async () => {
    stubApi({ followUps: list });
    renderView("/sessions?view=followups&status=picked-up");

    expect(await screen.findByText("Nothing under this status.")).toBeInTheDocument();
  });

  it("explains how to make a follow-up when nothing is Waiting", async () => {
    stubApi({ followUps: [followUp({ status: "done" })] });
    renderView();

    expect(await screen.findByRole("heading", { name: "No follow-ups waiting" })).toBeInTheDocument();
    expect(screen.getByText(/Press Flag on a session, message or checkpoint/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Timeline" })).toHaveAttribute("href", "/sessions?view=timeline");
    expect(screen.queryByText("Nothing matches")).toBeNull();
  });

  it("says the list could not be loaded and what to check", async () => {
    stubApi({ followUps: [], listFails: true });
    renderView();

    expect(await screen.findByRole("alert", undefined, { timeout: 5000 })).toHaveTextContent(
      "Couldn't load your follow-ups. Check that the Ledger is running, then refresh the page.",
    );
  });
});

describe("a row", () => {
  it("says its kind, status, number, age, title, project, note and where it was flagged", async () => {
    stubApi({ followUps: [followUp({ id: 12 })] });
    renderView();

    const item = await row();
    for (const text of ["Fix later", "Waiting", "FU-12", "7 h old", "Keyboard focus is invisible."]) {
      expect(within(item).getByText(text)).toBeInTheDocument();
    }
    expect(item).toHaveTextContent("alpha · flagged in Release lib, Tue 15 Dec 01:10");
    expect(within(item).getByRole("link", { name: "Release lib" })).toHaveAttribute("href", "/sessions?view=followups&session=mock-a");
    expect(within(item).getByRole("link", { name: "Focus ring missing" })).toHaveAttribute(
      "href", "/sessions?view=followups&followup=12",
    );
  });

  it("links a flagged message to that message", async () => {
    const flag = {
      type: "message" as const, flag_id: 1, session_id: "mock-a", session_title: "Release lib", session_deleted: false,
      excerpt: "", note: "", flagged_at: iso(15, 1), message_index: 2, role: "user" as const, kind: "text" as const,
      message_at: null,
    };
    stubApi({ followUps: [followUp({ flags: [flag] })] });
    renderView();

    const item = await row();
    expect(item).toHaveTextContent("flagged in a message in Release lib");
    expect(within(item).getByRole("link", { name: "a message in Release lib" })).toHaveAttribute(
      "href", "/sessions?view=followups&session=mock-a&message=2",
    );
  });

  it("names the checkpoint in the link to a flagged checkpoint", async () => {
    const flag = {
      type: "checkpoint" as const, flag_id: 1, session_id: "mock-a", session_title: "Release lib", session_deleted: false,
      excerpt: "", note: "", flagged_at: iso(15, 1), checkpoint_id: 3, row_kind: "checkpoint" as const, row_at: null,
    };
    stubApi({ followUps: [followUp({ flags: [flag] })] });
    renderView();

    const item = await row();
    expect(item).toHaveTextContent("flagged in a checkpoint in Release lib, Tue 15 Dec 01:10");
    expect(within(item).getByRole("link", { name: "a checkpoint in Release lib" })).toBeInTheDocument();
  });

  it("gives the focus back to the button when the link dialog is cancelled", async () => {
    stubApi({ followUps: [followUp()] });
    renderView();
    const opener = await within(await row()).findByRole("button", { name: "I continued this in…" });
    opener.focus();
    fireEvent.click(opener);

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("says when a handover was handed over", async () => {
    stubApi({ followUps: [followUp({ kind: "handover", handover: HANDOVER })] });
    renderView();

    expect(await row()).toHaveTextContent("alpha · handed over Tue 15 Dec 03:12 in Release lib");
  });

  it("names a session the Ledger found and says who linked it", async () => {
    stubApi({ followUps: [followUp({ status: "picked-up", current_session: CONTINUING, steps: [step()] })] });
    renderView("/sessions?view=followups&status=picked-up");

    const item = await row();
    expect(item).toHaveTextContent("Continued in Day two. Linked by the Ledger.");
    expect(item).toHaveTextContent("Press Mark done once the fix is finished.");
    expect(button(item, "Undo link")).toBeInTheDocument();
  });

  it("keeps a deleted session's title without a link and says it is deleted", async () => {
    stubApi({ followUps: [followUp({ flagged_in: { ...ORIGIN, deleted: true } })] });
    renderView();

    const item = await row();
    expect(item).toHaveTextContent("flagged in Release lib (session deleted)");
    expect(within(item).queryByRole("link", { name: "Release lib" })).toBeNull();
  });

  it.each(["fix-later", "bookmark", "handover"] as FollowUpKind[])("offers the actions of a waiting %s", async (kind) => {
    stubApi({ followUps: [followUp({ kind, handover: kind === "handover" ? HANDOVER : null })] });
    renderView();

    const item = await row();
    await within(item).findByRole("button", { name: "Continue" });
    expect(within(item).getAllByRole("button").map((b) => b.textContent)).toEqual(["Continue", "I continued this in…", "Mark done"]);
  });

  it("offers Reopen only on a Done follow-up the user marked done", async () => {
    stubApi({ followUps: [followUp({ status: "done" })] });
    renderView("/sessions?view=followups&status=done");

    const item = await row();
    await within(item).findByRole("button", { name: "Reopen" });
    expect(within(item).getAllByRole("button")).toHaveLength(1);
    expect(item).toHaveTextContent("Marked done by you.");
  });

  it("describes every action with its tooltip", async () => {
    stubApi({ followUps: [followUp()] });
    renderView();

    const item = await row();
    const done = await within(item).findByRole("button", { name: "Mark done" });
    expect(done).toHaveAccessibleDescription("Moves this to Done now. You can undo it.");
    expect(button(item, "Continue")).toHaveAccessibleDescription(/Opens the continue dialog for this follow-up/);
    expect(button(item, "I continued this in…")).toHaveAccessibleDescription(/Opens the session list/);
  });

  it("opens the continue dialog on Continue, asking for the prompt once", async () => {
    const calls = stubApi({ followUps: [followUp({ kind: "handover", handover: HANDOVER })] });
    renderView();

    const item = await row();
    fireEvent.click(await within(item).findByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("dialog", { name: "Continue: Focus ring missing" })).toBeInTheDocument();
    await waitFor(() => expect(posts(calls)).toEqual(["/api/follow-ups/1/prompt"]));
  });

});

describe("on another device", () => {
  const TOP = "Read only on this device. You can look here. To act, open the Ledger on the PC it runs on.";
  const REASON = "Only on the PC the Ledger runs on.";
  const names = (item: HTMLElement) => within(item).queryAllByRole("button").map((b) => b.textContent);

  it("says at the top that it is read only, and turns each action off with the reason", async () => {
    const calls = stubApi({ followUps: [followUp()], isLocal: false });
    renderView();

    expect(await screen.findByText(TOP)).toBeInTheDocument();
    const item = await row();
    expect(names(item)).toEqual(["Continue", "I continued this in…", "Mark done"]);
    for (const off of within(item).getAllByRole("button")) {
      expect(off).toBeDisabled();
      expect(off).toHaveAccessibleDescription(expect.stringContaining(REASON));
      fireEvent.click(off);
    }
    expect(within(item).getByText(REASON)).toBeVisible();
    expect(within(item).getByRole("button", { name: "Mark done" })).toHaveAccessibleDescription(`${REASON} Moves this to Done now. You can undo it.`);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts(calls)).toEqual([]);
  });

  it("turns Reopen off on a Done one, and can still be filtered", async () => {
    stubApi({ followUps: [followUp({ status: "done" })], isLocal: false });
    renderView();

    await screen.findByText(TOP);
    fireEvent.click(chip(/^Done/));
    const item = await row();
    expect(names(item)).toEqual(["Reopen"]);
    expect(button(item, "Reopen")).toBeDisabled();
  });

  it("leaves out Undo link and the hint of what to do next", async () => {
    stubApi({ followUps: [followUp({ status: "picked-up", current_session: { ...CONTINUING }, steps: [step()] })], isLocal: false });
    renderView("/sessions?view=followups&status=picked-up");

    await screen.findByText(TOP);
    const item = await row();
    expect(within(item).queryByRole("button", { name: "Undo link" })).toBeNull();
    for (const off of within(item).queryAllByRole("button")) expect(off).toBeDisabled();
    expect(item).not.toHaveTextContent("once the fix is finished");
  });

  it("keeps every action on in a narrow window on the PC", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    stubApi({ followUps: [followUp()] });
    renderView();

    const item = await row();
    await waitFor(() => expect(names(item)).toEqual(["Continue", "I continued this in…", "Mark done"]));
    for (const on of within(item).getAllByRole("button")) expect(on).toBeEnabled();
    expect(screen.queryByText(TOP)).toBeNull();
    expect(item).not.toHaveTextContent(REASON);
  });

  it("shows no action and no read-only line until it is known which device this is", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string) =>
        input === "/api/meta"
          ? new Promise<Response>(() => {})
          : Promise.resolve(new Response(JSON.stringify({ follow_ups: [followUp()] }), { status: 200 })),
      ),
    );
    renderView();

    const item = await row();
    expect(names(item)).toEqual([]);
    expect(item).not.toHaveTextContent(REASON);
    expect(screen.queryByText(TOP)).toBeNull();
  });
});

describe("an action", () => {
  async function markDone() {
    fireEvent.click(await within(await row()).findByRole("button", { name: "Mark done" }));
    return screen.findByText("Marked done: Focus ring missing. It is under Done now.");
  }

  it("Mark done takes the row out of Waiting and focuses the line that says so", async () => {
    const calls = stubApi({ followUps: [followUp(), followUp({ id: 2, title: "Other" })] });
    renderView();

    const line = (await markDone()).closest<HTMLElement>('[role="status"]');

    expect(screen.queryByRole("listitem", { name: "Focus ring missing" })).toBeNull();
    expect(chip(/^Done\s*1/)).toBeInTheDocument();
    await waitFor(() => expect(line).toHaveFocus());
    expect(posts(calls)).toEqual(["/api/follow-ups/1/done"]);
  });

  it("Undo sends the action id, puts the row back and focuses it", async () => {
    const calls = stubApi({ followUps: [followUp(), followUp({ id: 2, title: "Other" })] });
    renderView();
    await markDone();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    const back = await row();
    await waitFor(() => expect(back).toHaveFocus());
    expect(screen.queryByText(/^Marked done:/)).toBeNull();
    expect(calls.find((c) => c.url === "/api/follow-ups/1/undo")?.body).toEqual({ action_id: "a-done" });
  });

  it("drops the line when a filter changes", async () => {
    stubApi({ followUps: [followUp()] });
    renderView();
    await markDone();

    fireEvent.click(chip(/^Done/));

    expect(screen.queryByText(/^Marked done:/)).toBeNull();
  });

  it("Undo link on a Done handover makes it Waiting with no session, and Undo puts the link back", async () => {
    const calls = stubApi({
      followUps: [followUp({ kind: "handover", status: "done", handover: HANDOVER, current_session: CONTINUING, steps: [step()] })],
    });
    renderView("/sessions?view=followups&status=done");

    fireEvent.click(await within(await row()).findByRole("button", { name: "Undo link" }));

    expect(await screen.findByText("Link removed: Focus ring missing is Waiting again.")).toBeInTheDocument();
    expect(calls.find((c) => c.url === "/api/follow-ups/1/undo")?.body).toEqual({ action_id: "a1" });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    const back = await row();
    await waitFor(() => expect(back).toHaveFocus());
    expect(back).toHaveTextContent("Day two");
    expect(calls.find((c) => c.url === "/api/follow-ups/1/restore")?.body).toEqual({ action_id: "a1" });
  });

  it("Reopen moves a Done follow-up back to Waiting, and Undo takes it back", async () => {
    const calls = stubApi({ followUps: [followUp({ status: "done" })] });
    renderView("/sessions?view=followups&status=done");

    fireEvent.click(await within(await row()).findByRole("button", { name: "Reopen" }));

    expect(await screen.findByText("Reopened: Focus ring missing. It is Waiting again.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    const back = await row();
    await waitFor(() => expect(back).toHaveFocus());
    expect(posts(calls)).toEqual(["/api/follow-ups/1/reopen", "/api/follow-ups/1/undo"]);
    expect(calls.find((c) => c.url === "/api/follow-ups/1/undo")?.body).toEqual({ action_id: "a-re" });
  });

  it("links a session picked in the dialog, says so and offers Undo", async () => {
    const calls = stubApi({ followUps: [followUp()] });
    renderView();
    fireEvent.click(await within(await row()).findByRole("button", { name: "I continued this in…" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Live one/ }));
    fireEvent.click(screen.getByRole("button", { name: "Link this session" }));

    expect(await screen.findByText("Linked to Live one and marked done.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(await row()).toBeInTheDocument();
    expect(calls.find((c) => c.url === "/api/follow-ups/1/undo")?.body).toEqual({ action_id: "a-link" });
  });

  it("says a change could not be saved, why, and leaves the follow-up as it was", async () => {
    stubApi({ followUps: [followUp()], saveFails: true });
    renderView();

    fireEvent.click(await within(await row()).findByRole("button", { name: "Mark done" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't save the change: the Ledger did not answer. It is unchanged. Try again.",
    );
    expect(within(await row()).getByText("Waiting")).toBeInTheDocument();
  });
});

describe("a note that is the title", () => {
  it("is shown once in the list", async () => {
    stubApi({ followUps: [followUp({ title: "Focus ring missing", note: "Focus ring missing" })] });
    renderView();
    const row = await screen.findByRole("listitem", { name: "Focus ring missing" });
    expect(within(row).getAllByText("Focus ring missing")).toHaveLength(1);
  });

  it("is shown once on the trail", async () => {
    stubApi({ followUps: [followUp({ title: "Focus ring missing", note: "Focus ring missing" })] });
    renderView("/sessions?view=followups&followup=1");
    const card = await screen.findByRole("article", { name: "Focus ring missing" });
    expect(within(card).getAllByText("Focus ring missing")).toHaveLength(1);
  });
});

describe("arriving from the flag dialog", () => {
  it("gives the new follow-up's row the focus once it has loaded", async () => {
    stubApi({ followUps: [followUp()] });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={[{ pathname: "/sessions", search: "?view=followups", state: { focusFollowUp: 1 } }]}>
          <FollowUpsView />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByRole("listitem", { name: "Focus ring missing" })).toHaveFocus());
  });
});

const SUGGESTION = { session_id: "mock-b", title: "Day two", started_at: iso(15, 8, 25), shared_file: "backup_history.py", shared_count: 1 };
const suggested = () => followUp({ kind: "handover", handover: HANDOVER, suggestion: SUGGESTION });
const writes = (calls: { url: string; method: string; body: unknown }[]) => calls.filter((c) => c.method === "POST").map((c) => [c.url, c.body]);

describe("a suggestion on a row", () => {
  it("asks, links the session, and says what each button does", async () => {
    stubApi({ followUps: [suggested()] });
    renderView();

    const item = await row();
    const yes = await within(item).findByRole("button", { name: "Yes, link it" });
    expect(within(item).getByRole("link", { name: "Day two" })).toHaveAttribute("href", "/sessions?view=followups&session=mock-b");
    expect(within(item).getByRole("group", { name: "Continued in this session?" })).toHaveTextContent("Continued in Day two?");
    expect(yes).toHaveAccessibleDescription("Links Day two and moves this to Done. Undo link is then on the row under Done.");
    expect(button(item, "No, keep waiting")).toHaveAccessibleDescription("Hides this question. The follow-up stays Waiting.");
    expect(button(item, "Mark done")).toHaveAccessibleDescription("Moves this to Done now. Also links Day two. You can undo it.");
  });

  it("Yes links it, and focus goes to the line that says so", async () => {
    const calls = stubApi({ followUps: [suggested()] });
    renderView();
    fireEvent.click(await within(await row()).findByRole("button", { name: "Yes, link it" }));

    const line = (await screen.findByText("Linked to Live one and marked done.")).closest('[role="status"]');
    await waitFor(() => expect(line).toHaveFocus());
    expect(writes(calls)).toEqual([["/api/follow-ups/1/link", { session_id: "mock-b" }]]);
  });

  it("No says the suggestion was removed on the row, and Undo brings it back", async () => {
    const calls = stubApi({ followUps: [suggested()] });
    renderView();
    fireEvent.click(await within(await row()).findByRole("button", { name: "No, keep waiting" }));

    const item = await row();
    const line = (await within(item).findByText("Suggestion removed. Still Waiting.")).closest('[role="status"]');
    await waitFor(() => expect(line).toHaveFocus());
    expect(within(item).queryByRole("button", { name: "Yes, link it" })).toBeNull();
    fireEvent.click(within(item).getByRole("button", { name: "Undo" }));

    expect(await within(await row()).findByRole("button", { name: "Yes, link it" })).toBeInTheDocument();
    await waitFor(async () => expect(await row()).toHaveFocus());
    expect(writes(calls)).toEqual([
      ["/api/follow-ups/1/dismiss", { session_id: "mock-b" }],
      ["/api/follow-ups/1/undo", { action_id: "a-no" }],
    ]);
  });

  it("Mark done sends the suggested session, and one Undo takes both back", async () => {
    const calls = stubApi({ followUps: [suggested()] });
    renderView();
    fireEvent.click(await within(await row()).findByRole("button", { name: "Mark done" }));

    expect(
      await screen.findByText("Marked done. Focus ring missing is under Done, and no session or note was deleted. Linked to Day two."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(await within(await row()).findByRole("button", { name: "Yes, link it" })).toBeInTheDocument();
    expect(writes(calls)).toEqual([
      ["/api/follow-ups/1/done", { link_session_id: "mock-b" }],
      ["/api/follow-ups/1/undo", { action_id: "a-done" }],
    ]);
  });

  it("says that the suggestion changed on a conflict, focuses that line and loads the list again", async () => {
    const calls = stubApi({ followUps: [suggested()], conflict: true });
    renderView();
    fireEvent.click(await within(await row()).findByRole("button", { name: "Mark done" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The suggestion changed. Nothing was changed, and the follow-ups were loaded again.");
    await waitFor(() => expect(alert).toHaveFocus());
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/follow-ups").length).toBeGreaterThan(1));
  });

  it("Why this match opens the trail with the reason, and focuses it", async () => {
    stubApi({ followUps: [suggested()] });
    renderView();
    fireEvent.click(await within(await row()).findByRole("link", { name: "Why this match" }));

    const reason = await screen.findByRole("group", { name: "Continued in this session?" });
    expect(search()).toContain("followup=1");
    expect(reason).toHaveTextContent("Tue 15 Dec 08:25. Why: same project, started after the handover, and it edited the same file, backup_history.py.");
    expect(reason).toHaveFocus();
  });

  it("is not shown on another device", async () => {
    stubApi({ followUps: [suggested()], isLocal: false });
    renderView();

    await screen.findByText(/^Read only on this device/);
    expect(screen.queryByRole("group", { name: "Continued in this session?" })).toBeNull();
  });
});

describe("on a narrow screen", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  it("shows the list with every action and names its sessions as text", async () => {
    stubApi({ followUps: [followUp()] });
    renderView();

    const item = await row();
    await waitFor(() => expect(within(item).getAllByRole("button").map((b) => b.textContent)).toEqual(["Continue", "I continued this in…", "Mark done"]));
    expect(within(item).getAllByRole("link").map((link) => link.textContent)).toEqual(["Focus ring missing"]);
  });

  it("tells the PC to widen the window when nothing is waiting, with no Timeline link", async () => {
    stubApi({ followUps: [] });
    renderView();

    expect(await screen.findByText("To flag something, widen this window and open Timeline.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open Timeline" })).toBeNull();
  });
});

describe("the empty list on another device", () => {
  it("says flagging happens on the PC and offers no button, on a wide and a narrow screen", async () => {
    for (const narrow of [false, true]) {
      if (narrow) vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
      stubApi({ followUps: [], isLocal: false });
      renderView();

      expect(await screen.findByText("Flagging happens on the PC the Ledger runs on.")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Open Timeline" })).toBeNull();
      expect(screen.queryByText(/widen this window/)).toBeNull();
      cleanup();
    }
  });
});

describe("the focus between the list and a trail", () => {
  const title = () => screen.getByRole("link", { name: "Focus ring missing" });

  it("goes to the trail's heading, and back to the row's title", async () => {
    stubApi({ followUps: [followUp()] });
    renderView();
    await row();

    fireEvent.click(title());
    await waitFor(() => expect(screen.getByRole("heading", { name: "Focus ring missing" })).toHaveFocus());
    fireEvent.click(screen.getByRole("link", { name: "Back to Follow-ups" }));
    await waitFor(() => expect(title()).toHaveFocus());
  });

  it("is left alone when the page loads on a trail, and goes to the list when the row is not in it", async () => {
    stubApi({ followUps: [followUp()] });
    renderView("/sessions?view=followups&followup=1&status=done");

    await screen.findByRole("heading", { name: "Focus ring missing" });
    expect(document.body).toHaveFocus();
    fireEvent.click(screen.getByRole("link", { name: "Back to Follow-ups" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Follow-ups" })).toHaveFocus());
  });

  it("turns off every action on another device with the off look, and on the PC none", async () => {
    for (const isLocal of [false, true]) {
      stubApi({ followUps: [followUp()], isLocal });
      renderView();
      const item = await row();
      const main = await within(item).findByRole("button", { name: "Continue" });
      const bar = main.closest("div") as HTMLElement;
      expect(/\boff\b|_off_/.test(bar.className)).toBe(!isLocal);
      cleanup();
    }
  });
});

// ---- the linked issues of a row

function issue(id: number, over: Partial<LinkedIssue> = {}): LinkedIssue {
  return {
    id, provider: "github", host: "github.com", repo: "alice/mock-app", number: id,
    url: `https://example.com/alice/mock-app/issues/${id}`, label: `alice/mock-app #${id}`, title: "",
    status: "not-checked", error: "", checked_at: null, ...over,
  };
}

/** An issue as a check two hours before the test's "now" left it. */
const checked = (id: number, status: LinkedIssue["status"], over: Partial<LinkedIssue> = {}) =>
  issue(id, { status, checked_at: iso(15, 6, 10), ...over });

const TITLE = "Focus ring missing";
const UNREACHED = "Couldn’t reach GitHub or GitLab. The last known statuses are shown.";
const names = (item: HTMLElement) => within(item).queryAllByRole("button").map((b) => b.textContent);
const checkButton = (item: HTMLElement, title = TITLE) => within(item).findByRole("button", { name: `Check status of ${title}` });
const checks = (calls: { url: string }[]) => calls.filter((c) => c.url.endsWith("/check-issues")).map((c) => c.url);
const markDone = (item: HTMLElement) => within(item).queryAllByRole("button", { name: /^Mark done/ });

/** A check that answers only when the test says so, one per follow-up. */
function heldCheck() {
  const answers = new Map<number, (answer: CheckAnswer) => void>();
  return {
    check: (id: number) => new Promise<CheckAnswer>((resolve) => answers.set(id, resolve)),
    answer: (id: number, answer: CheckAnswer) => answers.get(id)?.(answer),
  };
}

describe("a row's line about linked issues", () => {
  it.each([
    ["mixed", [checked(1, "open"), checked(2, "closed")], "2 issues: 1 open, 1 closed · checked 2 h ago"],
    ["never checked", [issue(1)], "1 issue · not checked yet"],
    ["one added since", [checked(1, "closed"), issue(2)], "2 issues: 1 closed, 1 not checked · checked 2 h ago"],
    ["all closed", [checked(1, "closed"), checked(2, "not-planned")], "2 issues: 2 closed · checked 2 h ago"],
    ["one failed", [checked(1, "closed"), checked(2, "open", { error: "not-found" })], "2 issues: 1 closed, 1 couldn’t check · checked 2 h ago"],
  ])("counts the issues: %s", async (_name, issues, line) => {
    stubApi({ followUps: [followUp({ issues })] });
    renderView();

    const item = await row();

    expect(within(item).getByText(line)).toBeInTheDocument();
  });

  it("is not there without linked issues, nor is Check status", async () => {
    stubApi({ followUps: [followUp()] });
    renderView();

    const item = await row();
    await within(item).findByRole("button", { name: "Mark done" });

    expect(item).not.toHaveTextContent(/issue|checked/);
    expect(names(item)).toEqual(["Continue", "I continued this in…", "Mark done"]);
  });

  it("links to the trail only after a failure", async () => {
    stubApi({ followUps: [followUp({ issues: [checked(1, "open", { error: "no-cli" })] }), followUp({ id: 2, title: "Fine", issues: [checked(2, "open")] })] });
    renderView();
    const item = await row();
    expect(within(await row("Fine")).queryByRole("link", { name: "See why on the trail" })).toBeNull();

    fireEvent.click(within(item).getByRole("link", { name: "See why on the trail" }));

    expect(search()).toBe("?view=followups&followup=1");
    expect(await screen.findByRole("article", { name: TITLE })).toBeInTheDocument();
  });

  it("on another device shows the counts, the time and the link, and no button about issues", async () => {
    const issues = [checked(1, "closed"), checked(2, "closed")];
    const failed = [checked(3, "open", { error: "unreachable" })];
    stubApi({ followUps: [followUp({ issues }), followUp({ id: 2, title: "Failed", issues: failed })], isLocal: false });
    renderView();

    await screen.findByText(/^Read only on this device/);
    const item = await row();

    expect(item).toHaveTextContent("2 issues: 2 closed · checked 2 h ago");
    expect(item).not.toHaveTextContent("All 2 issues are closed.");
    expect(names(item)).toEqual(["Continue", "I continued this in…", "Mark done"]);
    expect(within(await row("Failed")).getByRole("link", { name: "See why on the trail" })).toBeInTheDocument();
  });

  it("shows no button while it is not known whether the device may act", async () => {
    stubApi({ followUps: [followUp({ issues: [checked(1, "closed")] })], metaHangs: true });
    renderView();

    const item = await row();

    expect(item).toHaveTextContent("1 issue: 1 closed · checked 2 h ago");
    expect(names(item)).toEqual([]);
  });
});

describe("checking the issues from a row", () => {
  const three = () => [
    followUp({ issues: [issue(1)] }),
    followUp({ id: 2, title: "Second", issues: [issue(2)] }),
    followUp({ id: 3, title: "Third", issues: [issue(3)] }),
  ];

  it("checks only the pressed row, keeps the focus and announces the result", async () => {
    const calls = stubApi({ followUps: three(), check: () => ({ issues: [checked(1, "closed"), checked(4, "open")] }) });
    renderView();
    const item = await row();
    const button = await checkButton(item);
    const said = within(item).getByRole("status");
    expect(said).toBeEmptyDOMElement();
    expect(button).toHaveAccessibleDescription("Asks GitHub or GitLab for the status of every linked issue. Nothing changes there.");
    button.focus();

    fireEvent.click(button);

    await waitFor(() => expect(said).toHaveTextContent("Checked. 1 of 2 closed."));
    expect(item).toHaveTextContent("2 issues: 1 open, 1 closed · checked 2 h ago");
    expect(await row("Second")).toHaveTextContent("1 issue · not checked yet");
    expect(await row("Third")).toHaveTextContent("1 issue · not checked yet");
    expect(button).toHaveFocus();
    expect(checks(calls)).toEqual(["/api/follow-ups/1/check-issues"]);
  });

  it("is busy while it runs, keeps the last counts and ignores a second press, with two rows at once", async () => {
    const held = heldCheck();
    const calls = stubApi({ followUps: [followUp({ issues: [checked(1, "open")] }), followUp({ id: 2, title: "Second", issues: [issue(2)] })], check: held.check });
    renderView();
    const first = await checkButton(await row());
    const second = await checkButton(await row("Second"), "Second");

    fireEvent.click(first);
    fireEvent.click(second);
    await waitFor(() => expect(checks(calls)).toHaveLength(2));
    fireEvent.click(first);

    expect(first).toHaveTextContent("Checking…");
    expect(first).toHaveAccessibleName(`Checking status of ${TITLE}`);
    expect(first).toHaveAttribute("aria-disabled", "true");
    expect(first).toBeEnabled();
    expect(await row()).toHaveTextContent("1 issue: 1 open · checked 2 h ago");
    expect(second).toHaveTextContent("Checking…");
    held.answer(1, { issues: [checked(1, "closed")] });
    await waitFor(() => expect(first).toHaveTextContent("Check status"));
    expect(second).toHaveTextContent("Checking…");
    held.answer(2, { issues: [checked(2, "open")] });
    await waitFor(() => expect(second).toHaveTextContent("Check status"));
    expect(checks(calls)).toHaveLength(2);
  });

  it("counts what could not be checked and links to the trail", async () => {
    stubApi({ followUps: [followUp({ issues: [issue(1), issue(2)] })], check: () => ({ issues: [checked(1, "closed"), checked(2, "not-checked", { error: "not-found" })] }) });
    renderView();
    const item = await row();

    fireEvent.click(await checkButton(item));

    expect(await within(item).findByRole("link", { name: "See why on the trail" })).toBeInTheDocument();
    expect(item).toHaveTextContent("2 issues: 1 closed, 1 couldn’t check");
    expect(within(item).getByRole("status")).toHaveTextContent("Checked. 1 issue couldn’t be checked.");
  });

  it("when no server is reached, keeps the counts and time and offers Try again, which gives the focus back", async () => {
    let reached = false;
    const calls = stubApi({ followUps: [followUp({ issues: [checked(1, "open")] })], check: () => ({ reached }) });
    renderView();
    const item = await row();

    fireEvent.click(await checkButton(item));

    expect(await within(item).findByRole("alert")).toHaveTextContent(UNREACHED);
    expect(item).toHaveTextContent("1 issue: 1 open · checked 2 h ago");
    reached = true;
    const again = within(item).getByRole("button", { name: `Try again: check status of ${TITLE}` });
    expect(again).toHaveTextContent("Try again");
    fireEvent.click(again);
    await waitFor(() => expect(within(item).queryByRole("alert")).toBeNull());
    await waitFor(async () => expect(await checkButton(item)).toHaveFocus());
    expect(checks(calls)).toHaveLength(2);
  });

  it.each([
    ["the Ledger does not answer", { saveFails: true }, "The Ledger could not be reached. Check that it is running, then try again."],
    ["the Ledger refuses", { checkRefused: "The issues of this follow-up are being checked already." }, "The issues of this follow-up are being checked already."],
  ])("says the reason in the row when %s", async (_name, api, reason) => {
    stubApi({ followUps: [followUp({ issues: [issue(1)] })], ...api });
    renderView();
    const item = await row();

    fireEvent.click(await checkButton(item));

    expect(await within(item).findByRole("alert")).toHaveTextContent(reason);
    expect(within(item).queryByRole("button", { name: /^Try again/ })).toBeNull();
  });

  it("asks for no check on opening, filtering, refreshing or focusing the window", async () => {
    const calls = stubApi({ followUps: three() });
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/sessions?view=followups"]}>
          <FollowUpsView />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await checkButton(await row());

    fireEvent.click(chip(/^Done/));
    fireEvent.click(chip(/^Waiting/));
    fireEvent.click(chip(/^Fix later$/));
    await client.invalidateQueries();
    fireEvent(window, new Event("focus"));
    await row();

    expect(checks(calls)).toEqual([]);
  });
});

describe("Mark done offered on a row", () => {
  const closed = () => [checked(1, "closed"), checked(2, "not-planned")];
  const waiting = (over: Partial<FollowUp> = {}) => followUp({ kind: "handover", handover: HANDOVER, issues: closed(), ...over });

  it("appears after a check finds everything closed, with the only Mark done and no move of the focus", async () => {
    stubApi({ followUps: [waiting({ issues: [issue(1), issue(2)] })], check: () => ({ issues: closed() }) });
    renderView();
    const item = await row();
    const button = await checkButton(item);
    button.focus();

    fireEvent.click(button);

    expect(await within(item).findByText("All 2 issues are closed.")).toBeInTheDocument();
    expect(within(item).getByRole("status")).toHaveTextContent("Checked. All 2 issues are closed.");
    expect(button).toHaveFocus();
    expect(markDone(item)).toHaveLength(1);
    expect(markDone(item)[0]).toHaveAccessibleName(`Mark done: ${TITLE}`);
    expect(markDone(item)[0]).toHaveAccessibleDescription("Moves this to Done now. You can undo it.");
  });

  it("moves the row to Done with the usual message, the suggested session and Undo", async () => {
    const calls = stubApi({ followUps: [waiting({ suggestion: SUGGESTION })] });
    renderView();
    const item = await row();
    await within(item).findByText("All 2 issues are closed.");
    expect(markDone(item)[0]).toHaveAccessibleDescription("Moves this to Done now. Also links Day two. You can undo it.");

    fireEvent.click(markDone(item)[0]);

    const text = `Marked done. ${TITLE} is under Done, and no session or note was deleted. Linked to Day two.`;
    const line = (await screen.findByText(text)).closest('[role="status"]');
    await waitFor(() => expect(line).toHaveFocus());
    expect(screen.queryByRole("listitem", { name: TITLE })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await row()).toBeInTheDocument();
    expect(writes(calls)).toEqual([
      ["/api/follow-ups/1/done", { link_session_id: "mock-b" }],
      ["/api/follow-ups/1/undo", { action_id: "a-done" }],
    ]);
  });

  it("goes on Not now, which brings the usual Mark done back and gives Check status the focus", async () => {
    stubApi({ followUps: [waiting()] });
    renderView();
    const item = await row();

    fireEvent.click(await within(item).findByRole("button", { name: `Not now: ${TITLE}` }));

    await waitFor(() => expect(item).not.toHaveTextContent("All 2 issues are closed."));
    expect(names(item)).toEqual(["Check status", "Continue", "I continued this in…", "Mark done"]);
    expect(await checkButton(item)).toHaveFocus();
  });

  it("stays put off on the trail too after Not now on the row", async () => {
    stubApi({ followUps: [waiting()] });
    renderView();
    const item = await row();
    fireEvent.click(await within(item).findByRole("button", { name: `Not now: ${TITLE}` }));

    fireEvent.click(within(item).getByRole("link", { name: TITLE }));

    const card = await screen.findByRole("article", { name: TITLE });
    expect(await within(card).findByRole("button", { name: "Check status" })).toBeInTheDocument();
    expect(card).not.toHaveTextContent("All 2 issues are closed.");
  });

  it("is not there under Done", async () => {
    stubApi({ followUps: [waiting({ status: "done" })] });
    renderView("/sessions?view=followups&status=done");
    const item = await row();
    await checkButton(item);

    expect(item).not.toHaveTextContent("All 2 issues are closed.");
    expect(markDone(item)).toHaveLength(0);
  });
});
