import type { BackgroundTask } from "../../api/types";
import { useTaskOutput } from "../../hooks/useTaskOutput";
import { STATE_WORD, StateMark, rowState } from "./TaskList";
import styles from "./TaskView.module.css";

interface Props {
  /** The id of the terminals row, which the output route is asked with. */
  sessionId: string;
  task: BackgroundTask;
  /** True once the session has ended or crashed. */
  ended: boolean;
  onBack: () => void;
}

/** What replaces the main conversation while a background task is open: the "Viewing ..." line with
 *  Back to main, the task's state (with why it failed), and its output as plain text. Read-only; the
 *  End task button lives in the session dock's status line. */
export function TaskView({ sessionId, task, ended, onBack }: Props) {
  const state = rowState(task, ended);
  const running = state === "running" || state === "waiting";
  const output = useTaskOutput(sessionId, task.id, running);
  const reason = state === "failed" ? (task.summary ?? "").trim() : "";

  return (
    <section className={styles.view} aria-label={`Task ${task.name}`}>
      <div className={styles.viewing} role="status">
        <p>
          Viewing <b>{task.name}</b>, a background task. {STATE_WORD[state]}
          {task.description === "" ? "" : ` · ${task.description}`}
        </p>
        <button type="button" className={`button ${styles.back}`} onClick={onBack}>
          Back to main
        </button>
      </div>
      <div className={styles.state} data-state={state}>
        <StateMark state={state} />
        <b>{STATE_WORD[state]}</b>
      </div>
      {reason !== "" && <p className={styles.reason}>{reason}</p>}
      <TaskOutputBlock output={output} />
    </section>
  );
}

function TaskOutputBlock({ output }: { output: ReturnType<typeof useTaskOutput> }) {
  if (output.notFound) return <p className={styles.empty}>Output is no longer available</p>;
  if (output.error !== null) return <p className={styles.empty} role="alert">Couldn't load the output.</p>;
  if (output.data === undefined) return <p className={styles.empty}>Loading output…</p>;
  if (output.data.text === "") return <p className={styles.empty}>No output yet</p>;
  return (
    <>
      {output.data.truncated && <p className={styles.note}>Earlier output is not shown.</p>}
      <pre className={styles.output} tabIndex={0} aria-label="Task output">
        {output.data.text}
      </pre>
    </>
  );
}
