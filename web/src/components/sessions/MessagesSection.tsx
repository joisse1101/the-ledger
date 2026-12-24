import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  MESSAGES_PAGE_SIZE,
  useMarkDone,
  useSessionMessages,
  useSessionOrigin,
  useUndoFollowUp,
} from "../../api/queries";
import type { MessageFlag, SessionMessage } from "../../api/types";
import { FOLLOW_UP_KIND_LABELS, FOLLOW_UP_STATUS_LABELS } from "../../lib/followUps";
import { clock } from "../../lib/timeline";
import type { FlagSessionInfo } from "../../lib/flagDialog";
import { FlagDialog } from "./FlagDialog";
import styles from "./MessagesSection.module.css";

const ROLE_LABELS = { user: "Your prompt", assistant: "Assistant reply" } as const;
/** "Bookmark · Waiting": the follow-up's kind and status. */
function followUpWords(flag: MessageFlag): string {
  return `${FOLLOW_UP_KIND_LABELS[flag.follow_up_kind]} · ${FOLLOW_UP_STATUS_LABELS[flag.follow_up_status]}`;
}

function roleLabel(message: SessionMessage): string {
  return message.kind === "tool_result" ? "Tool result" : ROLE_LABELS[message.role];
}

/** The name of a message's flag button: it says which message the flag is on. */
export function flagLabel(message: SessionMessage): string {
  const flag = message.flag;
  if (!flag) return `Flag this message, ${roleLabel(message).toLowerCase()} at ${clock(message.time)}`;
  return `Flagged: ${flag.follow_up_title}. Show the follow-up`;
}

/** The page a deep link starts at: the one that holds `index`. */
export function startOffsetFor(index: number | null): number {
  return index === null ? 0 : Math.floor(index / MESSAGES_PAGE_SIZE) * MESSAGES_PAGE_SIZE;
}

function FlagIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
    </svg>
  );
}

interface MessageItemProps {
  message: SessionMessage;
  canChange: boolean;
  focused: boolean;
  onFlag: (message: SessionMessage) => void;
  onShowIssue: (followUpId: number) => void;
}

function MessageItem({ message, canChange, focused, onFlag, onShowIssue }: MessageItemProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const itemRef = useRef<HTMLLIElement>(null);
  const markDone = useMarkDone();
  const undo = useUndoFollowUp();
  const flag = message.flag;

  useEffect(() => {
    if (!focused) return;
    itemRef.current?.scrollIntoView?.({ block: "center" });
    itemRef.current?.focus();
  }, [focused]);

  const classes = [styles.msg, flag ? styles.flagged : "", open ? styles.open : ""].filter(Boolean).join(" ");
  const label = flagLabel(message);

  return (
    <li ref={itemRef} id={`message-${message.index}`} className={classes} tabIndex={-1}>
      <div className={styles.top}>
        <span className={styles.role}>{roleLabel(message)}</span>
        <span>{clock(message.time)}</span>
        {!flag && canChange && (
          <button
            type="button"
            className={`icon-button ${styles.flagButton}`}
            aria-label={label}
            aria-pressed="false"
            title="Flag this message"
            onClick={() => onFlag(message)}
          >
            <FlagIcon filled={false} />
          </button>
        )}
        {flag && canChange && (
          <button
            type="button"
            className={`icon-button ${styles.flagButton}`}
            aria-label={label}
            aria-pressed="true"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            title="Flagged. Show the follow-up"
            onClick={() => setOpen((value) => !value)}
          >
            <FlagIcon filled />
          </button>
        )}
        {flag && !canChange && (
          // A remote device sees the flag but cannot change it.
          <span className={`${styles.flagButton} ${styles.flagStatic}`} role="img" aria-label={label}>
            <FlagIcon filled />
          </span>
        )}
      </div>
      <p className={message.kind === "tool_result" ? `${styles.text} ${styles.mono}` : styles.text}>{message.text}</p>
      {message.truncated && <span className={styles.sub}>Shortened: only the start of this message is shown.</span>}
      {flag && (
        <button type="button" className={styles.chip} title={flag.follow_up_title} onClick={() => onShowIssue(flag.follow_up_id)}>
          <FlagIcon filled />
          <span className={styles.chipText}>{followUpWords(flag)}</span>
        </button>
      )}
      {flag && open && canChange && (
        <div id={panelId} className={styles.pop} role="dialog" aria-label="Flag on this message">
          <p>
            <b>{flag.follow_up_title}</b>
            <br />
            <span className={styles.sub}>
              {followUpWords(flag)} · flagged by you {clock(flag.flagged_at)}
            </span>
          </p>
          <div className={styles.acts}>
            <button type="button" className="button" onClick={() => onShowIssue(flag.follow_up_id)}>
              View in Follow-ups
            </button>
            {flag.follow_up_status !== "done" && (
              <button type="button" className="button" disabled={markDone.isPending} onClick={() => markDone.mutate(flag.follow_up_id)}>
                {markDone.isPending ? "Marking done…" : "Mark done"}
              </button>
            )}
            {flag.follow_up_status === "done" && markDone.data && (
              <button
                type="button"
                className="button"
                disabled={undo.isPending}
                onClick={() =>
                  undo.mutate({ id: flag.follow_up_id, actionId: markDone.data.action_id }, { onSuccess: () => markDone.reset() })
                }
              >
                Undo
              </button>
            )}
          </div>
          {markDone.isError && <p className={styles.sub} role="alert">Couldn't mark it done. {markDone.error.message}</p>}
          {undo.isError && <p className={styles.sub} role="alert">Couldn't undo it. {undo.error.message}</p>}
        </div>
      )}
    </li>
  );
}

export interface MessagesSectionProps {
  sessionId: string;
  sessionTitle: string;
  /** The session's status and last change, for the flag dialog. */
  session?: Pick<FlagSessionInfo, "status" | "status_label" | "updatedAt">;
  /** The message a deep link asks for (`?message=<index>`); its page loads first and it is scrolled to. */
  focusIndex: number | null;
  /** False on a remote device: flags show, but nothing can be changed. */
  canChange: boolean;
  /** Opens one follow-up's trail. */
  onShowIssue: (followUpId: number) => void;
}

/** The session card's Messages section: every text and tool-result message in order, a page at a time,
 *  each with its flag. */
export function MessagesSection({ sessionId, sessionTitle, session, focusIndex, canChange, onShowIssue }: MessagesSectionProps) {
  // The page a deep link needs is fixed when the section opens, so Load more only ever goes forward.
  const startOffset = useMemo(() => startOffsetFor(focusIndex), [focusIndex]);
  const query = useSessionMessages(sessionId, startOffset);
  const [flagging, setFlagging] = useState<SessionMessage | null>(null);
  const origin = useSessionOrigin(sessionId);
  const messages = useMemo(() => query.data?.pages.flatMap((page) => page.messages) ?? [], [query.data]);
  const flaggedCount = query.data?.pages[0]?.flagged_total ?? messages.filter((message) => message.flag).length;

  return (
    <div id="messages" className={styles.section}>
      <div className={styles.header}>
        <h3 className="detail-heading">Messages</h3>
        {flaggedCount > 0 && (
          <span className={styles.tag}>
            {flaggedCount} flagged {flaggedCount === 1 ? "message" : "messages"}
          </span>
        )}
      </div>
      {query.isPending && <p className="muted">Loading messages…</p>}
      {query.isError && (
        <div className="detail-notice">
          Couldn't load the messages.{" "}
          <button type="button" className="button" onClick={() => void query.refetch()}>
            Retry
          </button>
        </div>
      )}
      {query.data && messages.length === 0 && <p className="muted">This session has no messages to show.</p>}
      {messages.length > 0 && (
        <ul className={styles.list} aria-label="Messages in this session">
          {messages.map((message) => (
            <MessageItem
              key={message.index}
              message={message}
              canChange={canChange}
              focused={message.index === focusIndex}
              onFlag={setFlagging}
              onShowIssue={onShowIssue}
            />
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <button type="button" className="button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {query.isFetchingNextPage ? "Loading…" : "Load more"}
        </button>
      )}
      {flagging && (
        <FlagDialog
          source={{
            type: "message",
            sessionId,
            session: { ...session, title: sessionTitle, project: origin?.project, branch: origin?.branch },
            index: flagging.index,
            role: roleLabel(flagging),
            time: flagging.time,
            text: flagging.text,
          }}
          onClose={() => setFlagging(null)}
        />
      )}
    </div>
  );
}
