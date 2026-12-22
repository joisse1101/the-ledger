import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { Note } from "../../api/types";
import { NotesSection } from "./NotesSection";

const NOW = new Date(2026, 11, 15, 8, 30);

function note(over: Partial<Note>): Note {
  return {
    id: 1, kind: "thought", text: "Compare cost per checkpoint", session_id: null, issue_id: null, next_action: "Ask in the design review",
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
      if (input === "/api/issues") return json({ issues: [{ id: 4, title: "Focus ring token missing" }] });
      return json({ note: api.due[0] ?? null });
    }),
  );
  return calls;
}

function renderSection(url = "/") {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <NotesSection sessionTitles={{ "mock-1": "Release ui-library 2.1" }} now={NOW} />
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
  it("draws a note by you with its next action first, session, issue and reminder", async () => {
    const log = note({ id: 2, kind: "log", session_id: "mock-1", issue_id: 4, remind_at: new Date(2026, 11, 16, 8, 0).toISOString() });
    stubApi({ notes: [log], due: [] });
    renderSection();
    const card = await screen.findByRole("article", { name: "Note by you, Log" });
    expect(card).toHaveTextContent("Note by you");
    expect(card).toHaveTextContent("Session: Release ui-library 2.1");
    await waitFor(() => expect(card).toHaveTextContent('Issue: Focus ring token missing'));
    expect(card).toHaveTextContent("Remind Wed 16 Dec");
    const text = card.textContent ?? "";
    expect(text.indexOf("Next action")).toBeLessThan(text.indexOf("Compare cost per checkpoint"));
  });

  it("shows no card for an Issue note, which shows under Issues", async () => {
    stubApi({ notes: [note({ id: 3, kind: "issue" }), note({ id: 4, text: "A loose thought" })], due: [] });
    renderSection();
    await screen.findByText("A loose thought");
    expect(screen.getAllByRole("article")).toHaveLength(1);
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
    fireEvent.click(within(section).getByRole("button", { name: "Done" }));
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
