import { modelName } from "../../lib/modelName";
import type { SessionRow } from "../../lib/terminalRows";
import { BoltIcon, BranchIcon, ModelIcon, MonitorIcon, TasksIcon } from "../icons";
import { ModeIcon } from "./ModeIcon";
import { modeLabel } from "./ModePicker";
import styles from "./SessionTags.module.css";

/** "12 lines added, 3 removed": what the +/- tag is called for a screen reader. */
function changesName(added: number, removed: number): string {
  return `${added} ${added === 1 ? "line" : "lines"} added, ${removed} removed`;
}

/** "1 task" / "3 tasks": the task tag's text. */
export function taskWord(count: number): string {
  return `${count} ${count === 1 ? "task" : "tasks"}`;
}

/** The tag rows under a session's name, shared by the phone card and the sessions rail: the model and
 *  the task count (no model while unknown, no task tag at zero; an ended or crashed row has a task
 *  count of 0), then the branch, +/- lines, permission mode, auto-approve and "runs on the PC". */
export function SessionTags({ row }: { row: SessionRow }) {
  const showChanges = row.changes !== null && row.changes.added + row.changes.removed > 0;
  const hasModel = row.model != null && row.model !== "";
  const hasStatusTags = hasModel || row.taskCount > 0;
  const model = hasModel && row.model !== null ? modelName(row.model) : "";
  return (
    <>
      {hasStatusTags && (
        <span className={styles.tags}>
          {hasModel && (
            <span
              className={`${styles.tag} ${styles.grow}`}
              role="img"
              aria-label={`Model ${model}`}
              title={row.model ?? undefined}
            >
              <ModelIcon width={14} height={14} />
              <span>{model}</span>
            </span>
          )}
          {row.taskCount > 0 && (
            <span
              className={`${styles.tag} ${styles.last}`}
              role="img"
              aria-label={`${row.taskCount} background ${row.taskCount === 1 ? "task" : "tasks"}`}
            >
              <TasksIcon width={14} height={14} />
              <span>{taskWord(row.taskCount)}</span>
            </span>
          )}
        </span>
      )}
      <span className={styles.tags}>
        {row.branch !== "" && (
          <span className={`${styles.tag} ${styles.grow}`} role="img" aria-label={`Branch ${row.branch}`}>
            <BranchIcon width={14} height={14} />
            <span>{row.branch}</span>
          </span>
        )}
        <span className={styles.icons}>
          {showChanges && row.changes && (
            <span className={styles.tag} role="img" aria-label={changesName(row.changes.added, row.changes.removed)}>
              <span className={styles.plus}>+{row.changes.added}</span>
              <span className={styles.minus}>−{row.changes.removed}</span>
            </span>
          )}
          {row.mode !== null && (
            <span className={styles.tag} role="img" aria-label={modeLabel(row.mode)}>
              <ModeIcon mode={row.mode} />
            </span>
          )}
          {row.autoApprove && (
            <span className={styles.tag} role="img" aria-label="Relayed prompts approved automatically">
              <BoltIcon />
            </span>
          )}
          {row.onPc && (
            <span className={styles.tag} role="img" aria-label="Runs on the PC">
              <MonitorIcon />
            </span>
          )}
        </span>
      </span>
    </>
  );
}
