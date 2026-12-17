import { useState } from "react";
import type { DisplayEntry } from "../../lib/conversation";
import styles from "./Conversation.module.css";
import { ToolCard } from "./ToolCard";

function Author({ name, time, claude }: { name: string; time: string; claude: boolean }) {
  return (
    <div className={styles.who}>
      <b className={claude ? styles.claude : undefined}>{name}</b>
      {time !== "" && <time>{time}</time>}
    </div>
  );
}

const NOT_SENT = "Not sent.";
const CONNECTION_DROPPED = " The connection dropped.";

/** Under a message that was not acknowledged: what happened, the host's reason when it gave one, and
 *  Try again (only while the connection is open) and Copy text. Where the clipboard is unavailable,
 *  Copy text shows the text in a read-only field that is selected, so it can be copied by hand. */
function NotSent({ text, failure, canRetry, onRetry }: { text: string; failure?: string; canRetry: boolean; onRetry: () => void }) {
  const [manual, setManual] = useState(false);
  const hasReason = failure !== undefined && failure !== "";
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setManual(false);
    } catch {
      setManual(true);
    }
  }
  return (
    <div className={styles.notSent}>
      <p className={styles.notSentText} role="status">
        {hasReason ? (
          <>
            {NOT_SENT}
            <span className={styles.notSentReason}> {failure}</span>
          </>
        ) : (
          `${NOT_SENT}${CONNECTION_DROPPED}`
        )}
      </p>
      <div className={styles.notSentActions}>
        <button type="button" className="button" disabled={!canRetry} onClick={onRetry}>
          Try again
        </button>
        <button type="button" className="button" onClick={() => void copy()}>
          Copy text
        </button>
      </div>
      {manual && (
        <textarea
          className={`field ${styles.copyField}`}
          readOnly
          rows={3}
          aria-label="Message text to copy"
          value={text}
          ref={(field) => field?.select()}
        />
      )}
    </div>
  );
}

/** One entry of the conversation: a message with its author and time, Claude's reasoning, a tool
 *  card, or an entry this version cannot show. */
export function ConversationEntry({
  entry,
  revealCount = 0,
  interrupted = false,
  online = true,
  onRetry,
  onReview,
}: {
  entry: DisplayEntry;
  revealCount?: number;
  /** A tool card only: the session crashed while this call ran. */
  interrupted?: boolean;
  /** The connection is open: a not-sent message can be sent again. */
  online?: boolean;
  /** Sends a not-sent message again, by its id. */
  onRetry?: (messageId: string) => void;
  /** A tool card only: opens the edited file in Changes. */
  onReview?: (path: string) => void;
}) {
  switch (entry.type) {
    case "text":
      return entry.role === "user" ? (
        <div className={`${styles.turn} ${styles.mine}`}>
          <Author name="You" time={entry.time} claude={false} />
          <div className={styles.userText}>{entry.text}</div>
          {entry.delivery === "failed" && entry.messageId !== undefined && (
            <NotSent
              text={entry.text}
              failure={entry.failure}
              canRetry={online}
              onRetry={() => onRetry?.(entry.messageId as string)}
            />
          )}
        </div>
      ) : (
        <div className={styles.turn}>
          <Author name="Claude" time={entry.time} claude />
          <p className={styles.reply}>{entry.text}</p>
        </div>
      );
    case "thinking":
      return (
        <div className={styles.turn}>
          <Author name="Claude, thinking" time={entry.time} claude />
          <p className={styles.thinking}>{entry.text}</p>
        </div>
      );
    case "tool":
      return <ToolCard tool={entry} revealCount={revealCount} interrupted={interrupted} onReview={onReview} />;
    case "cleared":
      return (
        <div className={styles.sep}>
          <span>Conversation cleared</span>
        </div>
      );
    case "unsupported":
      return (
        <p className={styles.unsupported}>
          Unsupported entry{entry.label === "" ? "" : ` (${entry.label})`}
        </p>
      );
  }
}
