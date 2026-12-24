import { useEffect, useId, useRef, useState } from "react";
import {
  useCheckpointFlags,
  useCheckpoints,
  useNotes,
  useEditCheckpointNote,
  useFlagCheckpoint,
  useMarkDone,
  useUndoFollowUp,
} from "../../api/queries";
import type { Checkpoint, CheckpointFlag, FlagKind, TimelineCard as Card } from "../../api/types";
import { FOLLOW_UP_KIND_LABELS } from "../../lib/followUps";
import { clock, clockWithDay } from "../../lib/timeline";
import { Toast, type ToastAction } from "../Toast";
import { IssueStatusBadge } from "./IssueStatusBadge";
import { NoteCard } from "./NoteCard";
import noteStyles from "./NoteCard.module.css";

export const NOTE_MAX = 140;
const STARTED_KEY = "start";
/** A long history shows only its newest rows until the reader asks for the rest (CheckpointFlag board, frame A). */
export const COLLAPSED_ROWS = 4;

const FLAG_PATH = "M5 21V4m0 0h11l-2 4 2 4H5";
const FLAG_KINDS: FlagKind[] = ["fix-later", "bookmark"];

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
  text: string;
  /** A failed summary has nothing to flag. */
  flaggable: boolean;
}

function rowTime(row: HistoryRow): string {
  return row.time ? clock(row.time) : "the start";
}

function characters(text: string): number {
  return Array.from(text.trim()).length;
}

interface NoteBoxProps {
  label: string;
  submitLabel: string;
  initial: string;
  /** Offers the choice of Fix later or Bookmark, Bookmark chosen at first. */
  chooseKind?: boolean;
  /** Saves the note. A rejection leaves the box open with the note kept. */
  onSubmit: (note: string, kind: FlagKind) => Promise<void>;
  onCancel: () => void;
}

/** The short note under a row (board frames C and K): optional, one line, at most 140 characters. */
function NoteBox({ label, submitLabel, initial, chooseKind = false, onSubmit, onCancel }: NoteBoxProps) {
  const id = useId();
  const [note, setNote] = useState(initial);
  const [kind, setKind] = useState<FlagKind>("bookmark");
  const [busy, setBusy] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // The box opens because the user asked for it, so the cursor goes straight into it.
  useEffect(() => fieldRef.current?.focus(), []);
  const used = characters(note);
  const over = used - NOTE_MAX;

  async function submit() {
    setBusy(true);
    try {
      await onSubmit(note.trim(), kind);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lg-notebox">
      {chooseKind && (
        <fieldset className="lg-kinds">
          <legend>Flag as</legend>
          {FLAG_KINDS.map((value) => (
            <label key={value}>
              <input type="radio" name={`${id}-kind`} checked={kind === value} disabled={busy} onChange={() => setKind(value)} />
              {FOLLOW_UP_KIND_LABELS[value]}
            </label>
          ))}
        </fieldset>
      )}
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        ref={fieldRef}
        className="field"
        rows={2}
        value={note}
        disabled={busy}
        aria-invalid={over > 0}
        aria-describedby={`${id}-count`}
        onChange={(event) => setNote(event.target.value)}
      />
      <p id={`${id}-count`} className={over > 0 ? "lg-count is-over" : "lg-count"}>
        {over > 0
          ? `${used} of ${NOTE_MAX} used. Shorten it by ${over} ${over === 1 ? "character" : "characters"} to save.`
          : `One line, up to ${NOTE_MAX} characters. ${used} of ${NOTE_MAX} used.`}
      </p>
      <div className="lg-notebox-actions">
        <button type="button" className="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="button button-primary" disabled={busy || over > 0} onClick={() => void submit()}>
          {submitLabel}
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
  /** Opens the Issues view on one follow-up. Left out, the follow-up is named but not linked. */
  onShowIssue?: (followUpId: number) => void;
  /** Opens the history at this row: a checkpoint id, or "started". */
  focusRow?: string | null;
}

/** A session's checkpoint history, with a flag on every row: flag as Fix later or Bookmark with a short note,
 *  edit the note, and Mark done with Undo. */
export function CheckpointHistory({ card, now, canFlag = false, onShowIssue, focusRow = null }: CheckpointHistoryProps) {
  const sessionId = card.session_id;
  const query = useCheckpoints(sessionId, true);
  const sessionNotes = useNotes({ sessionId }).data ?? [];
  const flagsQuery = useCheckpointFlags(sessionId, true);
  const flagRow = useFlagCheckpoint();
  const editNote = useEditCheckpointNote();
  const markDone = useMarkDone();
  const undo = useUndoFollowUp();
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const [composer, setComposer] = useState<{ key: string; mode: "flag" | "edit" } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const scrolled = useRef<string | null>(null);

  const flags = flagsQuery.data ?? [];
  const checkpoints = query.data;

  function scrollToRow(key: string) {
    const element = listRef.current?.querySelector(`[data-row="${key}"]`);
    if (element instanceof HTMLElement && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ block: "center" });
    }
  }

  // Opened from a follow-up's evidence: bring that row into view once.
  useEffect(() => {
    if (focusRow && checkpoints && scrolled.current !== focusRow) {
      scrolled.current = focusRow;
      scrollToRow(focusRow === "started" ? STARTED_KEY : focusRow);
    }
  }, [focusRow, checkpoints]);

  if (query.isPending) return <p className="lg-hint">Loading checkpoints…</p>;
  if (query.isError) return <p className="lg-hint">The checkpoints could not be loaded.</p>;

  const ordered = [...query.data].reverse();
  const latestId = ordered.length ? ordered[ordered.length - 1].id : null;
  const allRows: HistoryRow[] = [
    { key: STARTED_KEY, checkpointId: null, time: card.started_at, kind: "Started", text: card.why, flaggable: true },
    ...ordered.map((cp) => ({
      key: String(cp.id),
      checkpointId: cp.id,
      time: cp.created_at,
      kind:
        cp.id === latestId && cp.state === "ok"
          ? `Latest ${kindText(cp).replace(/^./, (c) => c.toLowerCase())}`
          : kindText(cp),
      text: cp.state === "failed" ? cp.error || "The summary could not be written." : cp.summary,
      flaggable: cp.state === "ok",
    })),
  ];
  const flagOf = (row: HistoryRow) => flags.find((flag) => flag.checkpoint_id === row.checkpointId) ?? null;
  const flaggedRows = allRows.filter((row) => flagOf(row) !== null);
  const focusKey = focusRow === "started" ? STARTED_KEY : focusRow;
  // The row a follow-up's evidence points at is never left behind the fold.
  const collapsedFrom = Math.max(0, allRows.length - COLLAPSED_ROWS);
  const focusIndex = focusKey ? allRows.findIndex((row) => row.key === focusKey) : -1;
  const hiddenCount = flaggedOnly || showEarlier || (focusIndex >= 0 && focusIndex < collapsedFrom) ? 0 : collapsedFrom;
  const shown = flaggedOnly ? flaggedRows : allRows.slice(hiddenCount);

  const notify = (message: string, actions: ToastAction[] = []) => setToast({ message, actions });

  async function submitFlag(row: HistoryRow, note: string, kind: FlagKind): Promise<void> {
    setFailure(null);
    const target = row.checkpointId === null ? { started: true } : { checkpoint_id: row.checkpointId };
    try {
      await flagRow.mutateAsync({ sessionId, ...target, kind, note });
      setComposer(null);
      notify(note ? `Flagged ${rowTime(row)}. It is saved with your note.` : `Flagged ${rowTime(row)}.`);
    } catch {
      setFailure({
        rowKey: row.key,
        message: `Couldn’t save the flag on ${rowTime(row)}. Nothing changed. Try again.`,
        retry: () => void submitFlag(row, note, kind),
      });
    }
  }

  async function submitNote(flag: CheckpointFlag, row: HistoryRow, note: string): Promise<void> {
    setFailure(null);
    try {
      await editNote.mutateAsync({ flagId: flag.id, note });
      setComposer(null);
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
      focusRow && (focusRow === "started" ? STARTED_KEY : focusRow) === row.key ? "is-target" : "",
    ]
      .filter(Boolean)
      .join(" "),
  }));

  return (
    <div className="lg-cps">
      <div className="lg-cps-head">
        <h4>
          Checkpoint history · {allRows.length} {allRows.length === 1 ? "entry" : "entries"}
          {flaggedRows.length > 0 &&
            ` · ${flaggedRows.length} flagged ${flaggedRows.length === 1 ? "checkpoint" : "checkpoints"}`}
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
              <span>
                {row.text} <span className="lg-by">· {row.kind}</span>
              </span>
              {canFlag && row.flaggable && !flag && (
                <button
                  type="button"
                  className="icon-button lg-flagbtn"
                  title="Flag this checkpoint"
                  aria-label={`Flag the checkpoint at ${time}`}
                  onClick={() => setComposer({ key: row.key, mode: "flag" })}
                >
                  <FlagIcon filled={false} />
                </button>
              )}
              {canFlag && flag && (
                <span className="icon-button lg-flagbtn is-on" role="img" aria-label={`Flagged checkpoint at ${time}`}>
                  <FlagIcon filled />
                </span>
              )}
              {flag && (
                <div className="lg-flagged-row">
                  <p className="lg-flaglabel">
                    <FlagIcon filled />
                    <b>Flagged</b> {clock(flag.flagged_at)}
                  </p>
                  {flag.note && <p className="lg-flagnote">{flag.note}</p>}
                  <p className="lg-flagfollowup">
                    {FOLLOW_UP_KIND_LABELS[flag.follow_up_kind]} <IssueStatusBadge status={flag.follow_up_status} />
                    {onShowIssue && (
                      <>
                        {" "}
                        <button type="button" className="lg-link" onClick={() => onShowIssue(flag.follow_up_id)}>
                          Show in Issues
                        </button>
                      </>
                    )}
                  </p>
                  {canFlag && composer?.key !== row.key && (
                    <div className="lg-flagactions">
                      <button type="button" className="button lg-quiet" onClick={() => setComposer({ key: row.key, mode: "edit" })}>
                        Edit note
                      </button>
                      {flag.follow_up_status !== "done" && (
                        <button type="button" className="button lg-quiet" disabled={markDone.isPending} onClick={() => void close(flag, row)}>
                          Mark done
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {canFlag && composer?.key === row.key && (
                <div className="lg-flagged-row">
                  {composer.mode === "flag" || flag === null ? (
                    <NoteBox
                      label="What do you see here? (optional)"
                      submitLabel="Flag checkpoint"
                      initial=""
                      chooseKind
                      onSubmit={(note, kind) => submitFlag(row, note, kind)}
                      onCancel={() => {
                        setComposer(null);
                        setFailure(null);
                      }}
                    />
                  ) : (
                    <NoteBox
                      label="What do you see here? (optional)"
                      submitLabel="Save note"
                      initial={flag.note}
                      onSubmit={(note) => submitNote(flag, row, note)}
                      onCancel={() => {
                        setComposer(null);
                        setFailure(null);
                      }}
                    />
                  )}
                </div>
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
