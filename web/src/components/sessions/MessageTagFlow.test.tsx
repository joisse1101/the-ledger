import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../api/queryClient";
import type { FlaggedIssue, MessageFlag } from "../../api/types";
import { MessagesSection } from "./MessagesSection";

function issue(id: number, title: string, evidence_count: number): FlaggedIssue {
  return {
    id, kind: "issue", title, description: "", repo: "the-ledger", status: "open", created_at: "2026-12-14T09:00:00Z",
    updated_at: "2026-12-14T09:00:00Z", issue_url: "", sessions: [], found_in: null, evidence: [], evidence_count, notes: [], added_by_user: false, next_action: "",
  };
}

interface World {
  flag: MessageFlag | null;
  issues: FlaggedIssue[];
  failTag: boolean;
  calls: { url: string; method: string; body: unknown }[];
}

/** A tiny stateful server: one message, its flag, and two issues. */
function stubWorld(over: Partial<World> = {}): World {
  const world: World = {
    flag: null, issues: [issue(1, "Widget tests need port 8501 to be free", 4), issue(2, "Focus ring token missing", 1)],
    failTag: false, calls: [], ...over,
  };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      world.calls.push({ url: input, method, body });
      if (input.startsWith("/api/sessions/mock-1/messages")) {
        const message = { index: 0, entry_uuid: "u0", block_position: 0, role: "assistant", kind: "tool_result", time: new Date(2026, 11, 15, 2, 38).toISOString(), text: "Address already in use: 127.0.0.1:8501", truncated: false, flag: world.flag };
        return json({ messages: [message], offset: 0, next_offset: 1, has_more: false, flagged_total: world.flag ? 1 : 0 });
      }
      if (input === "/api/issues") return json({ issues: world.issues });
      if (input === "/api/repo-targets") return json({ targets: [] });
      if (input === "/api/sessions/mock-1/message-flags" && method === "POST") {
        world.flag = { id: 5, issue_id: null, issue_title: null, note: body.note, evidence_note: "" };
        return json({ flag: { id: 5, session_id: "mock-1", message_index: 0, issue_id: null, issue_title: null }, issue: null }, 201);
      }
      if (input === "/api/message-flags/5/issue" && method === "PUT") {
        if (world.failTag) return json({ detail: "no" }, 500);
        const target = world.issues.find((item) => item.id === body.issue_id) as FlaggedIssue;
        world.flag = { id: 5, issue_id: target.id, issue_title: target.title, note: world.flag?.note, evidence_note: body.evidence_note };
        return json({ flag: world.flag });
      }
      if (input === "/api/message-flags/5/issue" && method === "DELETE") {
        world.flag = { id: 5, issue_id: null, issue_title: null, note: world.flag?.note, evidence_note: "" };
        return json({ flag: world.flag });
      }
      return json({});
    }),
  );
  return world;
}

function renderSection() {
  const onShowIssue = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MessagesSection sessionId="mock-1" sessionTitle="Flaky widget startup test" focusIndex={null} canChange onShowIssue={onShowIssue} onShowIssues={vi.fn()} />
    </QueryClientProvider>,
  );
  return onShowIssue;
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute("open", "");
  };
});
afterEach(() => vi.unstubAllGlobals());

async function openPickerFromDialog() {
  fireEvent.click(await screen.findByRole("button", { name: /Flag this message/ }));
  fireEvent.change(await screen.findByLabelText("What did you notice?"), { target: { value: "Same port error." } });
  fireEvent.click(screen.getByRole("button", { name: "Tag to an existing issue instead" }));
  return screen.findByRole("heading", { name: "Tag to an issue" });
}

describe("tagging a message to an existing issue", () => {
  it("flags first as a bookmark, then tags it, and says what the issue now holds", async () => {
    const world = stubWorld();
    const onShowIssue = renderSection();
    await openPickerFromDialog();
    // One dialog at a time: the flag dialog is gone.
    expect(screen.queryByRole("heading", { name: "Flag an issue" })).toBeNull();
    fireEvent.click(await screen.findByRole("radio", { name: /Widget tests need port/ }));
    expect((screen.getByLabelText("Note on this evidence") as HTMLTextAreaElement).value).toBe("Same port error.");
    fireEvent.click(screen.getByRole("button", { name: "Add as evidence" }));

    expect(await screen.findByText('Added as evidence to "Widget tests need port 8501 to be free". It now has 5 evidence items.')).toBeInTheDocument();
    const writes = world.calls.filter((c) => c.method !== "GET" && c.url !== "/api/repo-targets");
    expect(writes.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/sessions/mock-1/message-flags", "PUT /api/message-flags/5/issue"]);
    expect(writes[0].body).toMatchObject({ index: 0, ending: "bookmark", note: "Same port error." });
    expect(writes[1].body).toEqual({ issue_id: 1, evidence_note: "Same port error." });
    fireEvent.click(screen.getByRole("button", { name: "Show issue" }));
    expect(onShowIssue).toHaveBeenCalledWith(1);
  });

  it("keeps the flag when the tag fails and retries only the tag", async () => {
    const world = stubWorld({ failTag: true });
    renderSection();
    await openPickerFromDialog();
    fireEvent.click(await screen.findByRole("radio", { name: /Focus ring/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add as evidence" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The flag is kept. Try again.");

    world.failTag = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText('Added as evidence to "Focus ring token missing". It now has 2 evidence items.')).toBeInTheDocument();
    expect(world.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(world.calls.filter((c) => c.method === "PUT")).toHaveLength(2);
  });

  it("Raise a new issue goes back to the flag dialog", async () => {
    stubWorld({ issues: [] });
    renderSection();
    await openPickerFromDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Raise a new issue" }));
    expect(await screen.findByRole("heading", { name: "Flag an issue" })).toBeInTheDocument();
  });

  it("changes the issue and removes the flag from the issue from the pressed panel", async () => {
    const world = stubWorld({ flag: { id: 5, issue_id: 1, issue_title: "Widget tests need port 8501 to be free", note: "Same port error.", evidence_note: "Same port error." } });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: /^Flagged: Widget tests/ }));
    fireEvent.click(screen.getByRole("button", { name: "Change issue" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Focus ring/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add as evidence" }));
    expect(await screen.findByText('Added as evidence to "Focus ring token missing". It now has 2 evidence items.')).toBeInTheDocument();
    expect(world.calls.some((c) => c.method === "PUT" && JSON.stringify(c.body) === JSON.stringify({ issue_id: 2, evidence_note: "Same port error." }))).toBe(true);
    expect(world.calls.some((c) => c.method === "POST")).toBe(false);

    fireEvent.click(await screen.findByRole("button", { name: /^Flagged: Focus ring/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remove from issue" }));
    expect(await screen.findByText("Removed from the issue. The flag is kept.")).toBeInTheDocument();
    await waitFor(() => expect(world.calls.some((c) => c.method === "DELETE" && c.url === "/api/message-flags/5/issue")).toBe(true));
    expect(await screen.findByRole("button", { name: "Flagged. No issue yet" })).toBeInTheDocument();
  });
});
