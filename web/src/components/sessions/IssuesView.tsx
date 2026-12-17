import { useMemo, useState } from "react";
import { useIssues, useMeta, useTranscripts, useUpdateIssue } from "../../api/queries";
import type { FlaggedIssue, IssueStatus } from "../../api/types";
import type { SessionFiltersState } from "../../hooks/useSessionFilters";
import {
  ISSUE_STATUS_LABELS,
  ISSUE_TAG_LABELS,
  carriers,
  filterIssues,
  foundSession,
  traceEvents,
} from "../../lib/issues";
import { clockWithDay } from "../../lib/timeline";
import { ButtonSelector } from "../ButtonSelector";
import { FlagIssueDialog, type FlagStep } from "./FlagIssueDialog";
import { SessionsFilterBar } from "./SessionsFilterBar";
import styles from "./IssuesView.module.css";

type Show = "open" | "all";

const SHOW_OPTIONS: { value: Show; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "all", label: "All" },
];
const LEGEND: { status: IssueStatus; text: string }[] = [
  { status: "open", text: "Flagged, nobody is working on it yet." },
  { status: "started", text: "A session was started for it." },
  { status: "written", text: "Written up in the repo's tracker." },
  { status: "closed", text: "You marked it done. Hidden under Open." },
];
const TRACE_NOTE = "Resolving an issue only hides it under Open. It never changes a session or a repo.";

function badgeClass(status: IssueStatus): string {
  const tone = { open: styles.bOpen, started: styles.bSession, written: styles.bFiled, closed: styles.bResolved }[status];
  return `${styles.badge} ${tone}`;
}

const BADGE_ICONS: Record<IssueStatus, string> = {
  open: "M5 21V4m0 0h11l-2 4 2 4H5",
  started: "M7 4v16l13-8z",
  written: "M7 3h8l4 4v14H7zM14 3v5h5",
  closed: "m5 12 5 5 9-10",
};

function Badge({ status }: { status: IssueStatus }) {
  return (
    <span className={badgeClass(status)}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={BADGE_ICONS[status]} />
      </svg>
      {ISSUE_STATUS_LABELS[status]}
    </span>
  );
}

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
  const [show, setShow] = useState<Show>("open");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const canAct = meta.data?.is_local === true;
  const now = useMemo(() => new Date(), [query.dataUpdatedAt]);
  const rows = useMemo(
    () => filterIssues(query.data ?? [], filters, show === "all", now),
    [query.data, filters, show, now],
  );
  const selected = rows.find((issue) => issue.id === selectedId) ?? null;

  return (
    <section aria-label="Issues">
      <SessionsFilterBar
        view={view}
        filters={filters}
        onChange={filterState.setFilters}
        onClear={filterState.clear}
        projectOptions={projects}
        trailing={<ButtonSelector label="Filter issues" hideLabel options={SHOW_OPTIONS} value={show} onChange={setShow} />}
      />
      <p className={styles.lead}>
        Problems found while sessions were working. Select one to see where it was flagged and which sessions have
        worked on it since.
      </p>
      {query.isError && <p className="lg-empty" role="alert">The issues could not be loaded.</p>}
      {query.isPending && <p className="lg-empty">Loading the issues…</p>}
      {query.data && (
        <div className={styles.split}>
          <div className={styles.list}>
            {rows.length === 0 && (
              <div className={styles.empty} role="status">
                <b>{show === "open" ? "No open issues" : "No issues"}</b>
                <span>
                  {show === "open"
                    ? "Everything found so far is resolved, or the filters hide it. Switch to All to see them."
                    : "Flag an issue from a card on the Timeline and it shows here."}
                </span>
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
                    if (!(event.target as HTMLElement).closest("button, a, select")) setSelectedId(isSelected ? null : issue.id);
                  }}
                >
                  <div className={styles.top}>
                    <button
                      type="button"
                      className={styles.titleBtn}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedId(isSelected ? null : issue.id)}
                    >
                      {issue.title}
                    </button>
                    <Badge status={issue.status} />
                  </div>
                  <dl className={styles.facts}>
                    <dt>Repo</dt>
                    <dd>
                      <span className={styles.mono}>{issue.repo || "Not chosen yet"}</span>
                    </dd>
                    <dt>Found in</dt>
                    <dd>
                      {found ? (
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
                    <dt>Carried by</dt>
                    <dd>
                      {carried.length === 0 ? (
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
                              <small>{session.status === "ended" ? "Completed" : session.status_label}</small>
                            </button>
                          ))}
                        </div>
                      )}
                    </dd>
                  </dl>
                  {canAct && (
                    <div className={styles.actions}>
                      {issue.status !== "closed" && (
                        <button type="button" className="button" onClick={() => setPending({ issue, step: "session" })}>
                          Start a session
                        </button>
                      )}
                      {issue.status !== "closed" && issue.status !== "written" && (
                        <button type="button" className="button" onClick={() => setPending({ issue, step: "issue" })}>
                          Write an issue
                        </button>
                      )}
                      <span className={styles.grow} />
                      <button
                        type="button"
                        className={styles.linkAction}
                        disabled={update.isPending}
                        onClick={() => update.mutate({ id: issue.id, status: issue.status === "closed" ? "open" : "closed" })}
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
              <ul>
                {LEGEND.map((item) => (
                  <li key={item.status}>
                    <Badge status={item.status} />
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
                  <Badge status={selected.status} />
                </div>
              </div>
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
              <section aria-label="What happened since">
                <h3>What happened since</h3>
                {traceEvents(selected).length === 0 ? (
                  <p className={styles.none}>Nothing has happened since it was flagged.</p>
                ) : (
                  <ol className={styles.trace}>
                    {traceEvents(selected).map((event) => (
                      <li key={event.key}>
                        <div className={styles.rail}>
                          <i className={event.kind === "session" ? undefined : styles.dotDone} />
                          <span />
                        </div>
                        <div className={styles.event}>
                          <span className={styles.when}>{when(event.when, now)}</span>
                          <span className={styles.who}>{event.who}</span>
                          <p>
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
                          {event.sessionId && (
                            <button type="button" className={styles.openCard} onClick={() => onOpenSession(event.sessionId ?? "")}>
                              Open session card
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              <p className={styles.note}>{TRACE_NOTE}</p>
            </aside>
          )}
        </div>
      )}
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
