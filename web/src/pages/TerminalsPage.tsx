import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { NotPairedError } from "../api/deviceAuth";
import { keys, useLive, useTerminals } from "../api/queries";
import type { TerminalRow } from "../api/types";
import { InfoIcon, PlusIcon } from "../components/icons";
import { useResumeFlow } from "../components/sessions/ResumeDialog";
import { IconLegend, LEGEND_ID } from "../components/terminals/IconLegend";
import { useNewSession } from "../components/terminals/NewSessionProvider";
import { TerminalsEmptyState } from "../components/terminals/TerminalsEmptyState";
import { PendingStartRow } from "../components/terminals/PendingStartRow";
import { PhoneSessionList, type PhoneCard } from "../components/terminals/PhoneSessionList";
import { resumeReasonOf } from "../components/terminals/useSessionEntries";
import { LIMIT_NOTE_ID, LimitNote, useSessionLimit } from "../components/terminals/useSessionLimit";
import { messageOf } from "../components/terminals/useStartForm";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import { buildSessionRows } from "../lib/terminalRows";
import styles from "./Terminals.module.css";

/** The phone's Terminals list: the sessions Claude Code runs, grouped as cards. A portal session's
 *  card opens its page (running or ended, where an ended one is read-only); an ended one, or one
 *  running in a terminal, also has a Resume button, which goes through the transfer dialog when the
 *  session runs outside the portal. Rendered inside the layout's `NewSessionProvider`; the layout shows
 *  this page on a phone only, so a larger screen never reaches it. */
export function TerminalsPage() {
  const client = useQueryClient();
  const { openNewSession, pending } = useNewSession();
  const access = useTerminalAccess();
  const ready = access === "ready";
  const sessions = useTerminals(ready);
  const resumeFlow = useResumeFlow();
  const limit = useSessionLimit();
  const [legendOpen, setLegendOpen] = useState(false);
  const live = useLive({ auto: true, enabled: ready });
  const sessionRows = useMemo(
    () => buildSessionRows(sessions.data?.sessions ?? [], live.data?.sessions ?? [], Date.now()),
    [sessions.data, live.data],
  );

  // The server refused this device's proof: its pairing is gone, so offer pairing instead.
  const unpaired = sessions.error instanceof NotPairedError;
  useEffect(() => {
    if (unpaired) void client.invalidateQueries({ queryKey: keys.deviceId });
  }, [unpaired, client]);

  const rows = sessions.data?.sessions ?? [];

  function resumeRow(row: TerminalRow) {
    if (row.session_id === null) return;
    resumeFlow.resume({ sessionId: row.session_id, title: row.label });
  }

  const sessionsError = sessions.isError && !unpaired && (
    <p role="alert" className={styles.error}>
      Couldn't load the sessions: {messageOf(sessions.error)}
    </p>
  );
  const noSessions = sessions.isSuccess && rows.length === 0 && <TerminalsEmptyState />;

  // Terminals Claude Code started in a terminal have no page here to open, so only a portal
  // session's card is a link (an ended one opens read-only); an ended or terminal one also offers Resume.
  const cards: PhoneCard[] = sessionRows.map((sessionRow, index) => {
    const row = rows[index];
    const canResume = row.status === "exited" || row.origin === "terminal";
    const reason = canResume ? resumeReasonOf(row, limit.atLimit) : null;
    return {
      row: sessionRow,
      openable: row.origin === "portal",
      resume: canResume
        ? { disabled: reason !== null || resumeFlow.pending, reason, onResume: () => resumeRow(row) }
        : null,
    };
  });

  return (
    <>
      <div className={styles.toolbar}>
        <button
          type="button"
          className="icon-button"
          aria-label="What the icons mean"
          aria-expanded={legendOpen}
          aria-controls={LEGEND_ID}
          onClick={() => setLegendOpen(!legendOpen)}
        >
          <InfoIcon />
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={limit.atLimit}
          title={limit.reason ?? undefined}
          aria-describedby={limit.atLimit ? LIMIT_NOTE_ID : undefined}
          onClick={openNewSession}
        >
          <PlusIcon />
          New session
        </button>
      </div>
      <LimitNote className={styles.limitNote} />
      {legendOpen && <IconLegend />}
      {sessionsError}
      {noSessions}
      {pending && <PendingStartRow pending={pending} />}
      {cards.length > 0 && <PhoneSessionList cards={cards} />}
      {resumeFlow.dialog}
    </>
  );
}
