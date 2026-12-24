// Claude on a Timeline card: the confirmation behind Summarise, and the lines of the run the server
// tracks. Handing over goes through the flag dialog.

import { useEffect, useRef, useState } from "react";
import { useClaudeEstimate, useRefreshAfterClaudeRun, useStartClaudeRun } from "../../api/queries";
import type { ClaudeRun, TimelineCard as Card } from "../../api/types";
import { DID_NOT_ANSWER, claudeFailureReason } from "../../lib/claudeFailure";
import { clock } from "../../lib/timeline";
import { HintTip } from "../HintTip";
import { CLAUDE_ACTION_TEXT, ClaudeRunDialog, claudeModelName, formatTokens } from "./ClaudeRunDialog";

export const RETRY_TIP = "Tries the same step again. If it needs Claude, you see the estimate first.";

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

/** The card's own sentence for a finished or running run. A failed handover has its own alert. */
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
  return `The summary could not be written: ${reason}${reason === DID_NOT_ANSWER ? " Try again." : ""}`;
}

/** The Running, Done and Failed lines of the card's run, and the line that there was nothing to summarise. */
export function ClaudeRunNotes({
  card,
  nothingNew,
  canRetry,
  isLocal,
  onRetry,
}: {
  card: Card;
  nothingNew?: string;
  /** Summarise may be started again now. */
  canRetry: boolean;
  isLocal: boolean;
  onRetry: () => void;
}) {
  const refreshAfterRun = useRefreshAfterClaudeRun();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const run = card.claude?.run ?? null;
  const runKey = run ? `${run.action}:${run.state}:${run.finished_at ?? ""}` : null;

  // A run that finished while the page was open changed the checkpoints or the handover: reload them.
  const lastKey = useRef<string | null>(runKey);
  useEffect(() => {
    if (runKey !== lastKey.current && run && run.state !== "running") refreshAfterRun(card.session_id);
    lastKey.current = runKey;
  }, [runKey, run, card.session_id, refreshAfterRun]);

  const handoverFailed = run?.action === "handover" && run.state === "failed";
  const showRun = run !== null && !handoverFailed && !(run.state !== "running" && dismissed === runKey);
  return (
    <div className="lg-claude-notes">
      {nothingNew && <p className="lg-claude-note">{nothingNew}</p>}
      {showRun && (
        <div className={run.state === "failed" ? "lg-claude-run is-failed" : "lg-claude-run"} role="status">
          <p>{runLine(run)}</p>
          {run.state === "failed" && isLocal && (
            <HintTip text={RETRY_TIP}>
              {(tipId) => (
                <button type="button" className="button" aria-describedby={tipId} disabled={!canRetry} onClick={onRetry}>
                  Retry
                </button>
              )}
            </HintTip>
          )}
          {run.state === "done" && run.action === "summarise" && (
            <HintTip text="Closes this. Nothing else changes.">
              {(tipId) => (
                <button type="button" className="button lg-quiet" aria-describedby={tipId} onClick={() => setDismissed(runKey)}>
                  Close
                </button>
              )}
            </HintTip>
          )}
        </div>
      )}
    </div>
  );
}

/** The confirmation of Summarise: the estimate first, and nothing runs until the user confirms. The view
 *  holds it, so a card that moves to another band does not drop it. */
export function SummariseDialog({
  card,
  onNothingNew,
  onClose,
}: {
  /** The card as it was when Summarise was chosen. */
  card: Card;
  onNothingNew: (text: string) => void;
  onClose: () => void;
}) {
  const sessionId = card.session_id;
  const estimate = useClaudeEstimate();
  const start = useStartClaudeRun();
  const ask = () => {
    start.reset();
    estimate.mutate({ sessionId, action: "summarise" });
  };
  useEffect(ask, [sessionId]);

  const nothingNew = estimate.data?.nothing_new === true;
  useEffect(() => {
    if (!nothingNew) return;
    const at = card.latest_checkpoint?.state === "ok" ? clock(card.latest_checkpoint.created_at) : "";
    onNothingNew(`Nothing new was said since the last summary${at ? ` at ${at}` : ""}, so there is nothing to summarise.`);
    onClose();
  }, [nothingNew]);

  const text = CLAUDE_ACTION_TEXT.summarise;
  if (nothingNew) return null;
  return (
    <ClaudeRunDialog
      open
      title={text.title}
      confirmLabel={text.confirmLabel}
      phase={estimate.isError ? "failed" : estimate.isSuccess ? "confirm" : "estimating"}
      modelName={claudeModelName(estimate.data?.model, text.model)}
      inputTokens={estimate.data?.input_tokens}
      replyCapTokens={estimate.data?.reply_cap_tokens}
      inputKind={text.inputKind}
      error={start.isError ? actionError(start.error) : null}
      pending={start.isPending}
      onConfirm={() => start.mutate({ sessionId, action: "summarise" }, { onSuccess: onClose })}
      onRetryEstimate={ask}
      onCancel={onClose}
    />
  );
}
