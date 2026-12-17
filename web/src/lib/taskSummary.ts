import type { BackgroundTask } from "../api/types";

export interface TaskCounts {
  failed: number;
  running: number;
  waiting: number;
  done: number;
  unfinished: number;
}

export interface TaskSummary {
  total: number;
  counts: TaskCounts;
  /** The bar text, such as "3 background tasks: 1 failed · 1 running · 1 done"; "" when there are no tasks. */
  text: string;
  /** The first part of the bar text, such as "3 background tasks"; "" when there are no tasks. */
  head: string;
  /** The counts part of the bar text, such as "1 failed, 1 running, 1 done" joined by dots; "" when there are no tasks. */
  detail: string;
}

/** Counts the tasks by state. Once the session has ended, a task that was still running or waiting
 *  is counted as unfinished instead. */
export function countTasks(tasks: BackgroundTask[], ended: boolean): TaskCounts {
  const counts: TaskCounts = { failed: 0, running: 0, waiting: 0, done: 0, unfinished: 0 };
  for (const task of tasks) {
    const isOpen = task.state === "running" || task.state === "waiting";
    if (ended && (task.unfinished || isOpen)) counts.unfinished += 1;
    else counts[task.state] += 1;
  }
  return counts;
}

/** The task bar's summary: "N background tasks" ("1 background task"), then the non-zero counts in the
 *  order failed, running, waiting, done; after the session ended, unfinished replaces running and
 *  waiting and comes after failed. */
export function summarizeTasks(tasks: BackgroundTask[], ended: boolean): TaskSummary {
  const counts = countTasks(tasks, ended);
  const total = tasks.length;
  if (total === 0) return { total, counts, text: "", head: "", detail: "" };
  const parts = [
    ["failed", counts.failed],
    ["running", counts.running],
    ["waiting", counts.waiting],
    ["unfinished", counts.unfinished],
    ["done", counts.done],
  ] as const;
  const listed = parts.filter(([, count]) => count > 0).map(([label, count]) => `${count} ${label}`);
  const noun = total === 1 ? "background task" : "background tasks";
  const head = `${total} ${noun}`;
  const detail = listed.join(" · ");
  return { total, counts, text: detail === "" ? head : `${head}: ${detail}`, head, detail };
}
