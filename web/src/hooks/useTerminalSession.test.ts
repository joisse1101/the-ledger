import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTerminalSession } from "./useTerminalSession";

vi.mock("../api/queries", () => ({
  fetchTerminalTicket: vi.fn(() => Promise.resolve({ ticket: "mock-ticket", expires_at: 0 })),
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
  send() {}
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

  it("has no interrupt function", async () => {
    const { hook } = await connect();

    expect("interrupt" in hook.result.current).toBe(false);
  });
});
