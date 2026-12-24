import type { FollowUpStatus } from "../../api/types";
import { FOLLOW_UP_STATUS_LABELS } from "../../lib/issues";
import styles from "./IssueStatusBadge.module.css";

const TONES: Record<FollowUpStatus, string> = {
  waiting: styles.bWaiting,
  "picked-up": styles.bPicked,
  done: styles.bDone,
};

const ICONS: Record<FollowUpStatus, string> = {
  waiting: "M5 21V4M5 4h11l-2 4 2 4H5",
  "picked-up": "M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5",
  done: "M5 12.5l4.5 4.5L19 7.5",
};

/** A follow-up's status as an icon and its word, so colour is never the only cue. */
export function IssueStatusBadge({ status }: { status: FollowUpStatus }) {
  return (
    <span className={`${styles.badge} ${TONES[status]}`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={ICONS[status]} />
      </svg>
      {FOLLOW_UP_STATUS_LABELS[status]}
    </span>
  );
}
