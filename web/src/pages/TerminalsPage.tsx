import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { NotPairedError } from "../api/deviceAuth";
import {
  keys,
  useDevices,
  useEndTerminal,
  useLive,
  useStartTerminal,
  useTerminalTargets,
  useTerminals,
} from "../api/queries";
import type { Device, PortalTerminalRow, StartMode, TerminalRow, TerminalTarget } from "../api/types";
import { ButtonSelector } from "../components/ButtonSelector";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { InfoIcon, PlusIcon } from "../components/icons";
import { runningElsewhereId, useResumeFlow } from "../components/sessions/ResumeDialog";
import { IconLegend, LEGEND_ID } from "../components/terminals/IconLegend";
import { NewSessionSheet } from "../components/terminals/NewSessionSheet";
import { PhoneSessionList, type PhoneCard } from "../components/terminals/PhoneSessionList";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import { useViewportClass } from "../hooks/useViewportClass";
import { formatDateTime } from "../lib/format";
import { buildSessionRows } from "../lib/terminalRows";
import styles from "./Terminals.module.css";

const LOCAL_STARTER = "local";
const NEW_WORKTREE = "+ new…";
const DEFAULT_WORKTREE_TYPE = "feat";
const NO_FOLDER_REASON = "The session's folder no longer exists.";
const NO_SESSION_REASON = "This session's id isn't known yet.";

const MODE_OPTIONS: { value: StartMode; label: string }[] = [
  { value: "new", label: "New" },
  { value: "continue", label: "Continue" },
];

interface Project {
  path: string;
  label: string;
  /** The project's own folder, absent when only some of its worktrees are listed. */
  main: TerminalTarget | null;
  worktrees: TerminalTarget[];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** The targets grouped by project, in the order the server listed them. */
function groupByProject(targets: TerminalTarget[]): Project[] {
  const projects = new Map<string, Project>();
  for (const target of targets) {
    const project = projects.get(target.project_path) ?? {
      path: target.project_path,
      label: folderName(target.project_path),
      main: null,
      worktrees: [],
    };
    if (target.kind === "project") project.main = target;
    else project.worktrees.push(target);
    projects.set(target.project_path, project);
  }
  return [...projects.values()];
}

function startedBy(session: PortalTerminalRow, devices: Device[]): string {
  if (session.started_by === LOCAL_STARTER) return "this PC";
  return devices.find((device) => device.id === session.started_by)?.name ?? "a paired device";
}

function statusText(session: TerminalRow): string {
  if (session.status === "running") return "Running";
  if (session.origin === "terminal" || session.exit_code === null) return "Exited";
  return `Exited (code ${session.exit_code})`;
}

function resumeReason(row: TerminalRow): string | null {
  if (!row.folder_exists) return NO_FOLDER_REASON;
  if (row.session_id === null) return NO_SESSION_REASON;
  return null;
}

/** The sessions Claude Code runs: start one in a listed project or worktree (new or continued), open
 *  or end a portal one, or resume one that ended or runs in a terminal. A resume or continue of a
 *  session running outside the portal goes through the transfer dialog. Another device needs to be
 *  paired first. */
export function TerminalsPage() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const access = useTerminalAccess();
  const ready = access === "ready";
  const sessions = useTerminals(ready);
  const targets = useTerminalTargets(ready);
  const devices = useDevices(ready);
  const start = useStartTerminal();
  const resumeFlow = useResumeFlow();
  const end = useEndTerminal();
  const [pickedProject, setPickedProject] = useState("");
  const [pickedWorktree, setPickedWorktree] = useState("");
  const [mode, setMode] = useState<StartMode>("new");
  const [worktreeName, setWorktreeName] = useState("");
  const [worktreeType, setWorktreeType] = useState(DEFAULT_WORKTREE_TYPE);
  const [toEnd, setToEnd] = useState<TerminalRow | null>(null);
  const [legendOpen, setLegendOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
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

  if (access === "needs-pairing") {
    return (
      <p>
        This device isn't paired yet. <Link to="/terminals/devices">Pair it</Link> to use terminals.
      </p>
    );
  }

  const projects = groupByProject(targets.data?.targets ?? []);
  const project = projects.find((p) => p.path === pickedProject) ?? projects[0];
  const worktreeChoices = project ? [...(project.main ? [project.main] : []), ...project.worktrees] : [];
  // A new worktree needs the project's own folder as its target, so it is offered only with one.
  const canCreate = project?.main != null;
  const worktreeId =
    (pickedWorktree === NEW_WORKTREE && canCreate) || worktreeChoices.some((t) => t.id === pickedWorktree)
      ? pickedWorktree
      : (worktreeChoices[0]?.id ?? "");
  const creating = worktreeId === NEW_WORKTREE;
  const targetId = creating ? (project?.main?.id ?? "") : worktreeId;
  const rows = sessions.data?.sessions ?? [];

  function startSession() {
    const request = creating
      ? { target_id: targetId, mode, new_worktree: { name: worktreeName.trim(), type: worktreeType.trim() } }
      : { target_id: targetId, mode };
    const label = worktreeChoices.find((t) => t.id === targetId)?.label ?? project?.label ?? "this folder";
    start.mutate(request, {
      onSuccess: (session) => navigate(`/terminals/${encodeURIComponent(session.id)}`),
      onError: (error) => {
        // Continue named a session that runs outside the portal: the dialog guides the user out of it.
        const elsewhere = runningElsewhereId(error);
        if (elsewhere !== null) resumeFlow.openTransfer({ sessionId: elsewhere, title: `Latest session in ${label}` });
      },
    });
  }

  function resumeRow(row: TerminalRow) {
    if (row.session_id === null) return;
    resumeFlow.resume({ sessionId: row.session_id, title: row.label });
  }

  function confirmEnd() {
    if (!toEnd) return;
    end.mutate(toEnd.id, { onSuccess: () => setToEnd(null) });
  }

  function closeNewSheet() {
    setNewOpen(false);
    start.reset();
  }

  const startDisabled = !targetId || start.isPending || (creating && worktreeName.trim() === "");
  // A continue that hit a running session opens the dialog instead of showing an error here.
  const startError =
    start.isError && runningElsewhereId(start.error) === null ? `Couldn't start: ${messageOf(start.error)}` : null;

  // In the phone sheet each picker has a visible label (the selects keep their own accessible names).
  function labeled(text: string, control: ReactNode) {
    if (!narrow) return control;
    return (
      <div className={styles.labeled}>
        <span className={styles.labelText} aria-hidden="true">
          {text}
        </span>
        {control}
      </div>
    );
  }

  const projectPicker = (
      <select
        className={styles.picker}
        aria-label="Project"
        value={project?.path ?? ""}
        disabled={projects.length === 0}
        onChange={(event) => {
          setPickedProject(event.target.value);
          setPickedWorktree("");
        }}
      >
        {projects.map((p) => (
          <option key={p.path} value={p.path}>
            {p.label}
          </option>
        ))}
      </select>
  );
  const worktreePicker = (
      <select
        className={styles.picker}
        aria-label="Worktree"
        value={worktreeId}
        disabled={worktreeChoices.length === 0 && !canCreate}
        onChange={(event) => setPickedWorktree(event.target.value)}
      >
        {worktreeChoices.map((target) => (
          <option key={target.id} value={target.id}>
            {target.kind === "project" ? "Project folder" : folderName(target.path)}
          </option>
        ))}
        {canCreate && <option value={NEW_WORKTREE}>{NEW_WORKTREE}</option>}
      </select>
  );
  const startFields = (
    <>
      {labeled("Project", projectPicker)}
      {labeled("Worktree", worktreePicker)}
      {creating && (
        <>
          <input
            className={styles.field}
            aria-label="Worktree name"
            placeholder="Name"
            value={worktreeName}
            maxLength={60}
            onChange={(event) => setWorktreeName(event.target.value)}
          />
          <input
            className={styles.field}
            aria-label="Worktree type"
            placeholder="Type, such as feat"
            value={worktreeType}
            maxLength={20}
            onChange={(event) => setWorktreeType(event.target.value)}
          />
        </>
      )}
      <ButtonSelector label={narrow ? "Start" : "Mode"} options={MODE_OPTIONS} value={mode} onChange={setMode} />
    </>
  );
  const startButton = (
    <button type="button" className="button button-primary" disabled={startDisabled} onClick={startSession}>
      {start.isPending ? "Starting…" : "Start"}
    </button>
  );
  const startMessages = (
    <>
      {targets.isSuccess && projects.length === 0 && (
        <p className={styles.empty}>No listed project has a folder to start in.</p>
      )}
      {startError && (
        <p role="alert" className={styles.error}>
          {startError}
        </p>
      )}
    </>
  );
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
    const reason = canResume ? resumeReason(row) : null;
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
          <button type="button" className="button button-primary" onClick={() => setNewOpen(true)}>
            <PlusIcon />
            New session
          </button>
        </div>
        {legendOpen && <IconLegend />}
        {newOpen && (
          <NewSessionSheet onClose={closeNewSheet} startButton={startButton}>
            {startFields}
            {startMessages}
          </NewSessionSheet>
        )}
        {sessionsError}
        {noSessions}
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

      <div className={styles.starter}>
        {startFields}
        {startButton}
      </div>
      {startMessages}

      {sessionsError}
      {noSessions}
      {rows.length > 0 && (
        <ul className={styles.list} aria-label="Sessions">
          {rows.map((row) => {
            const canResume = row.status === "exited" || row.origin === "terminal";
            const reason = canResume ? resumeReason(row) : null;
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
