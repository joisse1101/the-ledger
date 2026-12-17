import type { SessionStatus } from "../../lib/terminalRows";
import type { PermissionMode, SessionState } from "../../api/types";
import { StopIcon } from "../icons";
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
  onInterrupt: () => void;
  onSetMode: (mode: PermissionMode) => void;
}

/** What sits under the conversation: the session's state with Stop while it works on a turn, then
 *  the mode picker and the message box. */
export function SessionDock({ state, permissionMode, slashCommands, usable, narrow, onPc = false, onSend, onInterrupt, onSetMode }: Props) {
  return (
    <section className={styles.dock} aria-label="Session controls">
      <div className={styles.status} role="status">
        {narrow && state !== null && <StatusDot status={STATE_STATUS[state]} />}
        <b>{state === null ? "Connecting…" : STATE_TEXT[state]}</b>
        {state === "busy" && usable && (
          <button type="button" className={`button ${styles.stop}`} onClick={onInterrupt}>
            <StopIcon />
            Stop
          </button>
        )}
      </div>
      <MessageBox
        disabled={!usable}
        showQuickReplies={state === "idle"}
        commands={slashCommands}
        onSend={onSend}
        leading={<ModePicker mode={permissionMode} disabled={!usable} onPc={onPc} onPick={onSetMode} />}
      />
    </section>
  );
}
