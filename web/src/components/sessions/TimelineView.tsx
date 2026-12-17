import { Link, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../../api/client";
import type { TimelineCard as Card, TimelineResponse } from "../../api/types";
import { useFocusTerminal, useMeta, useResumeFromHandover, useTimeline, useTranscripts } from "../../api/queries";
import type { SessionFiltersState } from "../../hooks/useSessionFilters";
import { summarizeFilters, toApiParams } from "../../lib/sessionFilters";
import { buildTimeline, clockWithDay, readLastVisit, summaryTiles, writeLastVisit } from "../../lib/timeline";
import { FlagIssueDialog } from "./FlagIssueDialog";
import { useResumeFlow } from "./ResumeDialog";
import { SessionsFilterBar } from "./SessionsFilterBar";
import { TimelineCard } from "./TimelineCard";
import { TimelineSummary } from "./TimelineSummary";

const EMPTY_COUNTS = {} as TimelineResponse["counts"];

/** The Timeline view of Manage Sessions: the shared Filters bar, a summary of statuses, and the
 *  session cards in the bands Now, Since you left and earlier days. */
export function TimelineView({
  filterState,
  onOpenSession,
}: {
  filterState: SessionFiltersState;
  onOpenSession: (id: string) => void;
}) {
  const { filters, view } = filterState;
  const projects = useTranscripts({ limit: 1 }).data?.pages[0]?.options.projects ?? [];
  const query = useTimeline(toApiParams(filters, view));
  const meta = useMeta();
  const focus = useFocusTerminal();
  const resumeFlow = useResumeFlow();
  const navigate = useNavigate();
  const fromHandover = useResumeFromHandover();
  // The card the Flag an issue dialog is open for.
  const [flagging, setFlagging] = useState<Card | null>(null);
  // The card whose Resume from handover failed, and why.
  const [handoverError, setHandoverError] = useState<{ id: string; message: string } | null>(null);
  function resumeFromHandover(card: Card) {
    setHandoverError(null);
    fromHandover.mutate(card.session_id, {
      onSuccess: (session) => navigate(`/terminals/${encodeURIComponent(session.id)}`),
      onError: (error) =>
        setHandoverError({
          id: card.session_id,
          message: error instanceof Error ? error.message : "The session could not be started.",
        }),
    });
  }
  // Moving a window is the PC's own business: a remote device gets no button (the server refuses it too).
  const canOpenTerminal = meta.data?.is_local === true;
  // A 409 means no window could be found: the Resume dialog explains the way back in. Any other
  // failure (server down, signed out) says so, because asking to exit a running session would mislead.
  const [terminalError, setTerminalError] = useState<string | null>(null);
  function openTerminal(card: Card) {
    setTerminalError(null);
    focus.mutate(card.session_id, {
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409) {
          resumeFlow.openTransfer({ sessionId: card.session_id, title: card.title, folder: card.worktree ?? undefined });
        } else {
          setTerminalError("Could not reach the Ledger to open the terminal. Try again.");
        }
      },
    });
  }
  const now = useMemo(() => new Date(), [query.dataUpdatedAt]);
  // The visit before this one, read once: the marker must not move while the user reads.
  const lastVisit = useRef(readLastVisit(window.localStorage)).current;
  useEffect(() => {
    const remember = () => writeLastVisit(window.localStorage, new Date());
    window.addEventListener("pagehide", remember);
    return () => {
      window.removeEventListener("pagehide", remember);
      remember();
    };
  }, []);

  const cards = useMemo(() => query.data?.cards ?? [], [query.data]);
  const timeline = useMemo(() => buildTimeline(cards, lastVisit, now), [cards, lastVisit, now]);
  const tiles = useMemo(
    () => summaryTiles(query.data?.counts ?? EMPTY_COUNTS, cards, lastVisit, now),
    [query.data, cards, lastVisit, now],
  );
  const summary = summarizeFilters(filters, view);
  const total = query.data ? Object.values(query.data.counts ?? {}).reduce((sum, n) => sum + n, 0) : 0;
  const unfiltered = summary.count === 0;

  return (
    <section aria-label="Timeline">
      <SessionsFilterBar
        view={view}
        filters={filters}
        onChange={filterState.setFilters}
        onClear={filterState.clear}
        projectOptions={projects}
      />
      {query.isError && <p className="lg-empty" role="alert">The Timeline could not be loaded.</p>}
      {query.isPending && <p className="lg-empty">Loading the Timeline…</p>}
      {query.data && total === 0 && unfiltered && (
        <div className="lg-empty lg-state">
          <h3>No sessions in the Timeline yet</h3>
          <p>The Timeline lists Claude Code sessions that run on this PC. It fills as soon as a session starts.</p>
          <p>Summaries appear after a session has run for an hour. The Ledger writes one every 1 h by default, or every 2 h if you change that.</p>
          <Link to="/settings">Change the summary interval in Settings</Link>
        </div>
      )}
      {query.data && total > 0 && (
        <>
          <TimelineSummary tiles={tiles} />
          {cards.length === 0 && (
            <div className="lg-empty lg-state">
              <h3>No sessions match these filters</h3>
              <p>{summary.text}</p>
              <button type="button" className="button" onClick={filterState.clear}>
                Clear filters
              </button>
            </div>
          )}
          <div className="lg-bands">
            {timeline.bands.map((band, index) => (
              <div key={band.key} className="lg-band-wrap">
                {band.kind === "day" && timeline.bands[index - 1]?.kind !== "day" && lastVisit && (
                  <div className="lg-marker">
                    <i />
                    <span>You were last here at {clockWithDay(lastVisit, now)}</span>
                    <i />
                  </div>
                )}
                <section aria-label={band.label}>
                  <div className="lg-band-title">
                    <h2>{band.label}</h2>
                    {band.sub && <span>{band.sub}</span>}
                  </div>
                  {band.cards.length === 0 ? (
                    <div className="lg-empty lg-state">
                      <h3>Nothing new since {clockWithDay(lastVisit as Date, now)}</h3>
                      <p>No session has finished or been handed over since you were last here.</p>
                    </div>
                  ) : (
                    <ul className="lg-list">
                      {band.cards.map((card) => (
                        <li key={card.session_id}>
                          <TimelineCard
                            card={card}
                            now={now}
                            onOpenSession={onOpenSession}
                            onOpenTerminal={canOpenTerminal ? openTerminal : undefined}
                            terminalPending={focus.isPending && focus.variables === card.session_id}
                            canRetryHandover={canOpenTerminal}
                            onFlag={canOpenTerminal ? setFlagging : undefined}
                            onResumeFromHandover={canOpenTerminal ? resumeFromHandover : undefined}
                            onResumeSession={
                              canOpenTerminal
                                ? (target) =>
                                    resumeFlow.resume({
                                      sessionId: target.session_id,
                                      title: target.title,
                                      folder: target.worktree ?? undefined,
                                    })
                                : undefined
                            }
                            resumePending={fromHandover.isPending && fromHandover.variables === card.session_id}
                            resumeError={handoverError?.id === card.session_id ? handoverError.message : null}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            ))}
          </div>
        </>
      )}
      {terminalError && (
        <p className="lg-hint" role="alert">
          {terminalError}
        </p>
      )}
      {flagging && (
        <FlagIssueDialog
          card={flagging}
          onClose={() => setFlagging(null)}
          onShowIssues={() => {
            setFlagging(null);
            filterState.setView("issues");
          }}
        />
      )}
      {resumeFlow.dialog}
    </section>
  );
}
