import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { CheckpointFlag, TimelineCard as Card } from "../../api/types";
import type { FlagSource } from "../../lib/flagDialog";
import { CheckpointHistory } from "./CheckpointHistory";
import { FlagDialog } from "./FlagDialog";

const at = (hour: number, minute: number) => new Date(2026, 11, 15, hour, minute).toISOString();

const CARD = {
  session_id: "mock-1", title: "Terminal redesign: phone composer", project: "the-ledger", git_branch: "main",
  started_at: at(4, 0), why: "Rebuild the composer",
} as Card;

function flagOf(id: number, checkpoint_id: number | null, over: Partial<CheckpointFlag> = {}): CheckpointFlag {
  return {
    id, session_id: "mock-1", checkpoint_id, row_kind: checkpoint_id === null ? "started" : "checkpoint", row_at: at(7, 50),
    excerpt: "2 web tests fail in the composer", note: "", flagged_at: at(8, 12), follow_up_id: 100 + id,
    follow_up_title: "Composer tests fail", follow_up_kind: "fix-later", follow_up_status: "waiting", issue_url: "", ...over,
  };
}

interface World {
  flags: CheckpointFlag[];
  failFlag: boolean;
  failEdit?: boolean;
  /** Extra, older checkpoints, to make the history long enough to fold. */
  earlier: number;
  notes: unknown[];
  calls: { url: string; method: string; body: unknown }[];
}

function stubWorld(over: Partial<World> = {}): World {
  const world: World = {
    flags: [], failFlag: false, earlier: 0, notes: [], calls: [], ...over,
  };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  const checkpoints = [
    { id: 3, session_id: "mock-1", created_at: at(7, 50), summary: "2 web tests fail in the composer", source: "ledger", state: "ok", through_line: 9, error: "" },
    { id: 2, session_id: "mock-1", created_at: at(6, 50), summary: "Running web tests", source: "ledger", state: "ok", through_line: 5, error: "" },
    ...Array.from({ length: world.earlier }, (_, n) => ({
      id: 50 - n, session_id: "mock-1", created_at: at(5, 40 - n), summary: `Earlier step ${n + 1}`, source: "ledger", state: "ok", through_line: 1, error: "",
    })),
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      world.calls.push({ url: input, method, body });
      if (input === "/api/meta") return json({ is_local: true, remote_mode: { state: "off" } });
      if (input === "/api/sessions/mock-1/checkpoints") return json({ checkpoints });
      if (input === "/api/sessions/mock-1/checkpoint-flags" && method === "GET") return json({ flags: world.flags });
      if (input === "/api/follow-ups") return json({ follow_ups: [] });
      if (input.startsWith("/api/notes")) return json({ notes: world.notes });
      if (input === "/api/sessions/mock-1/checkpoint-flags" && method === "POST") {
        if (world.failFlag) return json({ detail: "no" }, 500);
        const flag = flagOf(10 + world.flags.length, body.checkpoint_id ?? null, { note: body.note, follow_up_kind: body.kind });
        world.flags.push(flag);
        return json({ flag, follow_up: { id: flag.follow_up_id, title: "t" }, github: null }, 201);
      }
      const edited = /^\/api\/checkpoint-flags\/(\d+)$/.exec(input);
      if (edited && method === "PATCH") {
        if (world.failEdit) return json({ detail: "no" }, 500);
        const flag = world.flags.find((f) => f.id === Number(edited[1])) as CheckpointFlag;
        flag.note = body.note;
        return json({ flag });
      }
      const action = /^\/api\/follow-ups\/(\d+)\/(done|undo)$/.exec(input);
      if (action) {
        const flag = world.flags.find((f) => f.follow_up_id === Number(action[1])) as CheckpointFlag;
        flag.follow_up_status = action[2] === "done" ? "done" : "waiting";
        return json({ follow_up: {}, action_id: "a1" });
      }
      return json({});
    }),
  );
  return world;
}

/** The history with the dialog its flag buttons open, as the Timeline holds it. */
function History(props: { canFlag?: boolean; focusRow?: string | null; }) {
  const [flagging, setFlagging] = useState<FlagSource | null>(null);
  return (
    <>
      <CheckpointHistory
        card={CARD}
        session={{ title: CARD.title, project: CARD.project, status: "ended" }}
        now={new Date(2026, 11, 15, 8, 30)}
        canFlag={props.canFlag ?? true}
        onFlag={setFlagging}
        focusRow={props.focusRow}
      />
      {flagging && <FlagDialog source={flagging} onClose={() => setFlagging(null)} />}
    </>
  );
}

function Search() {
  return <span data-testid="search">{useLocation().search}</span>;
}

function renderHistory(props: Parameters<typeof History>[0] = {}) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <Search />
        <History {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function openDialog(time = "07:50") {
  fireEvent.click(await screen.findByRole("button", { name: `Flag checkpoint ${time}` }));
  return screen.findByRole("dialog", { name: "Flag this checkpoint" });
}

describe("flagging a checkpoint row", () => {
  it("puts a flag button with the tooltip on every row, Started included", async () => {
    stubWorld();
    renderHistory();
    const buttons = await screen.findAllByRole("button", { name: /^Flag checkpoint/ });
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toHaveAccessibleDescription("Opens the flag dialog. Next, choose Fix later, Bookmark or Hand over.");
  });

  it("opens the flag dialog naming the row and its time", async () => {
    stubWorld();
    renderHistory();
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent("2 web tests fail in the composer");
    expect(dialog).toHaveTextContent("Checkpoint · 07:50");
  });

  it("shows the row as flagged once saved, with a long note whole", async () => {
    const world = stubWorld();
    renderHistory();
    await openDialog();
    fireEvent.click(screen.getByRole("radio", { name: /Fix later/ }));
    fireEvent.change(screen.getByLabelText("Note (optional)"), { target: { value: "x".repeat(500) } });
    fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
    await screen.findByRole("heading", { name: "Saved for later" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("button", { name: "Flagged 07:50. Show its follow-up" })).toBeInTheDocument();
    expect(screen.getByText("x".repeat(500))).toBeInTheDocument();
    expect(world.calls.find((c) => c.method === "POST")?.body).toEqual({ checkpoint_id: 3, kind: "fix-later", note: "x".repeat(500) });
  });

  it("gives a remote device the flagged state and no controls", async () => {
    stubWorld({ flags: [flagOf(11, 3, { note: "Same port error" })] });
    renderHistory({ canFlag: false });
    expect(await screen.findByText("Same port error")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Flagged checkpoint at 07:50" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Flag checkpoint|Show its follow-up|Mark done|Edit note/ })).toBeNull();
  });
});

describe("flagged rows", () => {
  it("shows Flagged with the time, the note, its kind and status, the actions and the header count", async () => {
    stubWorld({ flags: [flagOf(11, 3, { note: "Same port error" }), flagOf(12, 2, { flagged_at: at(8, 11), follow_up_kind: "bookmark" })] });
    renderHistory();
    expect(await screen.findByText(/· 2 flagged$/)).toBeInTheDocument();
    expect(screen.getByText("Same port error")).toBeInTheDocument();
    expect(screen.getByText("Fix later")).toBeInTheDocument();
    expect(screen.getByText("Bookmark")).toBeInTheDocument();
    expect(screen.getAllByText("Waiting")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Mark done" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /Show its follow-up$/ })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Edit note" })).toHaveLength(2);
    expect(screen.getAllByText(/^Flagged \d\d:\d\d$/)).toHaveLength(2);
  });

  it("opens the list at the follow-up's status from the row's View in Follow-ups, as its panel does", async () => {
    stubWorld({ flags: [flagOf(11, 3, { follow_up_status: "done" })] });
    renderHistory({ canFlag: true });
    fireEvent.click(await screen.findByRole("button", { name: /Show its follow-up$/ }));
    const [onRow, inPanel] = screen.getAllByRole("button", { name: "View in Follow-ups" });

    fireEvent.click(onRow);
    const fromRow = screen.getByTestId("search").textContent;
    fireEvent.click(inPanel);

    expect(fromRow).toBe("?view=followups&status=done");
    expect(screen.getByTestId("search").textContent).toBe(fromRow);
  });

  it("Flagged only shows Showing 2 of 3 and Show all brings the rest back", async () => {
    stubWorld({ flags: [flagOf(11, 3), flagOf(12, 2)] });
    renderHistory();
    await screen.findByText(/· 2 flagged$/);
    expect(screen.getByText("Rebuild the composer", { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Flagged only" }));
    expect(screen.getByRole("status")).toHaveTextContent("Showing 2 of 3.");
    expect(screen.queryByText("Rebuild the composer", { exact: false })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText("Rebuild the composer", { exact: false })).toBeInTheDocument();
  });

  it("edits the note in place", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3, { note: "old" })] });
    renderHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Edit note" }));
    fireEvent.change(screen.getByLabelText("Note on 07:50"), { target: { value: "new" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(world.calls.find((c) => c.method === "PATCH")?.body).toEqual({ note: "new" }));
  });
});

describe("a history with flagged rows", () => {
  it("opens at the first flagged row, unfolding the earlier ones", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    stubWorld({ earlier: 6, flags: [flagOf(11, null)] });
    renderHistory();
    expect(await screen.findByRole("button", { name: "Flagged 04:00. Show its follow-up" })).toBeInTheDocument();
    expect(screen.queryByText(/earlier entries hidden here/)).toBeNull();
    await waitFor(() => expect(scroll).toHaveBeenCalled());
  });
});

describe("the panel on a filled flag", () => {
  it("marks done, keeps the flag filled, and Undo takes it back by its action", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3)] });
    renderHistory();
    const flag = await screen.findByRole("button", { name: "Flagged 07:50. Show its follow-up" });
    fireEvent.click(flag);
    const panel = screen.getByRole("group", { name: "Follow-up of this flag" });
    expect(panel).toHaveTextContent("Waiting in Follow-ups");
    fireEvent.click(within(panel).getByRole("button", { name: "Mark done" }));

    expect(await within(panel).findByText("Marked done. It is under Done in Follow-ups.")).toBeInTheDocument();
    expect(flag).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(world.calls.find((c) => c.url === "/api/follow-ups/111/undo")?.body).toEqual({ action_id: "a1" }));
    expect(await within(panel).findByRole("button", { name: "Mark done" })).toBeInTheDocument();
  });

  it("closes on Escape with the focus back on the flag", async () => {
    stubWorld({ flags: [flagOf(11, 3)] });
    renderHistory();
    const flag = await screen.findByRole("button", { name: "Flagged 07:50. Show its follow-up" });
    fireEvent.click(flag);
    fireEvent.keyDown(screen.getByRole("button", { name: "Mark done" }), { key: "Escape" });

    expect(screen.queryByRole("group", { name: "Follow-up of this flag" })).toBeNull();
    expect(flag).toHaveFocus();
  });
});

describe("notes in the checkpoint history", () => {
  it("lists a note tied to the session, marked Note by you with its type", async () => {
    const note = { id: 5, kind: "log", text: "Dark ring ships in 2.2", session_id: "mock-1", follow_up_id: 1, next_action: "Put the 2.2 date on the issue", remind_at: new Date(2026, 11, 16, 8, 0).toISOString(), done_at: null, created_at: new Date(2026, 11, 15, 8, 9).toISOString(), updated_at: "" };
    stubWorld({ notes: [note] });
    renderHistory();
    const card = await screen.findByRole("article", { name: "Note by you, Log" });
    expect(card).toHaveTextContent("Dark ring ships in 2.2");
    expect(card).toHaveTextContent("Next action: Put the 2.2 date on the issue");
  });
});

describe("a long history", () => {
  it("shows the newest rows and says how many earlier entries are hidden", async () => {
    stubWorld({ earlier: 6 });
    renderHistory();
    expect(await screen.findByText(/5 earlier entries hidden here/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 4 })).toHaveTextContent("Checkpoint history · 9 entries");
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.queryByText("Rebuild the composer", { exact: false })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show earlier" }));
    expect(screen.queryByText(/earlier entries hidden here/)).toBeNull();
    expect(screen.getByText("Rebuild the composer", { exact: false })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(9);
  });

  it("keeps a short history whole", async () => {
    stubWorld({ earlier: 1 });
    renderHistory();
    expect(await screen.findByText("Rebuild the composer", { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/earlier entries? hidden here/)).toBeNull();
  });

  it("opens the fold when the row a follow-up points at is in it", async () => {
    stubWorld({ earlier: 6 });
    renderHistory({ focusRow: "started" });
    expect(await screen.findByText("Rebuild the composer", { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/earlier entries hidden here/)).toBeNull();
  });
});

describe("the drawn flagged rows", () => {
  it("draws the kind as a pill with its icon, a pencil in the note box and the toggle as one", async () => {
    stubWorld({ flags: [flagOf(11, 3, { note: "Same port error" })] });
    renderHistory();
    const kind = await screen.findByText("Fix later");
    expect(kind.className).toMatch(/kind/);
    expect(kind.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("Same port error").closest("p")!.querySelector("path")).toHaveAttribute("d", "M4 20h4L19 9l-4-4L4 16zM13 7l4 4");
    const toggle = screen.getByRole("button", { name: "Flagged only" });
    expect(toggle).toHaveClass("lg-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("describes each control with the design's words", async () => {
    stubWorld({ flags: [flagOf(11, 3, { follow_up_status: "picked-up" })] });
    renderHistory();
    const described = (name: string, words: string) => expect(screen.getByRole("button", { name })).toHaveAccessibleDescription(words);
    await screen.findByRole("button", { name: "Edit note" });
    described("View in Follow-ups", "Opens the list, where this item is under Picked up.");
    described("Edit note", "Opens the note for editing. Next, change it and save.");
    fireEvent.click(screen.getByRole("button", { name: "Edit note" }));
    described("Cancel", "Closes this without changing anything.");
    described("Save note", "Saves your note on this follow-up.");
    fireEvent.click(screen.getByRole("button", { name: "Flagged only" }));
    described("Show all", "Shows every checkpoint again.");
  });

  it("puts the focus on Edit note after a save", async () => {
    stubWorld({ flags: [flagOf(11, 3, { note: "old" })] });
    renderHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Edit note" }));
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit note" })).toHaveFocus());
  });

  it("puts the focus on the message when the save fails", async () => {
    stubWorld({ flags: [flagOf(11, 3, { note: "old" })], failEdit: true });
    renderHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Edit note" }));
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
  });
});
