import { useState } from "react";
import { useCheckpoints, useHandover, useOutcome, useRetryCheckpoint, useRetryHandover } from "../../api/queries";
import type { Checkpoint, TimelineCard as Card } from "../../api/types";
import { clock, clockWithDay, firstSummaryDue, metaText } from "../../lib/timeline";
import { StatusBadge } from "./StatusBadge";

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

/** A finished session reads "Completed" on the Timeline, not the status set's "Ended". */
function CompletedBadge() {
  return (
    <span className="status-cell">
      <span className="status-badge status-completed" data-status="ended">
        <svg {...SVG}>
          <circle cx="12" cy="12" r="9" />
          <path d="m8 12 3 3 5-6" />
        </svg>
        Completed
      </span>
    </span>
  );
}

function branchText(card: Card): string {
  return [card.project, card.git_branch].filter(Boolean).join(" · ");
}

function kindText(checkpoint: Checkpoint): string {
  if (checkpoint.state === "failed") return "Summary failed";
  return checkpoint.source === "session" ? "Note from the session" : "Checkpoint · by the Ledger";
}

function CheckpointHistory({ card, now }: { card: Card; now: Date }) {
  const query = useCheckpoints(card.session_id, true);
  if (query.isPending) return <p className="lg-hint">Loading checkpoints…</p>;
  if (query.isError) return <p className="lg-hint">The checkpoints could not be loaded.</p>;
  const ordered = [...query.data].reverse();
  const latestId = ordered.length ? ordered[ordered.length - 1].id : null;
  const rows = [
    {
      key: "start",
      time: card.started_at,
      kind: "Started",
      text: card.why,
      cls: "is-first",
    },
    ...ordered.map((cp) => ({
      key: String(cp.id),
      time: cp.created_at,
      kind:
        cp.id === latestId && cp.state === "ok"
          ? `Latest ${kindText(cp).replace(/^./, (c) => c.toLowerCase())}`
          : kindText(cp),
      text: cp.state === "failed" ? cp.error || "The summary could not be written." : cp.summary,
      cls: cp.id === latestId ? "is-last" : "",
    })),
  ];
  if (rows.length === 1) rows[0].cls = "is-first is-last";
  return (
    <div className="lg-cps">
      <h4>
        Checkpoint history · {ordered.length} {ordered.length === 1 ? "entry" : "entries"}
      </h4>
      <ol className="lg-tl">
        {rows.map((row) => (
          <li key={row.key} className={`lg-cp ${row.cls}`.trim()}>
            <time className="lg-t" dateTime={row.time ?? undefined}>
              {row.time ? clockWithDay(new Date(row.time), now) : "--"}
            </time>
            <span>
              {row.text} <span className="lg-by">· {row.kind}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function HandoverText({
  sessionId,
  handover,
}: {
  sessionId: string;
  handover: { created_at: string; pointer: string };
}) {
  const query = useHandover(sessionId, true);
  if (query.isPending) return <p className="lg-hint">Loading the handover…</p>;
  if (query.isError) return <p className="lg-hint">The handover could not be loaded.</p>;
  return (
    <section className="lg-hosec" aria-label="Handover">
      <div className="lg-ho-top">
        <h4>Handover, written {clock(handover.created_at)} by the Ledger</h4>
        <span className="lg-by">
          {handover.pointer && <code>{handover.pointer} · </code>}
          read-only here
        </span>
      </div>
      <pre className="lg-ho" aria-label="Handover text">
        {query.data.text}
      </pre>
    </section>
  );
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
function NowRow({ card, now }: { card: Card; now: Date }) {
  const latest = card.latest_checkpoint;
  if (card.status === "handed-over") {
    return (
      <>
        Nothing is running. The session was waiting for you, so the Ledger wrote a handover from its transcript.
        {latest?.state === "ok" && (
          <span className="lg-when">Checkpoint {clock(latest.created_at)} · by the Ledger</span>
        )}
      </>
    );
  }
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
  if (card.status === "ended") return <>Finished without a summary.</>;
  const due = firstSummaryDue(card);
  return (
    <>
      Nothing to report yet.
      {due && due.getTime() > now.getTime() && (
        <span className="lg-when">First summary by the Ledger at {clock(due)}</span>
      )}
    </>
  );
}

export interface TimelineCardProps {
  card: Card;
  now: Date;
  onOpenSession: (id: string) => void;
  /** Brings the session's terminal to the front. Left out where that is not possible (a remote device). */
  onOpenTerminal?: (card: Card) => void;
  terminalPending?: boolean;
  /** Starts a fresh session seeded with the card's handover. Left out where that is not possible (a remote device). */
  onResumeFromHandover?: (card: Card) => void;
  /** Opens the Flag an issue dialog. Left out where that is not possible (a remote device). */
  onFlag?: (card: Card) => void;
  /** Resumes the session itself, with its full context. */
  onResumeSession?: (card: Card) => void;
  resumePending?: boolean;
  /** Why the last Resume from handover on this card failed. */
  resumeError?: string | null;
  /** Whether Retry is offered for a failed handover: only on this PC, where the server accepts it. */
  canRetryHandover?: boolean;
}

/** One session on the Timeline: status, why it started, the latest summary, and what to open. */
export function TimelineCard({
  card,
  now,
  onOpenSession,
  onOpenTerminal,
  terminalPending = false,
  onResumeFromHandover,
  onFlag,
  onResumeSession,
  resumePending = false,
  resumeError = null,
  canRetryHandover = true,
}: TimelineCardProps) {
  const [showCheckpoints, setShowCheckpoints] = useState(false);
  const [showHandover, setShowHandover] = useState(false);
  const retry = useRetryCheckpoint();
  const retryHandover = useRetryHandover();
  const meta = metaText(card, now);
  const failed = card.latest_checkpoint?.state === "failed" ? card.latest_checkpoint : null;
  const handoverFailed = card.handover_failure;
  const nowLabel = card.status === "ended" ? "Result" : "Now";
  return (
    <article className={card.status === "needs-you" ? "lg-card is-needs" : "lg-card"} aria-label={card.title}>
      <header className="lg-head">
        <div className="lg-title-row">
          <h3 className="lg-title">{card.title}</h3>
          {card.status === "ended" ? <CompletedBadge /> : <StatusBadge session={card} />}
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
          <NowRow card={card} now={now} />
          {card.status === "ended" && <OutcomeLine sessionId={card.session_id} />}
        </dd>
      </dl>
      {card.handover && (
        <p className="lg-fact">
          <svg {...SVG} strokeWidth={2}>
            <path d="M6 3h9l4 4v14H6z" />
            <path d="M14 3v5h5M9 13h7M9 17h7" />
          </svg>
          <span>
            Handover {clock(card.handover.created_at)} · by the Ledger
            {card.handover.pointer && (
              <>
                {" "}
                · saved to memory <code>{card.handover.pointer}</code>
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
            {failed.error || "The Ledger could not write this summary."} Nothing was saved and the session is untouched.
          </p>
          {retry.isError && <p role="status">{retry.error instanceof Error ? retry.error.message : "Retry failed."}</p>}
          <div className="lg-alert-actions">
            <button
              type="button"
              className="button button-primary"
              disabled={retry.isPending}
              onClick={() => retry.mutate(card.session_id)}
            >
              {retry.isPending ? "Retrying…" : "Retry"}
            </button>
          </div>
        </div>
      )}
      {handoverFailed && (
        <div className="lg-alert" role="alert">
          <b>
            <svg {...SVG} strokeWidth={2} stroke="var(--danger-text)">
              <path d="M12 3 2 20h20z" />
              <path d="M12 10v4M12 17h.01" />
            </svg>{" "}
            Couldn’t write the handover ({clock(handoverFailed.created_at)})
          </b>
          <p>
            {handoverFailed.error || "The Ledger could not write this handover."} Nothing was saved and the session is
            untouched.
          </p>
          {retryHandover.isError && (
            <p role="status">{retryHandover.error instanceof Error ? retryHandover.error.message : "Retry failed."}</p>
          )}
          {canRetryHandover && (
            <div className="lg-alert-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={retryHandover.isPending}
                onClick={() => retryHandover.mutate(card.session_id)}
              >
                {retryHandover.isPending ? "Retrying…" : "Retry"}
              </button>
            </div>
          )}
        </div>
      )}
      {resumeError && (
        <p className="lg-hint" role="alert">
          {resumeError}
        </p>
      )}
      {showHandover && card.handover && <HandoverText sessionId={card.session_id} handover={card.handover} />}
      {card.flag_count > 0 && (
        <p className="lg-issue">
          <svg {...SVG} strokeWidth={2}>
            <path d="M5 21V4m0 0h11l-2 4 2 4H5" />
          </svg>
          <span>{card.flag_count === 1 ? "1 issue flagged" : `${card.flag_count} issues flagged`} in this session</span>
        </p>
      )}
      {showCheckpoints && <CheckpointHistory card={card} now={now} />}
      <div className="lg-actions">
        {card.handover && onResumeFromHandover && (
          <span className="lg-act-col">
            <button
              type="button"
              className="button"
              disabled={resumePending}
              onClick={() => onResumeFromHandover(card)}
            >
              <svg {...SVG} strokeWidth={2}>
                <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 8v4l3 2" />
              </svg>
              {resumePending ? "Starting…" : "Resume from handover"}
            </button>
            <span className="lg-act-hint">A fresh session, seeded with the handover</span>
          </span>
        )}
        {card.handover && onResumeSession && (
          <button type="button" className="button" onClick={() => onResumeSession(card)}>
            <svg {...SVG} strokeWidth={2}>
              <path d="M7 4v16l13-8z" />
            </svg>
            Resume session
          </button>
        )}
        {onOpenTerminal && card.status !== "ended" && (
          <button type="button" className="button" disabled={terminalPending} onClick={() => onOpenTerminal(card)}>
            <svg {...SVG} strokeWidth={2}>
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="m7 9 3 3-3 3M13 15h4" />
            </svg>
            Open in terminal
          </button>
        )}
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
            aria-label={card.flag_count > 0 ? `Flag an issue (${card.flag_count} already flagged)` : "Flag an issue"}
            title="Flag an issue"
            onClick={() => onFlag(card)}
          >
            <svg {...SVG} strokeWidth={2} fill={card.flag_count > 0 ? "currentColor" : "none"}>
              <path d="M5 21V4m0 0h11l-2 4 2 4H5" />
            </svg>
          </button>
        )}
        {card.handover && (
          <button
            type="button"
            className="button lg-quiet"
            aria-expanded={showHandover}
            onClick={() => setShowHandover((open) => !open)}
          >
            <svg {...SVG}>
              <path d="m9 6 6 6-6 6" />
            </svg>
            {showHandover ? "Hide handover" : "Read handover"}
          </button>
        )}
        {card.checkpoint_count > 0 && (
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
      </div>
    </article>
  );
}
