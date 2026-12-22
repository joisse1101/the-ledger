import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useIssues, useMeta, useRemoveLink, useReopenIssue, useTranscripts, useUpdateIssue } from "../../api/queries";
import type { FlaggedIssue, IssueStatus } from "../../api/types";
import type { SessionFiltersState } from "../../hooks/useSessionFilters";
import {
  ISSUE_TAG_LABELS,
  carriers,
  filterIssues,
  foundSession,
  issueNumber,
  traceEvents,
  withStatus,
} from "../../lib/issues";
import { clockWithDay } from "../../lib/timeline";
import { FlagIssueDialog, type FlagStep } from "./FlagIssueDialog";
import { IssueStatusBadge } from "./IssueStatusBadge";
import { IssueEvidenceList } from "./IssueEvidenceList";
import { NoteCard } from "./NoteCard";
import { ForToolsPanel, HandoverActions, HandoverCarrierLine, carrierOf, originOf } from "./HandoverIssueParts";
import { LinkSessionDialog } from "./LinkSessionDialog";
import { IssueStatusChips, useIssueStatusChip } from "./IssueStatusChips";
import { evidenceCountText } from "./IssuePicker";
import { SessionsFilterBar } from "./SessionsFilterBar";
import styles from "./IssuesView.module.css";

const LEGEND: { status: IssueStatus; text: string }[] = [
  { status: "open", text: "Flagged, nobody is working on it yet." },
  { status: "handed-over", text: "Handover issues only: a handover was written and the work is paused. The issue is to be resumed." },
  {
    status: "resumed",
    text: "Handover issues only: the work was resumed. The same session was resumed, or a new session carried on from the handover or the prompt.",
  },
  { status: "written", text: "Written up in the repo's tracker." },
  { status: "closed", text: "You marked it done." },
];
/** What an empty chip says, per the board: the status, then where to look. */
const EMPTY_BY_CHIP: Record<string, [string, string]> = {
  open: ["No open issues", "Everything found so far is resolved. Switch to All to see them."],
  "handed-over": ["No issues are handed over", "Switch to All to see every issue."],
  resumed: ["No issues are resumed", "Switch to All to see every issue."],
  written: ["No issues have been filed", "Switch to All to see every issue."],
  closed: ["No issues are resolved", "Switch to All to see every issue."],
};
const LEGEND_NOTE = "The number on the Issues tab counts issues not resolved. The All chip counts every issue, resolved ones too.";
const TRACE_NOTE = "Resolving an issue never changes a session or a repo.";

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

/** A handover issue's first session: who wrote the handover, and when the issue was made. */
function HandoverSession({ issue, now, onOpen }: { issue: FlaggedIssue; now: Date; onOpen: (id: string) => void }) {
  const origin = originOf(issue);
  if (!origin) return <>No session, {when(issue.created_at, now)}</>;
  return (
    <>
      {origin.deleted ? <span>{origin.title} (session deleted)</span> : <SessionLink id={origin.sessionId} onOpen={onOpen}>{origin.title}</SessionLink>}
      , {when(issue.created_at, now)}
    </>
  );
}

/** The chip of the session carrying a handover issue now, or "No session yet" before it is resumed. */
function HandoverCarrier({ issue, onOpen }: { issue: FlaggedIssue; onOpen: (id: string) => void }) {
  const carrier = carrierOf(issue);
  const origin = originOf(issue);
  const resumedOrMoved = issue.trace?.now_in || (carrier && carrier.session_id !== origin?.sessionId);
  if (!carrier || !resumedOrMoved) return <span className={styles.none}>No session yet</span>;
  return (
    <div className={styles.chips}>
      <button type="button" className={styles.chip} disabled={carrier.deleted} onClick={() => onOpen(carrier.session_id)}>
        {carrier.title}
        <small>{carrier.deleted ? "Deleted" : carrier.status === "ended" ? "Ended" : carrier.status_label}</small>
      </button>
    </div>
  );
}

interface Pending {
  issue: FlaggedIssue;
  step: FlagStep;
}

/** The Issues view of Manage Sessions: the issues flagged from Timeline cards, with where each was
 *  found, the sessions that carry it and what can be done next. A remote device only reads. */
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
  const query = useIssues();
  const update = useUpdateIssue();
  const reopen = useReopenIssue();
  const removeLink = useRemoveLink();
  const [linking, setLinking] = useState<FlaggedIssue | null>(null);
  const [chip, setChip] = useIssueStatusChip();
  const [searchParams, setSearchParams] = useSearchParams();
  // `?issue=<id>` opens the view with that issue selected (Show issue on a flagged message).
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
  // See how: flagging a checkpoint and tagging it happens on the Timeline's cards.
  const seeHow = () =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("view", "timeline");
      next.delete("issue");
      return next;
    });
  const canAct = meta.data?.is_local === true;
  const now = useMemo(() => new Date(), [query.dataUpdatedAt]);
  const inFilters = useMemo(() => filterIssues(query.data ?? [], filters, now), [query.data, filters, now]);
  const rows = useMemo(() => withStatus(inFilters, chip), [inFilters, chip]);
  const selected = rows.find((issue) => issue.id === selectedId) ?? null;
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
      <IssueStatusChips className={styles.chipRow} issues={inFilters} value={chip} onChange={setChip} />
      <p className={styles.lead}>
        Problems found while sessions were working, and issues you add yourself. Select one to see where it came from,
        its evidence and which sessions have worked on it since. The Filters panel holds only Range and Project: issues
        have no flagged state and are not grouped.
      </p>
      {query.isError && <p className="lg-empty" role="alert">The issues could not be loaded.</p>}
      {query.isPending && <p className="lg-empty">Loading the issues…</p>}
      {query.data && (
        <div className={styles.split}>
          <div className={styles.list}>
            {rows.length === 0 && (
              <div className={styles.empty} role="status">
                {inFilters.length === 0 ? (
                  <>
                    <b>No issues</b>
                    <span>Flag an issue from a card on the Timeline and it shows here, unless the filters hide it.</span>
                  </>
                ) : (
                  <>
                    <b>{(EMPTY_BY_CHIP[chip] ?? ["No issue has that status."])[0]}</b>
                    {EMPTY_BY_CHIP[chip] && <span>{EMPTY_BY_CHIP[chip][1]}</span>}
                  </>
                )}
              </div>
            )}
            {rows.map((issue) => {
              const found = foundSession(issue);
              const carried = carriers(issue);
              const isSelected = issue.id === selectedId;
              return (
                <article
                  key={issue.id}
                  className={isSelected ? `${styles.issue} ${styles.sel}` : styles.issue}
                  aria-label={issue.title}
                  onClick={(event) => {
                    // A click on the card selects it; a click on a button or link inside keeps its own job.
                    if (!(event.target as HTMLElement).closest("button, a, select")) setSelectedId(issue.id);
                  }}
                >
                  <div className={styles.top}>
                    <button
                      type="button"
                      className={styles.titleBtn}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedId(issue.id)}
                    >
                      {issue.title}
                    </button>
                    <IssueStatusBadge status={issue.status} />
                    {issue.added_by_user && <span className={styles.added}>Added by you</span>}
                  </div>
                  <dl className={styles.facts}>
                    {issue.added_by_user && issue.next_action && (
                      <>
                        <dt>Next action</dt>
                        <dd className={styles.nextAction}>{issue.next_action}</dd>
                      </>
                    )}
                    <dt>Repo</dt>
                    <dd>
                      <span className={styles.mono}>{issue.repo || "Not chosen yet"}</span>
                    </dd>
                    <dt>{issue.handover ? "Session" : "Found in"}</dt>
                    <dd>
                      {issue.handover ? (
                        <HandoverSession issue={issue} now={now} onOpen={onOpenSession} />
                      ) : issue.added_by_user ? (
                        <>Added by you, {when(issue.created_at, now)}</>
                      ) : found ? (
                        <>
                          <SessionLink id={found.session_id} onOpen={onOpenSession}>
                            {found.title}
                          </SessionLink>
                          , {when(issue.created_at, now)}
                        </>
                      ) : (
                        <>No session, {when(issue.created_at, now)}</>
                      )}
                    </dd>
                    <dt>Evidence</dt>
                    <dd>
                      {issue.evidence_count === 0 ? (
                        <span className={styles.none}>{issue.added_by_user ? "None yet" : "No evidence yet"}</span>
                      ) : (
                        evidenceCountText(issue.evidence_count)
                      )}
                    </dd>
                    <dt>{issue.handover && !issue.trace?.now_in ? "Last carrier" : "Carried by"}</dt>
                    <dd>
                      {issue.handover ? (
                        <HandoverCarrier issue={issue} onOpen={onOpenSession} />
                      ) : carried.length === 0 ? (
                        <span className={styles.none}>No session yet</span>
                      ) : (
                        <div className={styles.chips}>
                          {carried.map((session) => (
                            <button
                              key={session.session_id}
                              type="button"
                              className={styles.chip}
                              onClick={() => onOpenSession(session.session_id)}
                            >
                              {session.title}
                              <small>{session.status === "ended" ? "Ended" : session.status_label}</small>
                            </button>
                          ))}
                        </div>
                      )}
                    </dd>
                  </dl>
                  {issue.handover && (
                    <HandoverActions
                      issue={issue}
                      canAct={canAct}
                      busy={update.isPending || reopen.isPending}
                      onOpenSession={onOpenSession}
                      onLink={() => setLinking(issue)}
                      onResolve={() => update.mutate({ id: issue.id, status: "closed" })}
                      onReopen={() => reopen.mutate(issue.id)}
                    />
                  )}
                  {canAct && !issue.handover && (
                    <div className={styles.actions}>
                      {issue.status !== "closed" && (
                        <button type="button" className="button" onClick={() => setPending({ issue, step: "prompt" })}>
                          Copy a prompt for this issue
                        </button>
                      )}
                      {issue.status !== "closed" && issue.status !== "written" && (
                        <button type="button" className="button" onClick={() => setPending({ issue, step: "issue" })}>
                          Write an issue
                        </button>
                      )}
                      {issue.status === "written" && issueNumber(issue.issue_url) !== null && issue.issue_url.startsWith("https://") && (
                        <a className="button" href={issue.issue_url} target="_blank" rel="noopener noreferrer">
                          View issue #{issueNumber(issue.issue_url)}
                        </a>
                      )}
                      <span className={styles.grow} />
                      <button
                        type="button"
                        className={styles.linkAction}
                        disabled={update.isPending}
                        onClick={() => (issue.status === "closed" ? reopen.mutate(issue.id) : update.mutate({ id: issue.id, status: "closed" }))}
                      >
                        {issue.status === "closed" ? "Reopen" : "Mark resolved"}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
            <section className={styles.legend} aria-label="Issue statuses">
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
            <aside className={styles.panel} aria-label="Issue trace">
              <div className={styles.panelHead}>
                <p className={styles.eyebrow}>Trace</p>
                <h2>{selected.title}</h2>
                <div>
                  <IssueStatusBadge status={selected.status} />
                </div>
                {selected.handover && <HandoverCarrierLine issue={selected} onOpenSession={onOpenSession} />}
              </div>
              {!selected.handover && (
              <section aria-label="Where it was flagged">
                <h3>Where it was flagged</h3>
                <div className={styles.flagBox}>
                  <div className={styles.meta}>
                    <span className={styles.tag}>{ISSUE_TAG_LABELS[selected.kind]}</span>
                    {foundSession(selected) && (
                      <SessionLink id={foundSession(selected)?.session_id ?? ""} onOpen={onOpenSession}>
                        {foundSession(selected)?.title ?? ""}
                      </SessionLink>
                    )}
                    <span>{when(selected.created_at, now)}</span>
                  </div>
                  <p>{selected.description || "No note was written."}</p>
                </div>
              </section>
              )}
              <IssueEvidenceList evidence={selected.evidence} now={now} onOpenMessage={openMessage} onOpenCheckpoint={openCheckpoint} onSeeHow={seeHow} />
              <section aria-label="What happened since">
                <h3>What happened since</h3>
                {traceEvents(selected).length === 0 ? (
                  <p className={styles.none}>Nothing has happened since it was flagged.</p>
                ) : (
                  <ol className={styles.trace}>
                    {traceEvents(selected).map((event) => (
                      <li key={event.key} className={event.note ? styles.noteRow : undefined}>
                        {event.note ? (
                          <NoteCard
                            note={event.note}
                            now={now}
                            sessionPrefix="From"
                            sessionTitle={selected.sessions.find((s) => s.session_id === event.note?.session_id)?.title}
                          />
                        ) : (
                          <>
                        <div className={styles.rail}>
                          <i className={event.kind === "session" ? undefined : styles.dotDone} />
                          <span />
                        </div>
                        <div className={styles.event}>
                          <p className={styles.eventHead}>
                            {event.text}
                            {event.link?.startsWith("https://") && (
                              <>
                                {" "}
                                <a href={event.link} target="_blank" rel="noopener noreferrer">
                                  Open the issue
                                </a>
                              </>
                            )}
                          </p>
                          <span className={styles.when}>
                            {when(event.when, now)}
                            {event.who && <> · {event.who}</>}
                          </span>
                          {event.sessionId && (
                            <button type="button" className={styles.openCard} onClick={() => onOpenSession(event.sessionId ?? "")}>
                              Open session card
                            </button>
                          )}
                          {event.trace?.removable && canAct && (
                            <button
                              type="button"
                              className={styles.removeLink}
                              disabled={removeLink.isPending}
                              onClick={() => removeLink.mutate({ id: selected.id, eventId: event.trace?.id ?? 0 })}
                            >
                              Remove link
                            </button>
                          )}
                        </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              {selected.handover && <ForToolsPanel issue={selected} now={now} />}
              <p className={styles.note}>{TRACE_NOTE}</p>
            </aside>
          )}
        </div>
      )}
      {linking && <LinkSessionDialog issue={linking} onClose={() => setLinking(null)} />}
      {pending && (
        <FlagIssueDialog
          issue={pending.issue}
          initialStep={pending.step}
          onClose={() => setPending(null)}
          onShowIssues={() => setPending(null)}
        />
      )}
    </section>
  );
}
