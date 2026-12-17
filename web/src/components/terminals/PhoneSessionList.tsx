import { Link } from "react-router-dom";
import { SESSION_GROUPS, type SessionRow } from "../../lib/terminalRows";
import { WarningIcon } from "../icons";
import { SessionTags } from "./SessionTags";
import { StatusDot } from "./StatusDot";
import styles from "./PhoneSessionList.module.css";

/** One card of the list: the derived row, whether its conversation can be opened, and the Resume
 *  button's state (null when the row offers none). */
export interface PhoneCard {
  row: SessionRow;
  openable: boolean;
  resume: { disabled: boolean; reason: string | null; onResume: () => void } | null;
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
      <SessionTags row={row} />
    </>
  );
}

function Card({ card }: { card: PhoneCard }) {
  const { row, openable, resume } = card;
  const className = row.status === "needs-you" ? `${styles.card} ${styles.hot}` : styles.card;
  const resumeButton = resume && (
    <button
      type="button"
      className={`button ${styles.resume}`}
      disabled={resume.disabled}
      title={resume.reason ?? undefined}
      onClick={resume.onResume}
    >
      Resume
    </button>
  );
  const resumeReason = resume?.reason ? <span className={styles.reason}>{resume.reason}</span> : null;
  if (!openable) {
    return (
      <li>
        <div className={className}>
          <CardBody row={row} />
          {resumeButton}
          {resumeReason}
        </div>
      </li>
    );
  }
  const link = (
    <Link className={className} to={`/terminals/${encodeURIComponent(row.id)}`}>
      <CardBody row={row} />
    </Link>
  );
  if (!resumeButton) return <li>{link}</li>;
  // A button cannot sit inside a link, so an ended session's Resume goes beside it, with the
  // reason under the pair.
  return (
    <li className={styles.withAction}>
      <div className={styles.pair}>
        {link}
        {resumeButton}
      </div>
      {resumeReason}
    </li>
  );
}

/** The phone Terminals list: cards grouped under "Needs you", "Working" and "Idle and ended". A
 *  group with no sessions is left out. A card shows the status dot, name, age, one line of activity
 *  and the icon tags; an ended or crashed session's card keeps its link and has a Resume button beside it. */
export function PhoneSessionList({ cards }: { cards: PhoneCard[] }) {
  return (
    <div aria-label="Sessions" role="group" className={styles.groups}>
      {SESSION_GROUPS.map((group) => {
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
