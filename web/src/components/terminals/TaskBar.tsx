import { useId, useState } from "react";
import type { BackgroundTask } from "../../api/types";
import { summarizeTasks } from "../../lib/taskSummary";
import { TaskList } from "./TaskList";
import { TasksSheet } from "./TasksSheet";
import styles from "./TaskBar.module.css";

interface Props {
  tasks: BackgroundTask[];
  /** How many tasks the host left out of the list. */
  omitted: number;
  /** True once the session has ended or crashed. */
  ended: boolean;
  /** The id of the task the page shows; null or left out for the main conversation. */
  openId?: string | null;
  /** Picks a task (its id) or Main (null) from the list. Without it the list is read-only. */
  onOpen?: (taskId: string | null) => void;
  /** A phone: the bar opens the list as a bottom sheet instead of inline. */
  sheet?: boolean;
}

/** A bar above the conversation that sums up the session's background tasks and opens the list: Main
 *  first, then the tasks in the order they started. Shown only when there is a task. */
export function TaskBar({ tasks, omitted, ended, openId = null, onOpen, sheet = false }: Props) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const summary = summarizeTasks(tasks, ended);
  if (summary.total === 0) return null;

  function pick(taskId: string | null) {
    setOpen(false);
    onOpen?.(taskId);
  }

  return (
    <div className={styles.taskbar}>
      <button
        type="button"
        className={styles.bar}
        {...(sheet ? { "aria-haspopup": "dialog" as const } : { "aria-expanded": open, "aria-controls": listId })}
        onClick={() => setOpen((value) => !value)}
      >
        <b>{summary.head}</b>
        <span className={styles.counts}>{summary.detail}</span>
        <svg className={styles.chevron} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {sheet ? (
        <TasksSheet open={open} tasks={tasks} omitted={omitted} ended={ended} openId={openId} onOpen={onOpen && pick} onClose={() => setOpen(false)} />
      ) : (
        open && <TaskList id={listId} tasks={tasks} omitted={omitted} ended={ended} openId={openId} onOpen={onOpen && pick} />
      )}
    </div>
  );
}
