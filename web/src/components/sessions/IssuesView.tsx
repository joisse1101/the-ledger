import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  useFollowUps,
  useMarkDone,
  useMeta,
  useReopenFollowUp,
  useTranscripts,
  useUndoFollowUp,
} from "../../api/queries";
import type { FollowUp, FollowUpStatus } from "../../api/types";
import type { SessionFiltersState } from "../../hooks/useSessionFilters";
import {
  FOLLOW_UP_KIND_LABELS,
  FOLLOW_UP_STATUS_LABELS,
  filterFollowUps,
  issueNumber,
  traceEvents,
  undoableDone,
  undoableLink,
  withStatus,
} from "../../lib/issues";
import { clockWithDay } from "../../lib/timeline";
import { FlagIssueDialog, type FlagStep } from "./FlagIssueDialog";
import { IssueStatusBadge } from "./IssueStatusBadge";
import { IssueEvidenceList } from "./IssueEvidenceList";
import { NoteCard } from "./NoteCard";
import { ForToolsPanel, HandoverActions, NEXT_STEP, SESSION_DELETED_REASON, handoverGone } from "./HandoverIssueParts";
import { LinkSessionDialog } from "./LinkSessionDialog";
import { IssueStatusChips, useIssueStatusChip } from "./IssueStatusChips";
import { SessionsFilterBar } from "./SessionsFilterBar";
import styles from "./IssuesView.module.css";

const LEGEND: { status: FollowUpStatus; text: string }[] = [
  { status: "waiting", text: "Flagged or handed over, and nobody has continued it yet." },
  { status: "picked-up", text: "A session continues it. It is not done until you mark it done." },
  { status: "done", text: "You marked it done, or a session continued a handover." },
];
const LEGEND_NOTE = "The number on the Issues tab counts follow-ups that are Waiting. The All chip counts every one, Done ones too.";
const TRACE_NOTE = "Marking a follow-up done never changes a session or a repo.";

function when(value: string, now: Date): string {
  return clockWithDay(new Date(value), now);
}

function SessionLink({ id, children, onOpen }: { id: string; children: string; onOpen: (id: string) => void }) {
  return (
    <button type="button" className={styles.linkBtn} onClick={() => onOpen(id)}>
      {children}
    </button>
  );
}

/** Where a follow-up was flagged: the session, or its title once it is deleted, and when. */
function FlaggedIn({ followUp, now, onOpen }: { followUp: FollowUp; now: Date; onOpen: (id: string) => void }) {
  const origin = followUp.flagged_in;
  if (!origin) return <>No session, {when(followUp.created_at, now)}</>;
  return (
    <>
      {origin.deleted ? <span>{origin.title} (session deleted)</span> : <SessionLink id={origin.session_id} onOpen={onOpen}>{origin.title}</SessionLink>}
      , {when(followUp.created_at, now)}
    </>
  );
}

/** The chip of the session that continues a follow-up, or "No session yet". */
function ContinuedBy({ followUp, onOpen }: { followUp: FollowUp; onOpen: (id: string) => void }) {
  const session = followUp.current_session;
  if (!session) return <span className={styles.none}>No session yet</span>;
  return (
    <div className={styles.chips}>
      <button type="button" className={styles.chip} disabled={session.deleted} onClick={() => onOpen(session.session_id)}>
        {session.title}
        <small>{session.deleted ? "Deleted" : session.status === "ended" ? "Ended" : session.status_label}</small>
      </button>
    </div>
  );
}

function IssueLink({ url }: { url: string }) {
  if (!url.startsWith("https://")) return null;
  const number = issueNumber(url);
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      View issue {number ? `#${number}` : ""}
    </a>
  );
}

interface Pending {
  followUp: FollowUp;
  step: FlagStep;
}

/** The Issues view of Manage Sessions: every follow-up, with where it was flagged, the session that
 *  continues it and what can be done next. A remote device only reads. */
export function IssuesView({
  filterState,
  onOpenSession,
}: {
  filterState: SessionFiltersState;
  onOpenSession: (id: string) => void;
}) {
  const { filters, view } = filterState;
  const projects = useTranscripts({ limit: 1 }).data?.pages[0]?.options.projects ?? [];
  const meta = useMeta();
  const query = useFollowUps();
  const markDone = useMarkDone();
  const reopen = useReopenFollowUp();
  const undo = useUndoFollowUp();
  const failed = [markDone, reopen, undo].find((mutation) => mutation.isError);
  const busy = markDone.isPending || reopen.isPending || undo.isPending;
  const [linking, setLinking] = useState<FollowUp | null>(null);
  const [chip, setChip] = useIssueStatusChip();
  const [searchParams, setSearchParams] = useSearchParams();
  // `?issue=<id>` opens the view with that follow-up selected (Show on a flagged message).
  const [selectedId, setSelectedId] = useState<number | null>(() => {
    const wanted = Number(searchParams.get("issue"));
    return Number.isInteger(wanted) && wanted > 0 ? wanted : null;
  });
  const [pending, setPending] = useState<Pending | null>(null);
  // Open message: the Sessions page opens that session's card with the message in view.
  const openMessage = (sessionId: string, index: number) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("session", sessionId);
      next.set("message", String(index));
      return next;
    });
  // Open checkpoint: the Timeline opens that session's history at the row.
  const openCheckpoint = (sessionId: string, checkpointId: number | null) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("view", "timeline");
      next.delete("issue");
      // Group by Project draws the progress report, which has no cards to open.
      next.delete("group");
      next.set("checkpoint_session", sessionId);
      next.set("checkpoint", checkpointId === null ? "started" : String(checkpointId));
      return next;
    });
  const canAct = meta.data?.is_local === true;
  const now = useMemo(() => new Date(), [query.dataUpdatedAt]);
  const inFilters = useMemo(() => filterFollowUps(query.data ?? [], filters, now), [query.data, filters, now]);
  const rows = useMemo(() => withStatus(inFilters, chip), [inFilters, chip]);
  const selected = rows.find((followUp) => followUp.id === selectedId) ?? null;
  // Open on the first issue so its trace shows, as the board draws it. Once: the user may close the trace.
  const autoSelected = useRef(false);
  useEffect(() => {
    if (autoSelected.current || !query.data) return;
    autoSelected.current = true;
    if (selectedId === null && rows.length > 0) setSelectedId(rows[0].id);
  }, [query.data, rows, selectedId]);

  return (
    <section aria-label="Issues">
      <SessionsFilterBar
        view={view}
        filters={filters}
        onChange={filterState.setFilters}
        onClear={filterState.clear}
        projectOptions={projects}
      />
      <IssueStatusChips className={styles.chipRow} followUps={inFilters} value={chip} onChange={setChip} />
      <p className={styles.lead}>
        What you flagged to come back to, and the handovers. Select one to see where it came from and its steps. The
        Filters panel holds only Range and Project.
      </p>
      {query.isError && <p className="lg-empty" role="alert">The follow-ups could not be loaded.</p>}
      {query.isPending && <p className="lg-empty">Loading the follow-ups…</p>}
      {failed && <p className="lg-empty" role="alert">That could not be done. {failed.error?.message}</p>}
      {query.data && (
        <div className={styles.split}>
          <div className={styles.list}>
            {rows.length === 0 && (
              <div className={styles.empty} role="status">
                {inFilters.length === 0 || chip === "all" ? (
                  <>
                    <b>No follow-ups</b>
                    <span>Flag a session, a message or a checkpoint and it shows here, unless the filters hide it.</span>
                  </>
                ) : (
                  <>
                    <b>No follow-up is {FOLLOW_UP_STATUS_LABELS[chip]}</b>
                    <span>Switch to All to see every follow-up.</span>
                  </>
                )}
              </div>
            )}
            {rows.map((followUp) => {
              const isSelected = followUp.id === selectedId;
              const isHandover = followUp.kind === "handover";
              const done = followUp.status === "done";
              const link = undoableLink(followUp);
              const closed = undoableDone(followUp);
              return (
                <article
                  key={followUp.id}
                  className={isSelected ? `${styles.issue} ${styles.sel}` : styles.issue}
                  aria-label={followUp.title}
                  onClick={(event) => {
                    // A click on the card selects it; a click on a button or link inside keeps its own job.
                    if (!(event.target as HTMLElement).closest("button, a, select")) setSelectedId(followUp.id);
                  }}
                >
                  <div className={styles.top}>
                    <button
                      type="button"
                      className={styles.titleBtn}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedId(followUp.id)}
                    >
                      {followUp.title}
                    </button>
                    <span className={styles.tag}>{FOLLOW_UP_KIND_LABELS[followUp.kind]}</span>
                    <IssueStatusBadge status={followUp.status} />
                  </div>
                  <dl className={styles.facts}>
                    <dt>Project</dt>
                    <dd>
                      <span className={styles.mono}>{followUp.project || "Unknown"}</span>
                    </dd>
                    <dt>Flagged in</dt>
                    <dd>
                      <FlaggedIn followUp={followUp} now={now} onOpen={onOpenSession} />
                    </dd>
                    <dt>Continued by</dt>
                    <dd>
                      <ContinuedBy followUp={followUp} onOpen={onOpenSession} />
                    </dd>
                    {followUp.issue_url && (
                      <>
                        <dt>GitHub</dt>
                        <dd>
                          <IssueLink url={followUp.issue_url} />
                        </dd>
                      </>
                    )}
                  </dl>
                  {canAct && isHandover && followUp.status === "waiting" && !handoverGone(followUp) && (
                    <p className={styles.nextStep}><b>Next step:</b> {NEXT_STEP}</p>
                  )}
                  {canAct && (
                    <div className={styles.actions}>
                      {isHandover ? (
                        <HandoverActions followUp={followUp} onOpenSession={onOpenSession} onLink={() => setLinking(followUp)} />
                      ) : (
                        !done && (
                          <>
                            <button type="button" className="button" onClick={() => setPending({ followUp, step: "prompt" })}>
                              Copy a prompt for this follow-up
                            </button>
                            {followUp.kind === "fix-later" && !followUp.issue_url && (
                              <button type="button" className="button" onClick={() => setPending({ followUp, step: "issue" })}>
                                Write an issue
                              </button>
                            )}
                          </>
                        )
                      )}
                      <span className={styles.grow} />
                      {link && (
                        <button
                          type="button"
                          className={styles.linkAction}
                          disabled={busy}
                          onClick={() => undo.mutate({ id: followUp.id, actionId: link.action_id })}
                        >
                          Undo link
                        </button>
                      )}
                      {closed && (
                        <button
                          type="button"
                          className={styles.linkAction}
                          disabled={busy}
                          onClick={() => undo.mutate({ id: followUp.id, actionId: closed.action_id })}
                        >
                          Undo
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.linkAction}
                        disabled={busy}
                        onClick={() => (done ? reopen.mutate(followUp.id) : markDone.mutate(followUp.id))}
                      >
                        {done ? "Reopen" : "Mark done"}
                      </button>
                    </div>
                  )}
                  {canAct && isHandover && !done && handoverGone(followUp) && (
                    <p className={styles.none} role="status">{SESSION_DELETED_REASON}</p>
                  )}
                </article>
              );
            })}
            <section className={styles.legend} aria-label="Statuses">
              <h2>What the statuses mean</h2>
              <p className={styles.legendNote}>{LEGEND_NOTE}</p>
              <ul>
                {LEGEND.map((item) => (
                  <li key={item.status}>
                    <IssueStatusBadge status={item.status} />
                    {item.text}
                  </li>
                ))}
              </ul>
            </section>
          </div>
          {selected && (
            <aside className={styles.panel} aria-label="Trace">
              <div className={styles.panelHead}>
                <p className={styles.eyebrow}>Trace</p>
                <h2>{selected.title}</h2>
                <div>
                  <IssueStatusBadge status={selected.status} />
                </div>
              </div>
              {selected.kind !== "handover" && (
                <section aria-label="Where it was flagged">
                  <h3>Where it was flagged</h3>
                  <div className={styles.flagBox}>
                    <div className={styles.meta}>
                      <span className={styles.tag}>{FOLLOW_UP_KIND_LABELS[selected.kind]}</span>
                      <FlaggedIn followUp={selected} now={now} onOpen={onOpenSession} />
                    </div>
                    <p>{selected.note || "No note was written."}</p>
                  </div>
                </section>
              )}
              <IssueEvidenceList followUp={selected} now={now} onOpenMessage={openMessage} onOpenCheckpoint={openCheckpoint} />
              <section aria-label="Steps">
                <h3>Steps</h3>
                <ol className={styles.trace}>
                  {traceEvents(selected).map((event) => (
                    <li key={event.key} className={event.note ? styles.noteRow : undefined}>
                      {event.note ? (
                        <NoteCard
                          note={event.note}
                          now={now}
                          sessionPrefix="From"
                          sessionTitle={selected.steps.find((s) => s.session_id === event.note?.session_id)?.session_title}
                        />
                      ) : (
                        <>
                          <div className={styles.rail}>
                            <i className={event.kind === "session" ? undefined : styles.dotDone} />
                            <span />
                          </div>
                          <div className={styles.event}>
                            <p className={styles.eventHead}>{event.text}</p>
                            <span className={styles.when}>
                              {when(event.when, now)}
                              {event.who && <> · {event.who}</>}
                            </span>
                            {event.sessionId && (
                              <button type="button" className={styles.openCard} onClick={() => onOpenSession(event.sessionId ?? "")}>
                                Open session card
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
              {selected.kind === "handover" && <ForToolsPanel followUp={selected} now={now} />}
              <p className={styles.note}>{TRACE_NOTE}</p>
            </aside>
          )}
        </div>
      )}
      {linking && <LinkSessionDialog followUp={linking} onClose={() => setLinking(null)} />}
      {pending && (
        <FlagIssueDialog
          followUp={pending.followUp}
          initialStep={pending.step}
          onClose={() => setPending(null)}
          onShowIssues={() => setPending(null)}
        />
      )}
    </section>
  );
}
