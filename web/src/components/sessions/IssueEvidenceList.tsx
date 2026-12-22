import { useState } from "react";
import type { CheckpointEvidence, HandoverEvidence, IssueEvidence, MessageEvidence } from "../../api/types";
import { clock, clockWithDay } from "../../lib/timeline";
import { HandoverText } from "./HandoverText";
import styles from "./IssuesView.module.css";

const NO_EVIDENCE = "No evidence yet. Flag a checkpoint or a message in a session and tag it to this issue.";
const ROLE_WORDS = { user: "your prompt", assistant: "assistant reply" } as const;

export interface IssueEvidenceListProps {
  evidence: IssueEvidence[];
  now: Date;
  /** Opens the session card on one message (`?session=<id>&message=<index>`). */
  onOpenMessage: (sessionId: string, index: number) => void;
  /** Opens the Timeline card's history at the row (`checkpointId` is null for the Started row). */
  onOpenCheckpoint: (sessionId: string, checkpointId: number | null) => void;
  /** The empty list's See how link: where a checkpoint is flagged and tagged (the Timeline). */
  onSeeHow?: () => void;
}

type Openers = Pick<IssueEvidenceListProps, "onOpenMessage" | "onOpenCheckpoint">;

function messageKind(item: MessageEvidence): string {
  return item.kind === "tool_result" ? "tool result" : ROLE_WORDS[item.role];
}

function CheckpointItem({ item, now, onOpenCheckpoint }: { item: CheckpointEvidence; now: Date; onOpenCheckpoint: Openers["onOpenCheckpoint"] }) {
  const at = item.row_at ? clockWithDay(new Date(item.row_at), now) : "time unknown";
  const label = item.row_kind === "started" ? "Started row" : "Checkpoint";
  return (
    <li className={styles.evidenceItem}>
      <b>{item.session_title ?? (item.session_deleted ? "Session deleted" : item.session_id)}</b>
      <span className={styles.when}>
        {label} {at} · flagged by you {clock(item.flagged_at)}
      </span>
      {(item.evidence_note || item.note) && <p>{item.evidence_note || item.note}</p>}
      <blockquote className={styles.excerpt}>{item.excerpt}</blockquote>
      <div className={styles.evidenceOpen}>
        <button
          type="button"
          className={styles.openCard}
          disabled={item.session_deleted}
          onClick={() => onOpenCheckpoint(item.session_id, item.checkpoint_id)}
        >
          Open checkpoint
        </button>
        {item.session_deleted && <span className={styles.none}>Session deleted. The text stays.</span>}
      </div>
    </li>
  );
}

function MessageItem({ item, now, onOpenMessage }: { item: MessageEvidence; now: Date; onOpenMessage: Openers["onOpenMessage"] }) {
  const at = item.message_at ? clockWithDay(new Date(item.message_at), now) : "time unknown";
  return (
    <li className={styles.evidenceItem}>
      <b>{item.session_title ?? (item.session_deleted ? "Session deleted" : item.session_id)}</b>
      <span className={styles.when}>
        From a message {at} · {messageKind(item)} · flagged by you {clock(item.flagged_at)}
      </span>
      {(item.evidence_note || item.note) && <p>{item.evidence_note || item.note}</p>}
      <blockquote className={styles.excerpt}>{item.excerpt}</blockquote>
      <div className={styles.evidenceOpen}>
        <button
          type="button"
          className={styles.openCard}
          disabled={item.session_deleted}
          onClick={() => onOpenMessage(item.session_id, item.message_index)}
        >
          Open message
        </button>
        {item.session_deleted && <span className={styles.none}>Session deleted. The text stays.</span>}
      </div>
    </li>
  );
}

/** A handover as evidence: its session, when it was written and its file, and Read handover (the item's own
 *  file, so an older handover reads as it was). It is not a link to the issue itself. */
function HandoverItem({ item, now }: { item: HandoverEvidence; now: Date }) {
  const [reading, setReading] = useState(false);
  return (
    <li className={styles.evidenceItem}>
      <b>Handover</b>
      <span className={styles.when}>
        Written {clockWithDay(new Date(item.added_at), now)} · {item.session_title ?? (item.session_deleted ? "Session deleted" : item.session_id)}
        {item.file && ` · ${item.file}`}
      </span>
      <div className={styles.evidenceOpen}>
        <button type="button" className={styles.openCard} disabled={item.session_deleted} aria-describedby={item.session_deleted ? `gone-${item.event_id}` : undefined} aria-expanded={reading} onClick={() => setReading((open) => !open)}>
          {reading ? "Hide handover" : "Read handover"}
        </button>
        {item.session_deleted && <span id={`gone-${item.event_id}`} className={styles.none}>Session deleted. The text stays.</span>}
      </div>
      {reading && !item.session_deleted && <HandoverText sessionId={item.session_id} handover={{ pointer: item.file }} file={item.file} />}
    </li>
  );
}

/** One piece of evidence, by its type. */
function EvidenceItem({ item, now, onOpenMessage, onOpenCheckpoint }: { item: IssueEvidence; now: Date } & Openers) {
  switch (item.type) {
    case "message":
      return <MessageItem item={item} now={now} onOpenMessage={onOpenMessage} />;
    case "checkpoint":
      return <CheckpointItem item={item} now={now} onOpenCheckpoint={onOpenCheckpoint} />;
    case "handover":
      return <HandoverItem item={item} now={now} />;
  }
}

/** The Evidence section of an issue's trace, oldest added first. */
export function IssueEvidenceList({ evidence, now, onOpenMessage, onOpenCheckpoint, onSeeHow }: IssueEvidenceListProps) {
  return (
    <section aria-label="Evidence">
      <h3>
        Evidence · {evidence.length} {evidence.length === 1 ? "item" : "items"}
      </h3>
      {evidence.length === 0 ? (
        <p className={styles.none}>
          {NO_EVIDENCE}
          {onSeeHow && (
            <>
              {" "}
              <button type="button" className={styles.openCard} onClick={onSeeHow}>
                See how
              </button>
            </>
          )}
        </p>
      ) : (
        <ol className={styles.evidence}>
          {evidence.map((item) => (
            <EvidenceItem key={`${item.type}-${item.type === "handover" ? item.event_id : item.flag_id}`} item={item} now={now} onOpenMessage={onOpenMessage} onOpenCheckpoint={onOpenCheckpoint} />
          ))}
        </ol>
      )}
    </section>
  );
}
