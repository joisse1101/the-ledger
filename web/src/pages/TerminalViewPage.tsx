import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { useEndTerminal, useLive, useMeta, usePendingDecision, useTerminals } from "../api/queries";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { AutoApproveControl } from "../components/sessions/AutoApproveControl";
import { ChangesView } from "../components/terminals/ChangesView";
import { MissingFolderPanel } from "../components/terminals/MissingFolderPanel";
import { ConnectionBar } from "../components/terminals/ConnectionBar";
import { ConversationView } from "../components/terminals/ConversationView";
import { modeLabel } from "../components/terminals/ModePicker";
import { PromptDock } from "../components/terminals/PromptDock";
import { SessionHeader, clockTime } from "../components/terminals/SessionHeader";
import { ResumeBar } from "../components/terminals/ResumeBar";
import { SessionEnded } from "../components/terminals/SessionEnded";
import { SessionDock } from "../components/terminals/SessionDock";
import { SessionSheet } from "../components/terminals/SessionSheet";
import { SessionStrip } from "../components/terminals/SessionStrip";
import { TaskBar } from "../components/terminals/TaskBar";
import { rowState } from "../components/terminals/TaskList";
import { TaskView } from "../components/terminals/TaskView";
import { type SessionView, ViewTabs } from "../components/terminals/ViewTabs";
import { type Connection, useTerminalSession } from "../hooks/useTerminalSession";
import { useSessionHistory } from "../hooks/useSessionHistory";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import { useSessionChanges } from "../hooks/useSessionChanges";
import { useViewportClass } from "../hooks/useViewportClass";
import { buildTimeline, mergeEntries } from "../lib/conversation";
import { repoRelativePath } from "../lib/repoPath";
import { buildSessionRows, countWaiting } from "../lib/terminalRows";
import styles from "./TerminalView.module.css";

const EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "MultiEdit", "Write"]);

function connectionText(connection: Connection): string {
  switch (connection.kind) {
    case "connecting":
      return "Connecting…";
    case "open":
      return "Connected";
    case "exited":
      return connection.endedBy === "crash" ? "Crashed" : "Ended";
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
 *  its live events in one log, with a message box, End session and a permission-mode picker below. */
export function TerminalViewPage() {
  const { id = "" } = useParams();
  const access = useTerminalAccess();
  const ready = access === "ready";
  const viewportClass = useViewportClass();
  const narrow = viewportClass === "narrow";
  const wide = viewportClass === "wide";
  // "Auto-approve" is offered only on the PC running the Ledger; the relay refuses it from elsewhere too.
  const onPc = useMeta().data?.is_local === true;
  const sessions = useTerminals(ready);
  const row = sessions.data?.sessions.find((session) => session.id === id);
  const portalRow = row?.origin === "portal" ? row : undefined;
  const label = row?.label ?? id;
  const live = useLive({ auto: true, enabled: ready });
  const [attempt, setAttempt] = useState(0);
  const keyboardInset = useKeyboardInset();
  // History reloads on a manual reconnect and whenever a recovery socket delivers its first frame. The two
  // hooks need each other's output, so the history flag is carried one pass behind and corrected in render
  // (before anything commits), which keeps "caught up" from showing while the reload runs.
  const [historyReady, setHistoryReady] = useState(false);
  const terminal = useTerminalSession(id, ready, attempt, historyReady);
  const history = useSessionHistory(id, ready, attempt, terminal.reconnects);
  if (history.firstPageLoaded !== historyReady) setHistoryReady(history.firstPageLoaded);
  const { connection, session } = terminal;
  // An ended or closed session needs no reconnect, so its link state is not shown.
  const linkShown = connection.kind === "open" || connection.kind === "connecting";
  const link = linkShown ? terminal.link : "live";
  const lastSeen =
    link === "unreachable" && terminal.lastSeenAt !== null
      ? clockTime(new Date(terminal.lastSeenAt).toISOString())
      : null;
  const statusWord =
    link === "unreachable"
      ? `Offline${lastSeen === null ? "" : ` · Last seen ${lastSeen}`}`
      : connectionText(connection);
  const usable = connection.kind === "open" && session.state !== "exited";
  // The session is open but its link is not live: prompts stay on screen, disabled, instead of vanishing.
  const sessionOpen = (connection.kind === "open" || connection.kind === "connecting") && session.state !== "exited";
  const offline = link !== "live";
  const promptShown = usable || (sessionOpen && offline);
  // The socket names the Claude session (and its new id after /clear); the row does once known.
  // The control and prompts show only for a session that is live.
  const claudeSessionId = session.claudeSessionId ?? row?.session_id ?? null;
  const liveSession =
    claudeSessionId === null ? null : (live.data?.sessions.find((s) => s.session_id === claudeSessionId) ?? null);

  const timeline = useMemo(
    () => buildTimeline(mergeEntries(history.entries, terminal.live)),
    [history.entries, terminal.live],
  );

  const savedIds = useMemo(
    () => new Set(history.entries.flatMap((entry) => (entry.uuid === null ? [] : [entry.uuid]))),
    [history.entries],
  );

  const end = useEndTerminal();
  const [endOpen, setEndOpen] = useState(false);
  const endError = end.error instanceof Error ? end.error.message : "Couldn't end the session.";
  function closeEnd() {
    setEndOpen(false);
    end.reset();
  }

  const exited = connection.kind === "exited" ? connection : null;
  const crashed = exited?.endedBy === "crash";
  const endedTime = exited === null ? null : clockTime(exited.endedAt);
  const endedText =
    exited === null
      ? null
      : `${crashed ? "Crashed" : "Ended"}${endedTime === null ? "" : ` ${endedTime}`}${exited.code === null ? "" : `, exit code ${exited.code}`}`;
  const [reveal, setReveal] = useState<{
    toolId: string;
    count: number;
  } | null>(null);
  function showLastError() {
    const toolId = exited?.crashTool?.tool_use_id;
    if (toolId) setReveal((previous) => ({ toolId, count: (previous?.count ?? 0) + 1 }));
  }

  // The open background task is page state, not a route. Its row is read from the live list, so a state
  // change (ended, Unfinished) shows at once; a task that left the list sends the viewer back to main.
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const openTask = terminal.tasks.find((task) => task.id === openTaskId) ?? null;
  const sessionEnded = exited !== null || session.state === "exited";
  // A removed folder makes the session read-only: its open tasks show Unfinished and cannot be ended.
  const folderMissing = session.folderMissing || portalRow?.folder_missing === true;
  const tasksEnded = sessionEnded || folderMissing;
  const openTaskState = openTask === null ? null : rowState(openTask, tasksEnded);

  // The same query PromptDock reads (one cache entry): says whether a prompt waits in the main conversation.
  const waitingForYou = usePendingDecision(claudeSessionId).data?.pending_decision != null;

  // The selected view is page state held per open session; another session starts at the default again.
  // Split stays stored when the window narrows (Chat shows instead), so widening returns to it.
  const [chosenView, setChosenView] = useState<{
    id: string;
    view: SessionView;
  } | null>(null);
  const storedView: SessionView = chosenView?.id === id ? chosenView.view : wide ? "split" : "chat";
  const view: SessionView = storedView === "split" && !wide ? "chat" : storedView;
  function chooseView(next: SessionView) {
    setChosenView({ id, view: next });
    setOpenTaskId(null);
  }
  const changesShown = view !== "chat";
  const finishedEditCount = useMemo(
    () =>
      timeline.filter((item) => {
        if (item.type !== "entry" || item.entry.type !== "tool") return false;
        return EDIT_TOOLS.has(item.entry.name) && item.entry.result !== null;
      }).length,
    [timeline],
  );
  const changes = useSessionChanges({
    portalId: ready ? id : null,
    shown: changesShown,
    ended: sessionEnded,
    state: session.state,
    finishedEditCount,
  });
  // "Review in Changes" names a file to open; `count` rises on each request so a repeat scrolls again.
  // Held per session id, like the chosen view: another session starts with no request.
  const [storedFocus, setFocus] = useState<{ sessionId: string; path: string; count: number } | null>(null);
  const focus = storedFocus?.sessionId === id ? storedFocus : null;
  // Leaving Changes forgets the request, so coming back later does not jump to an old file.
  useEffect(() => {
    if (!changesShown) setFocus(null);
  }, [changesShown]);
  function reviewInChanges(path: string) {
    chooseView(wide ? "split" : "changes");
    // Claude usually names the file by absolute path; the list holds paths relative to the folder.
    const listPath = repoRelativePath(path, portalRow?.cwd ?? null);
    setFocus((previous) => ({ sessionId: id, path: listPath, count: (previous?.count ?? 0) + 1 }));
  }
  // "Ask Claude" puts text in the message box; `id` rises on each request and the box clears it once taken.
  const [storedFill, setFill] = useState<{ sessionId: string; id: number; text: string } | null>(null);
  const fill = storedFill?.sessionId === id ? storedFill : null;
  const fillCounter = useRef(0);
  function askAboutFile(path: string) {
    if (view === "changes") chooseView("chat");
    fillCounter.current += 1;
    setFill({ sessionId: id, id: fillCounter.current, text: `About ${path}: ` });
  }
  const changedCount = changes.data?.files.length ?? 0;
  const chatHidden = view === "changes";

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

  return (
    <section
      className={styles.view}
      aria-label="Terminal"
      style={{ "--keyboard-inset": `${keyboardInset}px` } as CSSProperties}
    >
      <SessionHeader
        narrow={narrow}
        name={label}
        branch={branch}
        model={session.model ?? portalRow?.model ?? null}
        worktree={session.worktree ?? portalRow?.worktree ?? null}
        folder={portalRow?.cwd ?? null}
        startedAt={portalRow?.started_at ?? null}
        askBefore={mode === null ? null : modeLabel(mode)}
        endedText={endedText}
        stateText={`${statusWord}${mode === null ? "" : ` · ${modeLabel(mode)}`}`}
        waiting={waiting}
        onSwitch={() => setSheetOpen(true)}
        aside={<AutoApproveControl session={liveSession} />}
        folderMissing={folderMissing}
      />

      {narrow && (
        // Under the header, not in it, so the toggle cannot squeeze the title column; empty (hidden) when
        // the control has nothing to show.
        <div className={styles.autoApprove}>
          <AutoApproveControl session={liveSession} />
        </div>
      )}
      {narrow && sessionRows.length > 1 && <SessionStrip rows={sessionRows} currentId={id} />}
      {narrow && (
        <SessionSheet open={sheetOpen} rows={sessionRows} currentId={id} onClose={() => setSheetOpen(false)} />
      )}

      <ConnectionBar link={link} caughtUp={linkShown && terminal.caughtUp} onRetry={terminal.retryNow} />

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

      <ViewTabs view={view} wide={wide} count={changedCount} onChange={chooseView} />

      <TaskBar
        tasks={terminal.tasks}
        omitted={terminal.omitted}
        ended={tasksEnded}
        openId={openTask?.id ?? null}
        onOpen={setOpenTaskId}
        sheet={narrow}
      />

      {openTask !== null && (
        <TaskView sessionId={id} task={openTask} ended={tasksEnded} onBack={() => setOpenTaskId(null)} />
      )}
      {openTask !== null && usable && waitingForYou && (
        <p className={styles.notice} role="status">
          Claude is waiting for you in the main conversation.
        </p>
      )}
      {chatHidden && usable && waitingForYou && (
        <p className={styles.notice} role="status">
          <span>Claude is waiting for you in Chat.</span>
          <button type="button" className="button" onClick={() => chooseView("chat")}>
            Go to Chat
          </button>
        </p>
      )}

      <div className={openTask === null ? styles.body : `${styles.body} ${styles.bodyTask}`}>
        {/* Kept mounted (hidden) in the Changes-only view, so the draft and the scroll position survive. */}
        <div className={styles.chat} hidden={chatHidden}>
          {/* Kept mounted (hidden) while a task is viewed, so going back finds the conversation as it was. */}
          <div className={styles.main} hidden={openTask !== null}>
            <ConversationView
              items={timeline}
              hasEarlier={history.hasEarlier}
              firstPageOnly={history.firstPageOnly}
              loadingEarlier={history.loading}
              onLoadEarlier={history.loadEarlier}
              reveal={reveal}
              crashToolId={exited?.crashTool?.tool_use_id ?? null}
              online={usable && !offline}
              onRetry={terminal.retry}
              onReview={reviewInChanges}
            />
          </div>

          {exited !== null && openTask === null && (
            <SessionEnded
              endedBy={exited.endedBy}
              endedTime={endedTime}
              code={exited.code}
              crashTool={exited.crashTool}
              onShowLastError={showLastError}
            />
          )}

          {/* Kept mounted (hidden) while a task is viewed, so a prompt is still answerable after Back to main. */}
          {promptShown && (
            <div hidden={openTask !== null}>
              <PromptDock sessionId={claudeSessionId} offline={offline} />
            </div>
          )}

          <SessionDock
            state={session.state}
            permissionMode={session.permissionMode}
            slashCommands={session.slashCommands}
            usable={usable}
            onSend={(text) => terminal.send(text, savedIds)}
            fillRequest={fill ?? undefined}
            onFillHandled={() => setFill(null)}
            onEnd={() => setEndOpen(true)}
            onSetMode={terminal.setMode}
            onPc={onPc}
            crashed={crashed}
            endedBar={<ResumeBar claudeSessionId={claudeSessionId} title={label} narrow={narrow} />}
            lockedBar={folderMissing ? <MissingFolderPanel portalId={id} /> : undefined}
            task={
              openTask === null || openTaskState === null
                ? undefined
                : {
                    name: openTask.name,
                    state: openTaskState,
                    canEnd: usable && !folderMissing && (openTaskState === "running" || openTaskState === "waiting"),
                    ending: terminal.endingTaskIds.includes(openTask.id),
                    endFailed: terminal.failedEndTaskIds.includes(openTask.id),
                    onEnd: () => terminal.endTask(openTask.id),
                    onBack: () => setOpenTaskId(null),
                  }
            }
          />
        </div>

        {changesShown && openTask === null && (
          <aside
            className={`${styles.changes} ${view === "split" ? styles.changesSplit : styles.changesOnly}`}
            aria-label="Changes Claude made"
          >
            <ChangesView
              changes={changes}
              portalId={id}
              canAsk={usable && !folderMissing}
              folderMissing={folderMissing}
              onAsk={askAboutFile}
              focusPath={focus?.path ?? null}
              focusCount={focus?.count ?? 0}
            />
          </aside>
        )}
      </div>

      <ConfirmDialog
        open={endOpen}
        title="End this session?"
        confirmLabel="End session"
        confirmTone="primary"
        sheet={narrow}
        pending={end.isPending}
        error={end.isError ? endError : null}
        onConfirm={() => end.mutate(id, { onSuccess: closeEnd })}
        onCancel={closeEnd}
      >
        The session closes and Claude does nothing more. You can resume it later.
      </ConfirmDialog>
    </section>
  );
}
