import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { fetchTerminalTicket } from "../api/queries";
import {
  CAUGHT_UP_SHOW_MS,
  RECONNECTING_AFTER_MS,
  RETRY_EVERY_MS,
  UNREACHABLE_AFTER_MS,
  useTerminalSession,
} from "./useTerminalSession";

vi.mock("../api/queries", () => ({
  fetchTerminalTicket: vi.fn(() => Promise.resolve({ ticket: "mock-ticket", expires_at: 0 })),
  END_TASK_TIMEOUT_MS: 10_000,
}));

class FakeSocket {
  static last: FakeSocket | null = null;
  static OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.last = this;
  }
  sent: string[] = [];
  send(data: string) {
    this.sent.push(data);
  }
  close() {}
  receive(body: unknown) {
    this.onmessage?.({ data: JSON.stringify(body) } as MessageEvent<unknown>);
  }
}

describe("useTerminalSession status frames", () => {
  beforeEach(() => {
    FakeSocket.last = null;
    vi.stubGlobal("WebSocket", FakeSocket);
  });
  afterEach(() => vi.unstubAllGlobals());

  async function connect() {
    const hook = renderHook(() => useTerminalSession("mock-1", true, 0));
    await waitFor(() => expect(FakeSocket.last).not.toBeNull());
    return { hook, socket: FakeSocket.last as FakeSocket };
  }

  it("starts with no model and no worktree", async () => {
    const { hook } = await connect();

    expect(hook.result.current.session.model).toBeNull();
    expect(hook.result.current.session.worktree).toBeNull();
  });

  it("sets the model and worktree from a status frame that carries them", async () => {
    const { hook, socket } = await connect();

    act(() => socket.receive({ type: "status", state: "idle", model: "claude-opus-4-5", worktree: "mock-tree" }));

    expect(hook.result.current.session.model).toBe("claude-opus-4-5");
    expect(hook.result.current.session.worktree).toBe("mock-tree");
  });

  it("sets them to null from a status frame without them", async () => {
    const { hook, socket } = await connect();
    act(() => socket.receive({ type: "status", state: "idle", model: "claude-opus-4-5", worktree: "mock-tree" }));

    act(() => socket.receive({ type: "status", state: "busy" }));

    expect(hook.result.current.session.model).toBeNull();
    expect(hook.result.current.session.worktree).toBeNull();
  });

  it("carries how the session ended, when, and the crashed tool in the exited state", async () => {
    const { hook, socket } = await connect();
    const crashTool = { tool_use_id: "toolu_1", name: "Bash", summary: "npm test" };

    act(() =>
      socket.receive({ type: "exit", code: 1, ended_at: "2026-11-23T10:30:00", ended_by: "crash", crash_tool: crashTool }),
    );

    expect(hook.result.current.connection).toEqual({
      kind: "exited",
      code: 1,
      endedBy: "crash",
      endedAt: "2026-11-23T10:30:00",
      crashTool,
    });
  });

  it("leaves endedBy and crashTool null when the session ended on its own", async () => {
    const { hook, socket } = await connect();

    act(() => socket.receive({ type: "exit", code: 0, ended_at: "t" }));

    expect(hook.result.current.connection).toEqual({
      kind: "exited",
      code: 0,
      endedBy: null,
      endedAt: "t",
      crashTool: null,
    });
  });

  const mockTask = (id: string, state: string) => ({ id, name: id, description: "", state });

  it("starts with no tasks", async () => {
    const { hook } = await connect();

    expect(hook.result.current.tasks).toEqual([]);
    expect(hook.result.current.omitted).toBe(0);
  });

  it("replaces the task list whole on each tasks frame", async () => {
    const { hook, socket } = await connect();
    act(() => socket.receive({ type: "tasks", tasks: [mockTask("a", "running"), mockTask("b", "done")], omitted: 1 }));

    act(() => socket.receive({ type: "tasks", tasks: [mockTask("a", "done")], omitted: 0 }));

    expect(hook.result.current.tasks.map((t) => `${t.id}:${t.state}`)).toEqual(["a:done"]);
    expect(hook.result.current.omitted).toBe(0);
  });

  it("empties the task list when the attempt changes", async () => {
    let attempt = 0;
    const hook = renderHook(() => useTerminalSession("mock-1", true, attempt));
    await waitFor(() => expect(FakeSocket.last).not.toBeNull());
    act(() => FakeSocket.last?.receive({ type: "tasks", tasks: [mockTask("a", "running")], omitted: 0 }));
    expect(hook.result.current.tasks).toHaveLength(1);

    attempt = 1;
    hook.rerender();

    await waitFor(() => expect(hook.result.current.tasks).toEqual([]));
  });

  it("has no interrupt function", async () => {
    const { hook } = await connect();

    expect("interrupt" in hook.result.current).toBe(false);
  });

  describe("ending a task", () => {
    afterEach(() => vi.useRealTimers());

    async function connectWithTask() {
      const { hook, socket } = await connect();
      act(() => socket.receive({ type: "tasks", tasks: [mockTask("a", "running")], omitted: 0 }));
      vi.useFakeTimers();
      return { hook, socket };
    }

    it("sends an end_task frame and marks the task as ending", async () => {
      const { hook, socket } = await connectWithTask();

      let sent = false;
      act(() => {
        sent = hook.result.current.endTask("a");
      });

      expect(sent).toBe(true);
      expect(socket.sent.map((s) => JSON.parse(s))).toEqual([{ type: "end_task", task_id: "a" }]);
      expect(hook.result.current.endingTaskIds).toEqual(["a"]);
    });

    it("sends nothing and marks nothing when the socket is not open", async () => {
      const { hook, socket } = await connectWithTask();
      socket.readyState = 3;

      let sent = true;
      act(() => {
        sent = hook.result.current.endTask("a");
      });

      expect(sent).toBe(false);
      expect(socket.sent).toEqual([]);
      expect(hook.result.current.endingTaskIds).toEqual([]);
    });

    it("keeps the task ending while the list still shows it running", async () => {
      const { hook, socket } = await connectWithTask();
      act(() => void hook.result.current.endTask("a"));

      act(() => socket.receive({ type: "tasks", tasks: [mockTask("a", "running")], omitted: 0 }));

      expect(hook.result.current.endingTaskIds).toEqual(["a"]);
    });

    it("clears the ending state when the list shows the task ended, and never marks it failed", async () => {
      const { hook, socket } = await connectWithTask();
      act(() => void hook.result.current.endTask("a"));

      act(() => socket.receive({ type: "tasks", tasks: [mockTask("a", "failed")], omitted: 0 }));
      act(() => void vi.advanceTimersByTime(10_000));

      expect(hook.result.current.endingTaskIds).toEqual([]);
      expect(hook.result.current.failedEndTaskIds).toEqual([]);
    });

    it("clears the ending state when the host sends an error frame", async () => {
      const { hook, socket } = await connectWithTask();
      act(() => void hook.result.current.endTask("a"));

      act(() => socket.receive({ type: "error", message: "Task already ended" }));

      expect(hook.result.current.endingTaskIds).toEqual([]);
      expect(hook.result.current.failedEndTaskIds).toEqual([]);
      expect(hook.result.current.error).toBe("Task already ended");
    });

    it("resets to failed after 10 seconds without an answer", async () => {
      const { hook } = await connectWithTask();
      act(() => void hook.result.current.endTask("a"));

      act(() => void vi.advanceTimersByTime(9_999));
      expect(hook.result.current.endingTaskIds).toEqual(["a"]);

      act(() => void vi.advanceTimersByTime(1));
      expect(hook.result.current.endingTaskIds).toEqual([]);
      expect(hook.result.current.failedEndTaskIds).toEqual(["a"]);
    });

    it("clears the failure and starts ending again when asked a second time", async () => {
      const { hook } = await connectWithTask();
      act(() => void hook.result.current.endTask("a"));
      act(() => void vi.advanceTimersByTime(10_000));

      act(() => void hook.result.current.endTask("a"));

      expect(hook.result.current.endingTaskIds).toEqual(["a"]);
      expect(hook.result.current.failedEndTaskIds).toEqual([]);
    });
  });
});

describe("useTerminalSession connection recovery", () => {
  const sockets: FakeSocket[] = [];
  class RecordingSocket extends FakeSocket {
    constructor(url: string) {
      super(url);
      sockets.push(this);
    }
  }
  const latest = () => sockets[sockets.length - 1];

  beforeEach(() => {
    sockets.length = 0;
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    vi.stubGlobal("WebSocket", RecordingSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function connectWithHeartbeat(historyReady = true) {
    const hook = renderHook(({ ready }) => useTerminalSession("mock-1", true, 0, ready), {
      initialProps: { ready: historyReady },
    });
    await advance(0);
    act(() => latest().receive({ type: "heartbeat" }));
    return hook;
  }

  it("stays live before the first heartbeat however long it is quiet", async () => {
    const hook = renderHook(() => useTerminalSession("mock-1", true, 0));
    await advance(0);

    await advance(UNREACHABLE_AFTER_MS + 1000);

    expect(hook.result.current.link).toBe("live");
    expect(sockets).toHaveLength(1);
  });

  it("reports reconnecting after 5 seconds without a frame", async () => {
    const hook = await connectWithHeartbeat();

    await advance(RECONNECTING_AFTER_MS - 1000);
    expect(hook.result.current.link).toBe("live");

    await advance(1000);
    expect(hook.result.current.link).toBe("reconnecting");
  });

  it("reports unreachable after 60 seconds with the time of the last frame", async () => {
    const hook = await connectWithHeartbeat();
    const seenAt = Date.now();

    await advance(UNREACHABLE_AFTER_MS);

    expect(hook.result.current.link).toBe("unreachable");
    expect(hook.result.current.lastSeenAt).toBe(seenAt);
  });

  it("raises an attempt at once when silence starts, then every retry gap", async () => {
    await connectWithHeartbeat();

    await advance(RECONNECTING_AFTER_MS);
    expect(sockets).toHaveLength(2);

    await advance(RETRY_EVERY_MS - 1000);
    expect(sockets).toHaveLength(2);

    await advance(1000);
    expect(sockets).toHaveLength(3);
  });

  it("retries at once on a bare close and keeps the connection and link as they were", async () => {
    const hook = await connectWithHeartbeat();
    act(() => latest().onopen?.());

    act(() => latest().onclose?.());
    await advance(0);

    expect(sockets).toHaveLength(2);
    expect(hook.result.current.connection).toEqual({ kind: "open" });
    expect(hook.result.current.link).toBe("live");
  });

  it("does not retry after a closed frame", async () => {
    const hook = await connectWithHeartbeat();

    act(() => latest().receive({ type: "closed", reason: "Remote mode turned off" }));
    act(() => latest().onclose?.());
    await advance(UNREACHABLE_AFTER_MS);

    expect(sockets).toHaveLength(1);
    expect(hook.result.current.connection).toEqual({ kind: "closed", reason: "Remote mode turned off" });
  });

  it("does not retry after an exit frame", async () => {
    await connectWithHeartbeat();

    act(() => latest().receive({ type: "exit", code: 0, ended_at: "t" }));
    act(() => latest().onclose?.());
    await advance(UNREACHABLE_AFTER_MS);

    expect(sockets).toHaveLength(1);
  });

  it("stops retrying when the ticket is refused with a 403", async () => {
    const hook = await connectWithHeartbeat();
    vi.mocked(fetchTerminalTicket).mockRejectedValueOnce(new ApiError(403, "Forbidden"));

    await advance(RECONNECTING_AFTER_MS);
    await advance(UNREACHABLE_AFTER_MS);

    expect(sockets).toHaveLength(1);
    expect(hook.result.current.connection).toEqual({ kind: "closed", reason: "Forbidden" });
  });

  it("keeps retrying when the ticket fetch fails with a 502 during recovery", async () => {
    const hook = await connectWithHeartbeat();
    vi.mocked(fetchTerminalTicket).mockRejectedValueOnce(new ApiError(502, "Bad Gateway"));

    await advance(RECONNECTING_AFTER_MS);
    expect(sockets).toHaveLength(1);
    expect(hook.result.current.connection).not.toMatchObject({ kind: "closed" });

    await advance(RETRY_EVERY_MS);
    expect(sockets).toHaveLength(2);
  });

  it("makes at most one attempt per retry gap when every new socket closes at once", async () => {
    await connectWithHeartbeat();
    // Past the silence start so the first drop is not within a gap of an attempt.
    act(() => latest().onclose?.());
    await advance(0);
    expect(sockets).toHaveLength(2);

    for (let i = 0; i < 20; i++) {
      act(() => latest().onclose?.());
      await advance(500);
    }
    // 10 s passed since the second socket: still only that one.
    expect(sockets).toHaveLength(2);

    await advance(RETRY_EVERY_MS - 10_000);
    expect(sockets).toHaveLength(3);
    act(() => latest().onclose?.());
    await advance(1000);
    expect(sockets).toHaveLength(3);
  });

  it("goes back to live only when the new socket's first frame arrives", async () => {
    const hook = await connectWithHeartbeat();
    await advance(RECONNECTING_AFTER_MS);
    expect(sockets).toHaveLength(2);
    expect(hook.result.current.link).toBe("reconnecting");

    act(() => latest().receive({ type: "heartbeat" }));

    expect(hook.result.current.link).toBe("live");
  });

  it("retryNow starts an attempt without waiting", async () => {
    const hook = await connectWithHeartbeat();

    act(() => hook.result.current.retryNow());
    await advance(0);

    expect(sockets).toHaveLength(2);
  });

  it("shows caught up once for a revived socket, then hides it", async () => {
    const hook = await connectWithHeartbeat();
    await advance(RECONNECTING_AFTER_MS);

    act(() => latest().receive({ type: "status", state: "idle" }));
    expect(hook.result.current.caughtUp).toBe(true);

    act(() => latest().receive({ type: "status", state: "busy" }));
    await advance(CAUGHT_UP_SHOW_MS);
    expect(hook.result.current.caughtUp).toBe(false);
  });

  it("waits for history before showing caught up", async () => {
    const hook = await connectWithHeartbeat(false);
    await advance(RECONNECTING_AFTER_MS);

    act(() => latest().receive({ type: "status", state: "idle" }));
    expect(hook.result.current.caughtUp).toBe(false);

    hook.rerender({ ready: true });
    expect(hook.result.current.caughtUp).toBe(true);
  });

  it("never shows caught up on the first open", async () => {
    const hook = await connectWithHeartbeat();

    act(() => latest().receive({ type: "status", state: "idle" }));

    expect(hook.result.current.caughtUp).toBe(false);
  });

  it("raises reconnects once when a recovery socket delivers its first frame", async () => {
    const hook = await connectWithHeartbeat();
    expect(hook.result.current.reconnects).toBe(0);
    await advance(RECONNECTING_AFTER_MS);
    expect(hook.result.current.reconnects).toBe(0);

    act(() => latest().receive({ type: "heartbeat" }));
    expect(hook.result.current.reconnects).toBe(1);

    act(() => latest().receive({ type: "status", state: "idle" }));
    expect(hook.result.current.reconnects).toBe(1);
  });

  it("keeps the user's sent message across a reconnect", async () => {
    const hook = await connectWithHeartbeat();
    act(() => void hook.result.current.send("hello"));

    await advance(RECONNECTING_AFTER_MS);
    act(() => latest().receive({ type: "heartbeat" }));

    expect(sockets).toHaveLength(2);
    expect(hook.result.current.live.map((entry) => entry.key)).toEqual(["local:1"]);
  });
});
