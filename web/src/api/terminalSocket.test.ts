import { describe, expect, it } from "vitest";
import { parseTerminalFrame, terminalSocketUrl } from "./terminalSocket";

const frame = (body: unknown) => parseTerminalFrame(JSON.stringify(body));

describe("terminalSocketUrl", () => {
  it("uses wss on https and ws otherwise, with the ticket in the query", () => {
    expect(terminalSocketUrl("s 1", "t&1", { protocol: "https:", host: "example.com" })).toBe(
      "wss://example.com/api/terminals/s%201/ws?ticket=t%261",
    );
    expect(terminalSocketUrl("s1", "t", { protocol: "http:", host: "example.com:8501" })).toBe(
      "ws://example.com:8501/api/terminals/s1/ws?ticket=t",
    );
  });
});

describe("parseTerminalFrame", () => {
  it("parses an event frame with its sequence number and SDK message", () => {
    const message = { kind: "AssistantMessage", content: [{ text: "hi" }] };

    expect(frame({ type: "event", seq: 4, message })).toEqual({ type: "event", seq: 4, message });
  });

  it("keeps an event whose message kind it does not know", () => {
    const parsed = frame({ type: "event", seq: 1, message: { kind: "FutureMessage", x: 1 } });

    expect(parsed).toEqual({ type: "event", seq: 1, message: { kind: "FutureMessage", x: 1 } });
  });

  it("rejects an event without a numeric seq or a message kind", () => {
    expect(frame({ type: "event", seq: "1", message: { kind: "X" } })).toBeNull();
    expect(frame({ type: "event", seq: 1, message: {} })).toBeNull();
    expect(frame({ type: "event", seq: 1 })).toBeNull();
  });

  it("parses a status frame with the session's state, mode and slash commands", () => {
    const parsed = frame({
      type: "status",
      state: "busy",
      claude_session_id: "c1",
      permission_mode: "plan",
      slash_commands: ["compact", "cost", 7],
    });

    expect(parsed).toEqual({
      type: "status",
      state: "busy",
      claude_session_id: "c1",
      permission_mode: "plan",
      slash_commands: ["compact", "cost"],
      model: null,
      worktree: null,
      ended_by: null,
      crash_tool: null,
      folder_missing: false,
    });
  });

  it("parses a status frame's model and worktree", () => {
    const parsed = frame({ type: "status", state: "idle", model: "claude-opus-4-5", worktree: "mock-tree" });

    expect(parsed).toMatchObject({ type: "status", model: "claude-opus-4-5", worktree: "mock-tree" });
  });

  it("reads a status frame's model and worktree as null when absent or not text", () => {
    expect(frame({ type: "status", state: "idle" })).toMatchObject({ model: null, worktree: null });
    expect(frame({ type: "status", state: "idle", model: 4, worktree: null })).toMatchObject({
      model: null,
      worktree: null,
    });
  });

  it("fills a status frame's missing fields and rejects an unknown state", () => {
    expect(frame({ type: "status", state: "idle" })).toEqual({
      type: "status",
      state: "idle",
      claude_session_id: null,
      permission_mode: null,
      slash_commands: [],
      model: null,
      worktree: null,
      ended_by: null,
      crash_tool: null,
      folder_missing: false,
    });
    expect(frame({ type: "status", state: "sleeping" })).toBeNull();
  });

  it("reads folder_missing on a status frame as true only for a boolean true", () => {
    expect(frame({ type: "status", state: "idle", folder_missing: true })).toMatchObject({ folder_missing: true });
    expect(frame({ type: "status", state: "idle", folder_missing: "yes" })).toMatchObject({ folder_missing: false });
  });

  it("parses how a session ended and the tool running at a crash on status and exit frames", () => {
    const crashTool = { tool_use_id: "toolu_1", name: "Bash", summary: "npm test" };

    expect(frame({ type: "status", state: "exited", ended_by: "crash", crash_tool: crashTool })).toMatchObject({
      ended_by: "crash",
      crash_tool: crashTool,
    });
    expect(frame({ type: "exit", code: 1, ended_at: "t", ended_by: "user", crash_tool: null })).toEqual({
      type: "exit",
      code: 1,
      ended_at: "t",
      ended_by: "user",
      crash_tool: null,
    });
  });

  it("reads an unknown ended_by or a malformed crash_tool as null", () => {
    const parsed = frame({
      type: "exit",
      code: 1,
      ended_at: "t",
      ended_by: "alien",
      crash_tool: { tool_use_id: "toolu_1", name: "Bash" },
    });

    expect(parsed).toMatchObject({ ended_by: null, crash_tool: null });
    expect(frame({ type: "status", state: "idle", ended_by: 3, crash_tool: "x" })).toMatchObject({
      ended_by: null,
      crash_tool: null,
    });
  });

  it("parses a sent frame with its id and an error frame that names one", () => {
    expect(frame({ type: "sent", id: "m1-abc" })).toEqual({ type: "sent", id: "m1-abc" });
    expect(frame({ type: "error", message: "refused", id: "m1-abc" })).toEqual({
      type: "error",
      message: "refused",
      id: "m1-abc",
    });
    expect(frame({ type: "error", message: "refused", id: 7 })).toMatchObject({ id: null });
  });

  it("ignores a sent frame without a text id", () => {
    expect(frame({ type: "sent" })).toBeNull();
    expect(frame({ type: "sent", id: "" })).toBeNull();
    expect(frame({ type: "sent", id: 4 })).toBeNull();
  });

  it("parses cleared, error, exit and closed frames", () => {
    expect(frame({ type: "cleared", claude_session_id: "c2" })).toEqual({ type: "cleared", claude_session_id: "c2" });
    expect(frame({ type: "error", message: "the session has ended" })).toEqual({
      type: "error",
      message: "the session has ended",
      id: null,
    });
    expect(frame({ type: "exit", code: 3, ended_at: "2026-11-23T10:30:00" })).toEqual({
      type: "exit",
      code: 3,
      ended_at: "2026-11-23T10:30:00",
      ended_by: null,
      crash_tool: null,
    });
    expect(frame({ type: "exit", code: null })).toEqual({
      type: "exit",
      code: null,
      ended_at: "",
      ended_by: null,
      crash_tool: null,
    });
    expect(frame({ type: "closed", reason: "Remote mode turned off" })).toEqual({
      type: "closed",
      reason: "Remote mode turned off",
    });
  });

  it("parses a heartbeat frame and ignores anything it carries", () => {
    expect(frame({ type: "heartbeat" })).toEqual({ type: "heartbeat" });
    expect(frame({ type: "heartbeat", extra: 1 })).toEqual({ type: "heartbeat" });
  });

  it("parses a tasks frame with its list and omitted count", () => {
    const task = {
      id: "t1", name: "Run tests", description: "npm test", state: "running", end_status: null,
      started_at: 100, ended_at: null, last_tool: "Bash", summary: null, output_file: null, unfinished: false,
    };

    expect(frame({ type: "tasks", tasks: [task], omitted: 2 })).toEqual({ type: "tasks", tasks: [task], omitted: 2 });
  });

  it("drops a task without an id or with an unknown state and defaults omitted to 0", () => {
    const parsed = frame({
      type: "tasks",
      tasks: [{ name: "no id", state: "running" }, { id: "t2", state: "sleeping" }, { id: "t3", state: "failed" }, 7],
    });

    expect(parsed).toMatchObject({ type: "tasks", omitted: 0, tasks: [{ id: "t3", state: "failed", name: "", unfinished: false }] });
    expect(parsed?.type === "tasks" && parsed.tasks).toHaveLength(1);
  });

  it("returns null for text that is not JSON, not an object or of an unknown type", () => {
    expect(parseTerminalFrame("not json")).toBeNull();
    expect(parseTerminalFrame("[1]")).toBeNull();
    expect(frame({ type: "banana" })).toBeNull();
  });
});
