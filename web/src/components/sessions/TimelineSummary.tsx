import type { SummaryTile } from "../../lib/timeline";

/** The strip of counts per status above the Timeline. It does not change with the Status filter. */
export function TimelineSummary({ tiles }: { tiles: SummaryTile[] }) {
  return (
    <ul className="lg-stats" aria-label="Summary">
      {tiles.map((tile) => (
        <li key={tile.key} className={tile.attention ? "lg-stat is-wait" : "lg-stat"}>
          <span className="lg-stat-top">
            <span className="lg-stat-num">{tile.count}</span>
            <span className="lg-stat-label">{tile.label}</span>
          </span>
          <span className="lg-stat-sub">{tile.sub}</span>
        </li>
      ))}
    </ul>
  );
}
