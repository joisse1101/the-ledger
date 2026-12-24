import { useState } from "react";
import { Link } from "react-router-dom";
import { useLive, useMeta, useWaitingFollowUpCount } from "../../api/queries";
import { useViewportClass } from "../../hooks/useViewportClass";
import { HintTip } from "../HintTip";
import { formatText } from "../../lib/format";
import type { ListColumn } from "../list/types";
import { ResponsiveList } from "../list/ResponsiveList";
import type { LiveSession } from "../../api/types";
import { RemoteModeControl } from "./RemoteModeControl";
import { Switch } from "../Switch";
import { StatusBadge } from "./StatusBadge";
import { liveStatusLabel, waitingText } from "../../lib/sessionStatus";

/** Shown on a row whose session is blocked on a permission prompt or a question, so it's visible
 *  without opening the control view. */
function PendingBadge({ session }: { session: LiveSession }) {
  const text = waitingText(session);
  if (!text) return null;
  return <span className="pending-badge">{text}</span>;
}

const COMPACT_LABELS = { should: "Should compact", needs: "Needs compact" } as const;

/** Shown when a session has run 45+ minutes since it started or was last compacted. Muted for an
 *  idle session, which isn't growing its context right now. */
function CompactBadge({ session }: { session: LiveSession }) {
  const state = session.compact?.state;
  if (state !== "should" && state !== "needs") return null;
  const idle = session.status === "your-turn" || session.status === "handed-over" ? " compact-badge-idle" : "";
  return <span className={`compact-badge compact-badge-${state}${idle}`}>{COMPACT_LABELS[state]}</span>;
}

/** The card-only marker for a session that auto-approves (its table column is hidden on a card). */
function AutoApproveBadge({ session }: { session: LiveSession }) {
  return session.auto_approve ? <span className="pending-badge">Auto-approve on</span> : null;
}

/** Marks a background session (no window) beside its project name, on table rows and cards alike.
 *  Only the registry's `bg` kind gets it, so an unknown kind can't produce a wrong label. */
function BackgroundBadge({ session }: { session: LiveSession }) {
  if (session.kind !== "bg") return null;
  return (
    <span className="compact-badge bg-badge" title="Background session, no window">
      bg
    </span>
  );
}

const baseColumns: ListColumn<LiveSession>[] = [
  {
    key: "project",
    header: "Project",
    priority: "high",
    weight: 1.0,
    render: (s) => (
      <>
        {formatText(s.project)}
        <BackgroundBadge session={s} />
      </>
    ),
  },
  {
    key: "name",
    header: "Name",
    priority: "high",
    weight: 0.8,
    cardPriority: "hidden",
    render: (s) => formatText(s.name),
  },
  {
    key: "title",
    header: "Title",
    priority: "high",
    weight: 1.1,
    render: (s) => formatText(s.title),
  },
  {
    key: "status",
    header: "Status",
    priority: "high",
    weight: 2.6,
    render: (s) => <StatusBadge session={{ ...s, status_label: liveStatusLabel(s) }} />,
  },
  {
    key: "kind",
    header: "Kind",
    priority: "low",
    weight: 0.7,
    cardPriority: "hidden",
    render: (s) => formatText(s.kind),
  },
  {
    key: "pid",
    header: "PID",
    priority: "low",
    weight: 0.6,
    cardPriority: "hidden",
    align: "end",
    render: (s) => (s.pids?.length ? s.pids : [s.pid]).join(", "),
  },
  {
    key: "context",
    header: "Context",
    priority: "high",
    weight: 1.2,
    render: (s) => s.context?.label ?? "--",
  },
  {
    key: "compact",
    header: "Compact",
    priority: "high",
    weight: 0.95,
    cardPriority: "hidden",
    render: (s) => <CompactBadge session={s} />,
  },
  {
    key: "pending_decision",
    header: "Decision",
    priority: "high",
    weight: 0.9,
    cardPriority: "hidden",
    render: (s) => <PendingBadge session={s} />,
  },
  {
    key: "session_id",
    header: "Session ID",
    priority: "low",
    weight: 1.0,
    cardPriority: "hidden",
    render: (s) => <code>{s.session_id}</code>,
  },
];

const autoApproveColumn: ListColumn<LiveSession> = {
  key: "auto_approve",
  header: "Auto-approve",
  priority: "high",
  weight: 1.2,
  cardPriority: "hidden",
  render: (s) => (s.auto_approve ? "On" : ""),
};

/** The Auto-approve column joins only once a prompt has been relayed (before that, the feature is
 *  offered nowhere), and only in this list. */
function columnsFor(relayHookSeen: boolean): ListColumn<LiveSession>[] {
  if (!relayHookSeen) return baseColumns;
  const afterDecision = baseColumns.findIndex((column) => column.key === "pending_decision") + 1;
  return [...baseColumns.slice(0, afterDecision), autoApproveColumn, ...baseColumns.slice(afterDecision)];
}

/** A phone's way into Follow-ups, with the number that are Waiting: the count of the view's own tab. */
function FollowUpsLink() {
  const waiting = useWaitingFollowUpCount().data;
  const count = waiting === undefined ? "" : waiting === 0 ? " · none waiting" : ` · ${waiting} waiting`;
  return (
    <div className="follow-ups-link">
      <HintTip text="Opens your follow-ups.">
        {(tipId) => (
          <Link className="list-card" to="/sessions?view=followups" aria-describedby={tipId}>
            <span>
              <b>Follow-ups</b>
              {count}
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        )}
      </HintTip>
    </div>
  );
}

export interface LiveListProps {
  onSelect: (session: LiveSession) => void;
}

/** The Sessions page's "Live" list: polls every 2s, with an Auto-refresh switch and a
 *  The "last refreshed" time lives in the top bar's RefreshControl only. */
export function LiveList({ onSelect }: LiveListProps) {
  const [auto, setAuto] = useState(true);
  const live = useLive({ auto });
  const relayHookSeen = useMeta().data?.relay_hook_seen === true;
  const narrow = useViewportClass() === "narrow";

  return (
    <section aria-label="Live sessions">
      <div className="sessions-toolbar">
        <div className="sessions-toolbar-controls">
          <Switch
            size="sm"
            checked={auto}
            onChange={setAuto}
            label="Auto-refresh"
            tooltip="Automatically refresh the list every 2 seconds"
          />
          <RemoteModeControl />
        </div>
      </div>
      {narrow && <FollowUpsLink />}
      <ResponsiveList
        columns={columnsFor(relayHookSeen)}
        rows={live.data?.sessions ?? []}
        rowId={(s) => s.session_id}
        onSelect={onSelect}
        rowBadge={(s) => (
          <>
            <CompactBadge session={s} />
            <PendingBadge session={s} />
            {relayHookSeen && <AutoApproveBadge session={s} />}
          </>
        )}
        emptyMessage="No live sessions. Start a Claude Code session to see it here."
        ariaLabel="Live sessions"
      />
    </section>
  );
}
