import { useId, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { FollowUp, FollowUpKind, FollowUpStatus } from "../../api/types";
import {
  ACTION_LABELS,
  FOLLOW_UP_KIND_LABELS,
  FOLLOW_UP_STATUS_LABELS,
  actionTooltip,
  actionsFor,
  ageText,
  continuationOf,
  followUpSearch,
  hintText,
  originOf,
  originSearch,
  type FollowUpActionId,
} from "../../lib/followUps";
import { offersDone } from "../../lib/linkedIssues";
import { useViewportClass } from "../../hooks/useViewportClass";
import { HintTip } from "../HintTip";
import { FollowUpSuggestion } from "./FollowUpSuggestion";
import { IssueLine } from "./IssueLine";
import { useIssueCheck } from "./useIssueCheck";
import styles from "./FollowUpRow.module.css";

const KIND_PATHS: Record<FollowUpKind, string> = {
  "fix-later": "M5 21V4M5 4h11l-2 4 2 4H5",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  handover: "M7 3h8l4 4v14H7zM14 3v5h5",
};

const STATUS_PATHS: Record<FollowUpStatus, string> = {
  waiting: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  "picked-up": "M5 12h14M13 6l6 6-6 6",
  done: "M5 12.5l4.5 4.5L19 7.5",
};

const STATUS_CLASSES: Record<FollowUpStatus, string> = {
  waiting: styles.waiting,
  "picked-up": styles.pickedUp,
  done: styles.done,
};

function Mark({ path }: { path: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export function FollowUpKindBadge({ kind }: { kind: FollowUpKind }) {
  return (
    <span className={styles.kind}>
      <Mark path={KIND_PATHS[kind]} />
      {FOLLOW_UP_KIND_LABELS[kind]}
    </span>
  );
}

export function FollowUpStatusBadge({ status }: { status: FollowUpStatus }) {
  return (
    <span className={`${styles.badge} ${STATUS_CLASSES[status]}`}>
      <Mark path={STATUS_PATHS[status]} />
      {FOLLOW_UP_STATUS_LABELS[status]}
    </span>
  );
}

/** A session a follow-up names: a link while it exists, its title and that it is gone once deleted. A narrow
 *  screen has no session card to open, so the name is text there. */
export function SessionName({ title, deleted, search }: { title: string; deleted: boolean; search: URLSearchParams }) {
  const narrow = useViewportClass() === "narrow";
  if (deleted) return <>{title} (session deleted)</>;
  if (narrow) return <b>{title}</b>;
  return <Link to={{ search: search.toString() }}>{title}</Link>;
}

export interface FollowUpActionHandlers {
  onContinue: (followUp: FollowUp) => void;
  onDone: (followUp: FollowUp) => void;
  onReopen: (followUp: FollowUp) => void;
  onUnlink: (followUp: FollowUp) => void;
  onLink: (followUp: FollowUp) => void;
  /** Yes, and No, to the suggested continuation. */
  onAccept: (followUp: FollowUp) => void;
  onDismiss: (followUp: FollowUp) => void;
}

const OFF_REASON = "Only on the PC the Ledger runs on.";

/** The actions a read-only device sees, turned off. Any other one is left out there. */
const SHOWN_OFF: readonly FollowUpActionId[] = ["continue", "link", "done", "reopen"];

/** The buttons of a follow-up that another device sees turned off. Empty when its status has none. */
export function offActions(followUp: FollowUp): FollowUpActionId[] {
  return actionsFor(followUp).filter((action) => SHOWN_OFF.includes(action));
}

/** The line that says why those buttons are off. */
export function OffReason({ id }: { id: string }) {
  return (
    <p id={id} className={styles.meta}>
      {OFF_REASON}
    </p>
  );
}

/** The buttons a follow-up's kind and status allow, each with what it does in a tooltip. */
export function FollowUpActions({
  followUp,
  busy,
  handlers,
  only,
  offReason,
  tipAlign = "wide-end",
  children,
}: {
  followUp: FollowUp;
  busy: boolean;
  handlers: FollowUpActionHandlers;
  /** Keeps only these of the allowed actions. */
  only?: readonly FollowUpActionId[];
  /** On a read-only device: the id of the line with the reason. The buttons of `offActions` are drawn off. */
  offReason?: string;
  /** A row's buttons sit at its right end on a wide screen; the trail's always start at the left. */
  tipAlign?: "start" | "wide-end";
  /** More buttons of the same bar, drawn after the actions. */
  children?: ReactNode;
}) {
  const press: Record<FollowUpActionId, () => void> = {
    continue: () => handlers.onContinue(followUp),
    link: () => handlers.onLink(followUp),
    done: () => handlers.onDone(followUp),
    reopen: () => handlers.onReopen(followUp),
    unlink: () => handlers.onUnlink(followUp),
  };

  function button(action: FollowUpActionId): ReactNode {
    const tone = action === "continue" ? " button-primary" : action === "done" ? ` ${styles.quiet}` : "";
    return (
      <HintTip key={action} text={actionTooltip(action, followUp.suggestion?.title, followUp.kind)} align={tipAlign}>
        {(tipId) => (
          <button
            type="button"
            className={`button${tone}`}
            disabled={offReason !== undefined || (busy && action !== "link" && action !== "continue")}
            aria-describedby={offReason ? `${offReason} ${tipId}` : tipId}
            onClick={press[action]}
          >
            {ACTION_LABELS[action]}
          </button>
        )}
      </HintTip>
    );
  }

  const actions = (offReason ? offActions(followUp) : actionsFor(followUp)).filter((action) => !only || only.includes(action));
  return (
    <div className={offReason ? `${styles.actions} ${styles.off}` : styles.actions}>
      {actions.map(button)}
      {children}
    </div>
  );
}

export interface FollowUpRowProps {
  followUp: FollowUp;
  now: Date;
  /** True on a device that only reads. Undefined until that is known: no action shows then. */
  readOnly: boolean | undefined;
  busy: boolean;
  handlers: FollowUpActionHandlers;
  /** Says that the suggestion was removed, with its Undo. */
  removed?: ReactNode;
}

export function FollowUpRow({ followUp, now, readOnly, busy, handlers, removed }: FollowUpRowProps) {
  const [params] = useSearchParams();
  const canAct = readOnly === false;
  const reasonId = useId();
  const off = readOnly === true && offActions(followUp).length > 0;
  const origin = originOf(followUp);
  // A row's link to a message or checkpoint names it too: "a message in <title>".
  const target = origin.session?.target;
  const place = origin.lead !== "handed over" && target && target.type !== "session" ? `a ${target.type} in ` : "";
  const continuation = continuationOf(followUp);
  const hint = canAct ? hintText(followUp) : "";
  const trail = { search: followUpSearch(params, followUp.id).toString() };
  const check = useIssueCheck(followUp.id);
  const offer = canAct && offersDone(followUp, check);
  // While the offer shows, its Mark done is the only one on the row.
  const offered = offer ? actionsFor(followUp).filter((action) => action !== "done") : undefined;
  return (
    <li className={styles.row} data-item={followUp.id} tabIndex={-1} aria-label={followUp.title}>
      <div className={styles.tags}>
        <FollowUpKindBadge kind={followUp.kind} />
        <FollowUpStatusBadge status={followUp.status} />
        <span className={styles.meta}>FU-{followUp.id}</span>
        <span className={styles.meta}>{ageText(followUp.created_at, now)} old</span>
      </div>
      <h3 className={styles.title}>
        <Link to={trail}>
          {followUp.title}
        </Link>
      </h3>
      <p className={styles.meta}>
        {followUp.project || "Unknown"} · {place ? "flagged in" : origin.lead}
        {origin.lead === "handed over" ? (
          <>
            {" "}
            {origin.when}
            {origin.session && (
              <>
                {" "}
                in <SessionName title={origin.session.title} deleted={origin.session.deleted} search={originSearch(params, origin.session.target)} />
              </>
            )}
          </>
        ) : (
          <>
            {" "}
            {origin.session && (
              <>
                <SessionName title={place + origin.session.title} deleted={origin.session.deleted} search={originSearch(params, origin.session.target)} />
                {", "}
              </>
            )}
            {origin.when}
          </>
        )}
      </p>
      {/* A title is often the note's own words: they are shown once. */}
      {followUp.note && followUp.note.trim() !== followUp.title.trim() && <p className={styles.note}>{followUp.note}</p>}
      <IssueLine
        followUp={followUp}
        now={now}
        trail={trail}
        actions={canAct ? { check, offer, doneBusy: busy, onDone: () => handlers.onDone(followUp) } : undefined}
      />
      {continuation && (
        <p className={styles.meta}>
          {continuation.lead}{" "}
          <SessionName
            title={continuation.title}
            deleted={continuation.deleted}
            search={originSearch(params, { type: "session", sessionId: continuation.sessionId })}
          />
          . {continuation.linkedBy}
        </p>
      )}
      {!continuation && followUp.status === "done" && <p className={styles.meta}>Marked done by you.</p>}
      {(removed || (canAct && followUp.suggestion)) && (
        <div>
          {removed}
          {canAct && <FollowUpSuggestion followUp={followUp} busy={busy} handlers={handlers} />}
        </div>
      )}
      {hint && <p className={styles.meta}>{hint}</p>}
      {off && <OffReason id={reasonId} />}
      {(canAct || off) && <FollowUpActions followUp={followUp} busy={busy} handlers={handlers} only={offered} offReason={off ? reasonId : undefined} />}
    </li>
  );
}
