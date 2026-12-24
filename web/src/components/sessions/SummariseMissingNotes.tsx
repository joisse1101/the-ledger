import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  useMeta,
  useRefreshAfterReportRun,
  useReportEstimate,
  useStartReportRun,
} from "../../api/queries";
import type { ProgressReport, ReportRun } from "../../api/types";
import type { FilterApiParams } from "../../lib/sessionFilters";
import { claudeFailureReason } from "../../lib/claudeFailure";
import { ClaudeRunDialog, claudeModelName } from "./ClaudeRunDialog";
import { PC_ONLY_TEXT } from "../../lib/sessionActions";

export const NOTHING_MISSING_TEXT =
  "Every finished session already has a summary.";
export const WAITING_TEXT =
  "Waiting sessions stay under Still going and are never summarised here.";
const MODEL_FALLBACK = "Claude Haiku";
const DONE_TEXT =
  "Done. Summaries were added to the sessions, and the rows above show them.";

function actionError(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "The run could not be started.";
}

/** "1 of 2 failed: Wiki pages for MCP keys. The 1 that worked is saved." */
function failureLine(run: ReportRun): string {
  const { total, failed } = run.progress;
  const worked = total - failed.length;
  const titles = failed.map((item) => item.title).join(", ");
  const saved =
    worked > 0
      ? `The ${worked} that worked ${worked === 1 ? "is" : "are"} saved.`
      : "Nothing was saved.";
  return `${failed.length} of ${total} failed: ${titles}. ${saved}`;
}

export interface SummariseMissingView {
  /** The button, for the report heading beside Copy as text. */
  button: ReactNode;
  /** The visible reason, the waiting-sessions line and the Running, Done and failure lines. */
  notes: ReactNode;
  /** The combined confirmation, mounted always and open when the button was pressed. */
  dialog: ReactNode;
}

/** The report's Summarise missing notes: the button, the combined confirmation and the server-tracked batch.
 *  Nothing runs until the user confirms; Retry failed ones goes back through a new combined estimate. */
export function useSummariseMissingNotes(
  report: ProgressReport | undefined,
  params: FilterApiParams,
): SummariseMissingView {
  const meta = useMeta();
  const local = meta.data?.is_local === true;
  const remote = meta.data?.is_local === false;
  const estimate = useReportEstimate();
  const start = useStartReportRun();
  const refreshAfterRun = useRefreshAfterReportRun();
  const [open, setOpen] = useState(false);
  // The ids Retry failed ones narrows the estimate and the run to; null for the whole report.
  const [onlyIds, setOnlyIds] = useState<string[] | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  const run = report?.run ?? null;
  const running = run?.state === "running";
  const missing = report?.missing_notes?.count ?? 0;
  const runKey = run ? `${run.state}:${run.finished_at ?? ""}` : null;

  // A batch that finished while the page was open changed the checkpoints: reload what shows them.
  const lastKey = useRef<string | null>(runKey);
  useEffect(() => {
    if (runKey !== lastKey.current && run && run.state !== "running")
      refreshAfterRun();
    lastKey.current = runKey;
  }, [runKey, run, refreshAfterRun]);

  const request = () => ({ params, sessionIds: onlyIds ?? undefined });

  const ask = (ids: string[] | null) => {
    setOnlyIds(ids);
    setOpen(true);
    start.reset();
    estimate.mutate(
      { params, sessionIds: ids ?? undefined },
      { onSuccess: (data) => data.nothing_new && setOpen(false) },
    );
  };

  const cancel = () => {
    setOpen(false);
    estimate.reset();
    start.reset();
  };

  const confirm = () =>
    start.mutate(request(), { onSuccess: () => setOpen(false) });

  const enabled = local && missing > 0 && !running;
  const reason = remote
    ? PC_ONLY_TEXT
    : missing === 0 && !running
      ? NOTHING_MISSING_TEXT
      : null;

  const failures = run && run.state !== "running" ? run.progress.failed : [];
  const showFinished =
    run !== null && run.state !== "running" && dismissed !== runKey;

  const sessions = estimate.data?.sessions ?? 0;
  const capped = (estimate.data?.total_missing ?? 0) > sessions;
  const phase = estimate.isError
    ? "failed"
    : estimate.isSuccess
      ? "confirm"
      : "estimating";
  const title =
    phase !== "confirm"
      ? "Summarise sessions with Claude Haiku?"
      : capped
        ? `Summarise the ${sessions} newest of ${estimate.data?.total_missing} sessions with Claude Haiku?`
        : `Summarise ${sessions} ${sessions === 1 ? "session" : "sessions"} with Claude Haiku?`;
  const confirmLabel =
    phase === "confirm" ? `Summarise ${sessions} ${sessions === 1 ? "session" : "sessions"}` : "Summarise";

  const button = (
    <button
      type="button"
      className="button"
      disabled={!enabled}
      aria-describedby="report-missing-why"
      onClick={() => ask(null)}
    >
      Summarise missing notes
    </button>
  );

  const notes = (
    <div className="lg-claude-notes tl-missing" id="report-missing-why">
      {reason && <p className="lg-claude-note">{reason}</p>}
      <p className="lg-claude-note">{WAITING_TEXT}</p>
      {running && run && (
        <div className="lg-claude-run" role="status">
          <p>
            Running: {run.progress.done} of {run.progress.total}
          </p>
        </div>
      )}
      {showFinished && run && (
        <div
          className={
            failures.length > 0 ? "lg-claude-run is-failed" : "lg-claude-run"
          }
          role="status"
        >
          <p>
            {failures.length > 0
              ? failureLine(run)
              : run.state === "failed"
                ? claudeFailureReason(run.error)
                : DONE_TEXT}
          </p>
          {failures.length > 0 && local && (
            <button
              type="button"
              className="button"
              disabled={running}
              onClick={() => ask(failures.map((item) => item.session_id))}
            >
              Retry failed ones
            </button>
          )}
          {failures.length === 0 && (
            <button
              type="button"
              className="button lg-quiet"
              onClick={() => setDismissed(runKey)}
            >
              Close
            </button>
          )}
        </div>
      )}
    </div>
  );

  const dialog = (
    <ClaudeRunDialog
      open={open}
      title={title}
      confirmLabel={confirmLabel}
      phase={phase}
      modelName={claudeModelName(estimate.data?.model, MODEL_FALLBACK)}
      inputTokens={estimate.data?.input_tokens}
      replyCapTokens={estimate.data?.reply_cap_tokens}
      inputKind="in total"
      extra={
        capped
          ? `The other ${(estimate.data?.total_missing ?? 0) - sessions} stay without a summary; press the button again for them.`
          : undefined
      }
      error={start.isError ? actionError(start.error) : null}
      pending={start.isPending}
      onConfirm={confirm}
      onRetryEstimate={() => ask(onlyIds)}
      onCancel={cancel}
    />
  );

  return { button, notes, dialog };
}
