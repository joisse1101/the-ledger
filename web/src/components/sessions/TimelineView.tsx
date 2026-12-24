import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { TimelineCard as Card, TimelineResponse } from "../../api/types";
import type { FlagPrefill, FlagSource } from "../../lib/flagDialog";
import { useDueNotes, useMeta, useNotes, useTimeline, useTranscripts } from "../../api/queries";
import type { SessionFiltersState } from "../../hooks/useSessionFilters";
import { bandNotes, notesShown } from "../../lib/notes";
import { STATUS_LABELS, summarizeFilters, toApiParams } from "../../lib/sessionFilters";
import { buildTimeline, clockWithDay, readLastVisit, summaryTiles, writeLastVisit } from "../../lib/timeline";
import { ContinueDialog } from "./ContinueDialog";
import { SummariseDialog } from "./ClaudeActions";
import { FlagDialog } from "./FlagDialog";
import { SessionPickerDialog } from "./SessionPickerDialog";
import type { ContinueSource } from "../../lib/continueDialog";
import { SessionsFilterBar } from "./SessionsFilterBar";
import { DueToday, NotesEmpty, TimelineNote } from "./NotesSection";
import { TimelineNoteBar } from "./QuickNote";
import { TimelineCard } from "./TimelineCard";
import { TimelineSummary } from "./TimelineSummary";

const EMPTY_COUNTS = {} as TimelineResponse["counts"];

/** Puts the focus on the card's main action, else on its "…" button, when the close left it on the page body. */
function focusCardAction(root: HTMLElement, sessionId: string | null) {
  if (document.activeElement && document.activeElement !== document.body) return;
  const card = [...root.querySelectorAll<HTMLElement>("[data-session]")].find((item) => item.dataset.session === sessionId);
  const main = card?.querySelector<HTMLElement>('[data-action="continue"]:enabled, [data-action="hand-over"]:enabled');
  const target = main ?? card?.querySelector<HTMLElement>('[aria-haspopup="menu"]');
  if (target) return target.focus();
  // The filters leave the card out now: the first band's heading, else the view, takes the focus.
  const nearest = root.querySelector<HTMLElement>("h2") ?? root;
  nearest.tabIndex = -1;
  nearest.focus();
}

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
  // What the flag dialog is open for. It is held here: a card that moves to another band is drawn anew.
  const [flagging, setFlagging] = useState<(FlagPrefill & { source: FlagSource }) | null>(null);
  const flag = (source: FlagSource, prefill?: FlagPrefill) => {
    if ("sessionId" in source && source.sessionId) openFrom(source.sessionId);
    setFlagging({ ...prefill, source });
  };
  // The same for "I continued this in…" and the Summarise confirmation.
  const [linking, setLinking] = useState<{ id: number } | null>(null);
  const [summarising, setSummarising] = useState<Card | null>(null);
  const [nothingNew, setNothingNew] = useState<Record<string, string>>({});
  // Likewise the Continue dialog. Its prompt is the PC's too (the server refuses another device).
  const [continuing, setContinuing] = useState<ContinueSource | null>(null);
  // The card the open dialog was opened from. A card that moved to another band is drawn anew, so the button
  // that opened the dialog is gone: after the close the card is looked up again.
  const openedFrom = useRef<string | null>(null);
  const openFrom = (sessionId: string) => (openedFrom.current = sessionId);
  const sectionRef = useRef<HTMLElement>(null);
  const [closed, setClosed] = useState(0);
  const close = (clear: (value: null) => void) => () => {
    clear(null);
    setClosed((count) => count + 1);
  };
  useEffect(() => {
    if (closed > 0 && sectionRef.current) focusCardAction(sectionRef.current, openedFrom.current);
  }, [closed]);
  // Flagging is the PC's own business: a remote device gets no button (the server refuses it too).
  const isLocal = meta.data?.is_local === true;
  // `?checkpoint=<id|started>&checkpoint_session=<id>` is a follow-up's flagged-in link: that card
  // opens its history at the row.
  const [searchParams] = useSearchParams();
  const focusSession = searchParams.get("checkpoint_session");
  const focusCheckpoint = searchParams.get("checkpoint");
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

  const total = query.data ? Object.values(query.data.counts ?? {}).reduce((sum, n) => sum + n, 0) : 0;
  const cards = useMemo(() => query.data?.cards ?? [], [query.data]);
  const sessionTitles = useMemo(() => Object.fromEntries(cards.map((c) => [c.session_id, c.title])), [cards]);
  const notes = useNotes();
  const due = useDueNotes();
  const dueNotes = useMemo(() => (notesShown(filters) ? (due.data ?? []) : []), [due.data, filters]);
  const listed = useMemo(
    () => bandNotes(notes.data ?? [], new Set(dueNotes.map((note) => note.id)), filters, cards, now),
    [notes.data, dueNotes, filters, cards, now],
  );
  const timeline = useMemo(() => buildTimeline(cards, lastVisit, now, listed), [cards, lastVisit, now, listed]);
  // With no sessions at all, only the bands that hold a note are worth drawing.
  const bands = useMemo(
    () => (total === 0 ? timeline.bands.filter((band) => band.entries.length > 0) : timeline.bands),
    [timeline, total],
  );
  const tiles = useMemo(
    () => summaryTiles(query.data?.counts ?? EMPTY_COUNTS, cards, lastVisit, now),
    [query.data, cards, lastVisit, now],
  );
  const summary = summarizeFilters(filters, view);
  const unfiltered = summary.count === 0;
  // The board names both filters when Status and Flagged only are on ("No ended sessions are flagged").
  const noMatchTitle =
    filters.status !== "all" && filters.flaggedOnly
      ? `No ${STATUS_LABELS[filters.status].toLowerCase()} sessions are flagged`
      : "No sessions match these filters";
  // Open checkpoint for a session these filters leave out: say so, with a way to show it.
  const focusHidden = query.data !== undefined && focusSession !== null && !cards.some((card) => card.session_id === focusSession);

  return (
    <section ref={sectionRef} aria-label="Timeline">
      <TimelineNoteBar />
      {notes.data && due.data && notes.data.length === 0 && due.data.length === 0 && isLocal && <NotesEmpty />}
      <DueToday notes={dueNotes} sessionTitles={sessionTitles} now={now} />
      <SessionsFilterBar
        view={view}
        filters={filters}
        onChange={filterState.setFilters}
        onClear={filterState.clear}
        projectOptions={projects}
        statusCounts={query.data?.status_counts}
      />
      {focusHidden && (
        <div className="lg-empty" role="status">
          <p>The session you opened is not on the Timeline with these filters.</p>
          {!unfiltered && (
            <button type="button" className="button" onClick={filterState.clear}>
              Clear filters to show it
            </button>
          )}
        </div>
      )}
      {query.isError && <p className="lg-empty" role="alert">The Timeline could not be loaded.</p>}
      {query.isPending && <p className="lg-empty">Loading the Timeline…</p>}
      {query.data && total === 0 && unfiltered && (
        <div className="lg-empty lg-state">
          <h3>No sessions in the Timeline yet</h3>
          <p>The Timeline lists Claude Code sessions that run on this PC. It fills as soon as a session starts.</p>
          <p>The Ledger writes a summary only when you press Summarise on the card, after you confirm the estimate.</p>
        </div>
      )}
      {query.data && total > 0 && <TimelineSummary tiles={tiles} />}
      {query.data && cards.length === 0 && !unfiltered && (
        <div className="lg-empty lg-state">
          <h3>{noMatchTitle}</h3>
          <p>{summary.text}</p>
          <button type="button" className="button" onClick={filterState.clear}>
            Clear filters
          </button>
        </div>
      )}
      {query.data && (total > 0 || bands.length > 0) && (
        <div className="lg-bands">
          {bands.map((band, index) => (
            <div key={band.key} className="lg-band-wrap">
              {band.kind === "day" && bands[index - 1]?.kind !== "day" && lastVisit && (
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
                {band.entries.length === 0 ? (
                  <div className="lg-empty lg-state">
                    <h3>Nothing new since {clockWithDay(lastVisit as Date, now)}</h3>
                    <p>No session has started, stopped or finished since you were last here.</p>
                  </div>
                ) : (
                  <ul className="lg-list">
                    {band.entries.map((entry) => (
                      <li key={entry.key}>
                        {entry.type === "note" ? (
                          <TimelineNote note={entry.note} sessionTitles={sessionTitles} now={now} />
                        ) : (
                          <TimelineCard
                            card={entry.card}
                            now={now}
                            onOpenSession={onOpenSession}
                            onFlag={isLocal ? flag : undefined}
                            onContinue={
                              isLocal
                                ? (followUp) => {
                                    openFrom(entry.card.session_id);
                                    setContinuing(followUp);
                                  }
                                : undefined
                            }
                            onLink={(followUp) => {
                              openFrom(entry.card.session_id);
                              setLinking(followUp);
                            }}
                            onSummarise={(card) => {
                              openFrom(card.session_id);
                              setSummarising(card);
                            }}
                            nothingNew={nothingNew[entry.card.session_id]}
                            canFlagRows={isLocal}
                            focusCheckpoint={entry.card.session_id === focusSession ? focusCheckpoint : null}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          ))}
        </div>
      )}
      {flagging && <FlagDialog {...flagging} onClose={close(setFlagging)} />}
      {linking && <SessionPickerDialog followUpId={linking.id} onClose={close(setLinking)} />}
      {summarising && (
        <SummariseDialog
          card={summarising}
          onNothingNew={(text) => setNothingNew((was) => ({ ...was, [summarising.session_id]: text }))}
          onClose={close(setSummarising)}
        />
      )}
      {continuing && <ContinueDialog followUp={continuing} onClose={close(setContinuing)} />}
    </section>
  );
}
