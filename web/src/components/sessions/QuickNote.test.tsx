import type { ReactElement } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import { QuickNote, TimelineNoteBar, useSessionNote } from "./QuickNote";

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | undefined;
}

const NOTE = { id: 9, kind: "thought", text: "t", session_id: null, issue_id: null, next_action: "", remind_at: null, done_at: null, created_at: "", updated_at: "" };

function stubApi(isLocal = true): Call[] {
  const calls: Call[] = [];
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url: input, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (input === "/api/meta") return json({ refreshed_at: null, is_local: isLocal, remote_mode: { enabled: false } });
      if (input === "/api/notes" && method === "POST") return json({ note: NOTE }, 201);
      if (input.startsWith("/api/notes/") && method === "DELETE") return json({ deleted: 9 });
      if (input.startsWith("/api/notes/") && method === "PATCH") return json({ note: NOTE });
      if (input.startsWith("/api/transcripts")) return json({ items: [], total: 0, options: {} });
      if (input === "/api/issues") return json({ issues: [] });
      if (input === "/api/repo-targets") return json({ targets: [] });
      return json({});
    }),
  );
  return calls;
}

function wrap(node: ReactElement) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const posts = (calls: Call[]) => calls.filter((call) => call.url === "/api/notes" && call.method === "POST");

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true;
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("QuickNote", () => {
  it("shows the type chips and Save only while typing, with Thought chosen", () => {
    stubApi();
    wrap(<QuickNote label="Quick note" />);
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Quick note"), { target: { value: "Compare the cost" } });
    expect(screen.getByRole("radio", { name: "Thought" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Log" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("saves a Thought on Enter, empties the field and offers Add details and Undo", async () => {
    const calls = stubApi();
    wrap(<QuickNote label="Quick note" />);
    const field = screen.getByLabelText("Quick note");
    fireEvent.change(field, { target: { value: "Compare the cost" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);

    expect(await screen.findByText(/^Saved as a Thought at \d\d:\d\d\.$/)).toBeInTheDocument();
    expect(posts(calls)[0].body).toEqual({ text: "Compare the cost", kind: "thought" });
    expect(field).toHaveValue("");
    expect(screen.getByRole("button", { name: "Add details" })).toBeInTheDocument();
  });

  it("saves the chosen type and ties the note to its session", async () => {
    const calls = stubApi();
    wrap(<QuickNote label="Note on Mock" session={{ id: "mock-1", title: "Mock" }} />);
    fireEvent.change(screen.getByLabelText("Note on Mock"), { target: { value: "Ring ships in 2.2" } });
    fireEvent.click(screen.getByRole("radio", { name: "Log" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/^Saved as a Log at/)).toBeInTheDocument();
    expect(posts(calls)[0].body).toEqual({ text: "Ring ships in 2.2", kind: "log", session_id: "mock-1" });
  });

  it("says nothing was saved on Enter with an empty field", async () => {
    const calls = stubApi();
    wrap(<QuickNote label="Quick note" />);
    fireEvent.submit(screen.getByLabelText("Quick note").closest("form") as HTMLFormElement);
    expect(await screen.findByText("Write something first. Nothing was saved.")).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
  });

  it("Undo deletes the note and removes the line", async () => {
    const calls = stubApi();
    wrap(<QuickNote label="Quick note" />);
    const field = screen.getByLabelText("Quick note");
    fireEvent.change(field, { target: { value: "Compare the cost" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));

    await waitFor(() => expect(screen.queryByText(/^Saved as/)).not.toBeInTheDocument());
    expect(calls.some((c) => c.url === "/api/notes/9" && c.method === "DELETE")).toBe(true);
  });

  it("uses the same rounded field style as the other inputs", () => {
    stubApi();
    wrap(<QuickNote label="Quick note" />);
    expect(screen.getByLabelText("Quick note")).toHaveClass("field");
  });

  it("Add details opens the form on the saved note, keeps it, and Save note edits it in place", async () => {
    const calls = stubApi();
    wrap(<QuickNote label="Quick note" />);
    const field = screen.getByLabelText("Quick note");
    fireEvent.change(field, { target: { value: "Compare the cost" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    fireEvent.click(await screen.findByRole("button", { name: "Add details" }));

    // The form opened from Add details is titled Add note, like the one from the Add note button.
    expect(await screen.findByRole("heading", { name: "Add note" })).toBeInTheDocument();
    const text = await screen.findByLabelText("What do you want to remember?");
    expect(text).toHaveValue("t");
    fireEvent.change(screen.getByLabelText("Next action (optional)"), { target: { value: "Ask the team" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/notes/9" && c.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.body).toMatchObject({ next_action: "Ask the team", session_id: null, issue_id: null, remind_on: null });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(posts(calls)).toHaveLength(1);
  });

  it("Cancel on Add details leaves the saved note alone", async () => {
    const calls = stubApi();
    wrap(<QuickNote label="Quick note" />);
    const field = screen.getByLabelText("Quick note");
    fireEvent.change(field, { target: { value: "Compare the cost" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    fireEvent.click(await screen.findByRole("button", { name: "Add details" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByLabelText("What do you want to remember?")).not.toBeInTheDocument());
    expect(calls.some((c) => c.method === "DELETE" || c.method === "PATCH")).toBe(false);
  });

  it("opens the form instead of saving when the chosen type is Issue", async () => {
    const calls = stubApi();
    wrap(<QuickNote label="Quick note" />);
    const field = screen.getByLabelText("Quick note");
    fireEvent.change(field, { target: { value: "Icons differ" } });
    fireEvent.click(screen.getByRole("radio", { name: "Issue" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByLabelText("Repo")).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
  });
});

function CardWithNote() {
  const note = useSessionNote({ id: "mock-1", title: "Mock" });
  return (
    <div>
      {note.button}
      {note.field}
    </div>
  );
}

describe("Add note entries", () => {
  it("shows the Timeline bar with Add note on this PC, and Add note opens the form", async () => {
    stubApi();
    wrap(<TimelineNoteBar />);
    fireEvent.click(await screen.findByRole("button", { name: "Add note" }));
    expect(await screen.findByLabelText("What do you want to remember?")).toBeInTheDocument();
  });

  it("opens the quick field tied to the session from a card's Add note button", async () => {
    stubApi();
    wrap(<CardWithNote />);
    fireEvent.click(await screen.findByRole("button", { name: "Add note on Mock" }));
    expect(screen.getByLabelText("Note on Mock")).toBeInTheDocument();
  });

  it("shows no note controls on a remote device", async () => {
    const calls = stubApi(false);
    wrap(
      <>
        <TimelineNoteBar />
        <CardWithNote />
      </>,
    );
    await waitFor(() => expect(calls.some((c) => c.url === "/api/meta")).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("button", { name: /Add note/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Quick note")).not.toBeInTheDocument();
  });
});
