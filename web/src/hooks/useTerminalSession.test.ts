import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTerminalSession } from "./useTerminalSession";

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
