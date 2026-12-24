import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { CheckpointFlag, TimelineCard as Card } from "../../api/types";
import { CheckpointHistory } from "./CheckpointHistory";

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
      if (input === "/api/sessions/mock-1/checkpoints") return json({ checkpoints });
      if (input === "/api/sessions/mock-1/checkpoint-flags" && method === "GET") return json({ flags: world.flags });
      if (input.startsWith("/api/notes")) return json({ notes: world.notes });
      if (input === "/api/sessions/mock-1/checkpoint-flags" && method === "POST") {
        if (world.failFlag) return json({ detail: "no" }, 500);
        const flag = flagOf(10 + world.flags.length, body.checkpoint_id ?? null, { note: body.note, follow_up_kind: body.kind });
        world.flags.push(flag);
        return json({ flag }, 201);
      }
      const edited = /^\/api\/checkpoint-flags\/(\d+)$/.exec(input);
      if (edited && method === "PATCH") {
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

function renderHistory(props: { canFlag?: boolean; focusRow?: string | null; onShowIssue?: (id: number) => void } = {}) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <CheckpointHistory card={CARD} now={new Date(2026, 11, 15, 8, 30)} canFlag={props.canFlag ?? true} onShowIssue={props.onShowIssue} focusRow={props.focusRow} />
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

async function openNoteBox(time = "07:50") {
  fireEvent.click(await screen.findByRole("button", { name: `Flag the checkpoint at ${time}` }));
  return screen.findByLabelText("What do you see here? (optional)");
}

describe("flagging a checkpoint row", () => {
  it("puts a 44 px flag button with the tooltip on every row, Started included", async () => {
    stubWorld();
    renderHistory();
    const buttons = await screen.findAllByRole("button", { name: /^Flag the checkpoint at/ });
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toHaveAttribute("title", "Flag this checkpoint");
  });

  it("gives a remote device the flagged state and no controls", async () => {
    stubWorld({ flags: [flagOf(11, 3, { note: "Same port error" })] });
    renderHistory({ canFlag: false });
    expect(await screen.findByText("Same port error")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Flag the checkpoint|Mark done|Edit note/ })).toBeNull();
  });

  it("puts the cursor in the note box when it opens", async () => {
    stubWorld();
    renderHistory();
    const box = await openNoteBox();
    expect(box).toHaveFocus();
  });

  it("flags with an empty note and counts 0 of 140", async () => {
    const world = stubWorld();
    renderHistory();
    await openNoteBox();
    expect(screen.getByText(/0 of 140 used\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Flag checkpoint" }));
    expect(await screen.findByText("Flagged 07:50.")).toBeInTheDocument();
    const post = world.calls.find((c) => c.method === "POST");
    expect(post?.body).toEqual({ checkpoint_id: 3, kind: "bookmark", note: "" });
  });

  it("counts 38 of 140 for a short note and saves it", async () => {
    const world = stubWorld();
    renderHistory();
    const box = await openNoteBox();
    fireEvent.change(box, { target: { value: "x".repeat(38) } });
    expect(screen.getByText(/38 of 140 used\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Flag checkpoint" }));
    expect(await screen.findByText("Flagged 07:50. It is saved with your note.")).toBeInTheDocument();
    expect(world.calls.find((c) => c.method === "POST")?.body).toMatchObject({ note: "x".repeat(38) });
  });

  it("shows the over-limit message, a red field and a disabled button at 152 of 140", async () => {
    const world = stubWorld();
    renderHistory();
    const box = await openNoteBox();
    fireEvent.change(box, { target: { value: "y".repeat(152) } });
    expect(screen.getByText("152 of 140 used. Shorten it by 12 characters to save.")).toBeInTheDocument();
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Flag checkpoint" })).toBeDisabled();
    expect(world.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("flags the Started row with started: true", async () => {
    const world = stubWorld();
    renderHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Flag the checkpoint at 04:00" }));
    fireEvent.click(await screen.findByRole("button", { name: "Flag checkpoint" }));
    await screen.findByText("Flagged 04:00.");
    expect(world.calls.find((c) => c.method === "POST")?.body).toEqual({ started: true, kind: "bookmark", note: "" });
  });

  it("flags as a Bookmark unless Fix later is chosen", async () => {
    const world = stubWorld();
    renderHistory();
    await openNoteBox();
    expect(screen.getByRole("radio", { name: "Bookmark" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Flag checkpoint" }));
    expect(await screen.findByText("Flagged 07:50.")).toBeInTheDocument();
    expect(world.calls.find((c) => c.method === "POST")?.body).toEqual({ checkpoint_id: 3, kind: "bookmark", note: "" });
  });

  it("sends Fix later when chosen", async () => {
    const world = stubWorld();
    renderHistory();
    await openNoteBox();
    fireEvent.click(screen.getByRole("radio", { name: "Fix later" }));
    fireEvent.click(screen.getByRole("button", { name: "Flag checkpoint" }));
    await waitFor(() => expect(world.calls.find((c) => c.method === "POST")?.body).toMatchObject({ kind: "fix-later" }));
  });

  it("says nothing changed when the save fails, keeps the note, and Retry sends it again", async () => {
    const world = stubWorld({ failFlag: true });
    renderHistory();
    const box = await openNoteBox();
    fireEvent.change(box, { target: { value: "Same port error" } });
    fireEvent.click(screen.getByRole("button", { name: "Flag checkpoint" }));
    expect(await screen.findByText("Couldn’t save the flag on 07:50. Nothing changed. Try again.")).toBeInTheDocument();
    expect((screen.getByLabelText("What do you see here? (optional)") as HTMLTextAreaElement).value).toBe("Same port error");
    world.failFlag = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Flagged 07:50. It is saved with your note.")).toBeInTheDocument();
    expect(world.calls.filter((c) => c.method === "POST")).toHaveLength(2);
  });
});

describe("flagged rows", () => {
  it("shows Flagged with the time, the note, its kind and status, the actions and the header count", async () => {
    stubWorld({ flags: [flagOf(11, 3, { note: "Same port error" }), flagOf(12, 2, { flagged_at: at(8, 11), follow_up_kind: "bookmark" })] });
    const showIssue = vi.fn();
    renderHistory({ onShowIssue: showIssue });
    expect(await screen.findByText(/2 flagged checkpoints/)).toBeInTheDocument();
    expect(screen.getByText("Same port error")).toBeInTheDocument();
    expect(screen.getByText("Fix later", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Bookmark", { selector: "p" })).toBeInTheDocument();
    expect(screen.getAllByText("Waiting")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Mark done" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Edit note" })).toHaveLength(2);
    expect(screen.getAllByText("Flagged", { selector: "b" })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Show in Issues" })[0]);
    expect(showIssue).toHaveBeenCalledWith(112);
  });

  it("Flagged only shows Showing 2 of 3 and Show all brings the rest back", async () => {
    stubWorld({ flags: [flagOf(11, 3), flagOf(12, 2)] });
    renderHistory();
    await screen.findByText(/2 flagged checkpoints/);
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
    fireEvent.change(screen.getByLabelText("What do you see here? (optional)"), { target: { value: "new" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(world.calls.find((c) => c.method === "PATCH")?.body).toEqual({ note: "new" }));
  });
});

describe("Mark done on a flagged row", () => {
  it("closes the follow-up, keeps the row flagged, and Undo takes it back by its action", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3)] });
    renderHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Mark done" }));

    expect(await screen.findByText("Marked done: 07:50.")).toBeInTheDocument();
    expect(await screen.findByText("Done")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Flagged checkpoint at 07:50" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark done" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(world.calls.find((c) => c.url === "/api/follow-ups/111/undo")?.body).toEqual({ action_id: "a1" }));
    expect(await screen.findByRole("button", { name: "Mark done" })).toBeInTheDocument();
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
