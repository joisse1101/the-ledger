// Which actions a session offers, what each says comes next and why one is off. One pure function, so
// the list, the session card and the Timeline card agree. The reasons for Claude actions are the server's
// (`claude` on a card); without it they mirror the backend's status rule.

import type { CardClaude, HandoverView, LiveStatus } from "../api/types";
import { isTurnRunning } from "./flagDialog";
import { claudeCallBlockReason } from "./sessionStatus";

export const PC_ONLY_TEXT = "Only on the PC the Ledger runs on.";
export const WORKING_NO_RESUME = "No resume command while this session is working.";
export const FOLDER_GONE = "Folder no longer exists.";
export const NO_FOLLOW_UP = "The follow-up could not be created.";
export const FOLLOW_UP_DONE = "Its follow-up is Done.";
export const RUN_IN_PROGRESS = "Claude is already working on this session.";

/** Copy resume command is offered on every session that is not working. When a row has no typed
 *  status (an older backend, or a status that could not be read), a live session counts as working. */
export function showsResumeCommand(session: { status?: LiveStatus | null; live?: boolean }): boolean {
  if (!session.status) return !session.live;
  return session.status !== "working" && session.status !== "working-in-background";
}

export type SessionActionId =
  | "continue"
  | "link"
  | "read-handover"
  | "hand-over"
  | "open"
  | "flag"
  | "copy-resume"
  | "summarise"
  | "add-note";

export interface SessionAction {
  id: SessionActionId;
  label: string;
  /** What comes next, under the label in a menu. */
  hint: string;
  /** The tooltip of the action when it is drawn as a button. */
  tip: string;
  /** Why it cannot be used now; shown as text. */
  off?: string;
}

/** Where the actions are drawn: an All sessions row (all in its menu), a Timeline card (main buttons and a
 *  menu) or the session card (buttons only; it has no "Open session"). */
export type SessionSurface = "row" | "card" | "session";

export interface SessionFacts {
  status?: LiveStatus | null;
  live?: boolean;
  folder: string;
  folderExists: boolean;
  handover?: HandoverView | null;
  /** The server's Claude reasons (Timeline cards only). */
  claude?: CardClaude;
  /** False on another device, which only reads. */
  isLocal: boolean;
}

export interface SessionActions {
  main: SessionAction[];
  menu: SessionAction[];
}

function action(id: SessionActionId, label: string, hint: string, tip: string, off?: string): SessionAction {
  return off ? { id, label, hint, tip, off } : { id, label, hint, tip };
}

/** Why the handover's follow-up cannot be continued or linked, or undefined when it can. */
function followUpOff(handover: HandoverView | null | undefined): string | undefined {
  if (!handover?.follow_up) return NO_FOLLOW_UP;
  return handover.follow_up.status === "done" ? FOLLOW_UP_DONE : undefined;
}

/** Why Hand over cannot be used, or undefined when it can. A running turn does not stop it, although no
 *  Claude run can start then: the dialog offers `/handover`, or says how to install it. */
function handOverOff(facts: SessionFacts): string | undefined {
  if (isTurnRunning(facts.status)) return undefined;
  const server = facts.claude?.write_handover;
  if (server) return server.enabled ? undefined : server.reason;
  return claudeCallBlockReason(facts.status) ?? undefined;
}

function summariseOff(facts: SessionFacts): string | undefined {
  if (!facts.isLocal) return PC_ONLY_TEXT;
  if (facts.claude?.run?.state === "running") return RUN_IN_PROGRESS;
  return facts.claude?.summarise.enabled ? undefined : facts.claude?.summarise.reason;
}

export function sessionActions(facts: SessionFacts, surface: SessionSurface): SessionActions {
  const handedOver = facts.status === "handed-over";
  const off = followUpOff(facts.handover);
  const flagNext = handedOver || facts.status !== undefined && handOverOff(facts)
    ? "Next: choose Fix later or Bookmark."
    : "Next: choose Fix later, Bookmark or Hand over.";

  const primary = handedOver
    ? action("continue", "Continue", "Next: choose a new or the same session.", "Choose where to carry on. Nothing changes until you copy a command or prompt.", off)
    : action("hand-over", "Hand over…", "Next: follow the flag dialog.", "Opens the flag dialog with Hand over chosen. Next, follow the step for this session.", handOverOff(facts));
  const link = action("link", "I continued this in…", "Pick the session, then confirm.", "Opens a session list. Pick the session where you did this work, then confirm.", off);
  const read = action("read-handover", "Read handover", "Opens the note. Nothing changes.", "Opens the handover note. Nothing changes.");
  const open = action("open", "Open session", "Shows its messages. Nothing changes.", "Opens the full session, with its messages. Nothing changes.");
  const flag = action("flag", "Flag", flagNext, `Opens the flag dialog. ${flagNext.replace("Next: choose", "Next, choose")}`);
  const copy = action(
    "copy-resume",
    "Copy resume command",
    "Next: paste it in a terminal.",
    "Copies a command. Next, paste it in a terminal to reopen the same session.",
    !showsResumeCommand(facts) ? WORKING_NO_RESUME : !facts.folderExists || facts.folder === "" ? FOLDER_GONE : undefined,
  );

  const can = facts.isLocal;
  const links = can && handedOver ? [link] : [];
  const reading = facts.handover ? [read] : [];

  if (surface === "row") {
    return { main: [], menu: [...(can ? [primary] : []), ...links, open, ...(can ? [flag] : []), copy, ...reading] };
  }
  if (surface === "session") {
    return { main: [...(can ? [flag, primary] : []), ...links, ...reading, copy], menu: [] };
  }
  const summarise = facts.claude || !can ? [action("summarise", "Summarise", "Shows an estimate first.", "Shows an estimate first.", summariseOff(facts))] : [];
  const note = can ? [action("add-note", "Add note", "Next: write it and save.", "Opens a note for this session.")] : [];
  return {
    main: [...(can ? [primary] : []), open, ...(can ? [flag] : [])],
    menu: [...links, ...reading, copy, ...summarise, ...note],
  };
}
