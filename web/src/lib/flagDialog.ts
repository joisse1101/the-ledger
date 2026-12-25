// The pure rules of the flag dialog: what a source is, which choices it offers and why one is off, and the
// words of the button and of the result. One dialog serves a session, a message, a checkpoint row and a note.

import type { FlagKind, HandoverPoint, LiveStatus, NoteKind } from "../api/types";

/** The session a flag is raised in, as it was when the dialog opened. */
export interface FlagSessionInfo {
  title: string;
  project?: string;
  branch?: string | null;
  status?: LiveStatus | null;
  status_label?: string;
}

export type FlagSource =
  | { type: "session"; sessionId: string; session: FlagSessionInfo }
  | { type: "message"; sessionId: string; session: FlagSessionInfo; index: number; role: string; time: string | null; text: string }
  | {
      type: "checkpoint";
      sessionId: string;
      session: FlagSessionInfo;
      /** Null for the Started row. */
      checkpointId: number | null;
      time: string | null;
      text: string;
      /** "Checkpoint", "Note from the session" or "Started". */
      label: string;
    }
  | {
      type: "note";
      noteId: number;
      noteKind: NoteKind;
      text: string;
      createdAt: string;
      sessionId: string | null;
      sessionTitle?: string;
    };

export type FlagChoice = FlagKind | "handover";

/** What the flag dialog opens with filled in, for Hand over… and Try again. */
export interface FlagPrefill {
  initialChoice?: FlagChoice;
  initialNote?: string;
  initialPoint?: HandoverPoint | null;
}

export interface ChoiceOption {
  choice: FlagChoice;
  label: string;
  hint: string;
  /** Why it cannot be chosen; shown in place of the hint. */
  off?: string;
}

const QUESTION_WAITING = "Answer the question first.";
const STATUS_UNREADABLE = "Status could not be read.";

export const NOTE_NO_HANDOVER = "Hand over is not offered: a note has no work to pause.";

const FIX_LATER: ChoiceOption = { choice: "fix-later", label: "Fix later", hint: "A problem to deal with another time." };
const BOOKMARK: ChoiceOption = { choice: "bookmark", label: "Bookmark", hint: "A place you want to find again. Nothing to fix." };
const HAND_OVER: ChoiceOption = { choice: "handover", label: "Hand over", hint: "Stop here and continue this work in another session." };

/** A session in a turn. `/handover` can be pasted into it, and runs when the turn ends. */
export function isTurnRunning(status: LiveStatus | null | undefined): boolean {
  return status === "working" || status === "working-in-background";
}

function blockReason(status: LiveStatus | null | undefined): string | undefined {
  if (!status) return STATUS_UNREADABLE;
  return status === "needs-you" ? QUESTION_WAITING : undefined;
}

/** A note and a Handed over session are not offered Hand over; a session that needs an answer is offered it as off. */
export function choicesFor(source: FlagSource): ChoiceOption[] {
  const choices = [FIX_LATER, BOOKMARK];
  if (source.type === "note" || source.session.status === "handed-over") return choices;
  const off = blockReason(source.session.status);
  return [...choices, off ? { ...HAND_OVER, off } : HAND_OVER];
}

/** Why the save button is off while nothing is chosen. */
export function chooseReason(options: ChoiceOption[]): string {
  return options.some((o) => o.choice === "handover" && !o.off)
    ? "Choose Fix later, Bookmark or Hand over first."
    : "Choose Fix later or Bookmark.";
}

export function saveLabel(choice: FlagChoice | null, options: ChoiceOption[], withIssue: boolean): string {
  if (choice === "handover") return "Review estimate…";
  if (choice === "bookmark") return "Save bookmark";
  if (choice === "fix-later") return withIssue ? "Save and create GitHub issue" : "Save for later";
  return chooseReason(options).includes("Hand over") ? "Save flag" : "Save for later";
}

export function dialogTitle(source: FlagSource): string {
  return `Flag this ${source.type}`;
}

/** Where a handover from this source says the work stopped; a whole session names no point. */
export function handoverPoint(source: FlagSource): HandoverPoint | undefined {
  if (source.type === "message") return { message_index: source.index };
  if (source.type !== "checkpoint") return undefined;
  return source.checkpointId === null ? { started: true } : { checkpoint_id: source.checkpointId };
}

/** How Hand over gets the note written: the session writes it itself (`command`), it could once `/handover`
 *  is installed (`install`), or only a separate Claude run can (`run`). `unknown` while the Ledger has not yet
 *  said whether the command is installed. */
export type HandoverWay = "command" | "install" | "run" | "unknown";

/** Only a session open in a terminal can take the command; `installed` is undefined while unknown. */
export function handoverWay(source: FlagSource, installed: boolean | undefined): HandoverWay {
  if (source.type === "note") return "run";
  const { status } = source.session;
  if (status !== "your-turn" && !isTurnRunning(status)) return "run";
  if (installed === undefined) return "unknown";
  return installed ? "command" : "install";
}

/** What Copy /handover copies: the command, with the note on its line when there is one. */
export function handoverCommand(note: string): string {
  const oneLine = note.trim().replace(/\s*[\r\n]\s*/g, " ");
  return oneLine ? `/handover ${oneLine}` : "/handover";
}

/** In place of `wholeSessionLine` when the command is copied: it carries the note, never the point. */
export function lostPointLine(source: FlagSource, point?: HandoverPoint): string | null {
  const kind = pointKind(source, point);
  return kind && `The command carries only your note, so this ${kind} is not noted as where you stopped.`;
}

function pointKind(source: FlagSource, point?: HandoverPoint): string | null {
  if (source.type === "message" || source.type === "checkpoint") return source.type;
  if (source.type !== "session" || !point) return null;
  return "message_index" in point ? "message" : "checkpoint";
}

/** The line that says a handover from a point takes the whole session; null for a whole session. `point` is
 *  one sent with a whole-session source. */
export function wholeSessionLine(source: FlagSource, point?: HandoverPoint): string | null {
  const kind = pointKind(source, point);
  return kind && `, not only this ${kind}. The ${kind} is noted as where you stopped.`;
}

export function separateRunLine(source: FlagSource): string {
  return source.type !== "note" && source.session.status === "ended"
    ? "This session has Ended, so a separate Claude run writes the note."
    : "A separate Claude run writes the note.";
}

/** The tooltip of the save button, in the design's words; none while nothing is chosen. */
export function saveTip(source: FlagSource, choice: FlagChoice | null, withIssue: boolean): string | undefined {
  if (choice === "handover") return "Shows the token estimate first. Nothing runs until you confirm on the next step.";
  if (choice === "bookmark") {
    return source.type === "message" || source.type === "checkpoint"
      ? "Adds it to Follow-ups so you can find it again. Mark it done whenever you like."
      : "Saves it to Follow-ups as a bookmark.";
  }
  if (choice !== "fix-later") return undefined;
  if (withIssue) {
    return "Saves the follow-up and creates the GitHub issue in the chosen repo. The GitHub issue is visible to anyone who can see that repo.";
  }
  const saved = "Saves it to Follow-ups as Waiting.";
  if (source.type === "session") return saved;
  if (source.type === "note") return `${saved} The note stays in the Timeline.`;
  return `${saved} Next, press Continue there when you want to fix it.`;
}

export const SAVED_TITLES: Record<FlagChoice, string> = {
  "fix-later": "Saved for later",
  bookmark: "Bookmark saved",
  handover: "Handover saved",
};

export const SAVED_NEXT: Record<FlagChoice, string> = {
  "fix-later": "Carry on with your work. When you want to fix it, open Follow-ups and press Continue.",
  bookmark: "Nothing else to do. In Follow-ups, choose Bookmark under Kind.",
  handover: "When you are ready, press Continue in Follow-ups. It closes by itself when a new session starts from its prompt.",
};
