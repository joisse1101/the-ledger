import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { END_TASK_TIMEOUT_MS, fetchTerminalTicket } from "../api/queries";
import { parseTerminalFrame, terminalSocketUrl } from "../api/terminalSocket";
import type { BackgroundTask, CrashTool, EndedBy, PermissionMode, SessionState, TerminalClientFrame, TerminalFrame } from "../api/types";
import { type Delivery, entriesFromEvent, type RawEntry } from "../lib/conversation";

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
  /** The folder the session worked in was removed: the session is read-only. */
  folderMissing: boolean;
}

/** How healthy the link to the host looks, from the time since its last frame. */
export type Link = "live" | "reconnecting" | "unreachable";

/** No frame for this long shows "Reconnecting...". */
export const RECONNECTING_AFTER_MS = 5000;
/** No frame for this long shows "Can't reach this PC". */
export const UNREACHABLE_AFTER_MS = 60000;
/** Ticket answers that mean "no", which retrying cannot change; any other failure is a lost link. */
const TICKET_REFUSALS = [401, 403, 404];
/** The gap between automatic reconnect attempts. */
export const RETRY_EVERY_MS = 15000;
/** How long "Reconnected. Caught up." stays. */
export const CAUGHT_UP_SHOW_MS = 3000;
const LINK_CHECK_EVERY_MS = 1000;
/** A sent message with no `sent` frame after this long is shown as not sent (a late frame still fixes it). */
export const ACK_WAIT_MS = 10000;

export interface TerminalSession {
  connection: Connection;
  /** Stays `live` until the host's first heartbeat has been seen, so an older host is never called lost. */
  link: Link;
  /** When the last frame arrived (epoch ms); null before any. */
  lastSeenAt: number | null;
  /** True for `CAUGHT_UP_SHOW_MS` after a recovered socket's first status frame, once history has reloaded. */
  caughtUp: boolean;
  /** Reconnects now instead of waiting for the next automatic attempt. */
  retryNow: () => void;
  /** Rises each time a recovery socket delivers its first frame; the page reloads history on it. */
  reconnects: number;
  session: SessionInfo;
  /** The entries live events (and the user's own sent messages) added since this connection opened. */
  live: RawEntry[];
  /** The last `tasks` frame's list; each frame replaces it whole, and a new session or attempt empties it. */
  tasks: BackgroundTask[];
  /** How many tasks the host left out of the last `tasks` frame. */
  omitted: number;
  /** The last `error` frame's message: the session host refused something the viewer sent. */
  error: string | null;
  /** False when nothing was sent because the connection is not open (the caller keeps the draft).
   *  Otherwise the message joins `live` with a `messageId` and a `delivery` state. `savedBefore` holds
   *  the uuids of the saved messages on the page now, so none is later taken for this one's copy. */
  send: (text: string, savedBefore?: ReadonlySet<string>) => boolean;
  /** Sends a failed message again under its first id, so the host can tell a repeat. False when the
   *  id is unknown, the message is not failed, or the connection is not open. */
  retry: (messageId: string) => boolean;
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
const NO_SESSION: SessionInfo = { state: null, permissionMode: null, slashCommands: [], claudeSessionId: null, model: null, worktree: null, folderMissing: false };
const NO_TASKS: TaskSnapshot = { tasks: [], omitted: 0 };

interface TaskSnapshot {
  tasks: BackgroundTask[];
  omitted: number;
}

/** One portal session's WebSocket. Fetches a single-use ticket, opens the socket, and turns its
 *  frames into connection state, session status and live conversation entries. A viewer that
 *  connects first receives the status and the current turn's events again, so the screen comes back.
 *  Raise `attempt` to reconnect from scratch. Once the host's heartbeat has been seen, a lost link
 *  (a bare close, or silence) is retried by the hook itself, keeping the entries already on screen.
 *  `historyReady` is false while the page reloads history after a reconnect. */
export function useTerminalSession(id: string, ready: boolean, attempt: number, historyReady = true): TerminalSession {
  const [connection, setConnection] = useState<Connection>({ kind: "connecting" });
  const [link, setLink] = useState<Link>("live");
  const [lastSeenAt, setLastSeenAt] = useState<number | null>(null);
  const [caughtUp, setCaughtUp] = useState(false);
  const [statusArrived, setStatusArrived] = useState(false);
  // Raised by the recovery loop; the effect below rebuilds the socket whenever it changes.
  const [retry, setRetry] = useState(0);
  const lastFrameAt = useRef<number | null>(null);
  const sawHeartbeat = useRef(false);
  // Set by a closed or exit frame, or by a ticket refusal that retrying cannot fix.
  const stopped = useRef(false);
  const lost = useRef(false);
  const nextRetryAt = useRef<number | null>(null);
  const lastAttemptAt = useRef(0);
  const awaitingCatchUp = useRef(false);
  // True from a recovery attempt starting until its socket delivers a first frame.
  const recoveryFramePending = useRef(false);
  const [reconnects, setReconnects] = useState(0);
  const lastRunKey = useRef<string | null>(null);
  const caughtUpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [session, setSession] = useState<SessionInfo>(NO_SESSION);
  const [live, setLive] = useState<RawEntry[]>([]);
  const [taskSnapshot, setTaskSnapshot] = useState<TaskSnapshot>(NO_TASKS);
  const [error, setError] = useState<string | null>(null);
  const [endingTaskIds, setEndingTaskIds] = useState<string[]>([]);
  const [failedEndTaskIds, setFailedEndTaskIds] = useState<string[]>([]);
  const socketRef = useRef<WebSocket | null>(null);
  const sentCount = useRef(0);
  // Each message sent, by id: its text (so `retry` can repeat it) and its delivery state.
  const outbox = useRef(new Map<string, { text: string; delivery: Delivery }>());
  // One acknowledgement timer per pending message.
  const ackTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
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

  const clearAckTimer = useCallback((messageId: string) => {
    clearTimeout(ackTimers.current.get(messageId));
    ackTimers.current.delete(messageId);
  }, []);

  /** Moves a sent message to `to`: `failed` only from `pending`, `sent` from `pending` or `failed`
   *  (a late acknowledgement), `pending` (a retry) only from `failed`. */
  const setDelivery = useCallback(
    (messageId: string, to: Delivery, reason?: string) => {
      const message = outbox.current.get(messageId);
      if (message === undefined) return;
      const from: Delivery[] = to === "failed" ? ["pending"] : to === "sent" ? ["pending", "failed"] : ["failed"];
      if (!from.includes(message.delivery)) return;
      if (to !== "pending") clearAckTimer(messageId);
      message.delivery = to;
      const failure = to === "failed" ? reason : undefined;
      setLive((current) =>
        current.map((entry) => (entry.messageId === messageId ? { ...entry, delivery: to, failure } : entry)),
      );
    },
    [clearAckTimer],
  );

  /** A socket that closes or is rebuilt cannot acknowledge what was written to it. */
  const failPending = useCallback(() => {
    for (const messageId of [...ackTimers.current.keys()]) setDelivery(messageId, "failed");
  }, [setDelivery]);

  useEffect(() => {
    if (!ready) return;
    let disposed = false;
    const key = `${id}:${attempt}`;
    // Only the recovery loop changed: keep what is on screen (the user's own sent messages included)
    // so nothing flashes; the host replays its events and entries are de-duplicated by key.
    const recovering = lastRunKey.current === key && sawHeartbeat.current;
    lastRunKey.current = key;
    stopped.current = false;
    if (recovering) {
      lastAttemptAt.current = Date.now();
      awaitingCatchUp.current = true;
      recoveryFramePending.current = true;
      setStatusArrived(false);
    } else {
      lastAttemptAt.current = 0;
      sawHeartbeat.current = false;
      recoveryFramePending.current = false;
      lastFrameAt.current = null;
      lost.current = false;
      nextRetryAt.current = null;
      awaitingCatchUp.current = false;
      setLink("live");
      setLastSeenAt(null);
      setStatusArrived(false);
      setConnection({ kind: "connecting" });
      setSession(NO_SESSION);
      setLive([]);
      setTaskSnapshot(NO_TASKS);
      setError(null);
      stopEnding([...endTimers.current.keys()]);
      setFailedEndTaskIds([]);
      for (const messageId of [...ackTimers.current.keys()]) clearAckTimer(messageId);
      outbox.current.clear();
    }

    function handle(frame: TerminalFrame) {
      const now = Date.now();
      lastFrameAt.current = now;
      lost.current = false;
      nextRetryAt.current = null;
      setLastSeenAt(now);
      setLink("live");
      if (recoveryFramePending.current) {
        recoveryFramePending.current = false;
        setReconnects((count) => count + 1);
      }
      switch (frame.type) {
        case "heartbeat":
          sawHeartbeat.current = true;
          return;
        case "event": {
          const added = entriesFromEvent(frame.seq, frame.message, new Date().toISOString());
          // The replay on connect repeats events already held, so an entry is added once.
          setLive((current) => [...current, ...added.filter((a) => !current.some((c) => c.key === a.key))]);
          return;
        }
        case "status":
          if (awaitingCatchUp.current) setStatusArrived(true);
          setSession({
            state: frame.state,
            permissionMode: frame.permission_mode,
            slashCommands: frame.slash_commands,
            claudeSessionId: frame.claude_session_id,
            model: frame.model,
            worktree: frame.worktree,
            folderMissing: frame.folder_missing,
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
          // A frame that names a message shows its reason under that message only. One that names none
          // also fails the newest message still waiting, and shows on the page as well.
          if (frame.id !== null) setDelivery(frame.id, "failed", frame.message);
          else {
            setError(frame.message);
            const pendingIds = [...outbox.current].filter(([, message]) => message.delivery === "pending");
            const newest = pendingIds[pendingIds.length - 1];
            if (newest !== undefined) setDelivery(newest[0], "failed", frame.message);
          }
          // The frame does not name a task, and the host refused the request, so none is still ending.
          stopEnding([...endTimers.current.keys()]);
          return;
        case "sent":
          setDelivery(frame.id, "sent");
          return;
        case "exit":
          stopped.current = true;
          awaitingCatchUp.current = false;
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
          stopped.current = true;
          awaitingCatchUp.current = false;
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
          if (disposed) return;
          const frame = typeof event.data === "string" ? parseTerminalFrame(event.data) : null;
          if (frame !== null) handle(frame);
        };
        opened.onclose = () => {
          if (disposed) return;
          failPending();
          if (stopped.current) return;
          if (sawHeartbeat.current) {
            // A bare drop: try again at once, unless the last attempt was under a gap ago; then the timer
            // tries when that gap is up, so a host that is down is not hammered.
            lost.current = true;
            const now = Date.now();
            const dueAt = lastAttemptAt.current + RETRY_EVERY_MS;
            if (now < dueAt) {
              nextRetryAt.current = dueAt;
              return;
            }
            nextRetryAt.current = now + RETRY_EVERY_MS;
            setRetry((count) => count + 1);
            return;
          }
          // A host that sends no heartbeat cannot be told apart from a quiet one; show the old message.
          setConnection((current) =>
            current.kind === "open" || current.kind === "connecting" ? { kind: "closed", reason: LOST_MESSAGE } : current,
          );
        };
        socketRef.current = opened;
      })
      .catch((failure: unknown) => {
        if (disposed) return;
        const refused = failure instanceof ApiError && TICKET_REFUSALS.includes(failure.status);
        if (!refused && sawHeartbeat.current) {
          // The network or the gateway is down, not refusing: the loop's timer tries again.
          lost.current = true;
          return;
        }
        stopped.current = true;
        setConnection({ kind: "closed", reason: failure instanceof Error ? failure.message : LOST_MESSAGE });
      });

    return () => {
      disposed = true;
      failPending();
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [id, ready, attempt, retry, stopEnding, setDelivery, failPending, clearAckTimer]);

  // Judge the link from the time since the last frame, and retry while it is down.
  useEffect(() => {
    const timer = setInterval(() => {
      const last = lastFrameAt.current;
      if (!sawHeartbeat.current || last === null || stopped.current) return;
      const now = Date.now();
      const silentFor = now - last;
      if (silentFor >= UNREACHABLE_AFTER_MS) setLink("unreachable");
      else if (silentFor >= RECONNECTING_AFTER_MS) setLink("reconnecting");
      if (silentFor < RECONNECTING_AFTER_MS && !lost.current) return;
      if (nextRetryAt.current !== null && now < nextRetryAt.current) return;
      nextRetryAt.current = now + RETRY_EVERY_MS;
      setRetry((count) => count + 1);
    }, LINK_CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  const retryNow = useCallback(() => {
    stopped.current = false;
    nextRetryAt.current = Date.now() + RETRY_EVERY_MS;
    setRetry((count) => count + 1);
  }, []);

  // "Caught up" is true only once the first status frame is in and history has reloaded.
  useEffect(() => {
    if (!statusArrived || !historyReady) return;
    awaitingCatchUp.current = false;
    setStatusArrived(false);
    setCaughtUp(true);
    if (caughtUpTimer.current !== null) clearTimeout(caughtUpTimer.current);
    caughtUpTimer.current = setTimeout(() => setCaughtUp(false), CAUGHT_UP_SHOW_MS);
  }, [statusArrived, historyReady]);

  useEffect(
    () => () => {
      if (caughtUpTimer.current !== null) clearTimeout(caughtUpTimer.current);
    },
    [],
  );

  // Timers must not outlive the page.
  useEffect(() => {
    const timers = endTimers.current;
    const acks = ackTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      for (const timer of acks.values()) clearTimeout(timer);
      acks.clear();
    };
  }, []);

  const sendFrame = useCallback((frame: TerminalClientFrame): boolean => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(frame));
    return true;
  }, []);

  const waitForAck = useCallback(
    (messageId: string) => {
      clearTimeout(ackTimers.current.get(messageId));
      ackTimers.current.set(messageId, setTimeout(() => setDelivery(messageId, "failed"), ACK_WAIT_MS));
    },
    [setDelivery],
  );

  const send = useCallback(
    (text: string, savedBefore?: ReadonlySet<string>): boolean => {
      sentCount.current += 1;
      // Letters, digits and "-" only, at most 64 characters: the host refuses any other id.
      const messageId = `m${sentCount.current}-${Math.random().toString(36).slice(2, 10)}`;
      if (!sendFrame({ type: "send", id: messageId, text })) {
        sentCount.current -= 1;
        return false;
      }
      setError(null);
      outbox.current.set(messageId, { text, delivery: "pending" });
      waitForAck(messageId);
      // The host does not echo the user's message, so it is added here; saved history shows it later.
      const entry: RawEntry = {
        key: `local:${sentCount.current}`, uuid: null, role: "user", kind: "text", timestamp: new Date().toISOString(),
        text, name: "", input: "", toolId: null, isError: false, truncated: false, messageId, savedBefore, delivery: "pending",
      };
      setLive((current) => [...current, entry]);
      return true;
    },
    [sendFrame, waitForAck],
  );

  const retryMessage = useCallback(
    (messageId: string): boolean => {
      const message = outbox.current.get(messageId);
      if (message === undefined || message.delivery !== "failed") return false;
      if (!sendFrame({ type: "send", id: messageId, text: message.text })) return false;
      setError(null);
      setDelivery(messageId, "pending");
      waitForAck(messageId);
      return true;
    },
    [sendFrame, setDelivery, waitForAck],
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
    connection, link, lastSeenAt, caughtUp, retryNow, reconnects, session, live, tasks: taskSnapshot.tasks, omitted: taskSnapshot.omitted, error, send, retry: retryMessage, setMode,
    endTask, endingTaskIds, failedEndTaskIds,
  };
}
