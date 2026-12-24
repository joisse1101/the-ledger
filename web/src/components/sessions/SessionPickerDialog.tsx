import { useEffect, useId, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import { useFollowUps, useLinkSession, useTranscripts, useUndoFollowUp } from "../../api/queries";
import type { FollowUpAction } from "../../api/types";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import { actionMessage, linkEffect, linkNext, originOf, sessionWhen, showFollowUpsSearch, withChoices } from "../../lib/followUps";
import { ConfirmDialog } from "../ConfirmDialog";
import { HintTip } from "../HintTip";
import { WarningIcon } from "./dialogIcons";
import styles from "./SessionPickerDialog.module.css";

export const PICKER_PAGE_SIZE = 20;
const SEARCH_DELAY_MS = 300;
const CANCEL_TIP = "Closes this without changing anything.";

/** "I continued this in…": pick the session that carries this follow-up now, among all sessions, those of
 *  its project first. The follow-up is loaded by its number, as not every caller has its kind.
 *  A caller with `onLinked` says what happened itself. Without it the dialog stays open and says so, with
 *  Undo and View in Follow-ups. */
export function SessionPickerDialog({
  followUpId,
  onClose,
  onLinked,
}: {
  followUpId: number;
  onClose: () => void;
  /** The server's answer, once the session is linked; the dialog then closes. */
  onLinked?: (answer: FollowUpAction) => void;
}) {
  const id = useId();
  const followUps = useFollowUps();
  const followUp = followUps.data?.find((item) => item.id === followUpId);
  const link = useLinkSession();
  const undo = useUndoFollowUp();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [result, setResult] = useState<FollowUpAction | null>(null);
  const [undone, setUndone] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  const undoneRef = useRef<HTMLParagraphElement>(null);
  const [search, setSearch] = useState("");
  const term = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const [picked, setPicked] = useState("");
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const goneRef = useRef<HTMLParagraphElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const listRef = useRef<HTMLFieldSetElement>(null);
  const wasGone = useRef(false);
  // How many rows there were when Load more was pressed.
  const [moreFrom, setMoreFrom] = useState<number | null>(null);

  const list = useTranscripts(
    {
      q: term || undefined,
      first_project: followUp?.project || undefined,
      search_names: true,
      sort: "updated_at",
      dir: "desc",
      limit: PICKER_PAGE_SIZE,
    },
    followUp !== undefined,
  );
  // A handover is never continued by the session that wrote it.
  const handedOver = followUp?.kind === "handover" ? originOf(followUp).session?.target.sessionId : undefined;
  const sessions = followUp ? (list.data?.pages.flatMap((page) => page.items) ?? []).filter((s) => s.session_id !== handedOver) : [];
  const chosen = sessions.find((s) => s.session_id === picked);

  const settled = term === search.trim() && !list.isPlaceholderData;
  const missing = followUps.data !== undefined && !followUp;
  const failed = followUp ? list.isError : followUps.isError;
  const loading = !failed && !missing && (!followUp || list.isPending);
  const nothing = !loading && !failed && !missing && settled && sessions.length === 0;
  const now = new Date();

  // It runs after the dialog's own effects, so the search box has the focus on open and on the way back.
  useEffect(() => {
    if (gone) goneRef.current?.focus();
    else searchRef.current?.focus();
    wasGone.current = gone;
  }, [gone]);

  // The pressed button is gone on the next step, so the line that says what happened takes the focus. This
  // runs after the effect above and wins over it.
  useEffect(() => {
    if (result) resultRef.current?.focus();
    else if (undone) undoneRef.current?.focus();
  }, [result, undone]);

  // The pressed button was off while saving, so the failure takes the focus, and is scrolled to.
  useEffect(() => {
    errorRef.current?.focus();
    errorRef.current?.scrollIntoView?.({ block: "center" });
  }, [error]);

  // The first of the new rows takes the focus: Load more may be gone by now.
  useEffect(() => {
    if (moreFrom === null || sessions.length <= moreFrom) return;
    listRef.current?.querySelectorAll<HTMLInputElement>('input[type="radio"]')[moreFrom]?.focus();
    setMoreFrom(null);
  }, [moreFrom, sessions.length]);

  function submit() {
    if (!chosen) return;
    setError(null);
    link.mutate(
      { id: followUpId, sessionId: chosen.session_id },
      {
        onSuccess: (answer) => {
          if (!onLinked) {
            setUndone(false);
            setResult(answer);
            return;
          }
          onLinked(answer);
          onClose();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.status === 404) setGone(true);
          else setError(err instanceof Error ? err.message : "The session could not be linked.");
        },
      },
    );
  }

  function takeBack({ follow_up, action_id }: FollowUpAction) {
    undo.mutate(
      { id: follow_up.id, actionId: action_id },
      {
        onSuccess: () => {
          setResult(null);
          setPicked("");
          setUndone(true);
        },
      },
    );
  }

  /** Leaves for the Follow-ups list under the new status, where the follow-up takes the focus. */
  function view({ follow_up }: FollowUpAction) {
    const next = withChoices(showFollowUpsSearch(params), follow_up.status, "all");
    for (const key of ["checkpoint", "checkpoint_session", "handover", "note"]) next.delete(key);
    onClose();
    navigate({ search: next.toString() }, { state: { focusFollowUp: follow_up.id } });
  }

  function type(text: string) {
    setSearch(text);
    setPicked("");
    setError(null);
  }

  function extra() {
    if (gone) return null;
    if (nothing && term) {
      return (
        <HintTip text="Empties the box and shows recent sessions again.">
          {(tipId) => (
            <button
              type="button"
              className="button"
              aria-describedby={tipId}
              onClick={() => {
                type("");
                searchRef.current?.focus();
              }}
            >
              Clear search
            </button>
          )}
        </HintTip>
      );
    }
    if (failed) {
      return (
        <HintTip text="Loads the sessions again. Nothing changes.">
          {(tipId) => (
            <button
              type="button"
              className="button"
              aria-describedby={tipId}
              onClick={() => {
                void (followUp ? list.refetch() : followUps.refetch());
                searchRef.current?.focus();
              }}
            >
              Try again
            </button>
          )}
        </HintTip>
      );
    }
    return null;
  }

  const canLink = !gone && !failed && !missing && !nothing;
  if (result) {
    return (
      <ConfirmDialog
        open
        drawn
        title="Linked"
        confirmLabel="View in Follow-ups"
        confirmTone="primary"
        confirmTip="Opens Follow-ups at this follow-up. Nothing changes."
        cancelLabel="Close"
        cancelTip="Closes this. The link stays."
        extraActions={
          <HintTip text="Takes the link back and shows the sessions again.">
            {(tipId) => (
              <button type="button" className="button" disabled={undo.isPending} aria-describedby={tipId} onClick={() => takeBack(result)}>
                Undo
              </button>
            )}
          </HintTip>
        }
        pending={undo.isPending}
        onConfirm={() => view(result)}
        onCancel={onClose}
      >
        <p className={styles.meta}>
          {result.follow_up.title} · FU-{result.follow_up.id}
        </p>
        <div ref={resultRef} className={styles.result} role="status" tabIndex={-1}>
          <p>{actionMessage("link", result.follow_up)}</p>
          <p>{linkNext(result.follow_up)}</p>
        </div>
        {undo.isError && (
          <p className={styles.alert} role="alert">
            <WarningIcon />
            <span>
              <b>Couldn't undo the link.</b> It is unchanged. Try again.
            </span>
          </p>
        )}
      </ConfirmDialog>
    );
  }
  return (
    <ConfirmDialog
      open
      drawn
      title="Where did you continue this?"
      confirmLabel={gone ? "Back to the sessions" : canLink ? (error ? "Retry" : "Link this session") : null}
      confirmTone="primary"
      confirmDisabled={!gone && !chosen}
      confirmTip={gone ? "Shows the session list again so you can pick another." : followUp && chosen ? linkEffect(followUp, chosen.title) : undefined}
      cancelTip={CANCEL_TIP}
      actionsNote={canLink && !error ? (chosen ? "Next: press Link this session. You can undo it." : "Choose a session first.") : null}
      extraActions={extra()}
      pending={link.isPending}
      onConfirm={() => {
        if (!gone) return submit();
        setGone(false);
        setPicked("");
        void list.refetch();
      }}
      onCancel={onClose}
    >
      {followUp && (
        <p className={styles.meta}>
          {followUp.title} · FU-{followUp.id}
        </p>
      )}
      {error && !gone && (
        <p ref={errorRef} className={styles.alert} role="alert" tabIndex={-1}>
          <WarningIcon />
          <span>
            <b>Not linked.</b> {error}
          </span>
        </p>
      )}
      {undone && !gone && (
        <p ref={undoneRef} className={styles.result} role="status" tabIndex={-1}>
          The link was undone. Choose a session, or press Cancel.
        </p>
      )}
      {gone ? (
        <p ref={goneRef} className={styles.alert} role="alert" tabIndex={-1}>
          <WarningIcon />
          <span>
            <b>Not linked.</b> That session was not found. It may have been deleted. Nothing changed: pick another one.
          </span>
        </p>
      ) : (
        <>
          <label className={styles.label} htmlFor={`${id}-q`}>
            Search sessions
          </label>
          <input ref={searchRef} id={`${id}-q`} className={`field ${styles.search}`} type="search" value={search} onChange={(event) => type(event.target.value)} />
          {loading && <p className={styles.meta} role="status">Loading the sessions…</p>}
          {failed && (
            <p className={styles.alert} role="alert">
              <WarningIcon />
              <span>
                <b>Couldn't load the sessions.</b> Check that the Ledger is running, then press Try again.
              </span>
            </p>
          )}
          {missing && <p className={styles.meta} role="alert">This follow-up is no longer there. Nothing was changed.</p>}
          {nothing && (
            <p className={styles.meta} role="status">
              {term ? (
                <>
                  <b>No session matches “{term}”.</b> Try fewer words or the project name.
                </>
              ) : (
                "There is no session to link yet."
              )}
            </p>
          )}
          {sessions.length > 0 && !failed && (
            <fieldset ref={listRef} className={styles.list}>
              <legend className={styles.label}>Recent sessions, same project first</legend>
              <div className={styles.rows}>
                {sessions.map((session) => (
                  <label key={session.session_id} className={session.session_id === picked ? `${styles.row} ${styles.on}` : styles.row}>
                    <input type="radio" name={`${id}-session`} checked={session.session_id === picked} onChange={() => setPicked(session.session_id)} />
                    <span>
                      <b>{session.title || session.session_id}</b>
                      <small>
                        {session.project || "Unknown"} · {sessionWhen(session.updated_at, now)}
                      </small>
                    </span>
                  </label>
                ))}
                {list.hasNextPage && (
                  <HintTip text="Shows the next sessions. Nothing changes.">
                    {(tipId) => (
                      <button
                        type="button"
                        className={`button ${styles.more}`}
                        aria-describedby={tipId}
                        aria-disabled={list.isFetchingNextPage}
                        onClick={() => {
                          if (list.isFetchingNextPage) return;
                          setMoreFrom(sessions.length);
                          void list.fetchNextPage();
                        }}
                      >
                        Load more
                      </button>
                    )}
                  </HintTip>
                )}
              </div>
            </fieldset>
          )}
        </>
      )}
    </ConfirmDialog>
  );
}
