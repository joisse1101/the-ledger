import { useId, useRef, useState } from "react";
import { useMeta, useOutcome } from "../../api/queries";
import type { TimelineCard as Card } from "../../api/types";
import { claudeFailureReason } from "../../lib/claudeFailure";
import { handoverContinue, type ContinueSource } from "../../lib/continueDialog";
import type { FlagPrefill, FlagSessionInfo, FlagSource } from "../../lib/flagDialog";
import { handoverRetry } from "../../lib/handoverRetry";
import { sessionActions, type SessionAction, type SessionActionId } from "../../lib/sessionActions";
import { clock, dateWithClock, lastSummary, metaText } from "../../lib/timeline";
import { ActionsMenu } from "../ActionsMenu";
import { focusWithoutTip, HintTip } from "../HintTip";
import { CheckpointHistory } from "./CheckpointHistory";
import { ClaudeRunNotes, RETRY_TIP } from "./ClaudeActions";
import { useCopyResume } from "./CopyResumeCommand";
import { FlagTag } from "./FlagTag";
import { FollowUpLine, FollowUpRetry } from "./FollowUpLine";
import { useReadHandover } from "./HandoverText";
import { useSessionNote } from "./QuickNote";
import { ActionButton } from "./SessionCardActions";
import { menuItems } from "./sessionMenu";
import { StatusBadge } from "./StatusBadge";

export const FOLDER_GONE_LINE = "Folder no longer exists. Only the resume command is off.";
const CHECKPOINTS_TIP = "Shows or hides the checkpoint history. Read the last line to see where the work stopped.";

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
  const latest = lastSummary(card);
  if (latest) {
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

/** A summary or handover that could not be written, with the way to try again. */
function FailedAlert({
  title,
  at,
  error,
  retry,
}: {
  title: string;
  at: string | undefined;
  error: string | undefined;
  /** Left out on a device that only reads. */
  retry?: { label: string; tip: string; off: boolean; primary: boolean; onPress: () => void };
}) {
  return (
    <div className="lg-alert" role="alert">
      <b>
        <svg {...SVG} strokeWidth={2} stroke="var(--danger-text)">
          <path d="M12 3 2 20h20z" />
          <path d="M12 10v4M12 17h.01" />
        </svg>{" "}
        {title}
        {at && ` (${clock(at)})`}
      </b>
      <p>{claudeFailureReason(error)} Nothing was saved and the session is untouched.</p>
      {retry && (
        <div className="lg-alert-actions">
          <HintTip text={retry.tip}>
            {(tipId) => (
              <button type="button" className={retry.primary ? "button button-primary" : "button"} aria-describedby={tipId} disabled={retry.off} onClick={retry.onPress}>
                {retry.label}
              </button>
            )}
          </HintTip>
        </div>
      )}
    </div>
  );
}

function FailedChip({ label }: { label: string }) {
  return (
    <span className="lg-chip-bad">
      <svg {...SVG} width={14} height={14}>
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
      {label}
    </span>
  );
}

export interface TimelineCardProps {
  card: Card;
  now: Date;
  onOpenSession: (id: string) => void;
  /** Opens the flag dialog, for the session or one of its checkpoint rows. Left out where that is not possible
   *  (a remote device). */
  onFlag?: (source: FlagSource, prefill?: FlagPrefill) => void;
  /** Opens the Continue dialog of the card's handover. Left out on a remote device. */
  onContinue?: (followUp: ContinueSource) => void;
  /** Opens the "I continued this in…" picker of the handover's follow-up. */
  onLink?: (followUp: { id: number }) => void;
  /** Opens the Summarise confirmation. */
  onSummarise?: (card: Card) => void;
  /** Said when the estimate found nothing new to summarise. */
  nothingNew?: string;
  /** A local request may flag checkpoint rows; a remote device only sees the flags. */
  canFlagRows?: boolean;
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

/** One session on the Timeline: status, why it started, the latest summary, and what to do with it. */
export function TimelineCard({
  card,
  now,
  onOpenSession,
  onFlag,
  onContinue,
  onLink,
  onSummarise,
  nothingNew,
  canFlagRows = false,
  focusCheckpoint = null,
}: TimelineCardProps) {
  const [showCheckpoints, setShowCheckpoints] = useState(focusCheckpoint !== null);
  const isLocal = useMeta().data?.is_local === true;
  const cardRef = useRef<HTMLElement>(null);
  // The note field and the handover note are opened from the menu, so they give the focus back to its button.
  const focusMenuButton = () => focusWithoutTip(cardRef.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]'));
  const note = useSessionNote({ id: card.session_id, title: card.title }, focusMenuButton);
  const resume = useCopyResume({ sessionId: card.session_id, folder: card.folder, folderExists: card.folder_exists });
  const read = useReadHandover(card.session_id, card.handover, false, focusMenuButton);
  const reasonId = useId();

  const actions = sessionActions(
    {
      status: card.status,
      folder: card.folder,
      folderExists: card.folder_exists,
      handover: card.handover,
      claude: card.claude,
      isLocal,
    },
    "card",
  );
  const main = (id: SessionActionId) => actions.main.find((action) => action.id === id);
  const next = main("continue");
  const handOver = main("hand-over");
  const open = main("open") as SessionAction;
  const flag = main("flag");
  const canSummarise = isLocal && card.claude?.summarise.enabled === true && card.claude.run?.state !== "running";

  const followUp = handoverContinue(card.handover, card.project);
  const summarise = () => onSummarise?.(card);
  const items = menuItems(actions.menu, resume, {
    link: () => followUp && onLink?.({ id: followUp.id }),
    "read-handover": read.toggle,
    summarise,
    "add-note": note.toggle,
  }).map((item) => (item.id === "read-handover" && read.open ? { ...item, label: "Hide handover" } : item));

  const run = card.claude?.run ?? null;
  // A run that just failed is shown like a failed attempt, also before the card has that attempt.
  const failedSummary =
    card.latest_checkpoint?.state === "failed"
      ? card.latest_checkpoint
      : run?.action === "summarise" && run.state === "failed"
        ? { created_at: run.finished_at, error: run.error }
        : null;
  const failedRun = run?.action === "handover" && run.state === "failed" ? run : null;
  const handoverFailed = card.handover_failure || failedRun;
  const retryHandover = () => {
    void handoverRetry(card, cardSession(card)).then(([source, prefill]) => onFlag?.(source, prefill));
  };

  const finished = card.status === "ended" || card.status === "handed-over";
  const meta = metaText(card, now);
  const links = card.follow_up;

  return (
    <article ref={cardRef} data-session={card.session_id} className={card.status === "needs-you" ? "lg-card is-needs" : "lg-card"} aria-label={card.title}>
      <header className="lg-head">
        <div className="lg-title-row">
          <h3 className="lg-title">{card.title}</h3>
          <StatusBadge session={card} />
          <FlagTag count={card.flag_count} />
          {failedSummary && <FailedChip label="Summary failed" />}
          {handoverFailed && <FailedChip label="Handover failed" />}
        </div>
      </header>
      <FollowUpLine links={links} seeTrail />
      {links?.continued_in && card.status === "ended" && (
        <p className="lg-hint">Nothing to do here. Open that session to carry on.</p>
      )}
      {links?.continues && <p className="lg-hint">The handover is already done.</p>}
      <p className="lg-meta">
        <span className="lg-path">{branchText(card)}</span>
        {meta && <span>{meta}</span>}
      </p>
      <dl className="lg-rows">
        <dt>Why it started</dt>
        <dd>
          {card.why || "No first prompt was recorded."}{" "}
          {card.why && <span className="lg-by">· from the first prompt</span>}
        </dd>
        <dt>{finished ? "Result" : "Now"}</dt>
        <dd>
          <NowRow card={card} />
          {finished && <OutcomeLine sessionId={card.session_id} />}
        </dd>
      </dl>
      {card.status === "handed-over" && (
        <p className="lg-next">
          <svg {...SVG} strokeWidth={2}>
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
          <span>
            Next: press Continue and choose where to carry on.
            {card.handover?.created_at && ` Handover note written ${dateWithClock(card.handover.created_at)}.`}
          </span>
        </p>
      )}
      {failedSummary && (
        <FailedAlert
          title="Couldn’t write the summary"
          at={failedSummary.created_at}
          error={failedSummary.error}
          retry={
            isLocal
              ? {
                  label: "Retry",
                  tip: RETRY_TIP,
                  off: !canSummarise,
                  // Continue is the one primary button of a handed over card.
                  primary: card.status !== "handed-over",
                  onPress: summarise,
                }
              : undefined
          }
        />
      )}
      {handoverFailed && (
        <FailedAlert
          title="Couldn’t write the handover"
          at={card.handover_failure?.created_at ?? failedRun?.finished_at}
          error={failedRun?.error ?? card.handover_failure?.error}
          retry={
            isLocal && onFlag && card.status !== "handed-over"
              ? {
                  label: "Try again",
                  tip: "Opens the flag dialog with Hand over chosen, and your note. Nothing runs until you confirm.",
                  off: handOver?.off !== undefined,
                  primary: true,
                  onPress: retryHandover,
                }
              : undefined
          }
        />
      )}
      <FollowUpRetry sessionId={card.session_id} handover={card.handover} canAct={isLocal} />
      {read.text}
      {showCheckpoints && (
        <CheckpointHistory
          card={card}
          now={now}
          canFlag={canFlagRows}
          onFlag={onFlag}
          session={cardSession(card)}
          focusRow={focusCheckpoint}
        />
      )}
      <div className="lg-actions">
        {next && onContinue && (
          <ActionButton action={next} primary reasonId={reasonId} onPress={() => followUp && onContinue(followUp)} />
        )}
        {next?.off && (
          <p id={reasonId} className="session-dialog-reason">
            {next.off}
          </p>
        )}
        {handOver && onFlag && (
          <ActionButton
            action={handOver}
            reasonId={reasonId}
            onPress={() =>
              onFlag({ type: "session", sessionId: card.session_id, session: cardSession(card) }, { initialChoice: "handover" })
            }
          />
        )}
        {handOver?.off && (
          <p id={reasonId} className="session-dialog-reason">
            {handOver.off}
          </p>
        )}
        <ActionButton action={open} onPress={() => onOpenSession(card.session_id)} />
        {flag && onFlag && (
          <HintTip text={flag.tip}>
            {(tipId) => (
              <button
                type="button"
                className={card.flag_count > 0 ? "icon-button lg-flagged" : "icon-button"}
                aria-label={card.flag_count > 0 ? `Flag (${card.flag_count} already flagged)` : "Flag"}
                aria-describedby={tipId}
                onClick={() => onFlag({ type: "session", sessionId: card.session_id, session: cardSession(card) })}
              >
                <svg {...SVG} strokeWidth={2} fill={card.flag_count > 0 ? "currentColor" : "none"}>
                  <path d="M5 21V4m0 0h11l-2 4 2 4H5" />
                </svg>
              </button>
            )}
          </HintTip>
        )}
        <ActionsMenu label={`More actions for ${card.title}`} items={items} />
        {(card.checkpoint_count > 0 || card.started_at !== null) && (
          <HintTip text={CHECKPOINTS_TIP} align="end">
            {(tipId) => (
              <button
                type="button"
                className="button lg-quiet"
                aria-expanded={showCheckpoints}
                aria-describedby={tipId}
                onClick={() => setShowCheckpoints((was) => !was)}
              >
                <svg {...SVG}>
                  <path d="m9 6 6 6-6 6" />
                </svg>
                {showCheckpoints ? "Hide checkpoints" : "Show checkpoints"}
              </button>
            )}
          </HintTip>
        )}
      </div>
      {!card.folder_exists && <p className="session-dialog-reason">{FOLDER_GONE_LINE}</p>}
      {note.field}
      <ClaudeRunNotes card={card} nothingNew={nothingNew} />
    </article>
  );
}
