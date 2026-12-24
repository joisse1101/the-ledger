import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, NetworkError } from "../../api/client";
import { useDismissSuggestion, useMarkSeveralDone, useUndoFollowUp, useUndoSeveral } from "../../api/queries";
import type { DoneConflict, FollowUp } from "../../api/types";
import { useViewportClass } from "../../hooks/useViewportClass";
import { ageText, handoverCount, originSearch } from "../../lib/followUps";
import { ConfirmDialog } from "../ConfirmDialog";
import { HintTip } from "../HintTip";
import { InfoIcon, TickIcon, WarningIcon } from "./dialogIcons";
import styles from "./ClearHandoversDialog.module.css";

const TITLE = "Clear old handovers";

/** "Not the same work", as long as it can be taken back here. */
interface Removed {
  actionId: string;
  wasTicked: boolean;
}

interface Result {
  actionId: string;
  /** The ids of the checklist in its order, for the list after Undo. */
  order: number[];
  done: number;
  linked: number;
  /** Titles of the old handovers that were not ticked. */
  stayed: string[];
}

interface Undone {
  /** In the checklist's order. */
  rows: { id: number; title: string; outcome: "Waiting again" | "unchanged" }[];
  skipped: number;
}

/** How many titles the result names before it counts the rest. */
const NAMED_AT_MOST = 3;

type Failure = { conflicts: DoneConflict[] } | { lead: string; text: string };

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

function reason(error: Error): string {
  return error instanceof NetworkError ? "the Ledger did not answer." : sentence(error.message);
}

/** "A", "A and B", "A, B and C". */
function named(titles: string[]): string {
  return titles.length < 2 ? titles.join("") : `${titles.slice(0, -1).join(", ")} and ${titles[titles.length - 1]}`;
}

function namedShort(titles: string[]): string {
  const rest = titles.length - NAMED_AT_MOST;
  return rest > 0 ? `${titles.slice(0, NAMED_AT_MOST).join(", ")} and ${rest} more` : named(titles);
}

/** What the line about ticked rows that left the checklist says. */
function leftText(left: FollowUp[], waiting: FollowUp[]): string {
  const still = (f: FollowUp) => waiting.some((w) => w.id === f.id);
  const of = (titles: string[], one: string, many: string) =>
    titles.length > 0 && `${named(titles)} ${titles.length === 1 ? one : many} the list.`;
  return [
    of(left.filter((f) => !still(f)).map((f) => f.title), "is no longer Waiting, so it left", "are no longer Waiting, so they left"),
    of(left.filter(still).map((f) => f.title), "was handed over again, so it left", "were handed over again, so they left"),
  ]
    .filter(Boolean)
    .join(" ");
}

/** Which edges of a scrolling box hide rows, kept current as it scrolls, resizes or changes. */
function useHiddenEdges() {
  const ref = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ above: false, below: false });
  const measure = useCallback(() => {
    const box = ref.current;
    const above = !!box && box.scrollTop > 1;
    const below = !!box && box.scrollHeight - box.clientHeight - box.scrollTop > 1;
    setEdges((prev) => (prev.above === above && prev.below === below ? prev : { above, below }));
  }, []);
  useEffect(measure);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  return { ref, edges, measure };
}

function conflictText(conflicts: DoneConflict[]): string {
  const of = (why: DoneConflict["reason"]) => conflicts.filter((c) => c.reason === why).map((c) => c.title);
  const gone = of("not-waiting");
  const changed = of("suggestion-changed");
  return [
    gone.length > 0 && `${named(gone)} ${gone.length === 1 ? "is" : "are"} no longer Waiting.`,
    changed.length > 0 && `The likely session changed for ${named(changed)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

function resultText({ done, linked, stayed }: Result): string {
  const under = done === 1 ? "It is under Done" : "They are under Done";
  let text = `${under}.`;
  if (linked === done) text = `${under}, ${done === 1 ? "" : "each "}linked to its likely session.`;
  else if (linked > 0) text = `${under}, ${linked} of them linked to ${linked === 1 ? "its likely session" : "their likely sessions"}.`;
  text += " No session or note was deleted.";
  if (stayed.length > 0) text += ` ${namedShort(stayed)} ${stayed.length === 1 ? "is" : "are"} still Waiting.`;
  return text;
}

/** The checklist of the old handovers: tick those that are finished, mark them done in one action, and undo
 *  it. Those with a likely continuation are ticked at first. The ticks are the user's from then on: a later
 *  load of the list changes the rows, not the ticks. */
export function ClearHandoversDialog({
  handovers,
  waiting,
  now,
  onClose,
}: {
  /** The old handovers, newest first. */
  handovers: FollowUp[];
  /** Every Waiting follow-up, to say why a row left. */
  waiting: FollowUp[];
  now: Date;
  onClose: () => void;
}) {
  const [params] = useSearchParams();
  // A narrow screen has no session card: the sessions are not opened from here.
  const narrow = useViewportClass() === "narrow";
  const markDone = useMarkSeveralDone();
  const undoAll = useUndoSeveral();
  const dismiss = useDismissSuggestion();
  const undoOne = useUndoFollowUp();
  const [ticks, setTicks] = useState(() => new Set(handovers.filter((f) => f.suggestion).map((f) => f.id)));
  const [removed, setRemoved] = useState<Record<number, Removed>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [undone, setUndone] = useState<Undone | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [rowFocus, setRowFocus] = useState<{ id: number; on: "removed" | "box" } | null>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const { ref: listRef, edges, measure } = useHiddenEdges();
  const [left, setLeft] = useState<FollowUp[]>([]);
  const leftRef = useRef<HTMLParagraphElement>(null);
  const shown = useRef(handovers);
  const allRef = useRef<HTMLInputElement>(null);

  const ticked = handovers.filter((f) => ticks.has(f.id));
  const count = ticked.length;
  const allTicked = handovers.length > 0 && count === handovers.length;
  const likelyOnes = count > 0 && handovers.every((f) => ticks.has(f.id) === !!f.suggestion);
  const saving = markDone.isPending;
  const busy = saving || dismiss.isPending || undoOne.isPending || undoAll.isPending;
  const step = result === null ? "list" : undone ? "undone" : "result";

  // A ticked row that goes while the checklist is open is named. Not while saving or after: those are the
  // rows the user closes, and a conflict names its own.
  useEffect(() => {
    const before = shown.current;
    shown.current = handovers;
    const here = new Set(handovers.map((f) => f.id));
    const gone = saving || result ? [] : before.filter((f) => !here.has(f.id) && ticks.has(f.id));
    if (gone.length === 0 && !left.some((f) => here.has(f.id))) return;
    setLeft([...left.filter((f) => !here.has(f.id)), ...gone]);
    // The row may have held the focus.
    if (gone.length > 0 && (document.activeElement === document.body || !document.activeElement?.isConnected)) leftRef.current?.focus();
  }, [handovers, saving, result, ticks, left]);
  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = count > 0 && !allTicked;
  }, [count, allTicked, step]);
  useEffect(() => failureRef.current?.focus(), [failure]);
  // The button that was pressed is gone, so the row's new line or its box takes the focus.
  useEffect(() => {
    if (!rowFocus) return;
    listRef.current?.querySelector<HTMLElement>(`[data-item="${rowFocus.id}"] [data-focus="${rowFocus.on}"]`)?.focus();
    setRowFocus(null);
  }, [rowFocus]);

  function tick(id: number, on: boolean) {
    setTicks((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function refused(error: Error) {
    const changed = error instanceof ApiError && error.status === 409;
    setFailure(
      changed
        ? { lead: "The suggestion changed.", text: "Nothing was changed, and the follow-ups were loaded again." }
        : { lead: "Couldn't save the change:", text: `${reason(error)} It is unchanged. Try again.` },
    );
  }

  function notSameWork({ id, suggestion }: FollowUp) {
    if (!suggestion) return;
    setFailure(null);
    const wasTicked = ticks.has(id);
    dismiss.mutate(
      { id, sessionId: suggestion.session_id },
      {
        onSuccess: (answer) => {
          tick(id, false);
          setRemoved((prev) => ({ ...prev, [id]: { actionId: answer.action_id, wasTicked } }));
          setRowFocus({ id, on: "removed" });
        },
        onError: refused,
      },
    );
  }

  function putBack(id: number, { actionId, wasTicked }: Removed) {
    setFailure(null);
    undoOne.mutate(
      { id, actionId },
      {
        onSuccess: () => {
          tick(id, wasTicked);
          setRemoved(({ [id]: _, ...rest }) => rest);
          setRowFocus({ id, on: "box" });
        },
        onError: refused,
      },
    );
  }

  function submit() {
    setFailure(null);
    // Only a match that is on the screen now is linked.
    const items = ticked.map((f) => (f.suggestion ? { id: f.id, link_session_id: f.suggestion.session_id } : { id: f.id }));
    const linked = ticked.filter((f) => f.suggestion).length;
    const stayed = handovers.filter((f) => !ticks.has(f.id)).map((f) => f.title);
    const order = handovers.map((f) => f.id);
    markDone.mutate(items, {
      onSuccess: (answer) => setResult({ actionId: answer.action_id, order, done: items.length, linked, stayed }),
      onError: (error) => {
        const conflicts = error instanceof ApiError ? (error.body.conflicts as DoneConflict[] | undefined) : undefined;
        if (conflicts?.length) {
          setTicks((prev) => new Set([...prev].filter((id) => !conflicts.some((c) => c.id === id))));
          setFailure({ conflicts });
        } else {
          setFailure({ lead: "Couldn't save the change:", text: `${reason(error)} Nothing was changed and your ticks are kept. Try again.` });
        }
      },
    });
  }

  function undo({ actionId, order }: Result) {
    setFailure(null);
    undoAll.mutate(actionId, {
      onSuccess: ({ follow_ups, skipped }) => {
        const kept = new Set(skipped.map((s) => s.id));
        const rows: Undone["rows"] = [
          ...follow_ups.filter((f) => !kept.has(f.id)).map(({ id, title }) => ({ id, title, outcome: "Waiting again" as const })),
          ...skipped.map(({ id, title }) => ({ id, title, outcome: "unchanged" as const })),
        ];
        setUndone({ rows: rows.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)), skipped: skipped.length });
      },
      onError: (error) => setFailure({ lead: "Couldn't undo:", text: reason(error) }),
    });
  }

  const alert = failure && (
    <div ref={failureRef} className={styles.alert} role="alert" tabIndex={-1}>
      <WarningIcon />
      {"conflicts" in failure ? (
        <span>
          <b>Nothing was changed.</b> {conflictText(failure.conflicts)} The list was loaded again, and your other ticks are kept.
        </span>
      ) : (
        <span>
          <b>{failure.lead}</b> {failure.text}
        </span>
      )}
    </div>
  );

  const back = {
    confirmLabel: "Back to Follow-ups",
    confirmTone: "primary" as const,
    confirmTip: "Returns to the list.",
    cancelLabel: null,
    onConfirm: onClose,
    onCancel: onClose,
  };

  if (result && undone) {
    const { rows, skipped } = undone;
    return (
      <ConfirmDialog open drawn className={styles.dialog} step={step} title={TITLE} {...back}>
        <p className={styles.said} role="status" data-step-focus>
          {skipped > 0
            ? "Undone, except for what was changed since."
            : rows.length === 1
              ? "Undone. It is Waiting again."
              : "Undone. They are Waiting again."}
        </p>
        <ul className={styles.outcome}>
          {rows.map((f) => (
            <li key={f.id}>
              {f.title}: {f.outcome}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    );
  }

  if (result) {
    return (
      <ConfirmDialog
        open
        drawn
        className={styles.dialog}
        step={step}
        title={
          <>
            <TickIcon /> {handoverCount(result.done)} marked done
          </>
        }
        {...back}
        pending={undoAll.isPending}
        extraActions={
          <HintTip text={result.linked > 0 ? "Puts them back to Waiting and removes the links." : "Puts them back to Waiting."}>
            {(tipId) => (
              <button type="button" className="button" aria-describedby={tipId} disabled={undoAll.isPending} onClick={() => undo(result)}>
                Undo
              </button>
            )}
          </HintTip>
        }
      >
        <p className={`${styles.said} ${styles.result}`} role="status" data-step-focus>
          <InfoIcon />
          <span>{resultText(result)}</span>
        </p>
        {alert}
      </ConfirmDialog>
    );
  }

  const empty = handovers.length === 0;
  return (
    <ConfirmDialog
      open
      drawn
      className={styles.dialog}
      step={step}
      title={TITLE}
      confirmLabel={empty ? null : count === 0 ? "Mark done" : `Mark ${count} done`}
      confirmTone="primary"
      confirmDisabled={count === 0 || busy}
      confirmTip="Moves the ticked handovers to Done and links their likely sessions. You can undo it."
      cancelTip="Closes this without changing anything."
      actionsNote={empty ? null : count === 0 ? "Tick at least one." : "Unticked ones stay Waiting."}
      pending={saving}
      onConfirm={submit}
      onCancel={onClose}
    >
      <p className={styles.note}>Tick the ones that are finished. This deletes no session and no note.</p>
      {alert}
      <p ref={leftRef} className={left.length > 0 ? styles.left : undefined} role="status" tabIndex={-1}>
        {left.length > 0 && leftText(left, waiting)}
      </p>
      {empty ? (
        <p className={styles.note} role="status">
          No handover has waited more than 7 days now.
        </p>
      ) : (
        <>
          <label className={allTicked ? `${styles.opt} ${styles.on}` : styles.opt}>
            <input
              ref={allRef}
              type="checkbox"
              checked={allTicked}
              disabled={saving}
              onChange={() => setTicks(new Set(allTicked ? [] : handovers.map((f) => f.id)))}
            />
            <span>
              <b>{handovers.length === 1 ? "Select all" : `Select all ${handovers.length}`}</b>
              <small>
                {count} ticked now{likelyOnes ? ": those with a likely continuation" : ""}
              </small>
            </span>
          </label>
          {narrow && handovers.some((f) => f.suggestion) && <p className={styles.meta}>Open this on a wider screen to see the session.</p>}
          <div className={styles.scroller} data-above={edges.above || undefined} data-below={edges.below || undefined}>
            <ul ref={listRef} className={styles.list} onScroll={measure}>
            {handovers.map((followUp) => {
              const { id, title, suggestion } = followUp;
              const gone = removed[id];
              const on = ticks.has(id);
              return (
                <li key={id} data-item={id}>
                  <label className={on ? `${styles.opt} ${styles.on}` : styles.opt}>
                    <input type="checkbox" data-focus="box" checked={on} disabled={saving} onChange={(event) => tick(id, event.target.checked)} />
                    <span>
                      <b>{title}</b>
                      <small>
                        {ageText(followUp.waiting_since ?? followUp.created_at, now)} old ·{" "}
                        {suggestion
                          ? `Likely continued in “${suggestion.title}”. Marking it done also links that session.`
                          : "No continuation found."}
                      </small>
                    </span>
                  </label>
                  {suggestion && (
                    <div className={styles.rowActions}>
                      {!narrow && (
                        <HintTip floating text={`Opens ${suggestion.title} so you can check it. Nothing changes.`}>
                          {(tipId) => (
                            // A new tab, so this checklist and its ticks stay as they are.
                            <Link
                              className="button"
                              to={{ search: originSearch(params, { type: "session", sessionId: suggestion.session_id }).toString() }}
                              target="_blank"
                              rel="noopener"
                              aria-describedby={tipId}
                            >
                              Open session
                            </Link>
                          )}
                        </HintTip>
                      )}
                      <HintTip floating text={`Removes the match with ${suggestion.title}. ${title} stays Waiting.`}>
                        {(tipId) => (
                          <button type="button" className={`button ${styles.quiet}`} disabled={busy} aria-describedby={tipId} onClick={() => notSameWork(followUp)}>
                            Not the same work
                          </button>
                        )}
                      </HintTip>
                    </div>
                  )}
                  {gone && (
                    <div className={styles.removed} role="status" tabIndex={-1} data-focus="removed">
                      <span>Match removed. Still Waiting.</span>
                      <HintTip floating text="Puts the match back.">
                        {(tipId) => (
                          <button type="button" className="button" disabled={busy} aria-describedby={tipId} onClick={() => putBack(id, gone)}>
                            Undo
                          </button>
                        )}
                      </HintTip>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          </div>
        </>
      )}
    </ConfirmDialog>
  );
}
