import type { SessionAction, SessionActionId } from "../../lib/sessionActions";
import type { MenuItem } from "../ActionsMenu";
import { resumeCommandText, type CopyResume } from "./CopyResumeCommand";

/** A session's menu actions as `ActionsMenu` items. Copy resume command keeps the menu open and says there
 *  what happened, so the list and the Timeline card report it the same way. */
export function menuItems(
  actions: SessionAction[],
  resume: CopyResume,
  handlers: Partial<Record<SessionActionId, () => void>>,
): MenuItem[] {
  return actions.map((action) => {
    const item: MenuItem = { id: action.id, label: action.label, hint: action.hint, off: action.off, onSelect: handlers[action.id] };
    if (action.id !== "copy-resume") return item;
    let hint: MenuItem["hint"] = action.hint;
    if (resume.copied) hint = <span role="status">{resume.message}</span>;
    else if (resume.failed) {
      // There is no other place to read the command from, so it is shown to be copied by hand.
      hint = (
        <span role="status">
          {resume.message}
          <code>{resumeCommandText(resume.folder, resume.sessionId)}</code>
        </span>
      );
    }
    return { ...item, label: resume.copied ? "Copied" : action.label, hint, keepOpen: true, onSelect: resume.copy };
  });
}
