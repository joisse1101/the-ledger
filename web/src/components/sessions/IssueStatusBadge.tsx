import type { IssueStatus } from "../../api/types";
import { ISSUE_STATUS_LABELS } from "../../lib/issues";
import styles from "./IssueStatusBadge.module.css";

const TONES: Record<IssueStatus, string> = {
  open: styles.bOpen,
  "handed-over": styles.bHanded,
  resumed: styles.bResumed,
  written: styles.bFiled,
  closed: styles.bResolved,
};

const ICONS: Record<IssueStatus, string> = {
  open: "M5 21V4M5 4h11l-2 4 2 4H5",
  "handed-over": "M8 5v14M16 5v14",
  resumed: "M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5",
  written: "M7 3h8l4 4v14H7zM14 3v5h5",
  closed: "M5 12.5l4.5 4.5L19 7.5",
};

/** An issue's status as an icon and its word, so colour is never the only cue. */
export function IssueStatusBadge({ status }: { status: IssueStatus }) {
  return (
    <span className={`${styles.badge} ${TONES[status]}`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={ICONS[status]} />
      </svg>
      {ISSUE_STATUS_LABELS[status]}
    </span>
  );
}
