import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { DoneConflict, DoneItem, FollowUp, FollowUpSuggestion } from "../../api/types";
import { FollowUpsView } from "./FollowUpsView";

const NOW = new Date(2026, 11, 24, 8, 10);
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

const match = (id: number, title: string): FollowUpSuggestion => ({
  session_id: `mock-next-${id}`, title, started_at: daysAgo(1), shared_file: "notes.ts", shared_count: 1,
});

function handover(id: number, title: string, days: number, suggestion: FollowUpSuggestion | null): FollowUp {
  return {
    id, kind: "handover", title, note: "", project: "alpha", status: "waiting", issue_url: "",
    created_at: daysAgo(days), updated_at: daysAgo(days), waiting_since: daysAgo(days), flagged_in: null,
    current_session: null, steps: [], flags: [], notes: [], handover: null, suggestion,
  };
}

const LIST = [
  handover(4, "Rewrite the guide", 12, match(4, "Guide, second pass")),
  handover(5, "Add tag search", 15, match(5, "Tests for tag search")),
  handover(6, "Release notes", 21, null),
  handover(7, "Document keys", 27, match(7, "Wiki pages")),
];

interface Api {
  list?: FollowUp[];
  /** Answers the batch with a 409 of these, after applying `meanwhile` to the list. */
  conflicts?: DoneConflict[];
  meanwhile?: (list: FollowUp[]) => FollowUp[];
  saveFails?: boolean;
  skip?: number[];
  /** The suggestion that comes after "Not the same work". */
  nextSuggestion?: FollowUpSuggestion;
}

function stubApi(api: Api = {}) {
  let list = api.list ?? LIST;
  let before = list;
  let batch: number[] = [];
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url: input, method, body });
      const respond = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (input === "/api/meta") return respond({ refreshed_at: null, is_local: true, remote_mode: { enabled: false } });
      if (input === "/api/follow-ups") return respond({ follow_ups: list });
      if (api.saveFails) throw new TypeError("offline");
      if (input === "/api/follow-ups/done") {
        if (api.conflicts) {
          list = api.meanwhile?.(list) ?? list;
          return respond({ detail: "Some changed.", conflicts: api.conflicts }, 409);
        }
        before = list;
        batch = (body.items as DoneItem[]).map((item) => item.id);
        list = list.map((f) => (batch.includes(f.id) ? { ...f, status: "done" as const, suggestion: null, waiting_since: null } : f));
        return respond({ follow_ups: list.filter((f) => batch.includes(f.id)), action_id: "a-many" });
      }
      if (input === "/api/follow-ups/undo") {
        const skipped = before.filter((f) => api.skip?.includes(f.id));
        list = before.map((f) => (api.skip?.includes(f.id) ? { ...f, status: "done" as const } : f));
        return respond({
          follow_ups: before.filter((f) => batch.includes(f.id) && !api.skip?.includes(f.id)),
          skipped: skipped.map(({ id, title }) => ({ id, title })),
          action_id: "a-back",
        });
      }
      const [, id, action] = /follow-ups\/(\d+)\/(\w+)$/.exec(input) ?? [];
      if (action === "dismiss") {
        before = list;
        list = list.map((f) => (f.id === Number(id) ? { ...f, suggestion: api.nextSuggestion ?? null } : f));
        return respond({ follow_up: list.find((f) => f.id === Number(id)), action_id: "a-no" });
      }
      list = before;
      return respond({ follow_up: list.find((f) => f.id === Number(id)) });
    }),
  );
  return calls;
}

function renderView() {
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/sessions?view=followups"]}>
        <FollowUpsView />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

const review = () => screen.findByRole("button", { name: "Review old handovers" });
async function open() {
  renderView();
  const opener = await review();
  opener.focus();
  fireEvent.click(opener);
  return screen.getByRole("dialog");
}

const box = (dialog: HTMLElement, title: string) => within(dialog).getByRole("checkbox", { name: new RegExp(`^${title}`) });
const all = (dialog: HTMLElement) => within(dialog).getByRole("checkbox", { name: /^Select all/ }) as HTMLInputElement;
const press = (dialog: HTMLElement, name: string | RegExp) => fireEvent.click(within(dialog).getByRole("button", { name }));
const posts = (calls: { url: string; method: string; body: unknown }[]) => calls.filter((c) => c.method === "POST");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the checklist", () => {
  it("ticks those with a likely continuation, and opening it changes nothing", async () => {
    const calls = stubApi();
    const dialog = await open();

    for (const title of ["Rewrite the guide", "Add tag search", "Document keys"]) expect(box(dialog, title)).toBeChecked();
    expect(box(dialog, "Release notes")).not.toBeChecked();
    expect(all(dialog).indeterminate).toBe(true);
    expect(dialog).toHaveTextContent("3 ticked now: those with a likely continuation");
    expect(dialog).toHaveTextContent("12 days old · Likely continued in “Guide, second pass”. Marking it done also links that session.");
    expect(dialog).toHaveTextContent("21 days old · No continuation found.");
    expect(within(dialog).getByRole("button", { name: "Mark 3 done" })).toBeEnabled();
    const session = within(dialog).getAllByRole("link", { name: "Open session" })[0];
    expect(session).toHaveAttribute("target", "_blank");
    expect(session.getAttribute("href")).toContain("session=mock-next-4");
    expect(posts(calls)).toEqual([]);
  });

  it("selects all, and is off with the reason when nothing is ticked", async () => {
    stubApi();
    const dialog = await open();

    fireEvent.click(all(dialog));
    expect(box(dialog, "Release notes")).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Mark 4 done" })).toBeEnabled();
    fireEvent.click(all(dialog));
    expect(within(dialog).getByRole("button", { name: "Mark done" })).toBeDisabled();
    expect(dialog).toHaveTextContent("Tick at least one.");
    expect(dialog).toHaveTextContent("0 ticked now");
  });

  it("removes a match at once, shows the next one unticked, and undoes it with the tick", async () => {
    const calls = stubApi({ nextSuggestion: match(40, "Another try") });
    const dialog = await open();

    fireEvent.click(within(dialog).getAllByRole("button", { name: "Not the same work" })[0]);

    const line = await within(dialog).findByText("Match removed. Still Waiting.");
    expect(line.closest("[role=status]")).toHaveFocus();
    expect(box(dialog, "Rewrite the guide")).not.toBeChecked();
    expect(dialog).toHaveTextContent("Likely continued in “Another try”");
    expect(within(dialog).getByRole("button", { name: "Mark 2 done" })).toBeInTheDocument();
    expect(posts(calls)[0]).toMatchObject({ url: "/api/follow-ups/4/dismiss", body: { session_id: "mock-next-4" } });

    press(dialog, "Undo");

    await waitFor(() => expect(box(dialog, "Rewrite the guide")).toBeChecked());
    expect(box(dialog, "Rewrite the guide")).toHaveFocus();
    expect(within(dialog).queryByText("Match removed. Still Waiting.")).toBeNull();
    expect(posts(calls)[1]).toMatchObject({ url: "/api/follow-ups/4/undo", body: { action_id: "a-no" } });
  });

  it("marks the ticked ones done with the shown sessions, says so, and undoes them", async () => {
    const calls = stubApi();
    const dialog = await open();
    fireEvent.click(box(dialog, "Release notes"));
    fireEvent.click(box(dialog, "Document keys"));

    press(dialog, "Mark 3 done");

    const said = (await within(dialog).findByText(/They are under Done/)).closest("p") as HTMLElement;
    expect(posts(calls)[0].body).toEqual({
      items: [{ id: 4, link_session_id: "mock-next-4" }, { id: 5, link_session_id: "mock-next-5" }, { id: 6 }],
    });
    expect(said).toHaveTextContent(
      "They are under Done, 2 of them linked to their likely sessions. No session or note was deleted. Document keys is still Waiting.",
    );
    expect(dialog).toHaveAccessibleName("3 handovers marked done");
    await waitFor(() => expect(said).toHaveFocus());

    press(dialog, "Undo");

    const back = await within(dialog).findByText("Undone. They are Waiting again.");
    await waitFor(() => expect(back).toHaveFocus());
    expect(dialog).toHaveTextContent("Rewrite the guide: Waiting again");
    expect(dialog).toHaveTextContent("Add tag search: Waiting again");
    expect(dialog).toHaveTextContent("Release notes: Waiting again");
    expect(posts(calls)[1]).toMatchObject({ url: "/api/follow-ups/undo", body: { action_id: "a-many" } });
    press(dialog, "Back to Follow-ups");
    await waitFor(async () => expect(await review()).toHaveFocus());
  });

  it("says each linked when all have a session, names the unchanged ones after Undo", async () => {
    stubApi({ skip: [5] });
    const dialog = await open();

    press(dialog, "Mark 3 done");
    expect(await within(dialog).findByText(/each linked to its likely session/)).toHaveTextContent("Release notes is still Waiting.");
    press(dialog, "Undo");

    await within(dialog).findByText("Undone, except for what was changed since.");
    expect(dialog).toHaveTextContent("Add tag search: unchanged");
    expect(dialog).toHaveTextContent("Document keys: Waiting again");
  });

  it("names a ticked row that leaves while it is open, and only a ticked one", async () => {
    const list = [...LIST];
    stubApi({ list });
    const client = renderView();
    fireEvent.click(await review());
    const dialog = screen.getByRole("dialog");
    box(dialog, "Add tag search").focus();

    list.splice(1, 2);
    await client.invalidateQueries({ queryKey: ["follow-ups"] });

    const line = await within(dialog).findByText("Add tag search is no longer Waiting, so it left the list.");
    expect(line).toHaveFocus();
    expect(dialog).not.toHaveTextContent("Release notes");
    expect(within(dialog).getByRole("button", { name: "Mark 2 done" })).toBeEnabled();
    expect(box(dialog, "Rewrite the guide")).toBeChecked();
  });

  it("lists the newest first and keeps that order after Undo, naming three that stayed", async () => {
    const list = [6, 2, 5, 1, 4, 3].map((n) => handover(n, `Task ${n}`, 7 + n, null));
    stubApi({ list });
    const dialog = await open();
    const titles = within(dialog).getAllByRole("listitem").map((item) => item.querySelector("b")?.textContent);
    expect(titles).toEqual(["Task 1", "Task 2", "Task 3", "Task 4", "Task 5", "Task 6"]);
    fireEvent.click(box(dialog, "Task 5"));
    fireEvent.click(box(dialog, "Task 2"));

    press(dialog, "Mark 2 done");
    expect(await within(dialog).findByText(/No session or note/)).toHaveTextContent("Task 1, Task 3, Task 4 and 1 more are still Waiting.");
    press(dialog, "Undo");

    await within(dialog).findByText("Undone. They are Waiting again.");
    expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Task 2: Waiting again",
      "Task 5: Waiting again",
    ]);
  });

  it("says Select all without a number for one row", async () => {
    stubApi({ list: [LIST[0]] });
    const dialog = await open();

    expect(within(dialog).getByRole("checkbox", { name: /^Select all(?! \d)/ })).toBeChecked();
  });

  it("fixes a row button's tooltip to the window, so the list cannot cut it off", async () => {
    stubApi();
    const dialog = await open();
    const button = within(dialog).getAllByRole("button", { name: "Not the same work" })[0];

    fireEvent.focus(button);

    expect(button.parentElement?.querySelector<HTMLElement>('[role="tooltip"]')?.style.position).toBe("fixed");
  });

  it("names what stopped a conflict, loads the list again and keeps the other ticks", async () => {
    stubApi({
      conflicts: [
        { id: 4, title: "Rewrite the guide", reason: "not-waiting" },
        { id: 5, title: "Add tag search", reason: "suggestion-changed" },
      ],
      meanwhile: (list) =>
        list.filter((f) => f.id !== 4).map((f) => (f.id === 5 ? { ...f, suggestion: match(50, "A newer try") } : f)),
    });
    const dialog = await open();
    fireEvent.click(box(dialog, "Release notes"));

    press(dialog, "Mark 4 done");

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(
      "Nothing was changed. Rewrite the guide is no longer Waiting. The likely session changed for Add tag search. The list was loaded again, and your other ticks are kept.",
    );
    await waitFor(() => expect(alert).toHaveFocus());
    expect(within(dialog).queryByRole("checkbox", { name: /^Rewrite the guide/ })).toBeNull();
    expect(dialog).toHaveTextContent("A newer try");
    expect(box(dialog, "Add tag search")).not.toBeChecked();
    expect(box(dialog, "Release notes")).toBeChecked();
    expect(box(dialog, "Document keys")).toBeChecked();
  });

  it("keeps the ticks when saving fails, and says so", async () => {
    stubApi({ saveFails: true });
    const dialog = await open();
    fireEvent.click(box(dialog, "Release notes"));

    press(dialog, "Mark 4 done");

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save the change: the Ledger did not answer. Nothing was changed and your ticks are kept. Try again.");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(within(dialog).getByRole("button", { name: "Mark 4 done" })).toBeEnabled();
  });

  it("gives the focus back to the banner's button after Escape", async () => {
    stubApi();
    const dialog = await open();

    fireEvent(dialog, new Event("cancel", { cancelable: true }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await review()).toHaveFocus();
  });

  it("gives the focus to the first row when the banner is gone", async () => {
    stubApi({ list: [...LIST, { ...handover(8, "Fresh one", 1, null) }] });
    const dialog = await open();
    fireEvent.click(box(dialog, "Release notes"));

    press(dialog, "Mark 4 done");
    await within(dialog).findByText(/They are under Done/);
    press(dialog, "Back to Follow-ups");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "Review old handovers" })).toBeNull();
    expect(screen.getByRole("listitem", { name: "Fresh one" })).toHaveFocus();
  });

  it("gives the focus to the view when the banner and every row are gone", async () => {
    stubApi();
    const dialog = await open();
    fireEvent.click(box(dialog, "Release notes"));

    press(dialog, "Mark 4 done");
    await within(dialog).findByText(/They are under Done/);
    press(dialog, "Back to Follow-ups");

    await waitFor(() => expect(screen.getByRole("region", { name: "Follow-ups" })).toHaveFocus());
  });
});

describe("as a sheet on a narrow screen", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  it("opens, closes with the header's close control and gives the focus back to the banner", async () => {
    stubApi();
    const dialog = await open();
    expect(within(dialog).queryByRole("link", { name: "Open session" })).toBeNull();
    expect(within(dialog).getAllByText("Open this on a wider screen to see the session.")).toHaveLength(1);
    expect(within(dialog).getAllByRole("button", { name: "Not the same work" })).toHaveLength(3);
    press(dialog, "Close dialog");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await review()).toHaveFocus();
  });
});
