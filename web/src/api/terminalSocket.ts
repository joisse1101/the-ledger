// The terminal WebSocket's address and its text frames. Output arrives as binary frames and is
// written to the terminal as it is; only the small JSON status frames are parsed here.

import type { TerminalFrame } from "./types";

/** Same origin as the page (so through the gateway when the page came that way), `wss:` on https. */
export function terminalSocketUrl(
  id: string,
  ticket: string,
  location: Pick<Location, "protocol" | "host"> = window.location,
): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}/api/terminals/${encodeURIComponent(id)}/ws?ticket=${encodeURIComponent(ticket)}`;
}

/** Narrows a text frame to a status frame, or null for anything else (a frame this version doesn't
 *  know is ignored rather than breaking the screen). */
export function parseTerminalFrame(text: string): TerminalFrame | null {
  let frame: unknown;
  try {
    frame = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof frame !== "object" || frame === null) return null;
  const { type, code, ended_at: endedAt, reason } = frame as Record<string, unknown>;
  if (type === "exit") {
    return { type, code: typeof code === "number" ? code : null, ended_at: typeof endedAt === "string" ? endedAt : "" };
  }
  if (type === "closed") return { type, reason: typeof reason === "string" ? reason : "" };
  return null;
}
