import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import { NoteForm, type NoteFormProps } from "./NoteForm";

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | undefined;
}

const NOTE = { id: 7, kind: "log", text: "t", session_id: null, issue_id: null, next_action: "", remind_at: null, done_at: null, created_at: "", updated_at: "" };

function stubApi(opts: { failCreate?: boolean } = {}): Call[] {
  const calls: Call[] = [];
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url: input, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (input.startsWith("/api/transcripts")) {
        return json({ items: [{ session_id: "mock-1", title: "Release ui-library 2.1" }], total: 1, options: {} });
      }
      if (input === "/api/issues") return json({ issues: [{ id: 4, title: "Focus ring token missing", status: "open" }] });
      if (input === "/api/repo-targets") {
        return json({ targets: [{ id: "r1", label: "the-ledger", kind: "project", path: "C:\\mock\\the-ledger", project_path: "C:\\mock\\the-ledger" }] });
      }
      if (input === "/api/notes" && method === "POST") {
        return opts.failCreate ? json({ detail: "boom" }, 500) : json({ note: NOTE }, 201);
      }
      if (input.startsWith("/api/notes/") && method === "DELETE") return json({ deleted: 7 });
      return json({});
    }),
  );
  return calls;
}

function renderForm(props: Partial<NoteFormProps> = {}) {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <NoteForm onClose={onClose} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onClose;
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

describe("NoteForm", () => {
  it("shows the hint of each type", () => {
    stubApi();
    renderForm();
    expect(screen.getByText(/A loose idea/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Log" }));
    expect(screen.getByText(/A dated entry/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Issue" }));
    expect(screen.getByText(/added to Issues as Open/)).toBeInTheDocument();
  });

  it("blocks an empty text, focuses the field and saves nothing", async () => {
    const calls = stubApi();
    renderForm();
    fireEvent.change(screen.getByLabelText("Next action (optional)"), { target: { value: "Call back" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    expect(await screen.findByText("Write something first. A note can't be empty.")).toBeInTheDocument();
    expect(screen.getByLabelText("What do you want to remember?")).toHaveFocus();
    expect(screen.getByLabelText("Next action (optional)")).toHaveValue("Call back");
    expect(posts(calls)).toHaveLength(0);
  });

  it("blocks a past reminder day, keeps the text and saves nothing", async () => {
    const calls = stubApi();
    renderForm();
    fireEvent.change(screen.getByLabelText("What do you want to remember?"), { target: { value: "Check the changelog" } });
    fireEvent.change(screen.getByLabelText("Reminder day"), { target: { value: "2020-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    expect(await screen.findByText("Pick today or a later day.")).toBeInTheDocument();
    expect(screen.getByLabelText("What do you want to remember?")).toHaveValue("Check the changelog");
    expect(posts(calls)).toHaveLength(0);
  });

  it("asks for a repo on an Issue note and keeps the other fields", async () => {
    const calls = stubApi();
    renderForm();
    fireEvent.click(screen.getByRole("radio", { name: "Issue" }));
    fireEvent.change(screen.getByLabelText("What do you want to remember?"), { target: { value: "Icons differ in size" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    expect(await screen.findByText("Choose a repo. A note of type Issue needs one.")).toBeInTheDocument();
    expect(screen.getByLabelText("What do you want to remember?")).toHaveValue("Icons differ in size");
    expect(posts(calls)).toHaveLength(0);

    await screen.findByRole("option", { name: "the-ledger" });
    fireEvent.change(screen.getByLabelText("Repo"), { target: { value: "the-ledger" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0].body).toMatchObject({ kind: "issue", repo: "the-ledger", text: "Icons differ in size" });
  });

  it("fills the date from a chip and clears the chip when a date is typed", () => {
    stubApi();
    renderForm();
    const tomorrow = screen.getByRole("button", { name: "Tomorrow" });
    fireEvent.click(tomorrow);
    expect(tomorrow).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Reminder day")).not.toHaveValue("");
    fireEvent.change(screen.getByLabelText("Reminder day"), { target: { value: "2099-01-05" } });
    expect(tomorrow).toHaveAttribute("aria-pressed", "false");
  });

  it("saves, says what was saved with Show in Timeline and Undo, and Undo deletes the note", async () => {
    const calls = stubApi();
    const onClose = renderForm({ initial: { sessionId: "mock-1" }, sessionTitle: "Release ui-library 2.1" });
    fireEvent.click(screen.getByRole("radio", { name: "Log" }));
    fireEvent.change(screen.getByLabelText("What do you want to remember?"), { target: { value: "Dark ring ships in 2.2" } });
    await screen.findByRole("option", { name: "Focus ring token missing" });
    fireEvent.change(screen.getByLabelText("Tag to an issue (optional)"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Reminder day"), { target: { value: "2099-12-16" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    const toast = await screen.findByRole("status");
    expect(toast).toHaveTextContent('Saved Log on Release ui-library 2.1, tagged to "Focus ring token missing". Reminder: Wed 16 Dec.');
    expect(posts(calls)[0].body).toMatchObject({ kind: "log", session_id: "mock-1", issue_id: 4, remind_on: "2099-12-16" });
    expect(within(toast).getByRole("button", { name: "Show in Timeline" })).toBeInTheDocument();
    fireEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/notes/7" && c.method === "DELETE")).toBe(true));
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the form open and offers Retry when the save fails", async () => {
    const calls = stubApi({ failCreate: true });
    const onClose = renderForm();
    fireEvent.change(screen.getByLabelText("What do you want to remember?"), { target: { value: "Keep me" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    const toast = await screen.findByRole("status");
    expect(toast).toHaveTextContent("Couldn't save the note. Your text is still in the form. Try again.");
    expect(screen.getByLabelText("What do you want to remember?")).toHaveValue("Keep me");
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(toast).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
  });
});
