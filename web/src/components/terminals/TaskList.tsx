import type { ReactNode } from "react";
import type { BackgroundTask } from "../../api/types";
import { clockTime } from "./SessionHeader";
import styles from "./TaskList.module.css";

export type RowState = "failed" | "running" | "waiting" | "done" | "unfinished";

export const STATE_WORD: Record<RowState, string> = {
  failed: "Failed",
  running: "Running",
  waiting: "Waiting",
  done: "Done",
  unfinished: "Unfinished",
};

/** What the list and the task view call a task: a task still open when the session ended is Unfinished. */
export function rowState(task: BackgroundTask, ended: boolean): RowState {
  const isOpen = task.state === "running" || task.state === "waiting";
  if (task.unfinished || (ended && isOpen)) return "unfinished";
  return task.state;
}

/** The time a task started, such as "14:01"; empty when the host did not report one. */
export function startTime(task: BackgroundTask): string {
  if (task.started_at === null) return "";
  return clockTime(new Date(task.started_at * 1000).toISOString()) ?? "";
}

/** The shape beside a state word, so no state depends on colour alone. */
export function StateMark({ state }: { state: RowState | "main" }) {
  if (state === "failed") {
    return (
      <svg className={styles.mark} data-state="failed" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
    );
  }
  if (state === "done") {
    return (
      <svg className={styles.mark} data-state="done" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m5 12 5 5 9-10" />
      </svg>
    );
  }
  return <span className={styles.dot} data-state={state} aria-hidden="true" />;
}

function omittedLine(omitted: number): string {
  return omitted === 1
    ? "1 more task is running and not listed"
    : `${omitted} more tasks are running and not listed`;
}

/** One row. With a `onPick` it is a button, so a keyboard reaches it; without, a plain box. */
function Row({ current, onPick, children }: { current: boolean; onPick?: () => void; children: ReactNode }) {
  if (onPick === undefined) return <div className={styles.row}>{children}</div>;
  return (
    <button type="button" className={styles.row} aria-current={current} onClick={onPick}>
      {children}
    </button>
  );
}

interface Props {
  tasks: BackgroundTask[];
  /** How many tasks the host left out of the list. */
  omitted: number;
  /** True once the session has ended or crashed. */
  ended: boolean;
  id?: string;
  /** The id of the task the page shows; null for the main conversation. */
  openId?: string | null;
  /** Makes the rows pickable: a task id, or null for Main. Without it the list is read-only. */
  onOpen?: (taskId: string | null) => void;
}

/** Main first, then the tasks in the order they started. */
export function TaskList({ tasks, omitted, ended, id, openId = null, onOpen }: Props) {
  return (
    <ul id={id} className={styles.list} aria-label="Tasks in this session">
      <li>
        <Row current={openId === null} onPick={onOpen && (() => onOpen(null))}>
          <StateMark state="main" />
          <b>Main</b>
          <span className={styles.detail}>The session's own conversation</span>
        </Row>
      </li>
      {tasks.map((task) => {
        const state = rowState(task, ended);
        return (
          <li key={task.id}>
            <Row current={openId === task.id} onPick={onOpen && (() => onOpen(task.id))}>
              <StateMark state={state} />
              <b>{task.name}</b>
              <em>{startTime(task)}</em>
              <span className={styles.detail}>
                {STATE_WORD[state]}
                {task.description === "" ? "" : ` · ${task.description}`}
              </span>
            </Row>
          </li>
        );
      })}
      {omitted > 0 && <li className={styles.omitted}>{omittedLine(omitted)}</li>}
    </ul>
  );
}
