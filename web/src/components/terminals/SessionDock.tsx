import type { ReactNode } from "react";
import type { SessionStatus } from "../../lib/terminalRows";
import type { PermissionMode, SessionState } from "../../api/types";
import { MessageBox } from "./MessageBox";
import { ModePicker } from "./ModePicker";
import { StatusDot } from "./StatusDot";
import styles from "./SessionDock.module.css";

const STATE_TEXT: Record<SessionState, string> = { idle: "Idle", busy: "Working", exited: "Ended" };
const STATE_STATUS: Record<SessionState, SessionStatus> = { idle: "idle", busy: "working", exited: "ended" };

interface Props {
  /** What the session reports; null until its first status frame. */
  state: SessionState | null;
  permissionMode: string | null;
  slashCommands: string[];
  /** The connection is open and the session has not exited. */
  usable: boolean;
  narrow: boolean;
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
}

/** What sits under the conversation: the session's state with a quiet End session button while it
 *  has not exited, then the mode picker and the message box. An exited session shows `endedBar` in
 *  their place (replaced, not disabled). */
export function SessionDock({ state, permissionMode, slashCommands, usable, narrow, onPc = false, onSend, onEnd, onSetMode, crashed = false, endedBar }: Props) {
  const status = crashed && state === "exited" ? "crashed" : state === null ? null : STATE_STATUS[state];
  const word = crashed && state === "exited" ? "Crashed" : state === null ? "Connecting…" : STATE_TEXT[state];
  return (
    <section className={styles.dock} aria-label="Session controls">
      <div className={styles.status} role="status">
        {narrow && status !== null && <StatusDot status={status} />}
        <b>{word}</b>
        {state !== "exited" && usable && (
          <button type="button" className={`button ${styles.end}`} onClick={onEnd}>
            End session
          </button>
        )}
      </div>
      {state === "exited" ? (
        endedBar
      ) : (
        <MessageBox
          disabled={!usable}
          showQuickReplies={state === "idle"}
          commands={slashCommands}
          onSend={onSend}
          leading={<ModePicker mode={permissionMode} disabled={!usable} onPc={onPc} onPick={onSetMode} />}
        />
      )}
    </section>
  );
}
