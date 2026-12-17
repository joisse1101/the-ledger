import { useCallback, useEffect, useRef, useState } from "react";
import { END_TASK_TIMEOUT_MS, fetchTerminalTicket } from "../api/queries";
import { parseTerminalFrame, terminalSocketUrl } from "../api/terminalSocket";
import type { BackgroundTask, CrashTool, EndedBy, PermissionMode, SessionState, TerminalClientFrame, TerminalFrame } from "../api/types";
import { entriesFromEvent, type RawEntry } from "../lib/conversation";

export type Connection =
  | { kind: "connecting" }
  | { kind: "open" }
  | { kind: "exited"; code: number | null; endedBy: EndedBy | null; endedAt: string; crashTool: CrashTool | null }
  | { kind: "closed"; reason: string };

/** What the session reports about itself in its status frames. */
export interface SessionInfo {
  state: SessionState | null;
  /** Usually one of `PermissionMode`; a session may report another, which is shown as it is. */
  permissionMode: string | null;
  /** Command names as the session reports them, with or without the leading slash. */
  slashCommands: string[];
  claudeSessionId: string | null;
  /** The model id the session reports; null until known. */
  model: string | null;
  /** The worktree's name when the session runs in one. */
  worktree: string | null;
}

export interface TerminalSession {
  connection: Connection;
  session: SessionInfo;
  /** The entries live events (and the user's own sent messages) added since this connection opened. */
  live: RawEntry[];
  /** The last `tasks` frame's list; each frame replaces it whole, and a new session or attempt empties it. */
  tasks: BackgroundTask[];
  /** How many tasks the host left out of the last `tasks` frame. */
  omitted: number;
  /** The last `error` frame's message: the session host refused something the viewer sent. */
  error: string | null;
  /** False when nothing was sent because the connection is not open. */
  send: (text: string) => boolean;
  setMode: (mode: PermissionMode) => boolean;
  /** Asks the host to end a background task. The id stays in `endingTaskIds` until the task list shows
   *  the task ended, the host sends an error frame, or `END_TASK_TIMEOUT_MS` passes; the timeout moves
   *  it to `failedEndTaskIds`. False when nothing was sent because the connection is not open. */
  endTask: (taskId: string) => boolean;
  endingTaskIds: string[];
  /** Tasks whose end request got no answer in time. Cleared when the viewer asks again. */
  failedEndTaskIds: string[];
}

const LOST_MESSAGE = "The connection was lost.";
const NO_SESSION: SessionInfo = { state: null, permissionMode: null, slashCommands: [], claudeSessionId: null, model: null, worktree: null };
const NO_TASKS: TaskSnapshot = { tasks: [], omitted: 0 };

interface TaskSnapshot {
  tasks: BackgroundTask[];
  omitted: number;
}

/** One portal session's WebSocket. Fetches a single-use ticket, opens the socket, and turns its
 *  frames into connection state, session status and live conversation entries. A viewer that
 *  connects first receives the status and the current turn's events again, so the screen comes back.
 *  Raise `attempt` to reconnect. */
export function useTerminalSession(id: string, ready: boolean, attempt: number): TerminalSession {
  const [connection, setConnection] = useState<Connection>({ kind: "connecting" });
  const [session, setSession] = useState<SessionInfo>(NO_SESSION);
  const [live, setLive] = useState<RawEntry[]>([]);
  const [taskSnapshot, setTaskSnapshot] = useState<TaskSnapshot>(NO_TASKS);
  const [error, setError] = useState<string | null>(null);
  const [endingTaskIds, setEndingTaskIds] = useState<string[]>([]);
  const [failedEndTaskIds, setFailedEndTaskIds] = useState<string[]>([]);
  const socketRef = useRef<WebSocket | null>(null);
  const sentCount = useRef(0);
  const clearedCount = useRef(0);
  // One reset timer per task that is being ended; its keys are the ids in `endingTaskIds`.
  const endTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const stopEnding = useCallback((taskIds: string[]) => {
    for (const taskId of taskIds) {
      clearTimeout(endTimers.current.get(taskId));
      endTimers.current.delete(taskId);
    }
    setEndingTaskIds((current) => current.filter((taskId) => !taskIds.includes(taskId)));
  }, []);

  useEffect(() => {
    if (!ready) return;
    let disposed = false;
    setConnection({ kind: "connecting" });
    setSession(NO_SESSION);
    setLive([]);
    setTaskSnapshot(NO_TASKS);
    setError(null);
    stopEnding([...endTimers.current.keys()]);
    setFailedEndTaskIds([]);

    function handle(frame: TerminalFrame) {
      switch (frame.type) {
        case "event": {
          const added = entriesFromEvent(frame.seq, frame.message, new Date().toISOString());
          // The replay on connect repeats events already held, so an entry is added once.
          setLive((current) => [...current, ...added.filter((a) => !current.some((c) => c.key === a.key))]);
          return;
        }
        case "status":
          setSession({
            state: frame.state,
            permissionMode: frame.permission_mode,
            slashCommands: frame.slash_commands,
            claudeSessionId: frame.claude_session_id,
            model: frame.model,
            worktree: frame.worktree,
          });
          return;
        case "tasks":
          setTaskSnapshot({ tasks: frame.tasks, omitted: frame.omitted });
          // The task list is the only word that a task ended; a task the list no longer holds is gone too.
          stopEnding(
            [...endTimers.current.keys()].filter((taskId) => {
              const task = frame.tasks.find((t) => t.id === taskId);
              return task === undefined || task.state === "done" || task.state === "failed";
            }),
          );
          return;
        case "error":
          setError(frame.message);
          // The frame does not name a task, and the host refused the request, so none is still ending.
          stopEnding([...endTimers.current.keys()]);
          return;
        case "exit":
          setSession((current) => ({ ...current, state: "exited" }));
          setConnection({
            kind: "exited",
            code: frame.code,
            endedBy: frame.ended_by,
            endedAt: frame.ended_at,
            crashTool: frame.crash_tool,
          });
          return;
        case "closed":
          setConnection({ kind: "closed", reason: frame.reason || LOST_MESSAGE });
          return;
        case "cleared": {
          // `/clear` starts a new Claude session in the same view: later messages, prompts and the
          // auto-approve switch belong to its id.
          const marker: RawEntry = {
            key: `cleared:${++clearedCount.current}`, uuid: null, role: "assistant", kind: "cleared",
            timestamp: new Date().toISOString(), text: "", name: "", input: "", toolId: null, isError: false, truncated: false,
          };
          setLive((current) => [...current, marker]);
          setSession((current) => ({ ...current, claudeSessionId: frame.claude_session_id ?? current.claudeSessionId }));
          return;
        }
      }
    }

    fetchTerminalTicket(id)
      .then(({ ticket }) => {
        if (disposed) return;
        const opened = new WebSocket(terminalSocketUrl(id, ticket));
        opened.onopen = () => setConnection({ kind: "open" });
        opened.onmessage = (event: MessageEvent<unknown>) => {
          const frame = typeof event.data === "string" ? parseTerminalFrame(event.data) : null;
          if (frame !== null) handle(frame);
        };
        opened.onclose = () => {
          // A frame already said why; only a bare drop gets the generic message.
          setConnection((current) =>
            current.kind === "open" || current.kind === "connecting" ? { kind: "closed", reason: LOST_MESSAGE } : current,
          );
        };
        socketRef.current = opened;
      })
      .catch((failure: unknown) => {
        if (disposed) return;
        setConnection({ kind: "closed", reason: failure instanceof Error ? failure.message : LOST_MESSAGE });
      });

    return () => {
      disposed = true;
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [id, ready, attempt, stopEnding]);

  // Timers must not outlive the page.
  useEffect(() => {
    const timers = endTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const sendFrame = useCallback((frame: TerminalClientFrame): boolean => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(frame));
    return true;
  }, []);

  const send = useCallback(
    (text: string): boolean => {
      if (!sendFrame({ type: "send", text })) return false;
      setError(null);
      // The host does not echo the user's message, so it is added here; saved history shows it later.
      sentCount.current += 1;
      const entry: RawEntry = {
        key: `local:${sentCount.current}`, uuid: null, role: "user", kind: "text", timestamp: new Date().toISOString(),
        text, name: "", input: "", toolId: null, isError: false, truncated: false,
      };
      setLive((current) => [...current, entry]);
      return true;
    },
    [sendFrame],
  );

  const setMode = useCallback((mode: PermissionMode) => sendFrame({ type: "set_mode", mode }), [sendFrame]);

  const endTask = useCallback(
    (taskId: string): boolean => {
      if (!sendFrame({ type: "end_task", task_id: taskId })) return false;
      clearTimeout(endTimers.current.get(taskId));
      endTimers.current.set(
        taskId,
        setTimeout(() => {
          stopEnding([taskId]);
          setFailedEndTaskIds((current) => [...current, taskId]);
        }, END_TASK_TIMEOUT_MS),
      );
      setFailedEndTaskIds((current) => current.filter((failedId) => failedId !== taskId));
      setEndingTaskIds((current) => (current.includes(taskId) ? current : [...current, taskId]));
      return true;
    },
    [sendFrame, stopEnding],
  );

  return {
    connection, session, live, tasks: taskSnapshot.tasks, omitted: taskSnapshot.omitted, error, send, setMode,
    endTask, endingTaskIds, failedEndTaskIds,
  };
}
