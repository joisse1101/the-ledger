import { useId, type ReactNode } from "react";
import { Tooltip } from "./Tooltip";

/** Names the session a tile's figure came from, for a tooltip. */
export interface SessionRef {
  project: string | null;
  session_id: string | null;
}

export interface StatTile {
  label: string;
  /** A plain string, or a small node such as `CostFigure` for a mark like an estimate asterisk. */
  value: ReactNode;
  /** Present only for a tile naming an extreme session (e.g. longest/most expensive). */
  ref?: SessionRef;
}

/** `project — session_id`, or null when either half is missing. */
export function sessionNote(ref: SessionRef): string | null {
  return ref.project && ref.session_id ? `${ref.project} — ${ref.session_id}` : null;
}

/** A titled set of quiet figures (no tile borders) shown below the headline tiles. */
export interface StatGroup {
  title: string;
  tiles: StatTile[];
}

export interface StatGridProps {
  head: StatTile[];
  groups: StatGroup[];
}

/** A tile's label, with a tooltip naming the session when the tile carries a `ref`. */
function StatLabel({ label, ref }: Pick<StatTile, "label" | "ref">) {
  const note = ref && sessionNote(ref);
  return (
    <span className="stat-label">
      {label}
      {note && <Tooltip tooltip={note} size="sm" />}
    </span>
  );
}

/** Overview's `SummaryStats` and the Projects panel's `ProjectSummaryStats` share this layout: a row of
 *  larger headline tiles (`head`), then quiet titled `groups` of the remaining figures. A tile with
 *  `ref` carries a tooltip naming the session it came from. */
export function StatGrid({ head, groups }: StatGridProps) {
  const idPrefix = useId();
  return (
    <div className="stat-summary">
      <div className="stat-grid stat-grid--head">
        {head.map(({ label, value, ref }) => (
          <div key={label} className="stat-tile">
            <StatLabel label={label} ref={ref} />
            <span className="stat-value">{value}</span>
          </div>
        ))}
      </div>
      <div className="stat-groups">
        {groups.map(({ title, tiles }) => {
          const titleId = `${idPrefix}-${title}`;
          return (
            <section key={title} className="stat-group" aria-labelledby={titleId}>
              <p className="stat-group-title" id={titleId}>
                {title}
              </p>
              {tiles.map(({ label, value, ref }) => (
                <div key={label} className="stat-row">
                  <StatLabel label={label} ref={ref} />
                  <span className="stat-value">{value}</span>
                </div>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
