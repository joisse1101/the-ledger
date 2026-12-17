import type { LiveStatus } from "../../api/types";

/** What a badge needs; a live session and a list row both carry it. */
export interface StatusFields {
  status: LiveStatus;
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
          <path d="M4 12h14M13 6l6 6-6 6" />
        </svg>
      );
    case "ended":
      return (
        <svg {...SVG}>
          <path d="M12 3v8" />
          <path d="M6.3 6.3a8 8 0 1 0 11.4 0" />
        </svg>
      );
    case "unknown":
      return (
        <svg {...SVG}>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5M12 17h.01" />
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
  const quiet = quietText(session);
  return (
    <span className="status-cell">
      <span className={`status-badge status-${session.status}`} data-status={session.status}>
        <StatusIcon status={session.status} />
        {session.status_label || session.status}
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
