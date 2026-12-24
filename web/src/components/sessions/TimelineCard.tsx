import { useState } from "react";
import { useOutcome } from "../../api/queries";
import type { TimelineCard as Card } from "../../api/types";
import { claudeFailureReason } from "../../lib/claudeFailure";
import { FOLLOW_UP_KIND_LABELS, FOLLOW_UP_STATUS_LABELS } from "../../lib/followUps";
import { clock, dateWithClock, metaText } from "../../lib/timeline";
import { useClaudeActions } from "./ClaudeActions";
import { CopyResumeButton, ResumeStatusLine, showsResumeCommand, useCopyResume } from "./CopyResumeCommand";
import { CheckpointHistory } from "./CheckpointHistory";
import { useReadHandover } from "./HandoverText";
import { HandoverIssueLine, ResumesChip } from "./HandoverIssueLine";
import { ContinueButton, handoverContinue } from "./ContinueButton";
import type { ContinueSource } from "../../lib/continueDialog";
import { StatusBadge } from "./StatusBadge";
import type { FlagSessionInfo, FlagSource } from "../../lib/flagDialog";
import { useSessionNote } from "./QuickNote";

const SVG = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/** A session that is working has no resume command; the card says so, as the boards draw it. */
function showsWorkingNote(card: Card): boolean {
  return card.status === "working" || card.status === "working-in-background";
}

function branchText(card: Card): string {
  return [card.project, card.git_branch].filter(Boolean).join(" · ");
}

/** The pull request of an Ended card's branch, under its Result. */
function OutcomeLine({ sessionId }: { sessionId: string }) {
  const outcome = useOutcome(sessionId, true).data;
  if (!outcome) return null;
  const linked = outcome.url.startsWith("https://");
  return (
    <span className="lg-when">
      Pull request{" "}
      {linked ? (
        <a href={outcome.url} target="_blank" rel="noopener noreferrer">
          #{outcome.number}
        </a>
      ) : (
        <>#{outcome.number}</>
      )}{" "}
      · {outcome.state}
    </span>
  );
}

/** What the "Now" row says: the latest summary, or why there is none yet. */
function NowRow({ card }: { card: Card }) {
  const latest = card.latest_checkpoint;
  if (latest?.state === "ok") {
    return (
      <>
        {latest.summary}
        <span className="lg-when">
          {latest.source === "session" ? "Note" : "Checkpoint"} {clock(latest.created_at)} ·{" "}
          {latest.source === "session" ? "from the session" : "by the Ledger"}
        </span>
      </>
    );
  }
  if (card.status === "ended" || card.status === "handed-over") return <>Finished without a summary.</>;
  return <>No summary yet. Press Summarise when you want one.</>;
}

export interface TimelineCardProps {
  card: Card;
  now: Date;
  onOpenSession: (id: string) => void;
  /** Opens the flag dialog, for the session or one of its checkpoint rows. Left out where that is not possible
   *  (a remote device). */
  onFlag?: (source: FlagSource) => void;
  /** Opens the Continue dialog of the card's handover. Left out on a remote device. */
  onContinue?: (followUp: ContinueSource) => void;
  /** A local request may flag checkpoint rows and mark them done; a remote device only sees the flags. */
  canFlagRows?: boolean;
  /** Opens one follow-up's trail. */
  onShowIssue?: (issueId: number) => void;
  /** Opens the checkpoint history at this row (a checkpoint id, or "started"). */
  focusCheckpoint?: string | null;
}

/** The card's session as the flag dialog names it. */
export function cardSession(card: Card): FlagSessionInfo {
  return {
    title: card.title,
    project: card.project,
    branch: card.git_branch,
    status: card.status,
    status_label: card.status_label,
  };
}

/** One session on the Timeline: status, why it started, the latest summary, and what to open. */
export function TimelineCard({ card, now, onOpenSession, onFlag, onContinue, canFlagRows = false, onShowIssue, focusCheckpoint = null }: TimelineCardProps) {
  const [showCheckpoints, setShowCheckpoints] = useState(focusCheckpoint !== null);
  const claude = useClaudeActions(card);
  const note = useSessionNote({ id: card.session_id, title: card.title });
  const resume = useCopyResume({ sessionId: card.session_id, folder: card.folder, folderExists: card.folder_exists });
  const offersResume = showsResumeCommand(card);
  const meta = metaText(card, now);
  // A failure the run line already reports (same session, this page) is not shown twice.
  const failed =
    card.latest_checkpoint?.state === "failed" && !claude.runFailed("summarise") ? card.latest_checkpoint : null;
  const handoverFailed = card.handover_failure;
  const handoverAlert = handoverFailed && !claude.runFailed("handover") ? handoverFailed : null;
  const nowLabel = card.status === "ended" || card.status === "handed-over" ? "Result" : "Now";
  // A bookmark names nothing to fix, so the card shows no line for it.
  const followUp = card.latest_follow_up?.kind === "bookmark" ? null : card.latest_follow_up;
  const read = useReadHandover(card.session_id, card.handover);
  const continuing = handoverContinue(card.handover, card.project);
  // The card's own summary could not be written: a chip beside the status, with the alert and Retry below.
  const summaryFailed = failed !== null;
  return (
    <article className={card.status === "needs-you" ? "lg-card is-needs" : "lg-card"} aria-label={card.title}>
      <header className="lg-head">
        <div className="lg-title-row">
          <h3 className="lg-title">{card.title}</h3>
          <StatusBadge session={card} />
          {card.flag_count > 0 && (
            <span className="lg-flagtag">
              <svg {...SVG} width={12} height={12} strokeWidth={2} fill="currentColor">
                <path d="M5 21V4m0 0h11l-2 4 2 4H5" />
              </svg>
              {card.flag_count} flagged
            </span>
          )}
          <ResumesChip followUp={card.handover_follow_up} />
          {summaryFailed && (
            <span className="lg-chip-bad">
              <svg {...SVG} width={14} height={14}>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
              Summary failed
            </span>
          )}
          {handoverFailed && (
            <span className="lg-chip-bad">
              <svg {...SVG} width={14} height={14}>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
              Handover failed
            </span>
          )}
        </div>
      </header>
      <p className="lg-meta">
        <span className="lg-path">{branchText(card)}</span>
        {meta && <span>{meta}</span>}
      </p>
      <dl className="lg-rows">
        <dt>Why</dt>
        <dd>
          {card.why || "No first prompt was recorded."}{" "}
          {card.why && <span className="lg-by">· from the first prompt</span>}
        </dd>
        <dt>{nowLabel}</dt>
        <dd>
          <NowRow card={card} />
          {(card.status === "ended" || card.status === "handed-over") && <OutcomeLine sessionId={card.session_id} />}
        </dd>
      </dl>
      {card.handover && (
        <p className="lg-fact">
          <svg {...SVG} strokeWidth={2}>
            <path d="M6 3h9l4 4v14H6z" />
            <path d="M14 3v5h5M9 13h7M9 17h7" />
          </svg>
          <span>
            Handover written {dateWithClock(card.handover.created_at)}
            {card.handover.pointer && (
              <>
                {" "}
                · <code>{card.handover.pointer}</code>
              </>
            )}
          </span>
        </p>
      )}
      {failed && (
        <div className="lg-alert" role="alert">
          <b>
            <svg {...SVG} strokeWidth={2} stroke="var(--danger-text)">
              <path d="M12 3 2 20h20z" />
              <path d="M12 10v4M12 17h.01" />
            </svg>{" "}
            Couldn’t write the summary ({clock(failed.created_at)})
          </b>
          <p>
            {claudeFailureReason(failed.error)} Nothing was saved and the session is untouched.
          </p>
          {!claude.remote && (
            <div className="lg-alert-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={!claude.canStart("summarise")}
                onClick={() => claude.open("summarise")}
              >
                Retry
              </button>
            </div>
          )}
        </div>
      )}
      {handoverAlert && (
        <div className="lg-alert" role="alert">
          <b>
            <svg {...SVG} strokeWidth={2} stroke="var(--danger-text)">
              <path d="M12 3 2 20h20z" />
              <path d="M12 10v4M12 17h.01" />
            </svg>{" "}
            Couldn’t write the handover ({clock(handoverAlert.created_at)})
          </b>
          <p>
            {claudeFailureReason(handoverAlert.error)} Nothing was saved and the session is
            untouched.
          </p>
          {!claude.remote && (
            <div className="lg-alert-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={!claude.canStart("handover")}
                onClick={() => claude.open("handover")}
              >
                Retry
              </button>
            </div>
          )}
        </div>
      )}
      {card.handover && (
        <HandoverIssueLine
          sessionId={card.session_id}
          handover={card.handover}
          followUp={card.handover_follow_up}
          canAct={!claude.remote}
          onShowIssue={onShowIssue}
        />
      )}
      {read.text}
      {followUp && (
        <p className="lg-issue">
          <svg {...SVG} strokeWidth={2}>
            <path d="M5 21V4m0 0h11l-2 4 2 4H5" />
          </svg>
          <span>
            {FOLLOW_UP_KIND_LABELS[followUp.kind]}:{" "}
            {onShowIssue ? (
              <button type="button" className="lg-link" onClick={() => onShowIssue(followUp.id)}>
                {followUp.title}
              </button>
            ) : (
              followUp.title
            )}
            {` · ${FOLLOW_UP_STATUS_LABELS[followUp.status]}`}
          </span>
        </p>
      )}
      {showCheckpoints && (
        <CheckpointHistory
          card={card}
          now={now}
          canFlag={canFlagRows}
          onFlag={onFlag}
          session={cardSession(card)}
          onShowIssue={onShowIssue}
          focusRow={focusCheckpoint}
        />
      )}
      <div className="lg-actions">
        {offersResume && <CopyResumeButton resume={resume} />}
        {onContinue && continuing && <ContinueButton onPress={() => onContinue(continuing)} />}
        {read.button}
        {claude.buttons}
        <button type="button" className="button" onClick={() => onOpenSession(card.session_id)}>
          <svg {...SVG} strokeWidth={2} width={18} height={18}>
            <rect x="5" y="3" width="14" height="18" rx="2" />
            <path d="M9 8h6M9 12h6M9 16h4" />
          </svg>
          Open session card
        </button>
        {onFlag && (
          <button
            type="button"
            className={card.flag_count > 0 ? "icon-button lg-flagged" : "icon-button"}
            aria-label={card.flag_count > 0 ? `Flag (${card.flag_count} already flagged)` : "Flag"}
            title="Opens the flag dialog. Next, choose Fix later, Bookmark or Hand over."
            onClick={() => onFlag({ type: "session", sessionId: card.session_id, session: cardSession(card) })}
          >
            <svg {...SVG} strokeWidth={2} fill={card.flag_count > 0 ? "currentColor" : "none"}>
              <path d="M5 21V4m0 0h11l-2 4 2 4H5" />
            </svg>
          </button>
        )}
        {(card.checkpoint_count > 0 || card.started_at !== null) && (
          <button
            type="button"
            className="button lg-quiet"
            aria-expanded={showCheckpoints}
            onClick={() => setShowCheckpoints((open) => !open)}
          >
            <svg {...SVG}>
              <path d="m9 6 6 6-6 6" />
            </svg>
            {showCheckpoints ? "Hide checkpoints" : "Show checkpoints"}
          </button>
        )}
        {note.button}
      </div>
      {note.field}
      {offersResume && <ResumeStatusLine resume={resume} />}
      {!offersResume && showsWorkingNote(card) && (
        <p className="resume-status">No resume command while this session is working.</p>
      )}
      {claude.notes}
      {claude.dialog}
    </article>
  );
}
