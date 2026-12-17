import { useLayoutEffect, useRef } from "react";
import type { TimelineItem } from "../../lib/conversation";
import { HISTORY_PAGE_SIZE } from "../../hooks/useSessionHistory";
import { ConversationEntry } from "./ConversationEntry";
import styles from "./Conversation.module.css";

/** How close to the top (px) a scroll must come to load earlier entries. */
const TOP_EDGE = 40;
/** How close to the bottom (px) still counts as following the newest entry. */
const BOTTOM_EDGE = 80;

interface Props {
  items: TimelineItem[];
  hasEarlier: boolean;
  /** True while only the newest page is loaded; the "Showing the last 200 messages" line shows then. */
  firstPageOnly?: boolean;
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
  /** Asks to show one tool card by its id (opened and scrolled to); `count` rises on each request. */
  reveal?: { toolId: string; count: number } | null;
  /** The id of the call that was running when the session crashed; its card reads Failed, not Running. */
  crashToolId?: string | null;
  /** The connection is open, so a not-sent message can be sent again. */
  online?: boolean;
  onRetry?: (messageId: string) => void;
  /** Opens an edited file in Changes (the "Review in Changes" button of an edit card). */
  onReview?: (path: string) => void;
}

/** The conversation as a scrolling log: newest at the bottom, earlier entries loaded when the user
 *  scrolls to the top. It keeps following the newest entry until the user scrolls up, and keeps its
 *  place when earlier entries are added above. */
export function ConversationView({
  items,
  hasEarlier,
  firstPageOnly = false,
  loadingEarlier,
  onLoadEarlier,
  reveal = null,
  crashToolId = null,
  online = true,
  onRetry,
  onReview,
}: Props) {
  const feedRef = useRef<HTMLDivElement>(null);
  const followNewest = useRef(true);
  // The height before earlier entries were requested; the difference afterwards is how far to move.
  const heightBefore = useRef<number | null>(null);

  function loadEarlier() {
    heightBefore.current = feedRef.current?.scrollHeight ?? null;
    onLoadEarlier();
  }

  function handleScroll() {
    const feed = feedRef.current;
    if (feed === null) return;
    followNewest.current = feed.scrollHeight - feed.scrollTop - feed.clientHeight < BOTTOM_EDGE;
    if (feed.scrollTop < TOP_EDGE && hasEarlier && !loadingEarlier) loadEarlier();
  }

  useLayoutEffect(() => {
    const feed = feedRef.current;
    if (feed === null) return;
    if (heightBefore.current !== null) {
      feed.scrollTop += feed.scrollHeight - heightBefore.current;
      heightBefore.current = null;
    } else if (followNewest.current) {
      feed.scrollTop = feed.scrollHeight;
    }
  }, [items]);

  return (
    <div ref={feedRef} className={styles.feed} role="log" aria-label="Conversation with Claude" onScroll={handleScroll}>
      <div className={styles.stream}>
        {hasEarlier && firstPageOnly && (
          <p className={styles.window}>Showing the last {HISTORY_PAGE_SIZE} messages</p>
        )}
        {hasEarlier && (
          <button type="button" className={`button ${styles.earlier}`} disabled={loadingEarlier} onClick={loadEarlier}>
            {loadingEarlier ? "Loading earlier messages…" : "Load earlier"}
          </button>
        )}
        {items.length === 0 && !hasEarlier && <p className={styles.empty}>No messages yet.</p>}
        {items.map((item) =>
          item.type === "date" ? (
            <div key={item.key} className={styles.sep}>
              <span>{item.label}</span>
            </div>
          ) : (
            <ConversationEntry
              key={item.entry.key}
              entry={item.entry}
              revealCount={item.entry.type === "tool" && reveal !== null && item.entry.toolId === reveal.toolId ? reveal.count : 0}
              interrupted={item.entry.type === "tool" && crashToolId !== null && item.entry.toolId === crashToolId}
              online={online}
              onRetry={onRetry}
              onReview={onReview}
            />
          ),
        )}
      </div>
    </div>
  );
}
