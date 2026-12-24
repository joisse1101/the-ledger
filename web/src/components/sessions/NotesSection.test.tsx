import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import { useDueNotes, useNotes } from "../../api/queries";
import type { Note } from "../../api/types";
import { DueToday, NotesEmpty, TimelineNote } from "./NotesSection";

const NOW = new Date(2026, 11, 15, 8, 30);

function note(over: Partial<Note>): Note {
  return {
    id: 1, kind: "thought", text: "Compare cost per checkpoint", session_id: null, follow_up_id: null, next_action: "Ask in the design review",
    remind_at: null, done_at: null, created_at: new Date(2026, 11, 15, 8, 12).toISOString(), updated_at: "", ...over,
  };
}

interface Api {
  notes: Note[];
  due: Note[];
  isLocal?: boolean;
}

function stubApi(api: Api) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: input, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (input === "/api/meta") return json({ refreshed_at: null, is_local: api.isLocal ?? true, remote_mode: { enabled: false } });
      if (input === "/api/notes/due") return json({ notes: api.due });
      if (input === "/api/notes") return json({ notes: api.notes });
      if (input === "/api/follow-ups") return json({ follow_ups: [{ id: 4, title: "Focus ring token missing" }] });
      return json({ note: api.due[0] ?? null });
    }),
  );
  return calls;
}

/** What the Timeline does with the notes: Due today on top, each note as a card. */
function Harness() {
  const titles = { "mock-1": "Release ui-library 2.1" };
  const notes = useNotes().data;
  const due = useDueNotes().data;
  if (!notes || !due) return null;
  return (
    <>
      {notes.length === 0 && due.length === 0 && <NotesEmpty />}
      <DueToday notes={due} sessionTitles={titles} now={NOW} />
      <ul>
        {notes.map((n) => (
          <li key={n.id}>
            <TimelineNote note={n} sessionTitles={titles} now={NOW} />
          </li>
        ))}
      </ul>
    </>
  );
}

function renderSection(url = "/") {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Harness />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute("open", "");
  };
});
afterEach(() => vi.unstubAllGlobals());

describe("the notes on the Timeline", () => {
  it("draws a note by you with its text, next action, session, follow-up and reminder, as the board does", async () => {
    const log = note({ id: 2, kind: "log", session_id: "mock-1", follow_up_id: 4, remind_at: new Date(2026, 11, 16, 8, 0).toISOString() });
    stubApi({ notes: [log], due: [] });
    renderSection();
    const card = await screen.findByRole("article", { name: "Note by you, Log" });
    expect(card).toHaveTextContent("Note by you");
    expect(card).toHaveTextContent("Session: Release ui-library 2.1");
    await waitFor(() => expect(card).toHaveTextContent('Follow-up: Focus ring token missing'));
    expect(card).toHaveTextContent("Remind Wed 16 Dec");
    const text = card.textContent ?? "";
    expect(text.indexOf("Compare cost per checkpoint")).toBeLessThan(text.indexOf("Next action"));
    expect(card).toHaveTextContent("Next action: Ask in the design review");
  });

  it("gives a note on this PC an Edit button that opens the form on it, and no Done or Snooze", async () => {
    stubApi({ notes: [note({ id: 5, text: "A loose thought" })], due: [] });
    renderSection();
    const card = await screen.findByRole("article", { name: "Note by you, Thought" });
    const edit = await within(card).findByRole("button", { name: "Edit" });
    expect(within(card).queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
    fireEvent.click(edit);
    expect(await screen.findByLabelText("What do you want to remember?")).toHaveValue("A loose thought");
  });

  it("gives every note button a 44 px target through the shared tap token", async () => {
    stubApi({ notes: [note({ id: 5 })], due: [] });
    renderSection();
    const card = await screen.findByRole("article", { name: "Note by you, Thought" });
    expect((await within(card).findByRole("button", { name: "Edit" })).className).toMatch(/action/);
  });

  it("says No notes yet with an Add note button when there are no notes and no reminders", async () => {
    stubApi({ notes: [], due: [] });
    renderSection();
    expect(await screen.findByRole("heading", { name: "No notes yet" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    expect(await screen.findByLabelText("What do you want to remember?")).toBeInTheDocument();
  });

  it("marks the note Show in Timeline pointed at", async () => {
    stubApi({ notes: [note({ id: 9 })], due: [] });
    renderSection("/?note=9");
    const card = await screen.findByRole("article", { name: "Note by you, Thought" });
    expect(card.className).toMatch(/target/);
  });
});

describe("Due today", () => {
  const dueNote = note({ id: 6, text: "Check the 2.1 changelog", remind_at: new Date(2026, 11, 15, 8, 0).toISOString() });

  it("lists each due reminder with Done, Snooze 1 hour and Snooze to tomorrow, and sends each", async () => {
    const calls = stubApi({ notes: [dueNote], due: [dueNote] });
    renderSection();
    const section = await screen.findByRole("region", { name: "Due today" });
    expect(section).toHaveTextContent("1 reminder");
    expect(section).toHaveTextContent("Due today");
    expect(within(section).getByRole("article")).toHaveTextContent("Remind Tue 15 Dec");
    fireEvent.click(await within(section).findByRole("button", { name: "Done" }));
    fireEvent.click(within(section).getByRole("button", { name: "Snooze 1 hour" }));
    fireEvent.click(within(section).getByRole("button", { name: "Snooze to tomorrow" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(3));
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts[0].url).toBe("/api/notes/6/done");
    expect(posts[1]).toMatchObject({ url: "/api/notes/6/snooze", body: { until: "hour" } });
    expect(posts[2]).toMatchObject({ url: "/api/notes/6/snooze", body: { until: "tomorrow" } });
  });

  it("lets a remote device see the reminder but not act on it", async () => {
    stubApi({ notes: [dueNote], due: [dueNote], isLocal: false });
    renderSection();
    const section = await screen.findByRole("region", { name: "Due today" });
    expect(within(section).queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
  });

  it("is absent when nothing is due", async () => {
    stubApi({ notes: [note({ id: 8 })], due: [] });
    renderSection();
    await screen.findByRole("article", { name: "Note by you, Thought" });
    expect(screen.queryByRole("region", { name: "Due today" })).not.toBeInTheDocument();
  });
});

describe("flagging a note", () => {
  it("opens the flag dialog from a note that is not flagged", async () => {
    stubApi({ notes: [note({ id: 5, text: "A loose thought" })], due: [] });
    renderSection();
    const card = await screen.findByRole("article", { name: "Note by you, Thought" });
    fireEvent.click(await within(card).findByRole("button", { name: "Flag" }));
    const dialog = screen.getByRole("dialog", { name: "Flag this note" });
    expect(dialog).toHaveTextContent("A loose thought");
    expect(within(dialog).queryByRole("radio", { name: /Hand over/ })).toBeNull();
  });

  it("shows a flagged note's kind and status, linked to its trail, with no Flag button", async () => {
    const flagged = note({ id: 5, flag_follow_up: { id: 14, kind: "fix-later", status: "waiting", title: "A loose thought" } });
    stubApi({ notes: [flagged], due: [] });
    renderSection();
    const card = await screen.findByRole("article", { name: "Note by you, Thought" });
    await within(card).findByRole("button", { name: "Edit" });
    expect(within(card).getByRole("link", { name: "Flagged: Fix later · Waiting" })).toHaveAttribute("href", "/?view=followups&followup=14");
    expect(within(card).queryByRole("button", { name: "Flag" })).toBeNull();
  });

  it("gives a remote device no Flag button", async () => {
    stubApi({ notes: [note({ id: 5 })], due: [], isLocal: false });
    renderSection();
    const card = await screen.findByRole("article", { name: "Note by you, Thought" });
    expect(within(card).queryByRole("button", { name: "Flag" })).toBeNull();
  });
});

describe("the Flag button of a note", () => {
  it("is a quiet button without underline, with its tooltip", async () => {
    stubApi({ notes: [note({})], due: [] });
    renderSection();
    const flag = await screen.findByRole("button", { name: "Flag" });
    expect(flag.className).toMatch(/plain/);
    expect(flag).not.toHaveAttribute("title");
    expect(flag).toHaveAccessibleDescription("Opens the flag dialog for this note. Next, choose Fix later or Bookmark.");
  });
});
