import { useId, useState } from "react";
import type { BackgroundTask } from "../../api/types";
import { summarizeTasks } from "../../lib/taskSummary";
import { clockTime } from "./SessionHeader";
import styles from "./TaskBar.module.css";

type RowState = "failed" | "running" | "waiting" | "done" | "unfinished";

const STATE_WORD: Record<RowState, string> = {
  failed: "Failed",
  running: "Running",
  waiting: "Waiting",
  done: "Done",
  unfinished: "Unfinished",
};

function rowState(task: BackgroundTask, ended: boolean): RowState {
  const isOpen = task.state === "running" || task.state === "waiting";
  if (task.unfinished || (ended && isOpen)) return "unfinished";
  return task.state;
}

/** The time a task started, such as "14:01"; empty when the host did not report one. */
function startTime(task: BackgroundTask): string {
  if (task.started_at === null) return "";
  return clockTime(new Date(task.started_at * 1000).toISOString()) ?? "";
}

/** The shape beside a state word, so no state depends on colour alone. */
function StateMark({ state }: { state: RowState }) {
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

interface Props {
  tasks: BackgroundTask[];
  /** How many tasks the host left out of the list. */
  omitted: number;
  /** True once the session has ended or crashed. */
  ended: boolean;
}

/** A bar above the conversation that sums up the session's background tasks and opens a read-only
 *  list: Main first, then the tasks in the order they started. Shown only when there is a task. */
export function TaskBar({ tasks, omitted, ended }: Props) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const summary = summarizeTasks(tasks, ended);
  if (summary.total === 0) return null;

  return (
    <div className={styles.taskbar}>
      <button
        type="button"
        className={styles.bar}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <b>{summary.head}</b>
        <span className={styles.counts}>{summary.detail}</span>
        <svg className={styles.chevron} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ul id={listId} className={styles.list} aria-label="Tasks in this session">
          <li className={styles.row}>
            <span className={styles.dot} data-state="main" aria-hidden="true" />
            <b>Main</b>
            <span className={styles.detail}>The session's own conversation</span>
          </li>
          {tasks.map((task) => {
            const state = rowState(task, ended);
            return (
              <li key={task.id} className={styles.row}>
                <StateMark state={state} />
                <b>{task.name}</b>
                <em>{startTime(task)}</em>
                <span className={styles.detail}>
                  {STATE_WORD[state]}
                  {task.description === "" ? "" : ` · ${task.description}`}
                </span>
              </li>
            );
          })}
          {omitted > 0 && <li className={styles.omitted}>{omittedLine(omitted)}</li>}
        </ul>
      )}
    </div>
  );
}
