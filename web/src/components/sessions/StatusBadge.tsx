import type { LiveStatus } from "../../api/types";

/** What a badge needs; a live session and a list row both carry it. */
export interface StatusFields {
  /** Absent when the status could not be read: the badge then shows nothing. */
  status?: LiveStatus | null;
  status_label: string;
  quiet_minutes?: number | null;
}

const SVG = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/** One icon per status (from the session-status design), so colour is never the only cue. */
function StatusIcon({ status }: { status: LiveStatus }) {
  switch (status) {
    case "working":
      return (
        <svg {...SVG} className="status-spin">
          <path d="M21 12a9 9 0 1 1-6.2-8.55" />
        </svg>
      );
    case "working-in-background":
      return (
        <svg {...SVG}>
          <path d="m12 3 9 5-9 5-9-5 9-5z" />
          <path d="m3 13 9 5 9-5" />
        </svg>
      );
    case "needs-you":
      return (
        <svg {...SVG}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      );
    case "your-turn":
      return (
        <svg {...SVG}>
          <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      );
    case "handed-over":
      return (
        <svg {...SVG}>
          <rect x="6" y="5" width="4" height="14" rx="1" />
          <rect x="14" y="5" width="4" height="14" rx="1" />
        </svg>
      );
    case "ended":
      return (
        <svg {...SVG}>
          <circle cx="12" cy="12" r="9" />
          <path d="m8 12 3 3 5-6" />
        </svg>
      );
  }
}

/** "Quiet for 32 min", or null when the session is not quiet. */
export function quietText(session: Pick<StatusFields, "quiet_minutes">): string | null {
  return session.quiet_minutes === null || session.quiet_minutes === undefined
    ? null
    : `Quiet for ${session.quiet_minutes} min`;
}

/** The session's status as an icon and its word, with the Quiet warning (amber, never red) under it. */
export function StatusBadge({ session }: { session: StatusFields }) {
  const { status } = session;
  if (!status) return null;
  const quiet = quietText(session);
  return (
    <span className="status-cell">
      <span className={`status-badge status-${status}`} data-status={status}>
        <StatusIcon status={status} />
        {session.status_label || status}
      </span>
      {quiet && (
        <span className="status-quiet">
          <svg {...SVG} width={14} height={14}>
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
            <path d="M12 9v4M12 17h.01" />
          </svg>
          {quiet}
        </span>
      )}
    </span>
  );
}
