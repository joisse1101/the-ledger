import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { NetworkError } from "../../api/client";
import { useFollowUps, useMarkDone, useMeta, useReopenFollowUp, useUndoFollowUp } from "../../api/queries";
import type { FollowUp } from "../../api/types";
import {
  FOLLOW_UP_KIND_CHOICES,
  FOLLOW_UP_KIND_LABELS,
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_STATUS_LABELS,
  actionMessage,
  countByStatus,
  ofKind,
  parseFollowUpKind,
  parseFollowUpNumber,
  parseFollowUpStatus,
  undoableLink,
  withChoices,
  type FollowUpKindChoice,
} from "../../lib/followUps";
import { ButtonSelector } from "../ButtonSelector";
import { HintTip } from "../HintTip";
import { FollowUpRow, type FollowUpActionHandlers } from "./FollowUpRow";
import { LinkSessionDialog } from "./LinkSessionDialog";
import styles from "./FollowUpsView.module.css";

const LOAD_FAILED = "Check that the Ledger is running, then refresh the page.";

/** What the last action did. `actionId` is what Undo takes; a Reopen or Undo link cannot be taken back. */
interface Notice {
  followUpId: number;
  text: string;
  actionId: string | null;
}

function failureReason(error: Error): string {
  if (error instanceof NetworkError) return "the Ledger did not answer.";
  return /[.!?]$/.test(error.message) ? error.message : `${error.message}.`;
}

function Warning() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4 2 20h20zM12 10v4M12 17h.01" />
    </svg>
  );
}

/** The Follow-ups view of Manage Sessions: what the user flagged to come back to, under a Status and a
 *  Kind row, with the choices kept in the URL. A remote device only reads. */
export function FollowUpsView() {
  const [params, setParams] = useSearchParams();
  const query = useFollowUps();
  const canAct = useMeta().data?.is_local === true;
  const markDone = useMarkDone();
  const reopen = useReopenFollowUp();
  const undo = useUndoFollowUp();
  const busy = markDone.isPending || reopen.isPending || undo.isPending;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const [linking, setLinking] = useState<FollowUp | null>(null);
  const [rowToFocus, setRowToFocus] = useState<number | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const now = useMemo(() => new Date(), [query.dataUpdatedAt]);

  const all = query.data ?? [];
  const named = parseFollowUpNumber(params);
  const marked = all.find((followUp) => followUp.id === named) ?? null;
  // A link that names a follow-up and no status lists the status that follow-up has, so its row shows.
  const status = parseFollowUpStatus(params) ?? marked?.status ?? "waiting";
  const kind = parseFollowUpKind(params);
  const inKind = ofKind(all, kind);
  const counts = countByStatus(inKind);
  const rows = inKind.filter((followUp) => followUp.status === status);
  const nothingWaiting = status === "waiting" && countByStatus(all).waiting === 0;

  // The line about the last action goes away when the filters change.
  useEffect(() => {
    setNotice(null);
    setFailure(null);
  }, [status, kind]);
  useEffect(() => noticeRef.current?.focus(), [notice]);
  useEffect(() => {
    if (rowToFocus === null) return;
    listRef.current?.querySelector<HTMLElement>(`[data-item="${rowToFocus}"]`)?.focus();
    setRowToFocus(null);
  }, [rowToFocus]);

  const choose = (nextStatus: typeof status, nextKind: FollowUpKindChoice) =>
    setParams((prev) => withChoices(prev, nextStatus, nextKind));

  /** Before an action: the old line goes, and the status on screen is written down so it cannot follow
   *  a named follow-up elsewhere. */
  function startAction() {
    setNotice(null);
    setFailure(null);
    if (named !== null && parseFollowUpStatus(params) === null) {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("status", status);
          return next;
        },
        { replace: true },
      );
    }
  }

  const handlers: FollowUpActionHandlers = {
    onDone: (followUp) => {
      startAction();
      markDone.mutate(followUp.id, {
        onSuccess: (answer) =>
          setNotice({ followUpId: followUp.id, text: actionMessage("done", answer.follow_up), actionId: answer.action_id }),
        onError: setFailure,
      });
    },
    onReopen: (followUp) => {
      startAction();
      reopen.mutate(followUp.id, {
        onSuccess: (answer) =>
          setNotice({ followUpId: followUp.id, text: actionMessage("reopen", answer.follow_up), actionId: null }),
        onError: setFailure,
      });
    },
    onUnlink: (followUp) => {
      const link = undoableLink(followUp);
      if (!link) return;
      startAction();
      undo.mutate(
        { id: followUp.id, actionId: link.action_id },
        {
          onSuccess: (answer) =>
            setNotice({ followUpId: followUp.id, text: actionMessage("unlink", answer.follow_up), actionId: null }),
          onError: setFailure,
        },
      );
    },
    onLink: (followUp) => {
      startAction();
      setLinking(followUp);
    },
  };

  function undoLast(followUpId: number, actionId: string) {
    setFailure(null);
    undo.mutate(
      { id: followUpId, actionId },
      {
        onSuccess: () => {
          setNotice(null);
          setRowToFocus(followUpId);
        },
        onError: setFailure,
      },
    );
  }

  const undoable = notice?.actionId ? { followUpId: notice.followUpId, actionId: notice.actionId } : null;

  return (
    <section aria-label="Follow-ups" className={styles.view}>
      {!(query.data && nothingWaiting) && (
        <p className={styles.lead}>Things you flagged to come back to: fix later, bookmarks and handovers. Select a title to see its trail.</p>
      )}
      <div className={styles.filters}>
        <ButtonSelector
          label="Status"
          value={status}
          onChange={(next) => choose(next, kind)}
          options={FOLLOW_UP_STATUSES.map((value) => ({
            value,
            label: (
              <>
                {FOLLOW_UP_STATUS_LABELS[value]} {query.data && <span className="lgcount">{counts[value]}</span>}
              </>
            ),
          }))}
        />
        <ButtonSelector
          label="Kind"
          value={kind}
          onChange={(next) => choose(status, next)}
          options={FOLLOW_UP_KIND_CHOICES.map((value) => ({ value, label: value === "all" ? "All" : FOLLOW_UP_KIND_LABELS[value] }))}
        />
      </div>
      {query.isError && (
        <p className={styles.alert} role="alert">
          <Warning />
          <span>
            <b>Couldn't load your follow-ups.</b> {LOAD_FAILED}
          </span>
        </p>
      )}
      {query.isPending && <p className="lg-empty">Loading the follow-ups…</p>}
      {failure && (
        <p className={styles.alert} role="alert">
          <Warning />
          <span>
            <b>Couldn't save the change:</b> {failureReason(failure)} It is unchanged. Try again.
          </span>
        </p>
      )}
      {notice && (
        <div ref={noticeRef} className={styles.notice} role="status" tabIndex={-1}>
          <span>{notice.text}</span>
          {undoable && (
            <HintTip text="Puts it back where it was." align="end">
              {(tipId) => (
                <button
                  type="button"
                  className="button"
                  aria-describedby={tipId}
                  disabled={busy}
                  onClick={() => undoLast(undoable.followUpId, undoable.actionId)}
                >
                  Undo
                </button>
              )}
            </HintTip>
          )}
        </div>
      )}
      {query.data && nothingWaiting && (
        <div className={styles.empty}>
          <h3>No follow-ups waiting</h3>
          <p>Press Flag on a session, message or checkpoint to save it for later, bookmark it or hand it over.</p>
          <HintTip text="Shows your sessions. Then press Flag on a card, message or checkpoint.">
            {(tipId) => (
              <Link className="button button-primary" to={{ search: "?view=timeline" }} aria-describedby={tipId}>
                Open Timeline
              </Link>
            )}
          </HintTip>
          <p className={styles.hint}>Next: find the session, then press Flag.</p>
        </div>
      )}
      {query.data && !nothingWaiting && rows.length === 0 && !notice && (
        <div className={styles.empty} role="status">
          <h3>Nothing matches</h3>
          <p>{kind === "all" ? "Nothing under this status." : "Choose All under Kind, or another status."}</p>
        </div>
      )}
      <ul ref={listRef} className={styles.list}>
        {rows.map((followUp) => (
          <FollowUpRow
            key={followUp.id}
            followUp={followUp}
            now={now}
            canAct={canAct}
            busy={busy}
            marked={followUp.id === named}
            handlers={handlers}
          />
        ))}
      </ul>
      {linking && (
        <LinkSessionDialog
          followUp={linking}
          onClose={() => setLinking(null)}
          onLinked={(answer) =>
            setNotice({ followUpId: linking.id, text: actionMessage("link", answer.follow_up), actionId: answer.action_id })
          }
        />
      )}
    </section>
  );
}
