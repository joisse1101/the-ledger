import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams, type To } from "react-router-dom";
import { ApiError } from "../../api/client";
import { useHandover } from "../../api/queries";
import type { FollowUp, FollowUpHandover, LinkedIssue, Note } from "../../api/types";
import {
  FOLLOW_UP_STATUS_LABELS,
  actionsFor,
  handoverSessionDeleted,
  originSearch,
  quotedMessage,
  trailSteps,
  type TrailStep,
} from "../../lib/followUps";
import { offersDone } from "../../lib/linkedIssues";
import { dateWithClock } from "../../lib/timeline";
import { useViewportClass } from "../../hooks/useViewportClass";
import { HintTip } from "../HintTip";
import { FollowUpActions, FollowUpKindBadge, FollowUpStatusBadge, SessionName } from "./FollowUpRow";
import { FollowUpSuggestion } from "./FollowUpSuggestion";
import { LinkedIssues } from "./LinkedIssues";
import { NoteCard } from "./NoteCard";
import { useFollowUpActions } from "./useFollowUpActions";
import { useIssueCheck } from "./useIssueCheck";
import styles from "./FollowUpTrail.module.css";

const STEP_PATHS: Record<TrailStep["stage"], string> = {
  flagged: "M5 21V4M5 4h11l-2 4 2 4H5",
  continued: "M5 12h14M13 6l6 6-6 6",
  done: "M5 12.5l4.5 4.5L19 7.5",
};

function StepItem({ step }: { step: TrailStep }) {
  const [params] = useSearchParams();
  return (
    <li className={step.happened ? styles.step : `${styles.step} ${styles.todo}`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={STEP_PATHS[step.stage]} />
      </svg>
      <span className={styles.words}>
        <b>
          {step.lead}
          {step.session && (
            <>
              {" "}
              <SessionName title={step.session.title} deleted={step.session.deleted} search={originSearch(params, step.session.target)} />
            </>
          )}
        </b>
        {step.detail && <span className={styles.when}>{step.detail}</span>}
        {step.note && <span>{step.note}</span>}
      </span>
    </li>
  );
}

/** The handover note, read-only, with when it was written and its file name. */
function NoteText({ handover }: { handover: FollowUpHandover }) {
  const query = useHandover(handover.session_id, true, handover.pointer);
  if (query.isPending) return <p className={styles.meta}>Loading the handover…</p>;
  if (query.isError) {
    const gone = query.error instanceof ApiError && query.error.status === 404;
    return (
      <p className={styles.meta} role="alert">
        {gone ? "The handover note is gone. There is nothing to read." : "The handover could not be loaded."}
      </p>
    );
  }
  return (
    <>
      <p className={styles.meta}>
        Written {dateWithClock(query.data.created_at)}
        {query.data.pointer && (
          <>
            {" · "}
            <code>{query.data.pointer}</code> in the project memory folder
          </>
        )}
      </p>
      <pre className={styles.text} aria-label="Handover text">
        {query.data.text}
      </pre>
    </>
  );
}

const NARROW_LINE = "Open this on a wider screen to see the session.";
const READ_ONLY_LINE = "Only on the PC the Ledger runs on can you act on this.";

/** The session titles the follow-up knows, for the line that says where a note was written. */
function titleOf(followUp: FollowUp, note: Note): string | undefined {
  const known = [followUp.flagged_in, followUp.current_session].find((s) => s?.session_id === note.session_id);
  return known?.title || followUp.steps.find((s) => s.session_id === note.session_id)?.session_title;
}

export interface FollowUpTrailProps {
  followUp: FollowUp;
  /** True on a device that only reads. Undefined until that is known: no action shows then. */
  readOnly: boolean | undefined;
  /** The list, with the status and kind that were chosen. */
  back: To;
}

/** The trail of one follow-up: where it was flagged or handed over, where it was continued and when it was
 *  done, with the same actions as its row. A handover also shows its note here. */
export function FollowUpTrail({ followUp, readOnly, back }: FollowUpTrailProps) {
  const canAct = readOnly === false;
  const narrow = useViewportClass() === "narrow";
  const [reading, setReading] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const wasReading = useRef(false);
  const { busy, handlers, messages, removedLine, removedUndo, dialog } = useFollowUpActions(String(followUp.id), (answer) =>
    `Undone. It is ${FOLLOW_UP_STATUS_LABELS[answer.status]} again.`,
  );

  // Why this match on a row lands on the reason.
  const check = useIssueCheck(followUp.id);
  const offer = canAct && offersDone(followUp, check);
  const [removedIssue, setRemovedIssue] = useState<LinkedIssue | null>(null);
  // While the offer shows, its Mark done is the only one on the page.
  const offered = offer ? actionsFor(followUp).filter((action) => action !== "done") : undefined;

  const whyRef = useRef<HTMLDivElement>(null);
  const asked = (useLocation().state as { focusSuggestion?: boolean } | null)?.focusSuggestion === true;
  useEffect(() => {
    if (asked) whyRef.current?.focus();
  }, [asked]);

  // Opening the note and coming back both move the focus with what is on screen.
  useEffect(() => {
    if (reading) noteRef.current?.focus();
    else if (wasReading.current) toggleRef.current?.focus();
    wasReading.current = reading;
  }, [reading]);

  const isHandover = followUp.kind === "handover";
  const handover = followUp.handover;
  const deleted = isHandover && handoverSessionDeleted(followUp);
  const readable = isHandover && handover && !deleted ? handover : null;
  const now = new Date();

  const noteShown = reading && readable !== null;
  // Another device gets one line in place of the actions, and only the note's own button.
  const actionsElsewhere = readOnly === true && !noteShown && actionsFor(followUp).length > 0;
  const [params] = useSearchParams();
  const quoted = quotedMessage(followUp);
  const steps = trailSteps(followUp);
  const namesSession =
    steps.some((step) => step.session && !step.session.deleted) ||
    (followUp.status === "waiting" && canAct && followUp.suggestion !== null && followUp.suggestion !== undefined);
  const open = !narrow && readOnly !== true && quoted && !quoted.session_deleted && (
    <HintTip key="open" text={`Opens ${quoted.session_title || "the session"} at the bookmarked message. Nothing changes.`}>
      {(tipId) => (
        <Link
          className="button"
          aria-describedby={tipId}
          to={{ search: originSearch(params, { type: "message", sessionId: quoted.session_id, index: quoted.message_index }).toString() }}
        >
          Open session
        </Link>
      )}
    </HintTip>
  );

  // The one button of the trail that is not an action: it opens the note, and the note has the way back.
  const toggle = readable && (
    <HintTip key="note" text={noteShown ? "Returns to the steps of this follow-up. Nothing changes." : "Shows the note of this handover. Nothing changes."}>
      {(tipId) => (
        <button ref={toggleRef} type="button" className={`button ${styles.quiet}`} aria-describedby={tipId} onClick={() => setReading(!noteShown)}>
          {noteShown ? "Back to the trail" : "Read handover"}
        </button>
      )}
    </HintTip>
  );

  // Under a long note the way back stays in sight on a phone.
  const foot = (bar: ReactNode) => (noteShown ? <div className={styles.foot}>{bar}</div> : bar);

  return (
    <>
      <Link className={styles.back} to={back}>
        Back to Follow-ups
      </Link>
      <article className={styles.card} aria-label={followUp.title}>
        <div className={styles.tags}>
          <FollowUpKindBadge kind={followUp.kind} />
          <FollowUpStatusBadge status={followUp.status} />
          <span className={styles.meta}>FU-{followUp.id}</span>
        </div>
        <h2 className={styles.title} tabIndex={-1} data-trail-heading>
          {noteShown && readOnly ? `${followUp.title}: handover note` : followUp.title}
        </h2>
        {noteShown && readable ? (
          <div ref={noteRef} className={styles.note} tabIndex={-1} role="group" aria-label="Handover note">
            <NoteText handover={readable} />
          </div>
        ) : (
          <>
            {messages}
            {followUp.note && followUp.note.trim() !== followUp.title.trim() && <p className={styles.line}>{followUp.note}</p>}
            {quoted?.excerpt && <blockquote className={styles.quote}>“{quoted.excerpt}”</blockquote>}
            {removedLine(followUp.id, false)}
            {canAct && <FollowUpSuggestion followUp={followUp} busy={busy} handlers={handlers} why groupRef={whyRef} />}
            <LinkedIssues
              followUp={followUp}
              now={now}
              removed={removedIssue}
              onRemoved={setRemovedIssue}
              actions={canAct ? { check, offer, doneBusy: busy, onDone: () => handlers.onDone(followUp) } : undefined}
            />
            <ol className={styles.trail} aria-label="Trail">
              {steps.map((step) => (
                <StepItem key={step.key} step={step} />
              ))}
            </ol>
            {followUp.notes.map((note) => (
              <NoteCard key={note.id} note={note} now={now} sessionTitle={titleOf(followUp, note)} sessionPrefix="From" canFlag={canAct} />
            ))}
            {deleted && <p className={styles.meta}>The handover note was deleted with its session. There is nothing to read.</p>}
          </>
        )}
        {narrow && !noteShown && namesSession && <p className={styles.meta}>{NARROW_LINE}</p>}
        {actionsElsewhere && <p className={styles.meta}>{READ_ONLY_LINE}</p>}
        {foot(
        canAct ? (
          <FollowUpActions
            followUp={followUp}
            busy={busy}
            handlers={handlers}
            only={noteShown ? ["continue"] : offered}
            tipAlign="start"
          >
            {toggle}
            {open}
            {!noteShown && removedUndo(followUp.id)}
          </FollowUpActions>
        ) : (
          (toggle || open) && (
            <div className={styles.plainActions}>
              {toggle}
              {open}
            </div>
          )
        ),
        )}
      </article>
      {dialog}
    </>
  );
}
