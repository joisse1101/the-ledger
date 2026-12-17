import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { LiveSession, TerminalHistoryEntry } from "../api/types";
import { TerminalViewPage } from "./TerminalViewPage";

// jsdom has no IndexedDB: an in-memory stand-in for the device key store (nothing paired).
vi.mock("../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

const REMOTE_OFF = { enabled: false, expires_at: null, state: "off", step: null, reason: null };
const TODAY = new Date().toISOString();

let ticketStatus = 200;
let claudeSessionId: string | null = null;
let liveSessions: Partial<LiveSession>[] = [];
// Terminals rows besides s1 (the page's own), as the list route returns them.
let otherTerminalRows: object[] = [];
// Extra fields of the page's own row s1 (origin, model, worktree, cwd ...).
let ownRowFields: object = {};
// The history pages the server holds, newest page first, keyed by the `before` cursor it is asked for.
let historyPages: Record<string, { entries: TerminalHistoryEntry[]; next_before: number | null }> = {};
let historyRequests: string[] = [];
// The DELETE requests the page sent to end a session.
let endRequests: string[] = [];
// The session ids the page asked to resume.
let resumeRequests: string[] = [];
// What the task output route returns for a task id; a missing id answers 404.
let taskOutputs: Record<string, { text: string; truncated: boolean; source: string }> = {};
// What the pending-decision route returns for the main conversation (null: nothing waits).
let pendingDecision: object | null = null;
// The changed files the changes route returns, and whether the window is medium (640 to 1023 px) not wide.
let changedFiles: object[] = [];
let mediumWidth = false;
// The width-class listeners the page registered, so a test can resize the window.
let mediaListeners: Array<() => void> = [];
// The running and limit counts the list route returns, and how the start-fresh route answers.
let listCounts: object = {};
let startFreshRequests: object[] = [];
let startFreshAnswer: { status: number; body: object } = { status: 200, body: { id: "s2" } };

const liveRow = (): Partial<LiveSession> => ({
  session_id: "claude-1",
  status: "your-turn", status_label: "Your turn", status_raw: "idle", waiting_for: "", quiet_minutes: null,
  last_message: "",
  pending_decision: null,
  auto_approve: false,
  auto_approve_by: null,
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubEnvironment(narrow: boolean) {
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: narrow ? false : mediumWidth && query.includes("1024") ? false : true,
    media: query,
    addEventListener: (_type: string, listener: () => void) => mediaListeners.push(listener),
    removeEventListener: (_type: string, listener: () => void) => {
      mediaListeners = mediaListeners.filter((l) => l !== listener);
    },
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input === "/api/meta") {
        return json({ refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: true });
      }
      if (input === "/api/terminals") {
        return json({ sessions: [{ id: "s1", label: "ledger", session_id: claudeSessionId, ...ownRowFields }, ...otherTerminalRows], ...listCounts });
      }
      if (input === "/api/terminals/s1/start-fresh" && init?.method === "POST") {
        startFreshRequests.push(JSON.parse(init.body as string));
        return json(startFreshAnswer.body, startFreshAnswer.status);
      }
      if (input === "/api/live") return json({ sessions: liveSessions });
      if (input === "/api/terminals/s1" && init?.method === "DELETE") {
        endRequests.push(input);
        return json({ id: "s1" });
      }
      if (input === "/api/terminals/resume" && init?.method === "POST") {
        resumeRequests.push(JSON.parse(init.body as string).session_id);
        return json({ id: "s2" });
      }
      if (input.startsWith("/api/terminals/s1/tasks/")) {
        const taskId = decodeURIComponent(input.split("/")[5]);
        return taskOutputs[taskId] ? json(taskOutputs[taskId]) : json({ detail: "no such task" }, 404);
      }
      if (input === "/api/terminals/s1/changes") {
        return json({ available: true, reason: null, base_commit_short: null, files: changedFiles, truncated: false });
      }
      if (input.startsWith("/api/terminals/s1/changes/diff?")) {
        return json({
          available: true, reason: null, path: "src/app.py", binary: false, truncated: false,
          hunks: [[{ kind: "added", old_no: null, new_no: 1, text: "added line" }]],
        });
      }
      if (input.endsWith("/pending-decision")) return json({ pending_decision: pendingDecision });
      if (input === "/api/sessions/claude-1/auto-approve") return json({ detail: "Remote mode is not ready" }, 403);
      if (input === "/api/terminals/s1/ticket") {
        return ticketStatus === 200 ? json({ ticket: "tick", expires_at: 1 }) : json({ detail: "no such terminal session" }, 404);
      }
      if (input.startsWith("/api/terminals/s1/history?")) {
        const params = new URLSearchParams(input.split("?")[1]);
        historyRequests.push(input);
        return json(historyPages[params.get("before") ?? "newest"] ?? { entries: [], next_before: null });
      }
      return json({ detail: "unexpected" }, 500);
    }),
  );
}

function renderView(narrow = false) {
  stubEnvironment(narrow);
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/terminals/s1"]}>
        <Routes>
          <Route path="/terminals/:id" element={<TerminalViewPage />} />
          <Route path="/" element={<div>home page</div>} />
          <Route path="/terminals/s2" element={<div>resumed page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openSocket(): Promise<FakeSocket> {
  await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
  const socket = FakeSocket.all[0];
  act(() => socket.open());
  return socket;
}

const status = (state: "idle" | "busy" | "exited" = "idle", extra: object = {}) => ({
  type: "status",
  state,
  claude_session_id: "claude-1",
  permission_mode: "default",
  slash_commands: ["compact", "cost"],
  ...extra,
});
const event = (seq: number, message: object) => ({ type: "event", seq, message });
const assistantText = (seq: number, text: string, uuid?: string) =>
  event(seq, { kind: "AssistantMessage", content: [{ text }], uuid });
const sentFrames = (socket: FakeSocket) => socket.send.mock.calls.map(([text]) => JSON.parse(text as string));
const feed = () => screen.getByRole("log", { name: "Conversation with Claude" });

beforeEach(() => {
  ticketStatus = 200;
  claudeSessionId = null;
  liveSessions = [];
  otherTerminalRows = [];
  ownRowFields = {};
  historyPages = {};
  historyRequests = [];
  endRequests = [];
  resumeRequests = [];
  taskOutputs = {};
  pendingDecision = null;
  changedFiles = [];
  mediumWidth = false;
  mediaListeners = [];
  listCounts = {};
  startFreshRequests = [];
  startFreshAnswer = { status: 200, body: { id: "s2" } };
  FakeSocket.all = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("TerminalViewPage connection", () => {
  it("opens the socket on the page's origin with a fresh ticket", async () => {
    renderView();

    const socket = await openSocket();

    expect(socket.url).toBe(`ws://${window.location.host}/api/terminals/s1/ws?ticket=tick`);
    expect(await screen.findByText(/Connected/)).toBeInTheDocument();
  });

  it("uses no terminal screen", async () => {
    renderView();
    await openSocket();

    expect(screen.queryByTestId("terminal-screen")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Extra keys" })).not.toBeInTheDocument();
  });

  it("replaces the message box with the Resume bar after an exit frame", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive({ type: "exit", code: 0, ended_at: "2026-11-23T10:30:00", ended_by: null, crash_tool: null }));

    expect(await screen.findByText("This session has ended.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Message Claude" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
    expect(screen.queryByText(/The session ended/)).not.toBeInTheDocument();
  });

  it("replaces the message box when the status frame says the session exited", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(status("exited")));

    expect(screen.queryByRole("textbox", { name: "Message Claude" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  });

  it("explains the disabled Resume button when the session id is not known yet", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(status("exited", { claude_session_id: null })));

    const resume = screen.getByRole("button", { name: "Resume" });
    expect(resume).toBeDisabled();
    expect(resume).toHaveAttribute("title", "This session's id isn't known yet.");
  });

  it("shows the server's reason on a closed frame and reconnects with a new ticket and fresh history", async () => {
    renderView();
    const socket = await openSocket();
    await waitFor(() => expect(historyRequests).toHaveLength(1));

    act(() => socket.receive({ type: "closed", reason: "Remote mode turned off" }));
    act(() => socket.onclose?.());

    expect(await screen.findByRole("alert")).toHaveTextContent("Disconnected: Remote mode turned off");
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));

    await waitFor(() => expect(FakeSocket.all).toHaveLength(2));
    await waitFor(() => expect(historyRequests).toHaveLength(2));
  });

  it("says the connection was lost when the socket drops without a frame", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.onclose?.());

    expect(await screen.findByRole("alert")).toHaveTextContent("The connection was lost.");
  });

  it("shows why no ticket could be had", async () => {
    ticketStatus = 404;
    renderView();

    expect(await screen.findByRole("alert")).toHaveTextContent("no such terminal session");
    expect(FakeSocket.all).toHaveLength(0);
  });

  it("closes the socket on unmount", async () => {
    const { unmount } = renderView();
    const socket = await openSocket();

    unmount();

    expect(socket.close).toHaveBeenCalled();
  });

  it("shows the server's message when it refuses what was sent", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive({ type: "error", message: "the session has ended" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("the session has ended");
  });
});

describe("TerminalViewPage conversation", () => {
  it("shows the newest 200 history entries first, oldest to newest, with author and a date break", async () => {
    historyPages.newest = {
      entries: [
        { role: "user", kind: "text", text: "run the tests", timestamp: TODAY, uuid: "u1" },
        { role: "assistant", kind: "text", text: "All pass", timestamp: TODAY, uuid: "u2" },
      ],
      next_before: null,
    };
    renderView();

    expect(await screen.findByText("run the tests")).toBeInTheDocument();
    expect(historyRequests[0]).toBe("/api/terminals/s1/history?limit=200");
    const text = feed().textContent ?? "";
    expect(text.indexOf("run the tests")).toBeLessThan(text.indexOf("All pass"));
    expect(within(feed()).getByText("You")).toBeInTheDocument();
    expect(within(feed()).getByText("Claude")).toBeInTheDocument();
    expect(within(feed()).getByText(/^Today, /)).toBeInTheDocument();
  });

  it("loads earlier entries in front of the newest ones with the before cursor", async () => {
    historyPages.newest = { entries: [{ role: "user", kind: "text", text: "newer", timestamp: TODAY, uuid: "n" }], next_before: 40 };
    historyPages["40"] = { entries: [{ role: "user", kind: "text", text: "older", timestamp: TODAY, uuid: "o" }], next_before: null };
    renderView();
    await screen.findByText("newer");
    expect(screen.getByText("Showing the last 200 messages")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load earlier" }));

    await screen.findByText("older");
    expect(historyRequests[1]).toBe("/api/terminals/s1/history?limit=200&before=40");
    const text = feed().textContent ?? "";
    expect(text.indexOf("older")).toBeLessThan(text.indexOf("newer"));
    expect(screen.queryByRole("button", { name: "Load earlier" })).not.toBeInTheDocument();
    expect(screen.queryByText("Showing the last 200 messages")).not.toBeInTheDocument();
  });

  it("removes the window line after one load while still earlier entries exist, and keeps the button", async () => {
    historyPages.newest = { entries: [{ role: "user", kind: "text", text: "newer", timestamp: TODAY, uuid: "n" }], next_before: 40 };
    historyPages["40"] = { entries: [{ role: "user", kind: "text", text: "older", timestamp: TODAY, uuid: "o" }], next_before: 10 };
    renderView();
    await screen.findByText("newer");

    fireEvent.click(screen.getByRole("button", { name: "Load earlier" }));

    await screen.findByText("older");
    expect(screen.queryByText("Showing the last 200 messages")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load earlier" })).toBeInTheDocument();
  });

  it("shows neither the window line nor the button for a short session", async () => {
    historyPages.newest = {
      entries: Array.from({ length: 150 }, (_, index) => ({
        role: "user" as const,
        kind: "text" as const,
        text: `message ${index}`,
        timestamp: TODAY,
        uuid: `m${index}`,
      })),
      next_before: null,
    };
    renderView();
    await screen.findByText("message 149");

    expect(screen.queryByText("Showing the last 200 messages")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load earlier" })).not.toBeInTheDocument();
  });

  it("loads earlier entries when the log is scrolled to the top", async () => {
    historyPages.newest = { entries: [{ role: "user", kind: "text", text: "newer", timestamp: TODAY, uuid: "n" }], next_before: 7 };
    renderView();
    await screen.findByText("newer");

    fireEvent.scroll(feed());

    await waitFor(() => expect(historyRequests).toHaveLength(2));
    expect(historyRequests[1]).toContain("before=7");
  });

  it("shows live replies after the history, in order", async () => {
    historyPages.newest = { entries: [{ role: "user", kind: "text", text: "saved question", timestamp: TODAY, uuid: "u1" }], next_before: null };
    renderView();
    const socket = await openSocket();
    await screen.findByText("saved question");

    act(() => socket.receive(status()));
    act(() => socket.receive(assistantText(1, "first live", "a1")));
    act(() => socket.receive(assistantText(2, "second live", "a2")));

    const text = feed().textContent ?? "";
    expect(text.indexOf("saved question")).toBeLessThan(text.indexOf("first live"));
    expect(text.indexOf("first live")).toBeLessThan(text.indexOf("second live"));
  });

  it("shows a message that repeats one saved a moment ago", async () => {
    historyPages.newest = {
      entries: [{ role: "user", kind: "text", text: "continue", timestamp: new Date(Date.now() - 60_000).toISOString(), uuid: "u1" }],
      next_before: null,
    };
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    await within(feed()).findByText("continue");

    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "continue" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });

    expect(within(feed()).getAllByText("continue")).toHaveLength(2);
  });

  it("shows the task bar when a tasks frame arrives, and none for an empty list", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    expect(screen.queryByRole("button", { name: /background task/ })).not.toBeInTheDocument();

    act(() => socket.receive({ type: "tasks", tasks: [], omitted: 0 }));
    expect(screen.queryByRole("button", { name: /background task/ })).not.toBeInTheDocument();

    const running = {
      id: "t1", name: "test-runner", description: "Run the suite", state: "running", end_status: null,
      started_at: 1_700_000_000, ended_at: null, last_tool: null, summary: null, output_file: null, unfinished: false,
    };
    act(() => socket.receive({ type: "tasks", tasks: [running], omitted: 0 }));

    expect(screen.getByRole("button", { name: /1 background task/ })).toBeInTheDocument();
  });

  it("shows an entry once when it is in the history and arrives live with the same uuid", async () => {
    historyPages.newest = { entries: [{ role: "assistant", kind: "text", text: "same reply", timestamp: TODAY, uuid: "a1" }], next_before: null };
    renderView();
    const socket = await openSocket();
    await screen.findByText("same reply");

    act(() => socket.receive(assistantText(1, "same reply", "a1")));

    expect(screen.getAllByText("same reply")).toHaveLength(1);
  });

  it("shows an event once when the replay on reconnect repeats its sequence number", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(assistantText(1, "replayed")));
    act(() => socket.receive(assistantText(1, "replayed")));

    expect(screen.getAllByText("replayed")).toHaveLength(1);
  });

  it("shows a tool call as a collapsed card that expands, and a failed command open", async () => {
    renderView();
    const socket = await openSocket();

    act(() =>
      socket.receive(event(1, { kind: "AssistantMessage", content: [{ id: "e", name: "Edit", input: { file_path: "a.ts" } }, { id: "b", name: "Bash", input: { command: "npm test" } }] })),
    );
    act(() => socket.receive(event(2, { kind: "UserMessage", content: [{ tool_use_id: "e", content: "edit done" }] })));
    act(() => socket.receive(event(3, { kind: "UserMessage", content: [{ tool_use_id: "b", content: "1 failed", is_error: true }] })));

    const edit = screen.getByRole("button", { name: /Edit/ });
    expect(edit).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Bash/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("1 failed")).toBeInTheDocument();
    fireEvent.click(edit);
    expect(screen.getByText("edit done")).toBeInTheDocument();
  });

  it("shows a message of an unknown kind as an unsupported entry", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(event(1, { kind: "FutureMessage" })));

    expect(screen.getByText(/Unsupported entry \(FutureMessage\)/)).toBeInTheDocument();
  });

  it("shows the user's own message at once when sent, and sends it as a send frame", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));

    fireEvent.change(screen.getByRole("textbox", { name: "Message Claude" }), { target: { value: "fix the test" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(sentFrames(socket)).toEqual([{ type: "send", id: expect.stringMatching(/^[A-Za-z0-9_-]{1,64}$/), text: "fix the test" }]);
    expect(within(feed()).getByText("fix the test")).toBeInTheDocument();
  });

  it("shows an error frame that names a message under that message only, not as a page alert", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    fireEvent.change(screen.getByRole("textbox", { name: "Message Claude" }), { target: { value: "fix the test" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    const { id } = sentFrames(socket)[0] as { id: string };

    act(() => socket.receive({ type: "error", message: "the session has ended", id }));

    expect(within(feed()).getByRole("status")).toHaveTextContent("Not sent. the session has ended");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("fails the newest pending message and shows the page error for an error frame with no id", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    fireEvent.change(screen.getByRole("textbox", { name: "Message Claude" }), { target: { value: "first one" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Message Claude" }), { target: { value: "second one" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    act(() => socket.receive({ type: "error", message: "the session has ended" }));

    expect(screen.getByRole("alert")).toHaveTextContent("the session has ended");
    const notSent = within(feed()).getAllByRole("status");
    expect(notSent).toHaveLength(1);
    expect(notSent[0]).toHaveTextContent("Not sent. the session has ended");
    expect(notSent[0].closest("div")?.parentElement).toHaveTextContent("second one");
  });

  it("sends nothing for a message over 100 KB", async () => {
    renderView();
    const socket = await openSocket();

    fireEvent.change(screen.getByRole("textbox", { name: "Message Claude" }), { target: { value: "x".repeat(100 * 1024 + 1) } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(sentFrames(socket)).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent("larger than 100 KB");
  });

  it("has no Stop button while the session works", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status("busy")));

    await screen.findByRole("button", { name: "End session" });
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  });

  describe("End session", () => {
    const ends = () => endRequests;
    const openEndDialog = async () => {
      const socket = await openSocket();
      act(() => socket.receive(status("busy")));
      fireEvent.click(await screen.findByRole("button", { name: "End session" }));
      return socket;
    };

    it("asks first and calls the end route only after the user confirms", async () => {
      renderView();
      await openEndDialog();

      const dialog = screen.getByRole("dialog", { name: "End this session?", hidden: true });
      expect(dialog).toHaveTextContent("The session closes and Claude does nothing more. You can resume it later.");
      expect(ends()).toEqual([]);

      fireEvent.click(within(dialog).getByRole("button", { name: "End session", hidden: true }));

      await waitFor(() => expect(ends()).toEqual(["/api/terminals/s1"]));
    });

    it("calls nothing when the user cancels", async () => {
      renderView();
      await openEndDialog();

      const dialog = screen.getByRole("dialog", { name: "End this session?", hidden: true });
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel", hidden: true }));

      expect(ends()).toEqual([]);
      expect(dialog).not.toHaveAttribute("open");
    });

    it("keeps the page open and shows Ended after the host's exit frame", async () => {
      renderView();
      const socket = await openEndDialog();
      const dialog = screen.getByRole("dialog", { name: "End this session?", hidden: true });
      fireEvent.click(within(dialog).getByRole("button", { name: "End session", hidden: true }));
      await waitFor(() => expect(dialog).not.toHaveAttribute("open"));

      act(() => socket.receive({ type: "exit", code: 0 }));

      await waitFor(() => expect(screen.getAllByRole("status").some((n) => n.textContent === "Ended")).toBe(true));
      expect(screen.queryByRole("button", { name: "End session" })).not.toBeInTheDocument();
    });

    it("shows as a bottom sheet on a phone and as a centred card elsewhere", async () => {
      renderView(true);
      await openEndDialog();
      expect(screen.getByRole("dialog", { name: "End this session?", hidden: true }).className).toMatch(/sheet/);
    });

    it("is not a bottom sheet on a wide screen", async () => {
      renderView(false);
      await openEndDialog();
      expect(screen.getByRole("dialog", { name: "End this session?", hidden: true }).className).not.toMatch(/sheet/);
    });
  });

  it("lists the commands from the status frame and shows the mode, and sends a set_mode frame", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status("idle", { permission_mode: "acceptEdits" })));

    fireEvent.change(screen.getByRole("textbox", { name: "Message Claude" }), { target: { value: "/co" } });
    expect(within(screen.getByRole("group", { name: "Commands" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["/compact", "/cost"]);
    expect(screen.getAllByRole("status").some((node) => node.textContent?.includes("Accept edits"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^Permissions:/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Plan/ }));

    expect(sentFrames(socket)).toEqual([{ type: "set_mode", mode: "plan" }]);
  });

  it("has a / Commands chip on a phone", async () => {
    renderView(true);
    const socket = await openSocket();
    act(() => socket.receive(status()));

    expect(screen.getByRole("button", { name: "/ Commands" })).toBeInTheDocument();
  });
});

describe("TerminalViewPage on a phone and after /clear", () => {
  it("shows a back arrow to the Terminals list on a narrow screen", async () => {
    renderView(true);
    await openSocket();

    const back = screen.getByRole("link", { name: "Back to Terminals" });
    expect(back).toHaveAttribute("href", "/terminals");
    expect(back).toHaveClass("icon-button");
    expect(back.querySelector("svg")).not.toBeNull();
  });

  it("shows the Terminals link with its name on a wide screen", async () => {
    renderView(false);
    await openSocket();

    expect(screen.getByRole("link", { name: "← Terminals" })).toHaveAttribute("href", "/terminals");
  });

  it("shows a Conversation cleared marker and follows the new session id", async () => {
    claudeSessionId = "claude-1";
    liveSessions = [liveRow(), { ...liveRow(), session_id: "claude-2" }];
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    act(() => socket.receive(assistantText(1, "before the clear", "a1")));

    act(() => socket.receive({ type: "cleared", claude_session_id: "claude-2" }));
    act(() => socket.receive(assistantText(2, "after the clear", "a2")));

    const text = feed().textContent ?? "";
    expect(text.indexOf("before the clear")).toBeLessThan(text.indexOf("Conversation cleared"));
    expect(text.indexOf("Conversation cleared")).toBeLessThan(text.indexOf("after the clear"));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith("/api/sessions/claude-2/pending-decision", expect.anything()),
    );
  });
});

describe("the phone header", () => {
  const waitingDecision = { id: "d1", tool_name: "Bash", tool_input: {} };
  const portalRow = (id: string, sessionId: string, label: string) => ({
    id,
    origin: "portal",
    label,
    session_id: sessionId,
    status: "running",
    started_at: TODAY,
    ended_at: null,
  });

  it("names the switch button for the sessions waiting and badges their number", async () => {
    claudeSessionId = "claude-1";
    otherTerminalRows = [portalRow("s2", "claude-2", "billing"), portalRow("s3", "claude-3", "docs")];
    liveSessions = [
      { ...liveRow(), name: "ledger", git_branch: "main" },
      { ...liveRow(), session_id: "claude-2", name: "billing", pending_decision: waitingDecision },
      { ...liveRow(), session_id: "claude-3", name: "docs", pending_decision: waitingDecision },
    ];
    renderView(true);

    const button = await screen.findByRole("button", { name: "Switch terminal, 2 waiting for you" });
    expect(button).toHaveTextContent("2");
  });

  it("names the switch button plainly and shows no badge when no session waits", async () => {
    claudeSessionId = "claude-1";
    liveSessions = [liveRow()];
    renderView(true);
    await openSocket();

    const button = await screen.findByRole("button", { name: "Switch terminal" });
    expect(button.textContent).toBe("");
  });

  it("shows the worktree and the model on the second line and the branch in the details", async () => {
    claudeSessionId = "claude-1";
    liveSessions = [{ ...liveRow(), git_branch: "fix-tax-rounding" }];
    renderView(true);
    const socket = await openSocket();
    act(() =>
      socket.receive(status("idle", { permission_mode: "acceptEdits", model: "claude-opus-4-5", worktree: "fix-tax-rounding" })),
    );

    expect(await screen.findByText("fix-tax-rounding · Opus 4.5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Session details: folder, worktree, model" }));
    const details = screen.getByRole("dialog", { name: "Session details" });
    await waitFor(() => expect(details).toHaveTextContent("Branch"));
    expect(details).toHaveTextContent("Accept edits");
  });

  it("shows Project folder alone when the model and worktree are unknown", async () => {
    claudeSessionId = null;
    renderView(true);
    await openSocket();

    expect(await screen.findByText("Project folder", { selector: "span" })).toBeInTheDocument();
  });

  it("fills the header from the list row before the socket reports, then from the status frame", async () => {
    ownRowFields = {
      origin: "portal",
      cwd: "C:\\Users\\alice\\mock-billing",
      started_at: TODAY,
      model: "claude-sonnet-4-5",
      worktree: "from-the-row",
    };
    renderView(true);

    expect(await screen.findByText("from-the-row · Sonnet 4.5")).toBeInTheDocument();
    const socket = await openSocket();
    act(() => socket.receive(status("idle", { model: "claude-opus-4-5", worktree: "from-the-frame" })));

    expect(await screen.findByText("from-the-frame · Opus 4.5")).toBeInTheDocument();
  });

  it("shows the Model and Worktree chips and the folder on a wide screen", async () => {
    ownRowFields = { origin: "portal", cwd: "C:\\Users\\alice\\mock-billing", started_at: TODAY, model: "claude-opus-4-5", worktree: null };
    renderView(false);

    expect(await screen.findByText("Opus 4.5")).toBeInTheDocument();
    expect(screen.getByText("Project folder")).toBeInTheDocument();
    expect(screen.getByText(/mock-billing/)).toBeInTheDocument();
  });

  it("shows no switch button or strip on a wide screen", async () => {
    otherTerminalRows = [portalRow("s2", "claude-2", "billing")];
    renderView(false);
    await openSocket();

    expect(screen.queryByRole("button", { name: /Switch terminal/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Your terminals" })).not.toBeInTheDocument();
  });

  it("opens the Your terminals sheet from the switch button and shows the strip", async () => {
    otherTerminalRows = [portalRow("s2", "claude-2", "billing")];
    renderView(true);
    await openSocket();

    expect(await screen.findByRole("navigation", { name: "Your terminals" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Switch terminal" }));

    expect(screen.getByRole("dialog", { name: "Your terminals" })).toBeInTheDocument();
  });
});

describe("the auto-approve switch", () => {
  it("shows in the header for a session that is live", async () => {
    claudeSessionId = "claude-1";
    liveSessions = [liveRow()];
    renderView();

    expect(await screen.findByRole("switch", { name: /Auto-approve/ })).toBeInTheDocument();
  });

  it("sits under the header on a phone, so it cannot squeeze the title", async () => {
    claudeSessionId = "claude-1";
    liveSessions = [liveRow()];
    renderView(true);

    const toggle = await screen.findByRole("switch", { name: /Auto-approve/ });

    expect(toggle.closest("header")).toBeNull();
  });

  it("follows the session id the socket reports after /clear", async () => {
    claudeSessionId = "claude-1";
    liveSessions = [{ ...liveRow(), session_id: "claude-2" }];
    renderView();
    const socket = await openSocket();

    act(() => socket.receive({ type: "cleared", claude_session_id: "claude-2" }));

    expect(await screen.findByRole("switch", { name: /Auto-approve/ })).toBeInTheDocument();
  });

  it("is absent when the terminals row has no session id yet", async () => {
    claudeSessionId = null;
    liveSessions = [liveRow()];
    renderView();
    await openSocket();

    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/live", expect.anything()));
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("is absent for a session that is not in the live list (it has exited)", async () => {
    claudeSessionId = "claude-1";
    liveSessions = [];
    renderView();
    await openSocket();

    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/live", expect.anything()));
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("shows the server's message when the switch is refused", async () => {
    claudeSessionId = "claude-1";
    liveSessions = [liveRow()];
    renderView();

    fireEvent.click(await screen.findByRole("switch", { name: /Auto-approve/ }));

    expect(await screen.findByText("Remote mode is not ready")).toBeInTheDocument();
  });
});

describe("TerminalViewPage after the session ends", () => {
  const ENDED_AT = "2026-11-23T14:32:00";
  const exit = (extra: object = {}) => ({
    type: "exit",
    code: 0,
    ended_at: ENDED_AT,
    ended_by: null,
    crash_tool: null,
    ...extra,
  });

  it("shows Ended HH:MM and the exit code after the branch, with the read-only line", async () => {
    liveSessions = [{ ...liveRow(), git_branch: "main" }];
    claudeSessionId = "claude-1";
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(exit()));

    expect(await screen.findByText("Ended at 14:32.")).toBeInTheDocument();
    expect(screen.getByText("The conversation is read-only.")).toBeInTheDocument();
    expect(screen.getByText(/Ended 14:32, exit code 0/)).toBeInTheDocument();
  });

  it("says You ended it at HH:MM when the user ended the session", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(exit({ ended_by: "user" })));

    expect(await screen.findByText("You ended it at 14:32.")).toBeInTheDocument();
    expect(screen.queryByText("Ended at 14:32.")).not.toBeInTheDocument();
  });

  it("shows the crashed screen with the tool, the exit code and Show the last error", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(exit({ code: 1, ended_by: "crash", crash_tool: { tool_use_id: "b", name: "Bash", summary: "npm test" } })));

    expect(await screen.findByText("This session crashed")).toBeInTheDocument();
    expect(screen.getByText(/It exited with code 1 while running npm test\. Your files are as Claude left them\./)).toBeInTheDocument();
    expect(screen.getByText(/Crashed 14:32, exit code 1/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show the last error" })).toBeInTheDocument();
    expect(screen.queryByText("The conversation is read-only.")).not.toBeInTheDocument();
  });

  it("leaves the tool out of the crash text and hides the link when no tool ran", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(exit({ code: 1, ended_by: "crash" })));

    expect(await screen.findByText(/It exited with code 1\. Your files are as Claude left them\./)).toBeInTheDocument();
    expect(screen.queryByText(/while running/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show the last error" })).not.toBeInTheDocument();
  });

  it("opens the crashed tool's card when Show the last error is pressed", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status("busy")));
    act(() =>
      socket.receive(event(1, { kind: "AssistantMessage", content: [{ id: "e", name: "Edit", input: { file_path: "a.ts" } }, { id: "b", name: "Read", input: { file_path: "b.ts" } }] })),
    );
    act(() => socket.receive(event(2, { kind: "UserMessage", content: [{ tool_use_id: "e", content: "edit done" }] })));
    act(() => socket.receive(event(3, { kind: "UserMessage", content: [{ tool_use_id: "b", content: "partial output" }] })));
    act(() => socket.receive(exit({ code: 1, ended_by: "crash", crash_tool: { tool_use_id: "b", name: "Read", summary: "b.ts" } })));
    expect(screen.queryByText("partial output")).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "Show the last error" }));

    expect(screen.getByText("partial output")).toBeInTheDocument();
    expect(screen.queryByText("edit done")).not.toBeInTheDocument();
  });

  it("opens the crashed tool's card from saved history, and marks it Failed", async () => {
    historyPages.newest = {
      entries: [
        { role: "assistant", kind: "tool_use", name: "Read", input: '{"file_path":"b.ts"}', tool_use_id: "b", timestamp: "2026-11-23T14:00:00", uuid: "h1" },
      ],
      next_before: null,
    };
    renderView();
    const socket = await openSocket();
    await screen.findByRole("button", { name: /Read/ });
    act(() => socket.receive(exit({ code: 1, ended_by: "crash", crash_tool: { tool_use_id: "b", name: "Read", summary: "b.ts" } })));
    expect(screen.getByRole("button", { name: /Read/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Failed")).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "Show the last error" }));

    expect(screen.getByRole("button", { name: /Read/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("says Crashed in the status row of a crashed session", async () => {
    renderView(true);
    const socket = await openSocket();

    act(() => socket.receive(exit({ code: 1, ended_by: "crash" })));

    await waitFor(() => expect(screen.getAllByRole("status").some((n) => n.textContent === "Crashed")).toBe(true));
  });

  it("says Ended, not Exited, in the header state text of an ended session", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(exit({ ended_by: "user" })));

    await screen.findByText("You ended it at 14:32.");
    expect(screen.queryByText(/Exited/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("status").some((n) => /^Ended · /.test(n.textContent ?? "") || n.textContent === "Ended")).toBe(true);
  });

  it("resumes the Claude session from the Resume bar and opens the new page", async () => {
    claudeSessionId = "claude-1";
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    act(() => socket.receive(exit()));

    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));

    await waitFor(() => expect(resumeRequests).toEqual(["claude-1"]));
    expect(await screen.findByText("resumed page")).toBeInTheDocument();
  });

  it("links to Manage Sessions on a wide screen", async () => {
    renderView(false);
    const socket = await openSocket();

    act(() => socket.receive(exit()));

    expect(await screen.findByRole("link", { name: "Open in Manage Sessions" })).toHaveAttribute("href", "/sessions");
  });

  it("offers Resume alone, with no Open in Manage Sessions link, on a phone", async () => {
    renderView(true);
    const socket = await openSocket();

    act(() => socket.receive(exit()));

    expect(await screen.findByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open in Manage Sessions" })).not.toBeInTheDocument();
  });

  it("has no Stop button anywhere after the end either", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(exit()));

    await screen.findByText("This session has ended.");
    expect(screen.queryByRole("button", { name: /Stop/ })).not.toBeInTheDocument();
  });
});

describe("TerminalViewPage task view", () => {
  const backgroundTask = (id: string, extra: object = {}) => ({
    id, name: id, description: `${id} work`, state: "running", end_status: null,
    started_at: 1_700_000_000, ended_at: null, last_tool: null, summary: null, output_file: null, unfinished: false, ...extra,
  });
  const messageBox = () => screen.queryByRole("textbox", { name: "Message Claude" });

  async function openTask(tasks: object[], name: string) {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    act(() => socket.receive({ type: "tasks", tasks, omitted: 0 }));
    fireEvent.click(screen.getByRole("button", { name: /background task/ }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
    return socket;
  }

  it("opens a task from the list: the viewing line, its output and Back to main", async () => {
    taskOutputs.t1 = { text: "ran 3 tests", truncated: false, source: "file" };
    await openTask([backgroundTask("t1", { name: "test-runner" })], "test-runner");

    expect(screen.getByText(/Viewing/)).toHaveTextContent("Viewing test-runner, a background task.");
    expect(await screen.findByLabelText("Task output")).toHaveTextContent("ran 3 tests");
    expect(screen.getAllByRole("button", { name: "Back to main" }).length).toBeGreaterThan(0);
    // The conversation stays mounted, hidden, so going back finds it as it was.
    expect(screen.getByRole("log", { name: "Conversation with Claude", hidden: true })).not.toBeVisible();
  });

  it("hides the message box and quick replies, and says to go back to main", async () => {
    await openTask([backgroundTask("t1")], "t1");

    expect(messageBox()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
    expect(screen.getByText("Tasks report back to the main conversation. Go back to main to message Claude.")).toBeInTheDocument();
  });

  it("keeps the typed draft through opening a task and going back", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    fireEvent.change(messageBox() as HTMLElement, { target: { value: "half a thought" } });
    act(() => socket.receive({ type: "tasks", tasks: [backgroundTask("t1")], omitted: 0 }));
    fireEvent.click(screen.getByRole("button", { name: /background task/ }));
    fireEvent.click(screen.getByRole("button", { name: /^t1/ }));
    expect(messageBox()).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Back to main" })[0]);

    expect(messageBox()).toHaveValue("half a thought");
    expect(feed()).toBeVisible();
    expect(screen.queryByText(/Viewing/)).not.toBeInTheDocument();
  });

  it("shows End task for a running task, and 'Ending...' once pressed", async () => {
    const socket = await openTask([backgroundTask("t1")], "t1");

    fireEvent.click(screen.getByRole("button", { name: "End task t1" }));

    expect(sentFrames(socket)).toContainEqual({ type: "end_task", task_id: "t1" });
    expect(screen.getByRole("button", { name: "Ending..." })).toBeDisabled();
  });

  it("shows End task for a waiting task", async () => {
    await openTask([backgroundTask("t1", { state: "waiting" })], "t1");

    expect(screen.getByRole("button", { name: "End task t1" })).toBeInTheDocument();
  });

  it.each(["done", "failed"])("shows no End task for a %s task", async (state) => {
    await openTask([backgroundTask("t1", { state })], "t1");

    expect(screen.queryByRole("button", { name: /End task/ })).not.toBeInTheDocument();
  });

  it("shows a failed task with its cross, Failed and summary text", async () => {
    await openTask([backgroundTask("t1", { state: "failed", summary: "Exit code 1" })], "t1");

    expect(screen.getAllByText("Failed").length).toBeGreaterThan(0);
    expect(screen.getByText("Exit code 1")).toBeInTheDocument();
    expect(document.querySelector('svg[data-state="failed"]')).not.toBeNull();
  });

  it("changes the open task to Unfinished, without End task, when the session exits", async () => {
    const socket = await openTask([backgroundTask("t1")], "t1");
    expect(screen.getByRole("button", { name: "End task t1" })).toBeInTheDocument();

    act(() => socket.receive({ type: "exit", code: 0, ended_at: "2026-11-23T10:30:00", ended_by: null, crash_tool: null }));

    expect(screen.queryByRole("button", { name: /End task/ })).not.toBeInTheDocument();
    expect(screen.getAllByText("Unfinished").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  });

  it("stays readable after the session ended and shows the Resume bar back on main", async () => {
    taskOutputs.t1 = { text: "kept output", truncated: false, source: "file" };
    renderView();
    const socket = await openSocket();
    act(() => socket.receive({ type: "tasks", tasks: [backgroundTask("t1")], omitted: 0 }));
    act(() => socket.receive({ type: "exit", code: 0, ended_at: "2026-11-23T10:30:00", ended_by: null, crash_tool: null }));
    fireEvent.click(screen.getByRole("button", { name: /background task/ }));
    fireEvent.click(screen.getByRole("button", { name: /^t1/ }));

    expect(await screen.findByLabelText("Task output")).toHaveTextContent("kept output");
    expect(screen.queryByRole("button", { name: /End task/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Back to main" })[0]);
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  });

  it("hides the permission card in the task view, points to the main conversation, and keeps it answerable", async () => {
    claudeSessionId = "claude-1";
    pendingDecision = { id: "d1", tool_name: "Bash", tool_input: { command: "ls" } };
    await openTask([backgroundTask("t1")], "t1");

    expect(await screen.findByText("Claude is waiting for you in the main conversation.")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /Permission request/, hidden: true })).not.toBeVisible();

    fireEvent.click(screen.getAllByRole("button", { name: "Back to main" })[0]);

    expect(screen.getByRole("group", { name: /Permission request/ })).toBeVisible();
    expect(screen.queryByText("Claude is waiting for you in the main conversation.")).not.toBeInTheDocument();
  });

  it("shows no pointer line in the task view when nothing waits", async () => {
    claudeSessionId = "claude-1";
    await openTask([backgroundTask("t1")], "t1");

    expect(screen.queryByText("Claude is waiting for you in the main conversation.")).not.toBeInTheDocument();
  });

  it("shows only the hint and Back to main in the task view of an ended session, and the ended note on main", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive({ type: "tasks", tasks: [backgroundTask("t1")], omitted: 0 }));
    act(() => socket.receive({ type: "exit", code: 0, ended_at: "2026-11-23T10:30:00", ended_by: "user", crash_tool: null }));
    expect(screen.getByText(/The conversation is read-only/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /background task/ }));
    fireEvent.click(screen.getByRole("button", { name: /^t1/ }));

    expect(screen.queryByText(/The conversation is read-only/)).not.toBeInTheDocument();
    expect(screen.getByText("Tasks report back to the main conversation. Go back to main to message Claude.")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Back to main" })[0]);
    expect(screen.getByText(/The conversation is read-only/)).toBeInTheDocument();
  });

  it("falls back to main when the open task leaves the list", async () => {
    const socket = await openTask([backgroundTask("t1")], "t1");

    act(() => socket.receive({ type: "tasks", tasks: [], omitted: 0 }));

    expect(screen.queryByText(/Viewing/)).not.toBeInTheDocument();
    expect(messageBox()).toBeInTheDocument();
  });
});

describe("TerminalViewPage link recovery", () => {
  const heartbeat = { type: "heartbeat" };

  // The page's one-second timer and the clock are faked; the clock still moves with real time so waitFor works.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function openQuietSession(): Promise<FakeSocket> {
    renderView();
    const socket = await openSocket();
    act(() => {
      socket.receive(heartbeat);
      socket.receive(status());
    });
    return socket;
  }

  function silence(ms: number) {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  }

  it("shows no bar while frames keep arriving", async () => {
    await openQuietSession();

    expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
    expect(screen.queryByText("Can't reach this PC")).not.toBeInTheDocument();
  });

  it("shows Reconnecting after 5 seconds of silence and keeps the conversation and message box", async () => {
    await openQuietSession();

    silence(6000);

    expect(screen.getByText("Reconnecting…")).toBeInTheDocument();
    expect(screen.getByText(/Claude keeps working on the PC meanwhile\./)).toBeInTheDocument();
    expect(feed()).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message Claude" })).toBeInTheDocument();
  });

  it("shows the panel, Offline and the last seen time after a minute, and Retry opens a new socket", async () => {
    const socket = await openQuietSession();
    const lastFrame = new Date();
    const expected = lastFrame.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

    silence(61000);

    expect(screen.getByText("Can't reach this PC")).toBeInTheDocument();
    expect(screen.getByText(/It may be asleep or turned off\./)).toBeInTheDocument();
    expect((await screen.findAllByText(new RegExp(`Offline · Last seen ${expected}`))).length).toBeGreaterThan(0);
    expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
    expect(feed()).toBeInTheDocument();
    expect(socket.close).toHaveBeenCalled();

    const before = FakeSocket.all.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(before));
  });

  it("shows Reconnected. Caught up. when the link returns, then removes it after 3 seconds", async () => {
    await openQuietSession();
    silence(6000);
    await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(1));
    const next = FakeSocket.all[FakeSocket.all.length - 1];

    act(() => {
      next.open();
      next.receive(heartbeat);
      next.receive(status());
    });

    const bar = (await screen.findByText("Reconnected.")).closest("[role=status]");
    expect(bar).toHaveTextContent("Reconnected. Caught up.");
    expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
    silence(3500);
    expect(screen.queryByText(/Caught up\./)).not.toBeInTheDocument();
  });

  it("shows a reply written while away once after the link returns, and keeps the user's own message", async () => {
    historyPages.newest = { entries: [{ role: "user", kind: "text", text: "saved question", timestamp: TODAY, uuid: "u1" }], next_before: null };
    const socket = await openQuietSession();
    await screen.findByText("saved question");
    fireEvent.change(screen.getByRole("textbox", { name: "Message Claude" }), { target: { value: "my own note" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(socket.send).toHaveBeenCalled();

    silence(6000);
    await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(1));
    historyPages.newest = {
      entries: [
        { role: "user", kind: "text", text: "saved question", timestamp: TODAY, uuid: "u1" },
        { role: "assistant", kind: "text", text: "written while away", timestamp: TODAY, uuid: "a9" },
      ],
      next_before: null,
    };
    const requestsBefore = historyRequests.length;
    const next = FakeSocket.all[FakeSocket.all.length - 1];
    act(() => {
      next.open();
      next.receive(heartbeat);
      next.receive(status());
      next.receive(assistantText(1, "written while away", "a9"));
    });

    await screen.findByText("written while away");
    expect(historyRequests.length).toBeGreaterThan(requestsBefore);
    expect(within(feed()).getAllByText("written while away")).toHaveLength(1);
    expect(within(feed()).getByText("my own note")).toBeInTheDocument();
    const bar = (await screen.findByText("Reconnected.")).closest("[role=status]");
    expect(bar).toHaveTextContent("Reconnected. Caught up.");
  });

  it("shows no bar for an ended session and does not reconnect", async () => {
    const socket = await openQuietSession();
    act(() => socket.receive({ type: "exit", code: 0, ended_at: "2026-11-23T10:30:00", ended_by: null, crash_tool: null }));

    silence(70000);

    expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
    expect(screen.queryByText("Can't reach this PC")).not.toBeInTheDocument();
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("keeps the Disconnected notice for a closed frame and shows no bar", async () => {
    const socket = await openQuietSession();
    act(() => socket.receive({ type: "closed", reason: "Remote mode turned off" }));

    silence(70000);

    expect(screen.getByRole("alert")).toHaveTextContent("Disconnected: Remote mode turned off");
    expect(screen.queryByText("Can't reach this PC")).not.toBeInTheDocument();
  });

  it("shows the connection state without any server banner when only the socket is silent", async () => {
    await openQuietSession();

    silence(6000);

    expect(screen.getByText("Reconnecting…")).toBeInTheDocument();
    expect(screen.queryByText(/Can't reach the server/)).not.toBeInTheDocument();
  });
});

describe("TerminalViewPage view tabs", () => {
  const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name}`) });
  const changedFile = (path: string) => ({ path, added: 1, deleted: 0, binary: false, committed: false });
  const backgroundTask = {
    id: "t1", name: "t1", description: "t1 work", state: "running", end_status: null,
    started_at: 1_700_000_000, ended_at: null, last_tool: null, summary: null, output_file: null, unfinished: false,
  };

  it("offers Chat, Split and Changes on a wide screen, with Split selected", async () => {
    renderView();
    await openSocket();

    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Chat", "Split", "Changes"]);
    expect(tab("Split")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("changes-view")).toBeInTheDocument();
    expect(feed()).toBeVisible();
  });

  it.each([
    ["narrow", true, false],
    ["medium", false, true],
  ])("offers only Chat and Changes on a %s screen, with Chat selected", async (_name, narrow, medium) => {
    mediumWidth = medium;
    renderView(narrow);
    await openSocket();

    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Chat", "Changes"]);
    expect(tab("Chat")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("changes-view")).not.toBeInTheDocument();
  });

  it("shows Chat when the window narrows with Split selected, and Split again when it widens", async () => {
    renderView();
    await openSocket();

    mediumWidth = true;
    act(() => mediaListeners.forEach((listener) => listener()));
    expect(tab("Chat")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /^Split/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId("changes-view")).not.toBeInTheDocument();

    mediumWidth = false;
    act(() => mediaListeners.forEach((listener) => listener()));
    expect(tab("Split")).toHaveAttribute("aria-selected", "true");
  });

  it("shows Changes alone, hiding the conversation and the message box but keeping them mounted", async () => {
    renderView();
    await openSocket();

    fireEvent.click(tab("Changes"));

    expect(screen.getByTestId("changes-view")).toBeInTheDocument();
    expect(screen.getByRole("log", { name: "Conversation with Claude", hidden: true })).not.toBeVisible();
    expect(screen.getByRole("textbox", { name: "Message Claude", hidden: true })).not.toBeVisible();
  });

  it("shows the file count on Changes and leaves it off at zero", async () => {
    changedFiles = [changedFile("a.ts"), changedFile("b.ts")];
    renderView();
    await openSocket();

    expect(await screen.findByLabelText("2 changed files")).toHaveTextContent("2");
  });

  it("shows no badge while no file changed", async () => {
    renderView();
    await openSocket();

    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/terminals/s1/changes", expect.anything()));
    expect(screen.queryByLabelText(/changed file/)).not.toBeInTheDocument();
  });

  it("tells a waiting prompt from the Changes-only view and goes back to Chat from its button", async () => {
    claudeSessionId = "claude-1";
    pendingDecision = { kind: "permission", tool_name: "Bash", tool_input: {} };
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    fireEvent.click(tab("Changes"));

    fireEvent.click(await screen.findByRole("button", { name: "Go to Chat" }));

    expect(tab("Chat")).toHaveAttribute("aria-selected", "true");
    expect(feed()).toBeVisible();
  });

  it("leaves the open task when a tab is chosen", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(status()));
    act(() => socket.receive({ type: "tasks", tasks: [backgroundTask], omitted: 0 }));
    fireEvent.click(screen.getByRole("button", { name: /background task/ }));
    fireEvent.click(screen.getByRole("button", { name: /^t1/ }));
    expect(screen.getByText(/Viewing/)).toBeInTheDocument();

    fireEvent.click(tab("Changes"));

    expect(screen.queryByText(/Viewing/)).not.toBeInTheDocument();
    expect(tab("Changes")).toHaveAttribute("aria-selected", "true");
  });

  describe("Ask Claude and Review in Changes", () => {
    const box = () => screen.getByRole("textbox", { name: "Message Claude", hidden: true }) as HTMLTextAreaElement;
    const editCall = (socket: FakeSocket) =>
      act(() =>
        socket.receive(
          event(1, {
            kind: "AssistantMessage",
            content: [{ id: "e", name: "Edit", input: { file_path: "src/app.py", old_string: "old", new_string: "new" } }],
          }),
        ),
      );

    it("goes from Changes to Chat and puts the file in the message box", async () => {
      changedFiles = [changedFile("src/app.py")];
      renderView(true);
      const socket = await openSocket();
      act(() => socket.receive(status()));
      fireEvent.click(tab("Changes"));

      fireEvent.click(await screen.findByRole("button", { name: "Ask Claude" }));

      expect(tab("Chat")).toHaveAttribute("aria-selected", "true");
      expect(box()).toBeVisible();
      expect(box()).toHaveValue("About src/app.py: ");
      expect(box()).toHaveFocus();
    });

    it("keeps a draft and adds the file on a new line", async () => {
      changedFiles = [changedFile("src/app.py")];
      renderView(true);
      const socket = await openSocket();
      act(() => socket.receive(status()));
      fireEvent.change(box(), { target: { value: "Please check" } });
      fireEvent.click(tab("Changes"));

      fireEvent.click(await screen.findByRole("button", { name: "Ask Claude" }));

      expect(box()).toHaveValue("Please check\nAbout src/app.py: ");
    });

    it("hides Ask Claude once the session ended", async () => {
      changedFiles = [changedFile("src/app.py")];
      renderView(true);
      const socket = await openSocket();
      act(() => socket.receive(status("exited")));
      fireEvent.click(tab("Changes"));

      await screen.findByTestId("changes-view");
      expect(screen.queryByRole("button", { name: "Ask Claude" })).not.toBeInTheDocument();
    });

    it("opens Changes with the edited file's entry from an edit card on a phone", async () => {
      changedFiles = [changedFile("src/app.py"), changedFile("src/other.py")];
      renderView(true);
      const socket = await openSocket();
      act(() => socket.receive(status()));
      editCall(socket);
      fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));

      fireEvent.click(screen.getByRole("button", { name: "Review in Changes" }));

      expect(tab("Changes")).toHaveAttribute("aria-selected", "true");
      expect(await screen.findByRole("button", { name: /src\/app\.py/ })).toHaveAttribute("aria-expanded", "true");
      expect((await screen.findAllByText("added line")).length).toBeGreaterThan(0);
    });

    it("opens the entry for an edit card whose file_path is absolute under the session folder", async () => {
      ownRowFields = { origin: "portal", cwd: "C:\\Users\\alice\\mock-billing" };
      changedFiles = [changedFile("src/app.py"), changedFile("src/other.py")];
      renderView(true);
      const socket = await openSocket();
      act(() => socket.receive(status()));
      act(() =>
        socket.receive(
          event(1, {
            kind: "AssistantMessage",
            content: [
              {
                id: "e",
                name: "Edit",
                input: { file_path: "c:\\users\\alice\\mock-billing\\src\\app.py", old_string: "old", new_string: "new" },
              },
            ],
          }),
        ),
      );
      fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
      // Entries start open, so a match shows as the page scrolling that entry into view.
      const scrolled: Element[] = [];
      Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
        scrolled.push(this);
      };
      try {
        fireEvent.click(screen.getByRole("button", { name: "Review in Changes" }));
        await screen.findByRole("button", { name: /src\/app\.py/ });

        await waitFor(() => expect(scrolled.map((el) => el.getAttribute("data-path"))).toEqual(["src/app.py"]));
      } finally {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    });

    it("opens Split from an edit card on a wide screen, and refreshes the list for a file it lacks", async () => {
      changedFiles = [];
      renderView();
      const socket = await openSocket();
      act(() => socket.receive(status()));
      editCall(socket);
      fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
      changedFiles = [changedFile("src/app.py")];

      fireEvent.click(screen.getByRole("button", { name: "Review in Changes" }));

      expect(tab("Split")).toHaveAttribute("aria-selected", "true");
      expect(await screen.findByRole("button", { name: /src\/app\.py/ })).toHaveAttribute("aria-expanded", "true");
    });
  });
});

describe("TerminalViewPage when the session's folder was removed", () => {
  const missing = (extra: object = {}) => status("idle", { folder_missing: true, ...extra });
  const backgroundTask = (id: string, extra: object = {}) => ({
    id, name: id, description: `${id} work`, state: "running", end_status: null,
    started_at: 1_700_000_000, ended_at: null, last_tool: null, summary: null, output_file: null, unfinished: false, ...extra,
  });
  const messageBox = () => screen.queryByRole("textbox", { name: "Message Claude" });
  const startButton = () => screen.getByRole("button", { name: "Start fresh in the project folder" });

  it("shows the heading, the explanation and the button in place of the message box", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(missing()));

    expect(await screen.findByRole("heading", { name: "The folder this session worked in was removed" })).toBeInTheDocument();
    expect(screen.getByText(/Starting fresh opens a new empty session in the project folder; this conversation stays here, read-only/)).toBeInTheDocument();
    expect(startButton()).toBeEnabled();
    expect(messageBox()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
  });

  it("shows no panel while the folder is there", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(status()));

    expect(screen.queryByRole("button", { name: "Start fresh in the project folder" })).not.toBeInTheDocument();
    expect(messageBox()).toBeInTheDocument();
  });

  it("shows the panel from the list row's flag before the socket reports", async () => {
    ownRowFields = { origin: "portal", folder_missing: true };
    renderView();

    expect(await screen.findByRole("button", { name: "Start fresh in the project folder" })).toBeInTheDocument();
  });

  it("shows the Worktree missing chip for a session that ran in a worktree", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(missing({ worktree: "mock-tree" })));

    expect(await screen.findByText("Worktree missing")).toBeInTheDocument();
    expect(screen.queryByText("Folder missing")).not.toBeInTheDocument();
  });

  it("shows the Folder missing chip for a session in the project folder", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(missing({ worktree: null })));

    expect(await screen.findByText("Folder missing")).toBeInTheDocument();
    expect(screen.queryByText("Worktree missing")).not.toBeInTheDocument();
  });

  it("puts the chip in the header's second line on a phone", async () => {
    renderView(true);
    const socket = await openSocket();

    act(() => socket.receive(missing({ worktree: "mock-tree", model: "claude-opus-4-5" })));

    const chip = await screen.findByText("Worktree missing");
    expect(chip.parentElement).toHaveTextContent("Worktree missing mock-tree · Opus 4.5");
    expect(chip.querySelector("svg")).not.toBeNull();
  });

  it("shows the panel, not the Resume bar, once the session has ended", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(status("exited", { folder_missing: true })));

    expect(await screen.findByRole("button", { name: "Start fresh in the project folder" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
    expect(screen.queryByText("This session has ended.")).not.toBeInTheDocument();
  });

  it("keeps the conversation readable and End session working", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(assistantText(1, "the last answer")));
    act(() => socket.receive(missing()));

    expect(within(feed()).getByText("the last answer")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "End session" }));
    const dialog = await screen.findByRole("dialog", { name: "End this session?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "End session" }));
    await waitFor(() => expect(endRequests).toHaveLength(1));
  });

  it("starts fresh without a path and opens the new session", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(missing()));

    fireEvent.click(await screen.findByRole("button", { name: "Start fresh in the project folder" }));

    expect(await screen.findByText("resumed page")).toBeInTheDocument();
    expect(startFreshRequests).toHaveLength(1);
    expect(Object.keys(startFreshRequests[0]).sort()).toEqual(["cols", "rows"]);
  });

  it("disables the button with the limit sentence at the limit", async () => {
    listCounts = { running: 4, max_running: 4 };
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(missing()));

    const button = await screen.findByRole("button", { name: "Start fresh in the project folder" });

    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAttribute("title", "You have reached the limit of running sessions. End one to start another.");
    expect(screen.getByText("You have reached the limit of running sessions. End one to start another.")).toBeInTheDocument();
  });

  it("shows That folder no longer exists instead of the button when the project folder is gone", async () => {
    startFreshAnswer = { status: 422, body: { detail: "That folder no longer exists.", reason: "folder_missing" } };
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(missing()));

    fireEvent.click(await screen.findByRole("button", { name: "Start fresh in the project folder" }));

    expect(await screen.findByText("That folder no longer exists")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start fresh in the project folder" })).not.toBeInTheDocument();
  });

  it("explains the gone state with the designed sentence and a warning icon", async () => {
    startFreshAnswer = { status: 422, body: { detail: "That folder no longer exists.", reason: "folder_missing" } };
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(missing()));

    fireEvent.click(await screen.findByRole("button", { name: "Start fresh in the project folder" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("That folder no longer exists");
    expect(alert).toHaveTextContent("It may have been moved or deleted. Pick another project, or try again.");
    expect(alert.querySelector("svg")).not.toBeNull();
  });

  it("shows the shared limit sentence and keeps the button enabled when the server refuses with its limit", async () => {
    startFreshAnswer = { status: 409, body: { detail: "The terminal limit is reached.", reason: "limit" } };
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(missing()));

    fireEvent.click(await screen.findByRole("button", { name: "Start fresh in the project folder" }));

    expect(await screen.findByText("You have reached the limit of running sessions. End one to start another.")).toBeInTheDocument();
    expect(screen.queryByText("The terminal limit is reached.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start fresh in the project folder" })).toBeEnabled();
  });

  it("shows a running task as Unfinished and offers no End task", async () => {
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(missing()));
    act(() => socket.receive({ type: "tasks", tasks: [backgroundTask("t1")], omitted: 0 }));

    fireEvent.click(await screen.findByRole("button", { name: /background task/ }));
    fireEvent.click(screen.getByRole("button", { name: /^t1/ }));

    expect(screen.getAllByText("Unfinished").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /End task/ })).not.toBeInTheDocument();
  });

  it("lists a failed task and opens it with its output in a read-only session", async () => {
    taskOutputs.t1 = { text: "build failed here", truncated: false, source: "file" };
    renderView();
    const socket = await openSocket();
    act(() => socket.receive(missing()));
    act(() => socket.receive({ type: "tasks", tasks: [backgroundTask("t1", { state: "failed", summary: "Exit code 1" })], omitted: 0 }));

    fireEvent.click(await screen.findByRole("button", { name: /background task/ }));
    fireEvent.click(screen.getByRole("button", { name: /^t1/ }));

    expect(screen.getByText("Exit code 1")).toBeInTheDocument();
    expect(await screen.findByLabelText("Task output")).toHaveTextContent("build failed here");
    expect(screen.getAllByText("Failed").length).toBeGreaterThan(0);
    expect(screen.queryByText("Unfinished")).not.toBeInTheDocument();
  });

  it("shows Files unavailable in the Changes tab", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(missing()));

    expect(await screen.findByText("Files unavailable")).toBeInTheDocument();
  });
});
