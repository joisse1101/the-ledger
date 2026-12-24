import type { FollowUp } from "../../api/types";
import { toolsText } from "../../lib/issues";
import { CheckIcon, CopyIcon } from "../icons";
import { CopyResumeCommand, useCopiedText } from "./CopyResumeCommand";
import { CopyResumePrompt } from "./CopyResumePrompt";
import styles from "./IssuesView.module.css";

export const SESSION_DELETED_REASON = "Session deleted. There is nothing to resume.";
export const NEXT_STEP = "Resume from the handover. Copy the resume prompt and paste it into Claude Code.";
const TOOL_NAME = "get_issue_trace";

/** Whether the session that wrote the handover was deleted. Its handover row goes with it, so without one
 *  the session the follow-up was flagged in answers. */
export function handoverGone(followUp: FollowUp): boolean {
  return followUp.handover ? followUp.handover.session_deleted : followUp.flagged_in?.deleted === true;
}

export interface HandoverActionsProps {
  followUp: FollowUp;
  onOpenSession: (id: string) => void;
  onLink: () => void;
}

/** The resume actions of a handover follow-up. A Done one has nothing left to resume, so it offers Open
 *  session card only, on the session that continues it. */
export function HandoverActions({ followUp, onOpenSession, onLink }: HandoverActionsProps) {
  const handover = followUp.handover;
  const done = followUp.status === "done";
  const gone = handoverGone(followUp);
  const openId = followUp.current_session
    ? followUp.current_session.deleted ? null : followUp.current_session.session_id
    : handover && !gone ? handover.session_id : null;
  return (
    <>
      {!done && (handover || gone) && (
        <CopyResumePrompt
          handover={handover ?? { resume_prompt: null }}
          disabledReason={gone ? SESSION_DELETED_REASON : undefined}
        />
      )}
      {!done && !gone && handover && (
        <CopyResumeCommand target={{ sessionId: handover.session_id, folder: handover.folder, folderExists: handover.folder_exists }} />
      )}
      {!done && gone && (
        <button type="button" className="button resume-copy-button" disabled>
          <CopyIcon />
          Copy resume command
        </button>
      )}
      {openId && (
        <button type="button" className="button" onClick={() => onOpenSession(openId)}>
          Open session card
        </button>
      )}
      {!done && !gone && (
        <button type="button" className="button" onClick={onLink}>
          Link a live session
        </button>
      )}
    </>
  );
}

/** The "For tools (proposed)" panel: the follow-up, its status, the current session and the steps as text,
 *  Copy as text with the Copied pattern (no toast), and the MCP tool that reads the same facts. */
export function ForToolsPanel({ followUp, now }: { followUp: FollowUp; now: Date }) {
  const { state, copy } = useCopiedText();
  const body = toolsText(followUp, now);
  const copied = state === "copied";
  return (
    <section aria-label="For tools">
      <h3>
        For tools<span className={styles.proposed}>proposed</span>
      </h3>
      <pre className={styles.toolsBox} aria-label="Trace as text">{body}</pre>
      <div className={styles.evidenceOpen}>
        <button type="button" className="button" onClick={() => copy(body)}>
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? "Copied" : "Copy as text"}
        </button>
        <p className="resume-status" role="status">
          {copied ? "Trace copied. Paste it where a tool or a person can read it." : state === "failed" ? "Could not copy the text. Select it and copy it by hand." : ""}
        </p>
      </div>
      <p className={styles.note}>
        Read by tools with the MCP tool <code>{TOOL_NAME}</code> (proposed).
      </p>
    </section>
  );
}
