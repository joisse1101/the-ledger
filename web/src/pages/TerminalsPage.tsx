import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { NotPairedError } from "../api/deviceAuth";
import {
  keys,
  useDevices,
  useEndTerminal,
  useStartTerminal,
  useTerminalTargets,
  useTerminals,
} from "../api/queries";
import type { Device, TerminalSession } from "../api/types";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useTerminalAccess } from "../hooks/useTerminalAccess";
import { formatDateTime } from "../lib/format";
import styles from "./Terminals.module.css";

const LOCAL_STARTER = "local";
const LIMIT_MESSAGE = "The limit of four running sessions is reached. End one to start another.";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function startedBy(session: TerminalSession, devices: Device[]): string {
  if (session.started_by === LOCAL_STARTER) return "this PC";
  return devices.find((device) => device.id === session.started_by)?.name ?? "a paired device";
}

function statusText(session: TerminalSession): string {
  if (session.status === "running") return "Running";
  const code = session.exit_code === null ? "" : ` (code ${session.exit_code})`;
  return `Exited${code}`;
}

/** The portal sessions Claude Code runs on the PC: start one in a listed project or worktree, open
 *  one, or end one. Another device needs to be paired first. */
export function TerminalsPage() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const access = useTerminalAccess();
  const ready = access === "ready";
  const sessions = useTerminals(ready);
  const targets = useTerminalTargets(ready);
  const devices = useDevices(ready);
  const start = useStartTerminal();
  const end = useEndTerminal();
  const [picked, setPicked] = useState("");
  const [toEnd, setToEnd] = useState<TerminalSession | null>(null);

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

  const targetList = targets.data?.targets ?? [];
  const targetId = picked || targetList[0]?.id || "";
  const rows = sessions.data?.sessions ?? [];
  const limitReached = start.error instanceof ApiError && start.error.status === 409;

  function startSession() {
    start.mutate(targetId, { onSuccess: (session) => navigate(`/terminals/${encodeURIComponent(session.id)}`) });
  }

  function confirmEnd() {
    if (!toEnd) return;
    end.mutate(toEnd.id, { onSuccess: () => setToEnd(null) });
  }

  return (
    <>
      <p className={styles.hint}>
        Claude Code sessions that run on the PC and keep going when you close the page. Pick a project or worktree to
        start one.
      </p>

      <div className={styles.starter}>
        <select
          className={styles.picker}
          aria-label="Target"
          value={targetId}
          disabled={targetList.length === 0}
          onChange={(event) => setPicked(event.target.value)}
        >
          {targetList.map((target) => (
            <option key={target.id} value={target.id}>
              {target.label}
            </option>
          ))}
        </select>
        <button type="button" className="button" disabled={!targetId || start.isPending} onClick={startSession}>
          {start.isPending ? "Starting…" : "Start"}
        </button>
      </div>
      {targets.isSuccess && targetList.length === 0 && (
        <p className={styles.empty}>No listed project has a folder to start in.</p>
      )}
      {start.isError && (
        <p role="alert" className={styles.error}>
          {limitReached ? LIMIT_MESSAGE : `Couldn't start: ${messageOf(start.error)}`}
        </p>
      )}

      {sessions.isError && !unpaired && (
        <p role="alert" className={styles.error}>
          Couldn't load the sessions: {messageOf(sessions.error)}
        </p>
      )}
      {sessions.isSuccess && rows.length === 0 && <p className={styles.empty}>No portal sessions are running.</p>}
      {rows.length > 0 && (
        <ul className={styles.list} aria-label="Portal sessions">
          {rows.map((session) => (
            <li key={session.id} className={styles.row}>
              <div className={styles.meta}>
                <span className={styles.name}>{session.label}</span>
                <span className={styles.detail}>
                  Started {formatDateTime(session.started_at)} by {startedBy(session, devices.data?.devices ?? [])} ·{" "}
                  {session.viewers} {session.viewers === 1 ? "viewer" : "viewers"} ·{" "}
                  <span className={session.status === "running" ? styles.running : styles.exited}>
                    {statusText(session)}
                  </span>
                </span>
              </div>
              <div className={styles.actions}>
                <Link className="button" to={`/terminals/${encodeURIComponent(session.id)}`}>
                  Open
                </Link>
                {session.status === "running" && (
                  <button type="button" className="button button-danger" onClick={() => setToEnd(session)}>
                    End
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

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
    </>
  );
}
