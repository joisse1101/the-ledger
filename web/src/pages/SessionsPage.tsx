import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { FollowUpsView } from "../components/sessions/FollowUpsView";
import { AllList } from "../components/sessions/AllList";
import { SessionDialog } from "../components/sessions/SessionDialog";
import { ReportView } from "../components/sessions/ReportView";
import { SessionsHeader } from "../components/sessions/SessionsHeader";
import { TimelineView } from "../components/sessions/TimelineView";
import { useSessionFilters } from "../hooks/useSessionFilters";
import { useViewportClass } from "../hooks/useViewportClass";
import { showFollowUpsSearch } from "../lib/followUps";
import type { TranscriptItem } from "../api/types";

// The open session lives in the URL (?session=<id>) rather than component state, so a reload or
// shared link reopens the same detail view, and so SessionDialog can stay mounted across
// selections instead of being conditionally rendered (which is what lets a live session's poll
// update it in place).
export function SessionsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const sessionId = searchParams.get("session");
  const messageParam = Number(searchParams.get("message"));
  // `?message=<index>` is a follow-up's flagged-in link: the card opens with that message in view.
  const focusMessage = searchParams.get("message") !== null && Number.isInteger(messageParam) && messageParam >= 0 ? messageParam : null;
  const filterState = useSessionFilters();
  // Only Follow-ups is shown in a narrow window (DesktopOnly): without the view switch and the session card.
  const narrow = useViewportClass() === "narrow";

  const openSession = useCallback(
    (id: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete("handover");
        next.set("session", id);
        return next;
      });
    },
    [setSearchParams],
  );

  // The Read handover link of a list row opens the card with the handover text showing.
  const readHandover = useCallback(
    (id: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("session", id);
        next.set("handover", "1");
        return next;
      });
    },
    [setSearchParams],
  );

  const closeSession = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("handover");
      next.delete("session");
      next.delete("message");
      return next;
    });
  }, [setSearchParams]);

  // Show issue and View in Follow-ups: leave the card for the follow-up's trail, or the list when none is named.
  const showFollowUps = useCallback(
    (followUpId?: number) => setSearchParams((prev) => showFollowUpsSearch(prev, followUpId)),
    [setSearchParams],
  );

  const handleSelectAll = (session: TranscriptItem) => openSession(session.session_id);

  return (
    <section>
      <SessionsHeader view={filterState.view} onViewChange={filterState.setView} />
      {filterState.view === "all" ? (
        <AllList onSelect={handleSelectAll} onReadHandover={(session) => readHandover(session.session_id)} filterState={filterState} />
      ) : filterState.view === "timeline" && filterState.filters.groupBy === "project" ? (
        <ReportView filterState={filterState} onOpenSession={openSession} />
      ) : filterState.view === "timeline" ? (
        <TimelineView filterState={filterState} onOpenSession={openSession} />
      ) : (
        <FollowUpsView />
      )}
      {!narrow && (
        <SessionDialog
          sessionId={sessionId}
          onClose={closeSession}
          onOpenSession={openSession}
          focusMessage={focusMessage}
          showHandover={searchParams.get("handover") === "1"}
          onShowIssues={showFollowUps}
        />
      )}
    </section>
  );
}
