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

/** One entry of the conversation: a message with its author and time, Claude's reasoning, a tool
 *  card, or an entry this version cannot show. */
export function ConversationEntry({
  entry,
  revealCount = 0,
  interrupted = false,
}: {
  entry: DisplayEntry;
  revealCount?: number;
  /** A tool card only: the session crashed while this call ran. */
  interrupted?: boolean;
}) {
  switch (entry.type) {
    case "text":
      return entry.role === "user" ? (
        <div className={`${styles.turn} ${styles.mine}`}>
          <Author name="You" time={entry.time} claude={false} />
          <div className={styles.userText}>{entry.text}</div>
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
      return <ToolCard tool={entry} revealCount={revealCount} interrupted={interrupted} />;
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
