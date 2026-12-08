import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useLive, useMeta, useTerminals } from "../api/queries";
import { AutoApproveControl } from "../components/sessions/AutoApproveControl";
import { ConversationView } from "../components/terminals/ConversationView";
import { modeLabel } from "../components/terminals/ModePicker";
import { ChevronLeftIcon, SwitchTerminalIcon } from "../components/icons";
import { PromptDock } from "../components/terminals/PromptDock";
import { SessionDock } from "../components/terminals/SessionDock";
import { SessionSheet } from "../components/terminals/SessionSheet";
import { SessionStrip } from "../components/terminals/SessionStrip";
import { type Connection, useTerminalSession } from "../hooks/useTerminalSession";
import { useSessionHistory } from "../hooks/useSessionHistory";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import { useViewportClass } from "../hooks/useViewportClass";
import { buildTimeline, mergeEntries } from "../lib/conversation";
import { buildSessionRows, countWaiting } from "../lib/terminalRows";
import styles from "./TerminalView.module.css";

function connectionText(connection: Connection): string {
  switch (connection.kind) {
    case "connecting":
      return "Connecting…";
    case "open":
      return "Connected";
    case "exited":
      return "Exited";
    case "closed":
      return "Disconnected";
  }
}

/** How much of the window the on-screen keyboard covers. Android Chrome shrinks the page for the
 *  keyboard (`interactive-widget=resizes-content` in index.html), so this stays 0 there; Safari
 *  only shrinks the visual viewport, and this is the part the page must leave free. */
function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setInset(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}

/** One portal session as a conversation: its saved history (newest first, earlier on scroll) and
 *  its live events in one log, with a message box, Stop and a permission-mode picker below. */
export function TerminalViewPage() {
  const { id = "" } = useParams();
  const access = useTerminalAccess();
  const ready = access === "ready";
  const narrow = useViewportClass() === "narrow";
  // "Ask nothing" is offered only on the PC running the Ledger; the relay refuses it from elsewhere too.
  const onPc = useMeta().data?.is_local === true;
  const sessions = useTerminals(ready);
  const row = sessions.data?.sessions.find((session) => session.id === id);
  const label = row?.label ?? id;
  const live = useLive({ auto: true, enabled: ready });
  const [attempt, setAttempt] = useState(0);
  const keyboardInset = useKeyboardInset();
  const terminal = useTerminalSession(id, ready, attempt);
  const history = useSessionHistory(id, ready, attempt);
  const { connection, session } = terminal;
  const usable = connection.kind === "open" && session.state !== "exited";
  // The socket names the Claude session (and its new id after /clear); the row does once known.
  // The control and prompts show only for a session that is live.
  const claudeSessionId = session.claudeSessionId ?? row?.session_id ?? null;
  const liveSession =
    claudeSessionId === null ? null : (live.data?.sessions.find((s) => s.session_id === claudeSessionId) ?? null);

  const timeline = useMemo(
    () => buildTimeline(mergeEntries(history.entries, terminal.live)),
    [history.entries, terminal.live],
  );

  const [sheetOpen, setSheetOpen] = useState(false);
  const sessionRows = useMemo(
    () => buildSessionRows(sessions.data?.sessions ?? [], live.data?.sessions ?? [], Date.now()),
    [sessions.data, live.data],
  );
  const current = sessionRows.find((sessionRow) => sessionRow.id === id);
  // The badge counts the other sessions: the user is already looking at this one.
  const waiting = countWaiting(sessionRows.filter((sessionRow) => sessionRow.id !== id));
  const branch = liveSession?.git_branch || current?.branch || "";
  const mode = session.permissionMode ?? current?.mode ?? null;
  // The phone's second line: `branch · mode`, each left out when unknown.
  const subtitle = [branch, mode === null ? "" : modeLabel(mode)].filter((part) => part !== "").join(" · ");

  if (access === "unavailable") return <Navigate to="/" replace />;
  if (access === "loading") return null;
  if (access === "needs-pairing") {
    return (
      <p>
        This device isn't paired yet. <Link to="/terminals/devices">Pair it</Link> to use terminals.
      </p>
    );
  }

  return (
    <section
      className={styles.view}
      aria-label="Terminal"
      style={{ "--keyboard-inset": `${keyboardInset}px` } as CSSProperties}
    >
      <header className={styles.header}>
        {narrow ? (
          <Link to="/terminals" className={`icon-button ${styles.backIcon}`} aria-label="Back to Terminals">
            <ChevronLeftIcon />
          </Link>
        ) : (
          <Link to="/terminals" className={styles.back}>
            ← Terminals
          </Link>
        )}
        {narrow ? (
          <div className={styles.heading}>
            <h1 className={styles.title}>{label}</h1>
            {subtitle !== "" && <span className={styles.subtitle}>{subtitle}</span>}
          </div>
        ) : (
          <>
            <h1 className={styles.title}>{label}</h1>
            <span className={styles.state} role="status">
              {connectionText(connection)}
              {session.permissionMode === null ? "" : ` · ${modeLabel(session.permissionMode)}`}
            </span>
          </>
        )}
        {!narrow && <AutoApproveControl session={liveSession} />}
        {narrow && (
          <button
            type="button"
            className={styles.switch}
            aria-label={waiting === 0 ? "Switch terminal" : `Switch terminal, ${waiting} waiting for you`}
            aria-haspopup="dialog"
            onClick={() => setSheetOpen(true)}
          >
            <SwitchTerminalIcon />
            {waiting > 0 && (
              <span className={styles.badge} aria-hidden="true">
                {waiting}
              </span>
            )}
          </button>
        )}
      </header>

      {narrow && (
        // Under the header, not in it, so the toggle cannot squeeze the title column; empty (hidden) when
        // the control has nothing to show.
        <div className={styles.autoApprove}>
          <AutoApproveControl session={liveSession} />
        </div>
      )}
      {narrow && sessionRows.length > 1 && <SessionStrip rows={sessionRows} currentId={id} />}
      {narrow && <SessionSheet open={sheetOpen} rows={sessionRows} currentId={id} onClose={() => setSheetOpen(false)} />}

      {connection.kind === "exited" && (
        <p className={styles.notice} role="status">
          The session ended{connection.code === null ? "" : ` (exit code ${connection.code})`}. It no longer accepts
          messages.
        </p>
      )}
      {connection.kind === "closed" && (
        <p className={styles.notice} role="alert">
          <span>Disconnected: {connection.reason}</span>
          <button type="button" className="button button-primary" onClick={() => setAttempt((n) => n + 1)}>
            Reconnect
          </button>
        </p>
      )}
      {terminal.error !== null && (
        <p className={styles.notice} role="alert">
          {terminal.error}
        </p>
      )}
      {history.error !== null && (
        <p className={styles.notice} role="alert">
          {history.error}
        </p>
      )}

      <ConversationView
        items={timeline}
        hasEarlier={history.hasEarlier}
        loadingEarlier={history.loading}
        onLoadEarlier={history.loadEarlier}
      />

      {usable && <PromptDock sessionId={claudeSessionId} />}

      <SessionDock
        state={session.state}
        permissionMode={session.permissionMode}
        slashCommands={session.slashCommands}
        usable={usable}
        narrow={narrow}
        onSend={terminal.send}
        onInterrupt={terminal.interrupt}
        onSetMode={terminal.setMode}
        onPc={onPc}
      />
    </section>
  );
}
