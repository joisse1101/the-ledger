import { useEffect, useId, useRef, useState } from "react";
import {
  useCheckpointFlags,
  useCheckpoints,
  useNotes,
  useEditCheckpointNote,
  useMarkDone,
  useUndoFollowUp,
} from "../../api/queries";
import type { Checkpoint, CheckpointFlag, TimelineCard as Card } from "../../api/types";
import type { FlagSessionInfo, FlagSource } from "../../lib/flagDialog";
import { FOLLOW_UP_KIND_LABELS } from "../../lib/followUps";
import { clock, clockWithDay } from "../../lib/timeline";
import { Toast, type ToastAction } from "../Toast";
import { FollowUpStatusBadge } from "./FollowUpRow";
import { NoteCard } from "./NoteCard";
import noteStyles from "./NoteCard.module.css";

const STARTED_KEY = "start";
/** A long history shows only its newest rows until the reader asks for the rest (CheckpointFlag board, frame A). */
export const COLLAPSED_ROWS = 4;

const FLAG_PATH = "M5 21V4m0 0h11l-2 4 2 4H5";

function FlagIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={FLAG_PATH} />
    </svg>
  );
}

function kindText(checkpoint: Checkpoint): string {
  if (checkpoint.state === "failed") return "Summary failed";
  return checkpoint.source === "session" ? "Note from the session" : "Checkpoint · by the Ledger";
}

interface HistoryRow {
  key: string;
  /** Null for the Started row. */
  checkpointId: number | null;
  time: string | null;
  kind: string;
  /** The row's kind as the flag dialog names it. */
  label: string;
  text: string;
  /** A failed summary has nothing to flag. */
  flaggable: boolean;
}

function rowTime(row: HistoryRow): string {
  return row.time ? clock(row.time) : "the start";
}

interface NoteBoxProps {
  label: string;
  initial: string;
  /** Saves the note. A rejection leaves the box open with the note kept. */
  onSubmit: (note: string) => Promise<void>;
  onCancel: () => void;
}

/** Edit note under a flagged row (CheckpointFlag board, frame B). */
function NoteBox({ label, initial, onSubmit, onCancel }: NoteBoxProps) {
  const id = useId();
  const [note, setNote] = useState(initial);
  const [busy, setBusy] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // The box opens because the user asked for it, so the cursor goes straight into it.
  useEffect(() => fieldRef.current?.focus(), []);

  async function submit() {
    setBusy(true);
    try {
      await onSubmit(note.trim());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lg-notebox">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        ref={fieldRef}
        className="field"
        rows={2}
        value={note}
        disabled={busy}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className="lg-notebox-actions">
        <button type="button" className="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="button button-primary" disabled={busy} onClick={() => void submit()}>
          Save note
        </button>
      </div>
    </div>
  );
}

interface Failure {
  rowKey: string;
  message: string;
  retry: () => void;
}

interface ToastState {
  message: string;
  actions: ToastAction[];
}

export interface CheckpointHistoryProps {
  card: Card;
  now: Date;
  /** A local request may flag and mark done; a remote device only sees what is flagged. */
  canFlag?: boolean;
  /** Opens one follow-up's trail. Left out, the follow-up is named but not linked. */
  onShowIssue?: (followUpId: number) => void;
  /** Opens the flag dialog for a row. Left out, no row has a flag button. */
  onFlag?: (source: FlagSource) => void;
  /** The card's session as the flag dialog names it. */
  session?: FlagSessionInfo;
  /** Opens the history at this row: a checkpoint id, or "started". */
  focusRow?: string | null;
}

/** A session's checkpoint history, with a flag on every row that opens the flag dialog; on a flagged row, its
 *  note, its follow-up, Edit note and Mark done with Undo. */
export function CheckpointHistory({ card, now, canFlag = false, onShowIssue, onFlag, session, focusRow = null }: CheckpointHistoryProps) {
  const sessionId = card.session_id;
  const query = useCheckpoints(sessionId, true);
  const sessionNotes = useNotes({ sessionId }).data ?? [];
  const flagsQuery = useCheckpointFlags(sessionId, true);
  const editNote = useEditCheckpointNote();
  const markDone = useMarkDone();
  const undo = useUndoFollowUp();
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  // The key of the row whose note is being edited.
  const [editing, setEditing] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const scrolled = useRef<string | null>(null);
  // The first flagged row as the history opened, so a row flagged later does not move the view.
  const anchor = useRef<string | null | undefined>(undefined);

  const flags = flagsQuery.data ?? [];
  const checkpoints = query.data;

  function scrollToRow(key: string) {
    const element = listRef.current?.querySelector(`[data-row="${key}"]`);
    if (element instanceof HTMLElement && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ block: "center" });
    }
  }

  if (anchor.current === undefined && checkpoints && flagsQuery.data) {
    // The oldest flagged row in the order drawn: Started first, then the checkpoints from old to new.
    const flagged = [null, ...[...checkpoints].reverse().map((cp) => cp.id)].find((id) => flags.some((f) => f.checkpoint_id === id));
    anchor.current = flagged === undefined ? null : flagged === null ? STARTED_KEY : String(flagged);
  }
  const focusKey = focusRow === "started" ? STARTED_KEY : focusRow;
  const openAt = focusKey ?? anchor.current ?? null;

  // Opened from a follow-up's evidence: bring that row into view once.
  useEffect(() => {
    if (openAt && checkpoints && scrolled.current !== openAt) {
      scrolled.current = openAt;
      scrollToRow(openAt);
    }
  }, [openAt, checkpoints]);

  if (query.isPending) return <p className="lg-hint">Loading checkpoints…</p>;
  if (query.isError) return <p className="lg-hint">The checkpoints could not be loaded.</p>;

  const ordered = [...query.data].reverse();
  const latestId = ordered.length ? ordered[ordered.length - 1].id : null;
  const allRows: HistoryRow[] = [
    { key: STARTED_KEY, checkpointId: null, time: card.started_at, kind: "Started", label: "Started", text: card.why, flaggable: true },
    ...ordered.map((cp) => ({
      key: String(cp.id),
      checkpointId: cp.id,
      time: cp.created_at,
      kind:
        cp.id === latestId && cp.state === "ok"
          ? `Latest ${kindText(cp).replace(/^./, (c) => c.toLowerCase())}`
          : kindText(cp),
      label: cp.source === "session" ? "Note from the session" : "Checkpoint",
      text: cp.state === "failed" ? cp.error || "The summary could not be written." : cp.summary,
      flaggable: cp.state === "ok",
    })),
  ];
  const flagOf = (row: HistoryRow) => flags.find((flag) => flag.checkpoint_id === row.checkpointId) ?? null;
  const flaggedRows = allRows.filter((row) => flagOf(row) !== null);
  // The row a follow-up's evidence points at, else the first flagged one, is never left behind the fold.
  const collapsedFrom = Math.max(0, allRows.length - COLLAPSED_ROWS);
  const focusIndex = openAt ? allRows.findIndex((row) => row.key === openAt) : -1;
  const hiddenCount = flaggedOnly || showEarlier || (focusIndex >= 0 && focusIndex < collapsedFrom) ? 0 : collapsedFrom;
  const shown = flaggedOnly ? flaggedRows : allRows.slice(hiddenCount);

  const notify = (message: string, actions: ToastAction[] = []) => setToast({ message, actions });

  async function submitNote(flag: CheckpointFlag, row: HistoryRow, note: string): Promise<void> {
    setFailure(null);
    try {
      await editNote.mutateAsync({ flagId: flag.id, note });
      setEditing(null);
      notify("Note saved.");
    } catch {
      setFailure({
        rowKey: row.key,
        message: `Couldn’t save the note on ${rowTime(row)}. Nothing changed. Try again.`,
        retry: () => void submitNote(flag, row, note),
      });
    }
  }

  async function takeBack(flag: CheckpointFlag, row: HistoryRow, actionId: string): Promise<void> {
    setFailure(null);
    try {
      await undo.mutateAsync({ id: flag.follow_up_id, actionId });
    } catch {
      setFailure({
        rowKey: row.key,
        message: `Couldn’t undo Mark done on ${rowTime(row)}. Nothing changed. Try again.`,
        retry: () => void takeBack(flag, row, actionId),
      });
    }
  }

  async function close(flag: CheckpointFlag, row: HistoryRow): Promise<void> {
    setFailure(null);
    try {
      const { action_id } = await markDone.mutateAsync(flag.follow_up_id);
      notify(`Marked done: ${rowTime(row)}.`, [{ label: "Undo", onClick: () => void takeBack(flag, row, action_id) }]);
    } catch {
      setFailure({
        rowKey: row.key,
        message: `Couldn’t mark ${rowTime(row)} done. Nothing changed. Try again.`,
        retry: () => void close(flag, row),
      });
    }
  }

  const timeline = shown.map((row, position) => ({
    row,
    cls: [
      position === 0 ? "is-first" : "",
      position === shown.length - 1 ? "is-last" : "",
      flagOf(row) ? "is-flagged" : "",
      focusKey === row.key ? "is-target" : "",
    ]
      .filter(Boolean)
      .join(" "),
  }));

  return (
    <div className="lg-cps">
      <div className="lg-cps-head">
        <h4>
          Checkpoint history · {allRows.length} {allRows.length === 1 ? "entry" : "entries"}
          {flaggedRows.length > 0 && ` · ${flaggedRows.length} flagged`}
        </h4>
        <button type="button" className="button lg-quiet" aria-pressed={flaggedOnly} onClick={() => setFlaggedOnly((on) => !on)}>
          <FlagIcon filled={flaggedOnly} />
          Flagged only
        </button>
      </div>
      {flaggedOnly && (
        <p className="lg-hint" role="status">
          Showing {flaggedRows.length} of {allRows.length}.{" "}
          <button type="button" className="lg-link" onClick={() => setFlaggedOnly(false)}>
            Show all
          </button>
        </p>
      )}
      {flaggedOnly && flaggedRows.length === 0 && <p className="lg-hint">No checkpoint is flagged yet.</p>}
      {hiddenCount > 0 && (
        <p className="lg-hint lg-earlier">
          {hiddenCount} earlier {hiddenCount === 1 ? "entry" : "entries"} hidden here{" "}
          <button type="button" className="lg-link" onClick={() => setShowEarlier(true)}>
            Show earlier
          </button>
        </p>
      )}
      <ol className="lg-tl" ref={listRef}>
        {timeline.map(({ row, cls }) => {
          const flag = flagOf(row);
          const time = rowTime(row);
          const rowFailure = failure?.rowKey === row.key ? failure : null;
          return (
            <li key={row.key} data-row={row.key} className={`lg-cp ${cls}`.trim()}>
              <time className="lg-t" dateTime={row.time ?? undefined}>
                {row.time ? clockWithDay(new Date(row.time), now) : "--"}
              </time>
              <div className="lg-cp-body">
                <span className="lg-cp-kind">
                  {row.kind}
                  {flag && (
                    <span className="lg-flagtag">
                      <FlagIcon filled />
                      Flagged {clock(flag.flagged_at)}
                    </span>
                  )}
                </span>
                <span className="lg-cp-sum">{row.text}</span>
                {flag && flag.note && (
                  <p className="lg-flagnote">
                    <FlagIcon filled={false} />
                    <span>{flag.note}</span>
                  </p>
                )}
                {flag && (
                  <div className="lg-flagactions">
                    <span className="lg-flagkind">{FOLLOW_UP_KIND_LABELS[flag.follow_up_kind]}</span>
                    <FollowUpStatusBadge status={flag.follow_up_status} />
                    {onShowIssue && (
                      <button type="button" className="button" onClick={() => onShowIssue(flag.follow_up_id)}>
                        View in Follow-ups
                      </button>
                    )}
                    {canFlag && editing !== row.key && (
                      <>
                        <button type="button" className="lg-link" onClick={() => setEditing(row.key)}>
                          Edit note
                        </button>
                        {flag.follow_up_status !== "done" && (
                          <button type="button" className="button lg-quiet" disabled={markDone.isPending} onClick={() => void close(flag, row)}>
                            Mark done
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
                {canFlag && flag && editing === row.key && (
                  <NoteBox
                    label={`Note on ${time}`}
                    initial={flag.note}
                    onSubmit={(note) => submitNote(flag, row, note)}
                    onCancel={() => {
                      setEditing(null);
                      setFailure(null);
                    }}
                  />
                )}
              </div>
              {canFlag && onFlag && row.flaggable && !flag && (
                <button
                  type="button"
                  className="icon-button lg-flagbtn"
                  title="Opens the flag dialog. Next, choose Fix later, Bookmark or Hand over."
                  aria-label={`Flag checkpoint ${time}`}
                  onClick={() =>
                    onFlag({
                      type: "checkpoint",
                      sessionId,
                      session: session ?? { title: card.title },
                      checkpointId: row.checkpointId,
                      time: row.time,
                      text: row.text,
                      label: row.label,
                    })
                  }
                >
                  <FlagIcon filled={false} />
                </button>
              )}
              {canFlag && flag && (
                <span className="icon-button lg-flagbtn is-on" role="img" aria-label={`Flagged checkpoint at ${time}`}>
                  <FlagIcon filled />
                </span>
              )}
              {rowFailure && (
                <div className="lg-flagged-row lg-flagfail" role="alert">
                  <span>{rowFailure.message}</span>
                  <button type="button" className="button" onClick={rowFailure.retry}>
                    Retry
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {!flaggedOnly && sessionNotes.length > 0 && (
        <ul className={noteStyles.list} aria-label="Notes on this session">
          {sessionNotes.map((note) => (
            <li key={note.id}>
              <NoteCard note={note} now={now} sessionTitle={card.title} />
            </li>
          ))}
        </ul>
      )}
      {toast && <Toast message={toast.message} actions={toast.actions} onClose={() => setToast(null)} />}
    </div>
  );
}
