import type { ReactNode } from "react";
import type { SessionStatus } from "../../lib/terminalRows";
import type { PermissionMode, SessionState } from "../../api/types";
import { type FillRequest, MessageBox } from "./MessageBox";
import { ModePicker } from "./ModePicker";
import { StatusDot } from "./StatusDot";
import { type RowState, STATE_WORD, StateMark } from "./TaskList";
import styles from "./SessionDock.module.css";

const STATE_TEXT: Record<SessionState, string> = { idle: "Idle", busy: "Working", exited: "Ended" };
const STATE_STATUS: Record<SessionState, SessionStatus> = { idle: "idle", busy: "working", exited: "ended" };

/** The open background task, which turns the dock into its task-view form. */
export interface TaskDock {
  name: string;
  state: RowState;
  /** The task is running or waiting in a live session: End task is offered. */
  canEnd: boolean;
  /** End task was pressed and the task has not reported a terminal status yet. */
  ending: boolean;
  /** The host or the SDK refused to end the task. */
  endFailed: boolean;
  onEnd: () => void;
  onBack: () => void;
}

interface Props {
  /** What the session reports; null until its first status frame. */
  state: SessionState | null;
  permissionMode: string | null;
  slashCommands: string[];
  /** The connection is open and the session has not exited. */
  usable: boolean;
  /** The page runs on the PC, which may pick the PC-only permission mode. */
  onPc?: boolean;
  onSend: (text: string) => boolean;
  /** Asks to end the session (the page confirms first). */
  onEnd: () => void;
  onSetMode: (mode: PermissionMode) => void;
  /** The exit was a crash: the status word is Crashed. */
  crashed?: boolean;
  /** Shown in place of the mode picker and message box once the session has exited. */
  endedBar: ReactNode;
  /** Set when the session's folder was removed: shown in place of the mode picker, message box and
   *  `endedBar` (replaced, not disabled). End session stays in the status line. */
  lockedBar?: ReactNode;
  /** Set while a background task is viewed: the status line is the task's, with End task, and the
   *  message box is hidden (kept mounted, so a draft survives) under a line with Back to main. */
  task?: TaskDock;
  /** Asks the message box to take this text (see MessageBox); `id` rises on each request. */
  fillRequest?: FillRequest;
  /** The message box took the fill request, so the page can drop it. */
  onFillHandled?: () => void;
}

/** What sits under the conversation: the session's state with a quiet End session button while it
 *  has not exited, then the mode picker and the message box. An exited session shows `endedBar` in
 *  their place (replaced, not disabled). */
export function SessionDock({ state, permissionMode, slashCommands, usable, onPc = false, onSend, onEnd, onSetMode, crashed = false, endedBar, lockedBar, task, fillRequest, onFillHandled }: Props) {
  const status = crashed && state === "exited" ? "crashed" : state === null ? null : STATE_STATUS[state];
  const word = crashed && state === "exited" ? "Crashed" : state === null ? "Connecting…" : STATE_TEXT[state];
  return (
    <section className={styles.dock} aria-label="Session controls">
      <div className={styles.status} role="status">
        {task === undefined ? (
          <>
            {status !== null && <StatusDot status={status} />}
            <b>{word}</b>
            {state !== "exited" && usable && (
              <button type="button" className={`button ${styles.end}`} onClick={onEnd}>
                End session
              </button>
            )}
          </>
        ) : (
          <>
            <StateMark state={task.state} />
            <b>{`Task ${STATE_WORD[task.state].toLowerCase()}`}</b>
            {task.endFailed && <span className={styles.error}>Couldn't end the task</span>}
            {task.canEnd && (
              <button
                type="button"
                className={`button ${styles.end}`}
                aria-label={task.ending ? undefined : `End task ${task.name}`}
                disabled={task.ending}
                onClick={task.onEnd}
              >
                {task.ending ? "Ending..." : "End task"}
              </button>
            )}
          </>
        )}
      </div>
      {task !== undefined && (
        <div className={styles.taskNote}>
          <p>Tasks report back to the main conversation. Go back to main to message Claude.</p>
          <button type="button" className="button" onClick={task.onBack}>
            Back to main
          </button>
        </div>
      )}
      <div hidden={task !== undefined} className={styles.controls}>
        {lockedBar !== undefined ? (
          lockedBar
        ) : state === "exited" ? (
          endedBar
        ) : (
          <MessageBox
            disabled={!usable}
            showQuickReplies={state === "idle"}
            commands={slashCommands}
            onSend={onSend}
            fillRequest={fillRequest}
            onFillHandled={onFillHandled}
            leading={<ModePicker mode={permissionMode} disabled={!usable} onPc={onPc} onPick={onSetMode} />}
          />
        )}
      </div>
    </section>
  );
}
