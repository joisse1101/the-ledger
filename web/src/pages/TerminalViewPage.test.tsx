import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { LiveSession } from "../api/types";
import { TerminalViewPage } from "./TerminalViewPage";

// jsdom has no IndexedDB: an in-memory stand-in for the device key store (nothing paired).
vi.mock("../api/deviceStorage", () => ({
  indexedDbDeviceStorage: { load: async () => null, save: async () => {}, clear: async () => {} },
}));

// jsdom draws no canvas, so xterm and its fit add-on are replaced by recorders.
const terminals = vi.hoisted(() => {
  class FakeTerminal {
    static all: FakeTerminal[] = [];
    cols = 100;
    rows = 30;
    write = vi.fn();
    open = vi.fn();
    focus = vi.fn();
    dispose = vi.fn();
    loadAddon = vi.fn();
    typed: ((data: string) => void) | null = null;
    constructor(readonly options: Record<string, unknown> = {}) {
      FakeTerminal.all.push(this);
    }
    onData(callback: (data: string) => void) {
      this.typed = callback;
      return { dispose: vi.fn() };
    }
  }
  class FakeFit {
    static all: FakeFit[] = [];
    fit = vi.fn();
    constructor() {
      FakeFit.all.push(this);
    }
  }
  return { FakeTerminal, FakeFit };
});
vi.mock("@xterm/xterm", () => ({ Terminal: terminals.FakeTerminal }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: terminals.FakeFit }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  binaryType = "";
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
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
  receive(data: string | ArrayBuffer) {
    this.onmessage?.({ data });
  }
}

const REMOTE_OFF = { enabled: false, expires_at: null, state: "off", step: null, reason: null };

let ticketStatus = 200;
let resize: (() => void) | null = null;
// The Claude session the terminals row names (null until known) and the sessions /api/live lists.
let claudeSessionId: string | null = null;
let liveSessions: Partial<LiveSession>[] = [];

const liveRow = (): Partial<LiveSession> => ({ session_id: "claude-1", auto_approve: false, auto_approve_by: null });

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubEnvironment(narrow: boolean) {
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: !narrow,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      if (input === "/api/meta") {
        return json({ refreshed_at: null, is_local: true, remote_mode: REMOTE_OFF, relay_hook_seen: true });
      }
      if (input === "/api/terminals") return json({ sessions: [{ id: "s1", label: "ledger", session_id: claudeSessionId }] });
      if (input === "/api/live") return json({ sessions: liveSessions });
      if (input === "/api/sessions/claude-1/auto-approve") return json({ detail: "Remote mode is not ready" }, 403);
      if (input === "/api/terminals/s1/ticket") {
        return ticketStatus === 200 ? json({ ticket: "tick", expires_at: 1 }) : json({ detail: "no such terminal session" }, 404);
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

const sentFrames = (socket: FakeSocket) => socket.send.mock.calls.map(([text]) => JSON.parse(text as string));

beforeEach(() => {
  ticketStatus = 200;
  claudeSessionId = null;
  liveSessions = [];
  resize = null;
  FakeSocket.all = [];
  terminals.FakeTerminal.all = [];
  terminals.FakeFit.all = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("TerminalViewPage", () => {
  it("opens the socket on the page's origin with a fresh ticket and sends the size once open", async () => {
    renderView();

    const socket = await openSocket();

    expect(socket.url).toBe(`ws://${window.location.host}/api/terminals/s1/ws?ticket=tick`);
    expect(socket.binaryType).toBe("arraybuffer");
    expect(sentFrames(socket)).toEqual([{ type: "resize", cols: 100, rows: 30 }]);
    expect(await screen.findByRole("status")).toHaveTextContent("Connected");
  });

  it("writes binary output frames to the terminal as bytes", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(new Uint8Array([104, 105]).buffer));

    const written = terminals.FakeTerminal.all[0].write.mock.calls[0][0] as Uint8Array;
    expect(Array.from(written)).toEqual([104, 105]);
  });

  it("sends what the user types as an input frame", async () => {
    renderView();
    const socket = await openSocket();

    act(() => terminals.FakeTerminal.all[0].typed?.("ls\r"));

    expect(sentFrames(socket)).toContainEqual({ type: "input", data: "ls\r" });
  });

  it("sends its size before what the user types, so the device in use sets the size", async () => {
    renderView();
    const socket = await openSocket();

    act(() => terminals.FakeTerminal.all[0].typed?.("x"));

    expect(sentFrames(socket).slice(-2)).toEqual([
      { type: "resize", cols: 100, rows: 30 },
      { type: "input", data: "x" },
    ]);
  });

  it("sends its size again when the terminal is focused", async () => {
    renderView();
    const socket = await openSocket();
    const before = sentFrames(socket).length;

    fireEvent.focusIn(screen.getByTestId("terminal-screen"));

    expect(sentFrames(socket)).toHaveLength(before + 1);
    expect(sentFrames(socket).at(-1)).toEqual({ type: "resize", cols: 100, rows: 30 });
  });

  it("fits the terminal and sends the new size when its container resizes", async () => {
    renderView();
    const socket = await openSocket();
    const term = terminals.FakeTerminal.all[0];
    term.cols = 60;
    term.rows = 20;

    act(() => resize?.());

    expect(terminals.FakeFit.all[0].fit.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(sentFrames(socket).at(-1)).toEqual({ type: "resize", cols: 60, rows: 20 });
  });

  it("shows the exit code and stops sending keystrokes after an exit frame", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(JSON.stringify({ type: "exit", code: 3, ended_at: "2026-11-23T10:30:00" })));
    act(() => terminals.FakeTerminal.all[0].typed?.("x"));

    expect(await screen.findByText(/The session ended \(exit code 3\)/)).toBeInTheDocument();
    expect(sentFrames(socket).some((frame) => frame.type === "input")).toBe(false);
  });

  it("announces the exit notice as a status", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(JSON.stringify({ type: "exit", code: 0, ended_at: "2026-11-23T10:30:00" })));

    const notices = await screen.findAllByRole("status");
    expect(notices.some((node) => node.textContent?.includes("The session ended"))).toBe(true);
  });

  it("names the terminal container as a group that is not a tab stop", async () => {
    renderView();
    await openSocket();

    const screenNode = screen.getByRole("group", { name: "Terminal output" });
    expect(screenNode).toBe(screen.getByTestId("terminal-screen"));
    expect(screenNode).not.toHaveAttribute("tabindex");
    expect(screen.queryByRole("log")).toBeNull();
  });

  it("turns on xterm's screen reader mode", async () => {
    renderView();
    await openSocket();

    expect(terminals.FakeTerminal.all[0].options.screenReaderMode).toBe(true);
  });

  it("shows the server's reason on a closed frame and reconnects with a new ticket", async () => {
    renderView();
    const socket = await openSocket();

    act(() => socket.receive(JSON.stringify({ type: "closed", reason: "Remote mode turned off" })));
    act(() => socket.onclose?.());

    expect(await screen.findByRole("alert")).toHaveTextContent("Disconnected: Remote mode turned off");

    expect(screen.getByRole("button", { name: "Reconnect" })).toHaveClass("button-primary");
    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));

    await waitFor(() => expect(FakeSocket.all).toHaveLength(2));
    expect(terminals.FakeTerminal.all).toHaveLength(2);
  });

  it("has one primary button on a phone: Send while open, Reconnect once closed", async () => {
    renderView(true);
    const socket = await openSocket();

    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toHaveClass("button-primary"));
    expect(document.querySelectorAll(".button-primary")).toHaveLength(1);

    act(() => socket.receive(JSON.stringify({ type: "closed", reason: "Remote mode turned off" })));
    act(() => socket.onclose?.());

    expect(await screen.findByRole("button", { name: "Reconnect" })).toHaveClass("button-primary");
    expect(screen.getByRole("button", { name: "Send" })).not.toHaveClass("button-primary");
    expect(document.querySelectorAll(".button-primary")).toHaveLength(1);
  });

  it("says the connection was lost when the socket drops without a status frame", async () => {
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

  it("closes the socket and disposes the terminal on unmount", async () => {
    const { unmount } = renderView();
    const socket = await openSocket();

    unmount();

    expect(socket.close).toHaveBeenCalled();
    expect(terminals.FakeTerminal.all[0].dispose).toHaveBeenCalled();
  });

  it("offers the extra keys on a phone and sends their bytes", async () => {
    renderView(true);
    const socket = await openSocket();

    const keys: [string, string][] = [
      ["Esc", "\x1b"],
      ["Tab", "\t"],
      ["Shift-Tab", "\x1b[Z"],
      ["Ctrl-C", "\x03"],
      ["Left", "\x1b[D"],
      ["Down", "\x1b[B"],
      ["Up", "\x1b[A"],
      ["Right", "\x1b[C"],
      ["Page Up", "\x1b[5~"],
      ["Page Down", "\x1b[6~"],
    ];
    const group = screen.getByRole("group", { name: "Extra keys" });
    const order = within(group)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(order).toEqual(keys.map(([name]) => name));
    for (const [name] of keys) fireEvent.click(screen.getByRole("button", { name }));

    const inputs = sentFrames(socket).filter((frame) => frame.type === "input");
    expect(inputs).toEqual(keys.map(([, data]) => ({ type: "input", data })));

    // Each key is preceded by a resize frame, as a typed key is.
    const frames = sentFrames(socket);
    frames.forEach((frame, index) => {
      if (frame.type === "input") expect(frames[index - 1]?.type).toBe("resize");
    });
  });

  it("has no extra keys row on a wide screen", async () => {
    renderView(false);
    await openSocket();

    expect(screen.queryByRole("group", { name: "Extra keys" })).not.toBeInTheDocument();
  });

  describe("text box", () => {
    const BOX = "Text to send to the terminal";
    const inputFrames = (socket: FakeSocket) => sentFrames(socket).filter((frame) => frame.type === "input");

    it("sends the text and then Enter as separate input frames, and empties the box", async () => {
      renderView(true);
      const socket = await openSocket();
      const box = screen.getByLabelText(BOX);

      fireEvent.change(box, { target: { value: "fix the tests" } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));

      expect(inputFrames(socket)).toEqual([
        { type: "input", data: "fix the tests" },
        { type: "input", data: "\r" },
      ]);
      expect(box).toHaveValue("");
    });

    it("sends on Enter in the box like Send does", async () => {
      renderView(true);
      const socket = await openSocket();

      fireEvent.change(screen.getByLabelText(BOX), { target: { value: "ls" } });
      fireEvent.submit(screen.getByLabelText(BOX).closest("form") as HTMLFormElement);

      expect(inputFrames(socket)).toEqual([
        { type: "input", data: "ls" },
        { type: "input", data: "\r" },
      ]);
    });

    it("Insert sends the text without Enter and empties the box", async () => {
      renderView(true);
      const socket = await openSocket();
      const box = screen.getByLabelText(BOX);

      fireEvent.change(box, { target: { value: "src/" } });
      fireEvent.click(screen.getByRole("button", { name: "Insert without Enter" }));

      expect(inputFrames(socket)).toEqual([{ type: "input", data: "src/" }]);
      expect(box).toHaveValue("");
    });

    it("gives the Insert button a tooltip saying it does not press Enter", async () => {
      renderView(true);
      await openSocket();

      expect(screen.getByRole("button", { name: "Insert without Enter" })).toHaveAttribute(
        "title",
        "Insert the text without pressing Enter",
      );
    });

    it("Insert does nothing when the box is empty", async () => {
      renderView(true);
      const socket = await openSocket();

      fireEvent.click(screen.getByRole("button", { name: "Insert without Enter" }));

      expect(inputFrames(socket)).toEqual([]);
    });

    it("sends only the final text once when the user edits before sending", async () => {
      renderView(true);
      const socket = await openSocket();
      const box = screen.getByLabelText(BOX);

      fireEvent.change(box, { target: { value: "tesst" } });
      fireEvent.change(box, { target: { value: "tess" } });
      fireEvent.change(box, { target: { value: "test" } });
      fireEvent.click(screen.getByRole("button", { name: "Insert without Enter" }));

      expect(inputFrames(socket)).toEqual([{ type: "input", data: "test" }]);
    });

    it("sends Enter alone when the box is empty", async () => {
      renderView(true);
      const socket = await openSocket();

      fireEvent.click(screen.getByRole("button", { name: "Send" }));

      expect(inputFrames(socket)).toEqual([{ type: "input", data: "\r" }]);
    });

    it("sends the size before each input frame and keeps focus in the box", async () => {
      renderView(true);
      const socket = await openSocket();
      const box = screen.getByLabelText(BOX);

      fireEvent.change(box, { target: { value: "x" } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));

      const frames = sentFrames(socket);
      frames.forEach((frame, index) => {
        if (frame.type === "input") expect(frames[index - 1]?.type).toBe("resize");
      });
      expect(box).toHaveFocus();
    });

    it("disables the box and its buttons until the connection is open", async () => {
      renderView(true);
      await waitFor(() => expect(FakeSocket.all).toHaveLength(1));

      expect(screen.getByLabelText(BOX)).toBeDisabled();
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Insert without Enter" })).toBeDisabled();

      act(() => FakeSocket.all[0].open());

      expect(screen.getByLabelText(BOX)).toBeEnabled();
      expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    });

    it("disables the box and its buttons after the session exits", async () => {
      renderView(true);
      const socket = await openSocket();

      act(() => socket.receive(JSON.stringify({ type: "exit", code: 0, ended_at: "2026-11-23T10:30:00" })));

      await waitFor(() => expect(screen.getByLabelText(BOX)).toBeDisabled());
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Insert without Enter" })).toBeDisabled();
    });

    it("disables the box and its buttons after a disconnect", async () => {
      renderView(true);
      const socket = await openSocket();

      act(() => socket.onclose?.());

      await waitFor(() => expect(screen.getByLabelText(BOX)).toBeDisabled());
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    });

    it("has no text box on a wide screen", async () => {
      renderView(false);
      await openSocket();

      expect(screen.queryByLabelText(BOX)).not.toBeInTheDocument();
    });
  });

  describe("the auto-approve switch", () => {
    it("shows in the header for a session that is live", async () => {
      claudeSessionId = "claude-1";
      liveSessions = [liveRow()];
      renderView();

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
});
