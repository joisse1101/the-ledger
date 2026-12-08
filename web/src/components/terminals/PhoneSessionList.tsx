import { Link } from "react-router-dom";
import type { SessionRow, SessionStatus } from "../../lib/terminalRows";
import { BoltIcon, BranchIcon, MonitorIcon, WarningIcon } from "../icons";
import { ModeIcon } from "./ModeIcon";
import { modeLabel } from "./ModePicker";
import { StatusDot } from "./StatusDot";
import styles from "./PhoneSessionList.module.css";

/** One card of the list: the derived row, whether its conversation can be opened, and the Resume
 *  button's state (null when the row offers none). */
export interface PhoneCard {
  row: SessionRow;
  openable: boolean;
  resume: { disabled: boolean; reason: string | null; onResume: () => void } | null;
}

interface Group {
  title: string;
  statuses: SessionStatus[];
}

const GROUPS: Group[] = [
  { title: "Needs you", statuses: ["needs-you"] },
  { title: "Working", statuses: ["working"] },
  { title: "Idle and ended", statuses: ["idle", "ended"] },
];

/** "12 lines added, 3 removed": what the +/- tag is called for a screen reader. */
function changesName(added: number, removed: number): string {
  return `${added} ${added === 1 ? "line" : "lines"} added, ${removed} removed`;
}

function Tags({ row }: { row: SessionRow }) {
  const showChanges = row.changes !== null && row.changes.added + row.changes.removed > 0;
  return (
    <span className={styles.tags}>
      {row.branch !== "" && (
        <span className={`${styles.tag} ${styles.branch}`} role="img" aria-label={`Branch ${row.branch}`}>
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
          <span className={styles.tag} role="img" aria-label="Auto-approve on">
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
  );
}

function CardBody({ row }: { row: SessionRow }) {
  const needsYou = row.status === "needs-you";
  return (
    <>
      <span className={styles.top}>
        <StatusDot status={row.status} />
        <b>{row.name}</b>
        <time dateTime={row.activityAt ?? undefined}>{row.age}</time>
      </span>
      {row.activity !== "" && (
        <p className={needsYou ? `${styles.now} ${styles.warn}` : styles.now}>
          {needsYou && <WarningIcon />}
          <span>{row.activity}</span>
        </p>
      )}
      <Tags row={row} />
    </>
  );
}

function Card({ card }: { card: PhoneCard }) {
  const { row, openable, resume } = card;
  const className = row.status === "needs-you" ? `${styles.card} ${styles.hot}` : styles.card;
  const body = <CardBody row={row} />;
  return (
    <li>
      {openable ? (
        <Link className={className} to={`/terminals/${encodeURIComponent(row.id)}`}>
          {body}
        </Link>
      ) : (
        <div className={className}>
          {body}
          {resume && (
            <>
              <button
                type="button"
                className={`button ${styles.resume}`}
                disabled={resume.disabled}
                title={resume.reason ?? undefined}
                onClick={resume.onResume}
              >
                Resume
              </button>
              {resume.reason && <span className={styles.reason}>{resume.reason}</span>}
            </>
          )}
        </div>
      )}
    </li>
  );
}

/** The phone Terminals list: cards grouped under "Needs you", "Working" and "Idle and ended". A
 *  group with no sessions is left out. A card shows the status dot, name, age, one line of activity
 *  and the icon tags; an ended session's card has a Resume button in place of a link. */
export function PhoneSessionList({ cards }: { cards: PhoneCard[] }) {
  return (
    <div aria-label="Sessions" role="group" className={styles.groups}>
      {GROUPS.map((group) => {
        const inGroup = cards.filter((card) => group.statuses.includes(card.row.status));
        if (inGroup.length === 0) return null;
        const titleId = `terminals-group-${group.statuses[0]}`;
        return (
          <section key={group.title} className={styles.group} aria-labelledby={titleId}>
            <h2 id={titleId}>{group.title}</h2>
            <ul className={styles.cards}>
              {inGroup.map((card) => (
                <Card key={card.row.id} card={card} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
