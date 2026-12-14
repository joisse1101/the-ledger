// The terminal WebSocket's address and its frames. Every frame is JSON text: events carry Agent SDK
// messages, and the other frames say what state the session is in.

import type { CrashTool, EndedBy, SessionState, TerminalFrame } from "./types";

/** Same origin as the page (so through the gateway when the page came that way), `wss:` on https. */
export function terminalSocketUrl(
  id: string,
  ticket: string,
  location: Pick<Location, "protocol" | "host"> = window.location,
): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}/api/terminals/${encodeURIComponent(id)}/ws?ticket=${encodeURIComponent(ticket)}`;
}

const SESSION_STATES: readonly string[] = ["idle", "busy", "exited"];

const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "user" or "crash"; any other value (or none) is null. */
function endedByOrNull(value: unknown): EndedBy | null {
  return value === "user" || value === "crash" ? value : null;
}

/** The tool running at a crash, or null unless all three of its fields are text. */
function crashToolOrNull(value: unknown): CrashTool | null {
  if (!isRecord(value)) return null;
  const { tool_use_id: toolUseId, name, summary } = value;
  if (typeof toolUseId !== "string" || typeof name !== "string" || typeof summary !== "string") return null;
  return { tool_use_id: toolUseId, name, summary };
}

/** Narrows a text frame to a known frame, or null for anything else (a frame this version doesn't
 *  know is ignored rather than breaking the screen). A message of an unknown kind inside an event
 *  frame is kept: the conversation shows it as an unsupported entry. */
export function parseTerminalFrame(text: string): TerminalFrame | null {
  let frame: unknown;
  try {
    frame = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(frame)) return null;
  switch (frame.type) {
    case "event": {
      const { seq, message } = frame;
      if (typeof seq !== "number" || !isRecord(message) || typeof message.kind !== "string") return null;
      return { type: "event", seq, message: { ...message, kind: message.kind } };
    }
    case "status": {
      const { state, slash_commands: commands } = frame;
      if (typeof state !== "string" || !SESSION_STATES.includes(state)) return null;
      return {
        type: "status",
        state: state as SessionState,
        claude_session_id: textOrNull(frame.claude_session_id),
        permission_mode: textOrNull(frame.permission_mode),
        slash_commands: Array.isArray(commands) ? commands.filter((c): c is string => typeof c === "string") : [],
        model: textOrNull(frame.model),
        worktree: textOrNull(frame.worktree),
        ended_by: endedByOrNull(frame.ended_by),
        crash_tool: crashToolOrNull(frame.crash_tool),
      };
    }
    case "cleared":
      return { type: "cleared", claude_session_id: textOrNull(frame.claude_session_id) };
    case "error":
      return { type: "error", message: textOrNull(frame.message) ?? "" };
    case "exit":
      return {
        type: "exit",
        code: typeof frame.code === "number" ? frame.code : null,
        ended_at: textOrNull(frame.ended_at) ?? "",
        ended_by: endedByOrNull(frame.ended_by),
        crash_tool: crashToolOrNull(frame.crash_tool),
      };
    case "closed":
      return { type: "closed", reason: textOrNull(frame.reason) ?? "" };
    default:
      return null;
  }
}
