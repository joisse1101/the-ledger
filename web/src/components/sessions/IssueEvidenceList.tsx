import { useState } from "react";
import type { CheckpointFollowUpFlag, FollowUp, FollowUpStep, MessageFollowUpFlag } from "../../api/types";
import { clock, clockWithDay } from "../../lib/timeline";
import { HandoverText } from "./HandoverText";
import styles from "./IssuesView.module.css";

const ROLE_WORDS = { user: "your prompt", assistant: "assistant reply" } as const;

export interface IssueEvidenceListProps {
  followUp: FollowUp;
  now: Date;
  /** Opens the session card on one message (`?session=<id>&message=<index>`). */
  onOpenMessage: (sessionId: string, index: number) => void;
  /** Opens the Timeline card's history at the row (`checkpointId` is null for the Started row). */
  onOpenCheckpoint: (sessionId: string, checkpointId: number | null) => void;
}

type Openers = Pick<IssueEvidenceListProps, "onOpenMessage" | "onOpenCheckpoint">;

function messageKind(item: MessageFollowUpFlag): string {
  return item.kind === "tool_result" ? "tool result" : ROLE_WORDS[item.role];
}

function CheckpointItem({ item, now, onOpenCheckpoint }: { item: CheckpointFollowUpFlag; now: Date; onOpenCheckpoint: Openers["onOpenCheckpoint"] }) {
  const at = item.row_at ? clockWithDay(new Date(item.row_at), now) : "time unknown";
  const label = item.row_kind === "started" ? "Started row" : "Checkpoint";
  return (
    <li className={styles.evidenceItem}>
      <b>{item.session_title ?? (item.session_deleted ? "Session deleted" : item.session_id)}</b>
      <span className={styles.when}>
        {label} {at} · flagged by you {clock(item.flagged_at)}
      </span>
      {item.note && <p>{item.note}</p>}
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

function MessageItem({ item, now, onOpenMessage }: { item: MessageFollowUpFlag; now: Date; onOpenMessage: Openers["onOpenMessage"] }) {
  const at = item.message_at ? clockWithDay(new Date(item.message_at), now) : "time unknown";
  return (
    <li className={styles.evidenceItem}>
      <b>{item.session_title ?? (item.session_deleted ? "Session deleted" : item.session_id)}</b>
      <span className={styles.when}>
        From a message {at} · {messageKind(item)} · flagged by you {clock(item.flagged_at)}
      </span>
      {item.note && <p>{item.note}</p>}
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

/** A handover the follow-up came from: its session, when it was written and its file, and Read handover (the
 *  step's own file, so an older handover reads as it was). */
function HandoverItem({ step, now }: { step: FollowUpStep; now: Date }) {
  const [reading, setReading] = useState(false);
  const sessionId = step.session_id ?? "";
  const goneId = `gone-${step.id}`;
  return (
    <li className={styles.evidenceItem}>
      <b>Handover</b>
      <span className={styles.when}>
        Written {clockWithDay(new Date(step.at), now)} · {step.session_title}
        {step.pointer && ` · ${step.pointer}`}
      </span>
      <div className={styles.evidenceOpen}>
        <button type="button" className={styles.openCard} disabled={step.session_deleted} aria-describedby={step.session_deleted ? goneId : undefined} aria-expanded={reading} onClick={() => setReading((open) => !open)}>
          {reading ? "Hide handover" : "Read handover"}
        </button>
        {step.session_deleted && <span id={goneId} className={styles.none}>Session deleted. The text stays.</span>}
      </div>
      {reading && !step.session_deleted && <HandoverText sessionId={sessionId} handover={{ pointer: step.pointer }} file={step.pointer} />}
    </li>
  );
}

/** What a follow-up came from, oldest first: its flags and the handovers written for it. Nothing for a
 *  follow-up with neither, such as a flag on the session itself. */
export function IssueEvidenceList({ followUp, now, onOpenMessage, onOpenCheckpoint }: IssueEvidenceListProps) {
  const items = [
    ...followUp.flags.map((flag) => ({
      key: `${flag.type}-${flag.flag_id}`,
      at: flag.flagged_at,
      node:
        flag.type === "message" ? (
          <MessageItem key={`${flag.type}-${flag.flag_id}`} item={flag} now={now} onOpenMessage={onOpenMessage} />
        ) : (
          <CheckpointItem key={`${flag.type}-${flag.flag_id}`} item={flag} now={now} onOpenCheckpoint={onOpenCheckpoint} />
        ),
    })),
    ...followUp.steps
      .filter((step) => step.kind === "handover_written")
      .map((step) => ({ key: `handover-${step.id}`, at: step.at, node: <HandoverItem key={`handover-${step.id}`} step={step} now={now} /> })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  if (items.length === 0) return null;
  return (
    <section aria-label="Evidence">
      <h3>
        Evidence · {items.length} {items.length === 1 ? "item" : "items"}
      </h3>
      <ol className={styles.evidence}>{items.map((item) => item.node)}</ol>
    </section>
  );
}
