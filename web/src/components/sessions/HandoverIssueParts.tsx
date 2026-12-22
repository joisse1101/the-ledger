import type { FlaggedIssue } from "../../api/types";
import { toolsText } from "../../lib/issues";
import { useTimeline } from "../../api/queries";
import { CheckIcon, CopyIcon } from "../icons";
import { CopyResumeCommand, useCopiedText } from "./CopyResumeCommand";
import { CopyResumePrompt } from "./CopyResumePrompt";
import { useClaudeActions } from "./ClaudeActions";
import styles from "./IssuesView.module.css";

export const SESSION_DELETED_REASON = "Session deleted. There is nothing to resume.";
export const RESOLVE_HINT = "The session that carried this issue ended. Resolve it if the work is finished.";
export const NEXT_STEP = "Resume from the handover. Copy the resume prompt and paste it into Claude Code.";
const TOOL_NAME = "get_issue_trace";

/** The session the issue is in now, or was last in; the one a resume command and Open session card use. */
export function carrierOf(issue: FlaggedIssue) {
  return issue.trace?.current_session ?? null;
}

/** The session that wrote the first handover. */
export function originOf(issue: FlaggedIssue): { sessionId: string; title: string; deleted: boolean } | null {
  const first = issue.trace?.events[0];
  if (!first?.session_id) return null;
  return { sessionId: first.session_id, title: first.session_title, deleted: first.session_deleted };
}

/** Now in while the issue is Resumed, Last carrier otherwise (Handed over again or Resolved), when the
 *  carrier is not the session that wrote the first handover. */
export function HandoverCarrierLine({ issue, onOpenSession }: { issue: FlaggedIssue; onOpenSession: (id: string) => void }) {
  const carrier = carrierOf(issue);
  const origin = originOf(issue);
  if (!carrier || !issue.trace) return null;
  const nowIn = issue.trace.now_in;
  if (!nowIn && carrier.session_id === origin?.sessionId) return null;
  const sameSession = carrier.session_id === origin?.sessionId;
  return (
    <p className={styles.nowIn}>
      <b>{nowIn ? "Now in:" : "Last carrier:"}</b>
      {carrier.deleted ? (
        <span>{carrier.title} (session deleted)</span>
      ) : (
        <button type="button" className={styles.linkBtn} onClick={() => onOpenSession(carrier.session_id)}>
          {carrier.title}
        </button>
      )}
      {nowIn && !carrier.deleted && carrier.status_label && <span className={styles.eventNote}>{carrier.status_label}</span>}
      {nowIn && sameSession && <span className={styles.eventNote}>(the same session, resumed by its id)</span>}
    </p>
  );
}

/** Write handover again for the session that carried an issue, from its Timeline card. Mounted only while
 *  the carrier-ended hint shows. The card comes from the month's Timeline; when it is not there the button
 *  is off and says to use the session card. */
function WriteHandoverAgain({ sessionId }: { sessionId: string }) {
  const card = useTimeline({ range: "month" }).data?.cards.find((c) => c.session_id === sessionId);
  if (!card) {
    return (
      <button type="button" className="button" disabled title="Open the session card to write it">
        Write handover again
      </button>
    );
  }
  return <WriteAgainForCard card={card} />;
}

function WriteAgainForCard({ card }: { card: Parameters<typeof useClaudeActions>[0] }) {
  const claude = useClaudeActions(card);
  const again = card.claude?.write_handover;
  return (
    <>
      <button type="button" className="button" disabled={!claude.canStart("handover") || !again?.enabled} onClick={() => claude.open("handover")}>
        Write handover again
      </button>
      {claude.dialog}
    </>
  );
}

export interface HandoverActionsProps {
  issue: FlaggedIssue;
  canAct: boolean;
  busy: boolean;
  onOpenSession: (id: string) => void;
  onLink: () => void;
  onResolve: () => void;
  onReopen: () => void;
}

/** The actions of a handover issue (HandoverIssue states 1 to 9): resume it, link a live session, resolve.
 *  A resolved issue has nothing left to resume, so it offers Reopen and Open session card only. */
export function HandoverActions({ issue, canAct, busy, onOpenSession, onLink, onResolve, onReopen }: HandoverActionsProps) {
  const carrier = carrierOf(issue);
  const resume = issue.resume ?? null;
  const resolved = issue.status === "closed";
  const gone = carrier?.deleted === true;
  const openable = carrier !== null && !gone;
  const hint = issue.trace?.hint === "carrier_ended" && !resolved;
  if (!canAct) return null;
  return (
    <>
      {hint && <p className={styles.hint}>{RESOLVE_HINT}</p>}
      {issue.status === "handed-over" && !gone && <p className={styles.nextStep}><b>Next step:</b> {NEXT_STEP}</p>}
      <div className={styles.actions}>
        {!resolved && resume && <CopyResumePrompt handover={resume} disabledReason={gone ? SESSION_DELETED_REASON : undefined} />}
        {!resolved && carrier && !gone && (
          <CopyResumeCommand target={{ sessionId: carrier.session_id, folder: carrier.folder, folderExists: carrier.folder_exists }} />
        )}
        {!resolved && gone && (
          <button type="button" className="button resume-copy-button" disabled>
            <CopyIcon />
            Copy resume command
          </button>
        )}
        {openable && (
          <button type="button" className="button" onClick={() => onOpenSession(carrier.session_id)}>
            Open session card
          </button>
        )}
        {hint && carrier && <WriteHandoverAgain sessionId={carrier.session_id} />}
        {!resolved && !gone && (
          <button type="button" className="button" onClick={onLink}>
            Link a live session
          </button>
        )}
        <span className={styles.grow} />
        <button type="button" className={styles.linkAction} disabled={busy} onClick={resolved ? onReopen : onResolve}>
          {resolved ? "Reopen" : "Mark resolved"}
        </button>
      </div>
      {gone && !resolved && <p className={styles.none} role="status">{SESSION_DELETED_REASON}</p>}
    </>
  );
}

/** The "For tools (proposed)" panel: the issue, its status, the current session and the events as text,
 *  Copy as text with the Copied pattern (no toast), and the MCP tool that reads the same facts. */
export function ForToolsPanel({ issue, now }: { issue: FlaggedIssue; now: Date }) {
  const { state, copy } = useCopiedText();
  const body = toolsText(issue, now);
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
