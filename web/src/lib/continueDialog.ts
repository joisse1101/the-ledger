// The words of the Continue dialog: what the kind and the status make of a copy, and why the same session is off.

import type { ContinuePrompt, FollowUpKind, FollowUpStatus, HandoverView } from "../api/types";
import { FOLLOW_UP_STATUS_LABELS } from "./followUps";

export type ContinueWhere = "new" | "same";

/** What the dialog needs of a follow-up; a row has all of it, a card its handover's. */
export interface ContinueSource {
  id: number;
  title: string;
  kind: FollowUpKind;
  status: FollowUpStatus;
  project: string;
}

/** What becomes of the follow-up once the copied text is used. A new session that starts from a Fix later's
 *  prompt picks it up; more messages in the session it was flagged in do not (design D6). */
export function afterCopy(source: ContinueSource, where: ContinueWhere): string {
  const label = FOLLOW_UP_STATUS_LABELS[source.status];
  if (source.kind === "handover") return "This follow-up closes by itself when that session starts.";
  if (source.kind === "bookmark") return `The bookmark stays ${label} until you press Mark done.`;
  if (source.status === "waiting") {
    return where === "new"
      ? "It becomes Picked up. Press Mark done when the fix is finished."
      : "It stays Waiting until you press Mark done when the fix is finished.";
  }
  return `It stays ${label}. Press Mark done when the fix is finished.`;
}

export function copiedLine(source: ContinueSource, where: ContinueWhere, folderExists: boolean): string {
  let lead: string;
  if (where === "same") lead = `Command copied. Paste it in a terminal to carry on with ${source.title}.`;
  else if (folderExists) lead = `Prompt copied for ${source.title}. Paste it into a new Claude Code session.`;
  else lead = "Prompt copied. Paste it into a new Claude Code session in any folder of the project.";
  return `${lead} ${afterCopy(source, where)}`;
}

/** Why the same session cannot be chosen; null when it can (an open one can, and only says where to go on). */
export function sameOff(answer: ContinuePrompt): string | null {
  const state = answer.same_session?.state;
  if (!state) return "Off: there is no session to reopen.";
  if (state === "deleted") return "Off: the original session was deleted.";
  return state === "folder-gone" ? "Off: the folder it started in no longer exists." : null;
}

/** What Continue opens for a handed-over session: its handover's follow-up. Null when there is none yet (the
 *  card offers to create it) or it is Done. */
export function handoverContinue(handover: HandoverView | null | undefined, project: string): ContinueSource | null {
  const followUp = handover?.follow_up;
  if (!followUp || followUp.status === "done") return null;
  return { id: followUp.id, title: followUp.title, status: followUp.status, kind: "handover", project };
}
