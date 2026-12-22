import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { CheckpointFlag, FlaggedIssue, TimelineCard as Card } from "../../api/types";
import { CheckpointHistory } from "./CheckpointHistory";

const at = (hour: number, minute: number) => new Date(2026, 11, 15, hour, minute).toISOString();

const CARD = {
  session_id: "mock-1", title: "Terminal redesign: phone composer", project: "the-ledger", git_branch: "main",
  started_at: at(4, 0), why: "Rebuild the composer",
} as Card;

function issue(id: number, title: string, evidence_count: number): FlaggedIssue {
  return {
    id, kind: "issue", title, description: "", repo: "the-ledger", status: "open", created_at: at(1, 0), updated_at: at(1, 0),
    issue_url: "", sessions: [], found_in: null, evidence: [], evidence_count, notes: [], added_by_user: false, next_action: "",
  };
}

function flagOf(id: number, checkpoint_id: number | null, over: Partial<CheckpointFlag> = {}): CheckpointFlag {
  return {
    id, session_id: "mock-1", checkpoint_id, row_kind: checkpoint_id === null ? "started" : "checkpoint", row_at: at(7, 50),
    excerpt: "2 web tests fail in the composer", note: "", evidence_note: "", flagged_at: at(8, 12), issue_id: null,
    issue_title: null, issue_status: null, ...over,
  };
}

interface World {
  flags: CheckpointFlag[];
  issues: FlaggedIssue[];
  failFlag: boolean;
  failTag: boolean;
  /** Extra, older checkpoints, to make the history long enough to fold. */
  earlier: number;
  notes: unknown[];
  calls: { url: string; method: string; body: unknown }[];
}

function stubWorld(over: Partial<World> = {}): World {
  const world: World = {
    flags: [], issues: [issue(1, "Widget tests need port 8501 to be free", 4)], failFlag: false, failTag: false, earlier: 0, notes: [], calls: [], ...over,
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
      if (input === "/api/issues") return json({ issues: world.issues });
      if (input === "/api/sessions/mock-1/checkpoint-flags" && method === "POST") {
        if (world.failFlag) return json({ detail: "no" }, 500);
        const flag = flagOf(10 + world.flags.length, body.checkpoint_id ?? null, { note: body.note });
        world.flags.push(flag);
        return json({ flag }, 201);
      }
      const match = /^\/api\/checkpoint-flags\/(\d+)(\/issue|\/raise-issue)?$/.exec(input);
      if (match) {
        const id = Number(match[1]);
        const flag = world.flags.find((f) => f.id === id) as CheckpointFlag;
        if (!match[2] && method === "DELETE") {
          world.flags = world.flags.filter((f) => f.id !== id);
          return json({ deleted: id });
        }
        if (!match[2] && method === "PATCH") {
          flag.note = body.note;
          return json({ flag });
        }
        if (match[2] === "/issue" && method === "PUT") {
          if (world.failTag) return json({ detail: "no" }, 500);
          const target = world.issues.find((i) => i.id === body.issue_id) as FlaggedIssue;
          Object.assign(flag, { issue_id: target.id, issue_title: target.title, issue_status: "open", evidence_note: body.evidence_note });
          return json({ flag });
        }
        if (match[2] === "/issue" && method === "DELETE") {
          Object.assign(flag, { issue_id: null, issue_title: null, issue_status: null });
          return json({ flag });
        }
        if (match[2] === "/raise-issue") {
          const created = issue(9, body.title, 1);
          world.issues.push(created);
          Object.assign(flag, { issue_id: 9, issue_title: body.title, issue_status: "open" });
          return json({ flag, issue: created }, 201);
        }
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
    expect(screen.queryByRole("button", { name: /Flag the checkpoint|Remove flag|Tag to an issue|Edit note/ })).toBeNull();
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
    expect(post?.body).toEqual({ checkpoint_id: 3, note: "" });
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
    expect(world.calls.find((c) => c.method === "POST")?.body).toEqual({ started: true, note: "" });
  });

  it("offers Tag to an issue in the save toast (Toast.test covers the five seconds)", async () => {
    stubWorld();
    renderHistory();
    await openNoteBox();
    fireEvent.click(screen.getByRole("button", { name: "Flag checkpoint" }));
    const toast = await screen.findByRole("status");
    expect(within(toast).getByRole("button", { name: "Tag to an issue" })).toBeInTheDocument();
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
  it("shows Flagged with the time, the note, the actions and the header count", async () => {
    stubWorld({ flags: [flagOf(11, 3, { note: "Same port error" }), flagOf(12, 2, { flagged_at: at(8, 11) })] });
    renderHistory();
    expect(await screen.findByText(/2 flagged checkpoints/)).toBeInTheDocument();
    expect(screen.getByText("Same port error")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Tag to an issue" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Edit note" })).toHaveLength(2);
    expect(screen.getAllByText("Flagged", { selector: "b" })).toHaveLength(2);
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

describe("unflagging", () => {
  it("removes a plain flag in one press and Undo brings it back with the same note", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3, { note: "Same port error" })] });
    renderHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Remove flag" }));
    expect(await screen.findByText("Flag removed from 07:50.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(world.flags).toHaveLength(1));
    expect(world.calls.filter((c) => c.method === "POST")[0].body).toEqual({ checkpoint_id: 3, note: "Same port error" });
  });

  it("asks first when the checkpoint is evidence, and says the issue loses it", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3, { issue_id: 1, issue_title: "Widget tests need port 8501 to be free", issue_status: "open" })] });
    renderHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Remove the flag from 07:50" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/also takes it out of that issue/)).toBeInTheDocument();
    expect(world.calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove flag and evidence" }));
    expect(await screen.findByText("Flag removed from 07:50 and taken out of the issue.")).toBeInTheDocument();
    expect(world.calls.some((c) => c.method === "DELETE")).toBe(true);
  });
});

describe("tagging to an issue", () => {
  async function tagFirstFlag(world: World) {
    renderHistoryWith(world);
    fireEvent.click(await screen.findByRole("button", { name: "Tag to an issue" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Widget tests need port/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add as evidence" }));
  }
  function renderHistoryWith(_world: World) {
    renderHistory({ onShowIssue: showIssue });
  }
  const showIssue = vi.fn();

  it("adds the checkpoint as evidence and the toast says the new count with the three actions", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3, { note: "Same port error" })] });
    await tagFirstFlag(world);
    expect(await screen.findByText('Added as evidence to "Widget tests need port 8501 to be free". It now has 5 evidence items.')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show on the checkpoint" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show issue" }));
    expect(showIssue).toHaveBeenCalledWith(1);
    expect(world.calls.find((c) => c.method === "PUT")?.body).toEqual({ issue_id: 1, evidence_note: "Same port error" });
  });

  it("Undo takes the checkpoint out of the issue again", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3)] });
    await tagFirstFlag(world);
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(world.calls.some((c) => c.method === "DELETE" && c.url.endsWith("/issue"))).toBe(true));
  });

  it("keeps the flag and offers Retry when adding fails", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3)], failTag: true });
    await tagFirstFlag(world);
    expect(await screen.findByText("Couldn’t add the checkpoint to the issue. The flag is kept. Try again.")).toBeInTheDocument();
    world.failTag = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/It now has 5 evidence items/)).toBeInTheDocument();
  });

  it("names the issue on the row with Change issue and Remove from issue", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3, { issue_id: 1, issue_title: "Widget tests need port 8501 to be free", issue_status: "open" })] });
    renderHistory();
    expect(await screen.findByText(/Evidence for/)).toBeInTheDocument();
    // The status is a chip with its word, and no stray "· Open" beside the links.
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.queryByText(/·\s*Open/)).toBeNull();
    expect(screen.getByRole("button", { name: "Change issue" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove from issue" }));
    await waitFor(() => expect(world.calls.some((c) => c.method === "DELETE" && c.url === "/api/checkpoint-flags/11/issue")).toBe(true));
  });

  it("raises a new issue from the picker: a title is required, then the flag becomes its evidence", async () => {
    const world = stubWorld({ flags: [flagOf(11, 3)], issues: [] });
    renderHistory({ onShowIssue: showIssue });
    fireEvent.click(await screen.findByRole("button", { name: "Tag to an issue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Raise a new issue" }));
    await screen.findByRole("heading", { name: "Raise a new issue" });
    fireEvent.click(screen.getByRole("button", { name: "Create issue and add as evidence" }));
    expect(screen.getByText("Write a title. An issue needs one.")).toBeInTheDocument();
    expect(world.calls.some((c) => c.url.endsWith("/raise-issue"))).toBe(false);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Composer tests fail on the port" } });
    fireEvent.click(screen.getByRole("button", { name: "Create issue and add as evidence" }));
    expect(await screen.findByText(/It now has 1 evidence item\./)).toBeInTheDocument();
    expect(world.calls.find((c) => c.url.endsWith("/raise-issue"))?.body).toEqual({ title: "Composer tests fail on the port" });
  });
});

describe("notes in the checkpoint history", () => {
  it("lists a note tied to the session, marked Note by you with its type", async () => {
    const note = { id: 5, kind: "log", text: "Dark ring ships in 2.2", session_id: "mock-1", issue_id: 1, next_action: "Put the 2.2 date on the issue", remind_at: new Date(2026, 11, 16, 8, 0).toISOString(), done_at: null, created_at: new Date(2026, 11, 15, 8, 9).toISOString(), updated_at: "" };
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

  it("opens the fold when the row an issue points at is in it", async () => {
    stubWorld({ earlier: 6 });
    renderHistory({ focusRow: "started" });
    expect(await screen.findByText("Rebuild the composer", { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(/earlier entries hidden here/)).toBeNull();
  });
});
