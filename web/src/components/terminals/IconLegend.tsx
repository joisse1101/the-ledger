import { BoltIcon, BranchIcon, CheckIcon, CrossIcon, ModelIcon, MonitorIcon, TasksIcon } from "../icons";
import { ModeIcon } from "./ModeIcon";
import { MODE_OPTIONS } from "./ModePicker";
import { StatusDot } from "./StatusDot";
import styles from "./IconLegend.module.css";

export const LEGEND_ID = "terminals-icon-legend";

/** The "What the icons mean" panel: every indicator a phone list card uses, beside its meaning. */
export function IconLegend() {
  return (
    <section id={LEGEND_ID} className={styles.legend} aria-labelledby={`${LEGEND_ID}-title`}>
      <h2 id={`${LEGEND_ID}-title`} className={styles.title}>
        What the icons mean
      </h2>
      <ul className={styles.key}>
        <li>
          <span className={styles.icon}>
            <StatusDot status="needs-you" />
          </span>
          Filled dot: waiting for you
        </li>
        <li>
          <span className={styles.icon}>
            <StatusDot status="working" />
          </span>
          Spinning ring: working or starting
        </li>
        <li>
          <span className={styles.icon}>
            <StatusDot status="idle" />
          </span>
          Empty ring: idle
        </li>
        <li>
          <span className={styles.icon}>
            <StatusDot status="ended" />
          </span>
          Square: ended
        </li>
        <li>
          <span className={styles.icon}>
            <StatusDot status="crashed" />
          </span>
          Triangle: crashed
        </li>
        <li>
          <span className={styles.icon}>
            <BranchIcon />
          </span>
          Branch or worktree
        </li>
        <li>
          <span className={styles.icon}>
            <ModelIcon />
          </span>
          Model
        </li>
        <li>
          <span className={styles.icon}>
            <TasksIcon />
          </span>
          Background tasks
        </li>
        <li>
          <span className={styles.icon}>
            <CrossIcon />
          </span>
          Cross: a task failed
        </li>
        <li>
          <span className={styles.icon}>
            <CheckIcon />
          </span>
          Tick: a task is done
        </li>
        <li>
          <span className={styles.icon}>
            <span className={styles.plus}>+</span>
            <span className={styles.minus}>−</span>
          </span>
          Lines added and removed
        </li>
        {MODE_OPTIONS.map((option) => (
          <li key={option.mode}>
            <span className={styles.icon}>
              <ModeIcon mode={option.mode} />
            </span>
            {option.label}
          </li>
        ))}
        <li>
          <span className={styles.icon}>
            <BoltIcon />
          </span>
          Relayed prompts approved automatically
        </li>
        <li>
          <span className={styles.icon}>
            <MonitorIcon />
          </span>
          Runs on the PC
        </li>
      </ul>
    </section>
  );
}
