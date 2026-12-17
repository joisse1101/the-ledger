import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { NotPairedError } from "../api/deviceAuth";
import {
  keys,
  useDevices,
  useEndTerminal,
  useLive,
  useTerminals,
} from "../api/queries";
import type { Device, PortalTerminalRow, TerminalRow } from "../api/types";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { InfoIcon, PlusIcon } from "../components/icons";
import { useResumeFlow } from "../components/sessions/ResumeDialog";
import { IconLegend, LEGEND_ID } from "../components/terminals/IconLegend";
import { useNewSession } from "../components/terminals/NewSessionProvider";
import { PendingStartRow } from "../components/terminals/PendingStartRow";
import { PhoneSessionList, type PhoneCard } from "../components/terminals/PhoneSessionList";
import { resumeReasonOf } from "../components/terminals/useSessionEntries";
import { LIMIT_NOTE_ID, LimitNote, useSessionLimit } from "../components/terminals/useSessionLimit";
import { messageOf, useStartForm } from "../components/terminals/useStartForm";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import { useViewportClass } from "../hooks/useViewportClass";
import { formatDateTime } from "../lib/format";
import { buildSessionRows } from "../lib/terminalRows";
import styles from "./Terminals.module.css";

const LOCAL_STARTER = "local";

function startedBy(session: PortalTerminalRow, devices: Device[]): string {
  if (session.started_by === LOCAL_STARTER) return "this PC";
  return devices.find((device) => device.id === session.started_by)?.name ?? "a paired device";
}

function statusText(session: TerminalRow): string {
  if (session.status === "running") return "Running";
  if (session.origin === "terminal" || session.exit_code === null) return "Exited";
  return `Exited (code ${session.exit_code})`;
}

/** The wide page's start row: project, worktree and mode pickers with a Start button. */
function InlineStarter() {
  const form = useStartForm({ labeled: false, enabled: true });
  return (
    <>
      <div className={styles.starter}>
        {form.fields}
        {form.startButton}
      </div>
      {form.messages}
      {form.dialog}
    </>
  );
}

/** The sessions Claude Code runs: start one in a listed project or worktree (new or continued), open
 *  or end a portal one, or resume one that ended or runs in a terminal. A resume or continue of a
 *  session running outside the portal goes through the transfer dialog. Another device needs to be
 *  paired first. Rendered inside the layout's `NewSessionProvider`; the layout shows this page on a phone only. */
export function TerminalsPage() {
  const client = useQueryClient();
  const { openNewSession, pending } = useNewSession();
  const access = useTerminalAccess();
  const ready = access === "ready";
  const sessions = useTerminals(ready);
  const devices = useDevices(ready);
  const resumeFlow = useResumeFlow();
  const limit = useSessionLimit();
  const end = useEndTerminal();
  const [toEnd, setToEnd] = useState<TerminalRow | null>(null);
  const [legendOpen, setLegendOpen] = useState(false);
  const narrow = useViewportClass() === "narrow";
  // The phone cards need each session's live data; the wide list does not, so it asks for none.
  const live = useLive({ auto: true, enabled: ready && narrow });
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

  function confirmEnd() {
    if (!toEnd) return;
    end.mutate(toEnd.id, { onSuccess: () => setToEnd(null) });
  }

  const sessionsError = sessions.isError && !unpaired && (
    <p role="alert" className={styles.error}>
      Couldn't load the sessions: {messageOf(sessions.error)}
    </p>
  );
  const noSessions = sessions.isSuccess && rows.length === 0 && <p className={styles.empty}>No sessions to show.</p>;

  // Terminals Claude Code started in a terminal have no page here to open, so only a running portal
  // session's card is a link; the rest offer Resume.
  const cards: PhoneCard[] = sessionRows.map((sessionRow, index) => {
    const row = rows[index];
    const canResume = row.status === "exited" || row.origin === "terminal";
    const reason = canResume ? resumeReasonOf(row, limit.atLimit) : null;
    return {
      row: sessionRow,
      openable: row.origin === "portal" && row.status === "running",
      resume: canResume
        ? { disabled: reason !== null || resumeFlow.pending, reason, onResume: () => resumeRow(row) }
        : null,
    };
  });

  const confirmEndDialog = (
    <ConfirmDialog
      open={toEnd !== null}
      title="End this session?"
      confirmLabel="End session"
      pending={end.isPending}
      error={end.isError ? messageOf(end.error) : null}
      onConfirm={confirmEnd}
      onCancel={() => {
        setToEnd(null);
        end.reset();
      }}
    >
      {toEnd?.label} will stop, along with every process Claude Code started in it.
    </ConfirmDialog>
  );

  if (narrow) {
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
        {confirmEndDialog}
        {resumeFlow.dialog}
      </>
    );
  }

  return (
    <>
      <p className={styles.hint}>
        Claude Code sessions that run on the PC and keep going when you close the page. Pick a project, a worktree and
        how to start; or resume a session from the list.
      </p>

      {ready && <InlineStarter />}

      {sessionsError}
      {noSessions}
      {rows.length > 0 && (
        <ul className={styles.list} aria-label="Sessions">
          {rows.map((row) => {
            const canResume = row.status === "exited" || row.origin === "terminal";
            const reason = canResume ? resumeReasonOf(row, limit.atLimit) : null;
            return (
              <li key={row.id} className={styles.row}>
                <div className={styles.meta}>
                  <span className={styles.name}>{row.label}</span>
                  <span className={styles.detail}>
                    {row.origin === "portal" ? (
                      <>
                        Started {formatDateTime(row.started_at)} by {startedBy(row, devices.data?.devices ?? [])} ·{" "}
                        {row.viewers} {row.viewers === 1 ? "viewer" : "viewers"} ·{" "}
                      </>
                    ) : (
                      <>Started {formatDateTime(row.started_at)} in a terminal · </>
                    )}
                    <span className={row.status === "running" ? styles.running : styles.exited}>
                      {statusText(row)}
                    </span>
                    {row.origin === "terminal" && row.ended_at && <> {formatDateTime(row.ended_at)}</>}
                  </span>
                  {reason && <span className={styles.detail}>{reason}</span>}
                </div>
                <div className={styles.actions}>
                  {row.origin === "portal" && row.status === "running" && (
                    <Link className="button" to={`/terminals/${encodeURIComponent(row.id)}`}>
                      Open
                    </Link>
                  )}
                  {canResume && (
                    <button
                      type="button"
                      className="button"
                      disabled={reason !== null || resumeFlow.pending}
                      title={reason ?? undefined}
                      onClick={() => resumeRow(row)}
                    >
                      Resume
                    </button>
                  )}
                  {row.origin === "portal" && row.status === "running" && (
                    <button type="button" className="button button-danger" onClick={() => setToEnd(row)}>
                      End
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {confirmEndDialog}
      {resumeFlow.dialog}
    </>
  );
}
