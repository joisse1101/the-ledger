import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  useClaudeEstimate,
  useMeta,
  useRefreshAfterClaudeRun,
  useStartClaudeRun,
} from "../../api/queries";
import type { ClaudeAction, ClaudeRun, TimelineCard as Card } from "../../api/types";
import { DID_NOT_ANSWER, claudeFailureReason } from "../../lib/claudeFailure";
import { clock } from "../../lib/timeline";
import { CLAUDE_ACTION_TEXT, ClaudeRunDialog, claudeModelName, formatTokens } from "./ClaudeRunDialog";

export const HANDOVER_FOLLOW_UP_EXTRA = "It also creates a follow-up to track resuming.";

export const PC_ONLY_TEXT = "Only on the PC the Ledger runs on.";

const ACTION_LABEL: Record<ClaudeAction, string> = { summarise: "Summarise", handover: "Write handover" };

function actionError(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "The run could not be started.";
}

/** Handover written, then what became of its follow-up: created, or only the follow-up failed. */
function handoverDoneLine(run: ClaudeRun): string {
  const followUp = run.result?.follow_up;
  if (followUp && "title" in followUp) return `Handover written. Follow-up created: ${followUp.title}`;
  if (followUp && "error" in followUp) return "Handover written. The follow-up could not be created. The handover still stands.";
  return "Handover written.";
}

/** The card's own sentence for a finished or running run. */
function runLine(run: ClaudeRun): string {
  const model = claudeModelName(run.model, CLAUDE_ACTION_TEXT[run.action].model);
  if (run.state === "running") {
    return run.action === "handover"
      ? `Writing the handover with ${model}. You can leave this page.`
      : `Summarising with ${model}. You can leave this page.`;
  }
  if (run.state === "done") {
    if (run.action === "handover") return handoverDoneLine(run);
    const when = run.result?.checkpoint?.created_at ?? run.finished_at;
    const sent = run.input_tokens ? ` About ${formatTokens(run.input_tokens)} tokens sent.` : "";
    return `Summary added to the card: checkpoint ${when ? clock(when) : "--:--"}, written by ${model}.${sent}`;
  }
  const reason = claudeFailureReason(run.error);
  if (run.action === "handover") return `The handover could not be written: ${reason} Nothing was saved.`;
  return `The summary could not be written: ${reason}${reason === DID_NOT_ANSWER ? " Try again." : ""}`;
}

export interface ClaudeActionsView {
  /** Summarise and Write handover, for the card's action row. */
  buttons: ReactNode;
  /** The visible reasons and the Running, Done and Failed lines, for under the row. */
  notes: ReactNode;
  /** The confirmation, mounted always and open when a button was pressed. */
  dialog: ReactNode;
  /** Whether Retry may be offered for `action` (this PC, nothing running, the status allows it). */
  canStart: (action: ClaudeAction) => boolean;
  /** This device is not the PC: the card shows no Retry of its own. */
  remote: boolean;
  /** The run for `action` ended in a failure the card already reports in its Running/Done/Failed line. */
  runFailed: (action: ClaudeAction) => boolean;
  /** Opens the confirmation (the estimate starts at once). Retry uses it too. */
  open: (action: ClaudeAction) => void;
}

/** Summarise and Write handover for one Timeline card: the two buttons, the visible reasons they are off,
 *  the confirmation and the server-tracked run. Nothing runs until the user confirms. */
export function useClaudeActions(card: Card): ClaudeActionsView {
  const meta = useMeta();
  const remote = meta.data?.is_local === false;
  const local = meta.data?.is_local === true;
  const claude = card.claude;
  const sessionId = card.session_id;
  const estimate = useClaudeEstimate();
  const start = useStartClaudeRun();
  const refreshAfterRun = useRefreshAfterClaudeRun();
  const [action, setAction] = useState<ClaudeAction | null>(null);
  const [nothingNew, setNothingNew] = useState<{ action: ClaudeAction; text: string } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const noteId = useId();

  const run = claude?.run ?? null;
  const running = run?.state === "running";
  const runKey = run ? `${run.action}:${run.state}:${run.finished_at ?? ""}` : null;

  // A run that finished while the page was open changed the checkpoints or the handover: reload them.
  const lastKey = useRef<string | null>(runKey);
  useEffect(() => {
    if (runKey !== lastKey.current && run && run.state !== "running") refreshAfterRun(sessionId);
    lastKey.current = runKey;
  }, [runKey, run, sessionId, refreshAfterRun]);

  const enabled = (which: ClaudeAction): boolean => {
    if (!claude || !local || running) return false;
    return which === "summarise" ? claude.summarise.enabled : claude.write_handover.enabled;
  };

  const open = (which: ClaudeAction) => {
    setNothingNew(null);
    setAction(which);
    start.reset();
    estimate.mutate(
      { sessionId, action: which },
      {
        onSuccess: (data) => {
          if (!data.nothing_new) return;
          setAction(null);
          const at = card.latest_checkpoint?.state === "ok" ? clock(card.latest_checkpoint.created_at) : "";
          setNothingNew({
            action: which,
            text:
              which === "summarise"
                ? `Nothing new was said since the last summary${at ? ` at ${at}` : ""}, so there is nothing to summarise.`
                : "There is nothing in this session to write a handover from.",
          });
        },
      },
    );
  };

  const cancel = () => {
    setAction(null);
    estimate.reset();
    start.reset();
  };

  const confirm = () => {
    if (!action) return;
    start.mutate({ sessionId, action }, { onSuccess: () => setAction(null) });
  };

  const handoverAgain = claude?.write_handover.again === true;
  const button = (which: ClaudeAction) => (
    <button
      key={which}
      type="button"
      className="button"
      disabled={!enabled(which)}
      aria-describedby={claude ? noteId : undefined}
      onClick={() => open(which)}
    >
      {which === "handover" && handoverAgain ? "Write handover again" : ACTION_LABEL[which]}
    </button>
  );

  const buttons = claude ? (
    <>
      {button("summarise")}
      {button("handover")}
    </>
  ) : null;

  // The reasons the two buttons are off, once each, as text (never only a tooltip).
  const reasons: string[] = [];
  if (claude) {
    if (remote) reasons.push(PC_ONLY_TEXT);
    else if (!running) {
      for (const reason of [claude.summarise.reason, claude.write_handover.reason]) {
        if (reason && !reasons.includes(reason)) reasons.push(reason);
      }
    }
  }

  const showRun = run !== null && !(run.state !== "running" && dismissed === runKey);
  const notes = claude ? (
    <div id={noteId} className="lg-claude-notes">
      {reasons.map((reason) => (
        <p key={reason} className="lg-claude-note">
          {reason}
        </p>
      ))}
      {nothingNew && <p className="lg-claude-note">{nothingNew.text}</p>}
      {showRun && run && (
        <div className={run.state === "failed" ? "lg-claude-run is-failed" : "lg-claude-run"} role="status">
          <p>{runLine(run)}</p>
          {run.state === "failed" && local && (
            <button type="button" className="button" disabled={!enabled(run.action)} onClick={() => open(run.action)}>
              Retry
            </button>
          )}
          {run.state === "done" && run.action === "summarise" && (
            <button type="button" className="button lg-quiet" onClick={() => setDismissed(runKey)}>
              Close
            </button>
          )}
        </div>
      )}
    </div>
  ) : null;

  const phase = estimate.isError ? "failed" : estimate.isSuccess ? "confirm" : "estimating";
  const text = CLAUDE_ACTION_TEXT[action ?? "summarise"];
  const dialog = (
    <ClaudeRunDialog
      open={action !== null}
      title={text.title}
      confirmLabel={text.confirmLabel}
      phase={phase}
      modelName={claudeModelName(estimate.data?.model, text.model)}
      inputTokens={estimate.data?.input_tokens}
      replyCapTokens={estimate.data?.reply_cap_tokens}
      inputKind={text.inputKind}
      extra={action === "handover" ? HANDOVER_FOLLOW_UP_EXTRA : undefined}
      error={start.isError ? actionError(start.error) : null}
      pending={start.isPending}
      onConfirm={confirm}
      onRetryEstimate={() => action && open(action)}
      onCancel={cancel}
    />
  );

  return {
    buttons,
    notes,
    dialog,
    canStart: enabled,
    remote,
    runFailed: (which) => run?.state === "failed" && run.action === which,
    open,
  };
}
