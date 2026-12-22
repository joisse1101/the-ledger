import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  MESSAGES_PAGE_SIZE,
  useFlagMessage,
  useRemoveMessageFlag,
  useSessionMessages,
  useSessionOrigin,
  useTagFlag,
} from "../../api/queries";
import type { FlaggedIssue, MessageFlag, SessionMessage } from "../../api/types";
import { ISSUE_STATUS_LABELS } from "../../lib/issues";
import { clock } from "../../lib/timeline";
import { FlagIssueDialog } from "./FlagIssueDialog";
import { IssuePicker, evidenceCountText } from "./IssuePicker";
import styles from "./MessagesSection.module.css";

const ROLE_LABELS = { user: "Your prompt", assistant: "Assistant reply" } as const;
const PICKER_EXCERPT_SHOWN = 400;
const TAG_FAILED = "Couldn't add the message to the issue. The flag is kept. Try again.";

/** "<repo> · <status> · flagged by you 02:52", or the bookmark wording with no issue. */
export function flagSubline(flag: MessageFlag): string {
  const by = flag.flagged_at ? `flagged by you ${clock(flag.flagged_at)}` : "flagged by you";
  if (flag.issue_id === null) return `${by[0].toUpperCase()}${by.slice(1)}, no issue yet`;
  const status = flag.issue_status ? ISSUE_STATUS_LABELS[flag.issue_status] : "";
  return [flag.issue_repo, status, by].filter(Boolean).join(" · ");
}

function roleLabel(message: SessionMessage): string {
  return message.kind === "tool_result" ? "Tool result" : ROLE_LABELS[message.role];
}

/** The name of a message's flag button: it says which message the flag is on. */
export function flagLabel(message: SessionMessage): string {
  const flag = message.flag;
  if (!flag) return `Flag this message, ${roleLabel(message).toLowerCase()} at ${clock(message.time)}`;
  return flag.issue_title ? `Flagged: ${flag.issue_title}. Show the issue` : "Flagged. No issue yet";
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
  onShowIssue: (issueId: number) => void;
  /** Opens the picker for an existing flag: tag it, or move it to another issue. */
  onChangeIssue: (message: SessionMessage, flag: MessageFlag) => void;
  onRemovedFromIssue: () => void;
}

function MessageItem({ message, canChange, focused, onFlag, onShowIssue, onChangeIssue, onRemovedFromIssue }: MessageItemProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const itemRef = useRef<HTMLLIElement>(null);
  const remove = useRemoveMessageFlag();
  const untag = useTagFlag();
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
            title={flag.issue_title ? "Flagged. Show the issue" : "Flagged. No issue yet"}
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
      {flag?.issue_id != null && (
        <button
          type="button"
          className={styles.chip}
          title={`Issue: ${flag.issue_title}`}
          onClick={() => onShowIssue(flag.issue_id as number)}
        >
          <FlagIcon filled />
          <span className={styles.chipText}>Issue: {flag.issue_title}</span>
        </button>
      )}
      {flag && open && canChange && (
        <div id={panelId} className={styles.pop} role="dialog" aria-label="Flag on this message">
          <p>
            <b>{flag.issue_title ?? "Flagged message"}</b>
            <br />
            <span className={styles.sub}>{flagSubline(flag)}</span>
          </p>
          <p className={styles.sub}>
            {flag.issue_id === null
              ? "Removing the flag takes the bookmark off this message."
              : "Removing the flag takes this message out of the issue's evidence. The issue stays."}
          </p>
          <div className={styles.acts}>
            {flag.issue_id !== null && (
              <button type="button" className="button" onClick={() => onShowIssue(flag.issue_id as number)}>
                Show issue
              </button>
            )}
            <button
              type="button"
              className="button"
              disabled={remove.isPending}
              onClick={() => remove.mutate(flag.id, { onSuccess: () => setOpen(false) })}
            >
              {remove.isPending ? "Removing…" : "Remove flag"}
            </button>
          </div>
          <div className={styles.more}>
            <button
              type="button"
              className={styles.link}
              onClick={() => {
                setOpen(false);
                onChangeIssue(message, flag);
              }}
            >
              {flag.issue_id === null ? "Tag to an issue" : "Change issue"}
            </button>
            {flag.issue_id !== null && (
              <button
                type="button"
                className={styles.link}
                disabled={untag.isPending}
                onClick={() =>
                  untag.mutate(
                    { flagId: flag.id, issueId: null },
                    {
                      onSuccess: () => {
                        setOpen(false);
                        onRemovedFromIssue();
                      },
                    },
                  )
                }
              >
                {untag.isPending ? "Removing…" : "Remove from issue"}
              </button>
            )}
          </div>
          {remove.isError && <p className={styles.sub} role="alert">Couldn't remove the flag. {remove.error.message}</p>}
          {untag.isError && <p className={styles.sub} role="alert">Couldn't remove it from the issue. {untag.error.message}</p>}
        </div>
      )}
    </li>
  );
}

/** The picker is open for a message: a new one (flagged on Add) or one that has a flag already. */
interface Tagging {
  message: SessionMessage;
  flag: MessageFlag | null;
  /** The note typed in the dialog, used as the new flag's note and the start of the evidence note. */
  note: string;
}

interface Feedback {
  text: string;
  issueId: number | null;
}

export interface MessagesSectionProps {
  sessionId: string;
  sessionTitle: string;
  /** The message a deep link asks for (`?message=<index>`); its page loads first and it is scrolled to. */
  focusIndex: number | null;
  /** False on a remote device: flags show, but nothing can be changed. */
  canChange: boolean;
  /** Opens the Issues view on one issue. */
  onShowIssue: (issueId: number) => void;
  onShowIssues: () => void;
}

/** The session card's Messages section: every text and tool-result message in order, a page at a time,
 *  each with its flag. */
export function MessagesSection({ sessionId, sessionTitle, focusIndex, canChange, onShowIssue, onShowIssues }: MessagesSectionProps) {
  // The page a deep link needs is fixed when the section opens, so Load more only ever goes forward.
  const startOffset = useMemo(() => startOffsetFor(focusIndex), [focusIndex]);
  const query = useSessionMessages(sessionId, startOffset);
  const [flagging, setFlagging] = useState<SessionMessage | null>(null);
  const [tagging, setTagging] = useState<Tagging | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  // The flag a "Tag instead" made, so a retry after a failed tag sends only the tag again (a second flag is a 409).
  const createdFlagId = useRef<number | null>(null);
  const flagMessage = useFlagMessage();
  const tagFlag = useTagFlag();
  const origin = useSessionOrigin(sessionId);
  const messages = useMemo(() => query.data?.pages.flatMap((page) => page.messages) ?? [], [query.data]);
  const flaggedCount = query.data?.pages[0]?.flagged_total ?? messages.filter((message) => message.flag).length;

  function openPicker(next: Tagging) {
    createdFlagId.current = null;
    setFeedback(null);
    setTagging(next);
  }

  /** Flags the message first when it has no flag (a bookmark), then tags it. A failed tag keeps the flag. */
  async function addEvidence(issue: FlaggedIssue, evidenceNote: string) {
    if (!tagging) return;
    let flagId = tagging.flag?.id ?? createdFlagId.current;
    if (flagId === null) {
      try {
        const made = await flagMessage.mutateAsync({
          sessionId,
          index: tagging.message.index,
          ending: "bookmark",
          note: tagging.note,
        });
        flagId = made.flag.id;
        createdFlagId.current = flagId;
      } catch {
        throw new Error("Couldn't flag the message. Nothing was saved. Try again.");
      }
    }
    try {
      await tagFlag.mutateAsync({ flagId, issueId: issue.id, evidenceNote });
    } catch {
      throw new Error(TAG_FAILED);
    }
    // Moving a flag to the issue it already belongs to adds nothing.
    const count = tagging.flag?.issue_id === issue.id ? issue.evidence_count : issue.evidence_count + 1;
    setTagging(null);
    setFeedback({ text: `Added as evidence to "${issue.title}". It now has ${evidenceCountText(count)}.`, issueId: issue.id });
  }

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
              onChangeIssue={(target, flag) => openPicker({ message: target, flag, note: flag.note ?? "" })}
              onRemovedFromIssue={() => setFeedback({ text: "Removed from the issue. The flag is kept.", issueId: null })}
            />
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <button type="button" className="button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {query.isFetchingNextPage ? "Loading…" : "Load more"}
        </button>
      )}
      {feedback && (
        <p className={styles.sub} role="status">
          {feedback.text}{" "}
          {feedback.issueId !== null && (
            <button type="button" className={styles.chip} onClick={() => onShowIssue(feedback.issueId as number)}>
              Show issue
            </button>
          )}
        </p>
      )}
      {tagging && (
        <IssuePicker
          subject={{
            kind: "message",
            title: sessionTitle,
            meta: `${roleLabel(tagging.message)} · ${clock(tagging.message.time)}`,
            excerpt:
              tagging.message.text.length > PICKER_EXCERPT_SHOWN
                ? `${tagging.message.text.slice(0, PICKER_EXCERPT_SHOWN)}…`
                : tagging.message.text,
          }}
          initialNote={tagging.flag ? tagging.flag.evidence_note || tagging.flag.note || "" : tagging.note}
          onAdd={addEvidence}
          onRaise={
            tagging.flag
              ? undefined
              : () => {
                  setFlagging(tagging.message);
                  setTagging(null);
                }
          }
          onCancel={() => setTagging(null)}
        />
      )}
      {flagging && (
        <FlagIssueDialog
          message={{ sessionId, sessionTitle, message: flagging, origin }}
          onTagInstead={(note) => {
            const target = flagging;
            setFlagging(null);
            openPicker({ message: target, flag: null, note });
          }}
          onClose={() => setFlagging(null)}
          onShowIssues={() => {
            setFlagging(null);
            onShowIssues();
          }}
        />
      )}
    </div>
  );
}
