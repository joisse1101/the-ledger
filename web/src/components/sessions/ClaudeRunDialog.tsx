import type { ReactNode } from "react";
import type { ClaudeAction } from "../../api/types";
import { ConfirmDialog } from "../ConfirmDialog";
import styles from "./ClaudeRunDialog.module.css";

/** The texts of each action's confirmation, as the boards draw them. */
export const CLAUDE_ACTION_TEXT: Record<
  ClaudeAction,
  { title: string; confirmLabel: string; model: string; inputKind: string }
> = {
  handover: {
    title: "Write a handover with Claude Sonnet?",
    confirmLabel: "Write it",
    model: "Claude Sonnet",
    inputKind: "of transcript",
  },
  summarise: {
    title: "Summarise with Claude Haiku?",
    confirmLabel: "Summarise",
    model: "Claude Haiku",
    inputKind: "of new transcript lines and the last summary",
  },
};

/** The model's display name from the id the server sends ("haiku", "sonnet"), or `fallback`. */
export function claudeModelName(model: string | undefined, fallback: string): string {
  const id = (model ?? "").toLowerCase();
  if (id.includes("haiku")) return "Claude Haiku";
  if (id.includes("sonnet")) return "Claude Sonnet";
  return fallback;
}

/** 14200 -> "14,200": the same thousands separator on every screen. */
export function formatTokens(count: number): string {
  return count.toLocaleString("en-US");
}

export const ESTIMATE_FAILED_TEXT = "The estimate could not be worked out. Nothing was sent to Claude.";

export type ClaudeRunPhase = "estimating" | "confirm" | "failed";

export interface ClaudeRunDialogProps {
  open: boolean;
  title: string;
  confirmLabel: string;
  phase: ClaudeRunPhase;
  /** "Claude Sonnet" / "Claude Haiku". */
  modelName: string;
  /** Known once the estimate is in (the confirm phase). */
  inputTokens?: number;
  replyCapTokens?: number;
  /** What follows the input count: "of transcript", "of new transcript lines and the last summary", or
   *  "in total" for a combined estimate. */
  inputKind: string;
  /** An optional extra sentence after the plan-usage warning (Write handover adds one about its follow-up). */
  extra?: ReactNode;
  /** The confirmed run could not start (for instance the status changed): shown in the dialog, and the
   *  confirm button becomes Retry. */
  error?: string | null;
  /** The confirmed run is being started: nothing can dismiss the dialog. */
  pending?: boolean;
  onConfirm: () => void;
  /** Retry on a failed estimate: asks for the estimate again. */
  onRetryEstimate: () => void;
  /** Cancel, Esc or a backdrop click: closes the dialog and runs nothing. */
  onCancel: () => void;
}

function WarningIcon() {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3 2 20h20z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  );
}

export interface ClaudeEstimateTextProps {
  /** A failed estimate has nothing to show here: the dialog says so as its error. */
  phase: ClaudeRunPhase;
  modelName: string;
  inputTokens?: number;
  replyCapTokens?: number;
  inputKind: string;
  extra?: ReactNode;
}

/** What a confirmation says about the estimate: counting, then the tokens, the model and the plan warning. */
export function ClaudeEstimateText({ phase, modelName, inputTokens, replyCapTokens, inputKind, extra }: ClaudeEstimateTextProps) {
  return (
    <>
      {phase === "estimating" && (
        <>
          <p className={styles.counting}>Working out the estimate…</p>
          <p className={styles.counting}>Counting the tokens to send. Nothing has been sent to Claude.</p>
        </>
      )}
      {phase === "confirm" && (
        <>
          <p className={styles.sends}>
            Sends about <b>{formatTokens(inputTokens ?? 0)}</b> tokens {inputKind} and replies with up to about{" "}
            <b>{formatTokens(replyCapTokens ?? 0)}</b>. Model: {modelName}.
          </p>
          <p className={styles.plan}>
            <WarningIcon />
            <span>
              This counts against your Claude plan.
              {extra ? <> {extra}</> : null}
            </span>
          </p>
          <p className={styles.about}>
            About means characters divided by 4, worked out from the same prompt without calling Claude.
          </p>
        </>
      )}
    </>
  );
}

/** The confirmation every Claude run waits for: the plan-usage warning, the model, about how many tokens
 *  go in and the reply cap (tokens, never dollars). While the estimate is worked out the confirm button is
 *  off; when it could not be worked out the dialog says nothing was sent and offers Retry. Cancel runs
 *  nothing. The card and the progress report supply the texts. */
export function ClaudeRunDialog({
  open,
  title,
  confirmLabel,
  phase,
  modelName,
  inputTokens,
  replyCapTokens,
  inputKind,
  extra,
  error = null,
  pending = false,
  onConfirm,
  onRetryEstimate,
  onCancel,
}: ClaudeRunDialogProps) {
  const failed = phase === "failed";
  return (
    <ConfirmDialog
      open={open}
      title={title}
      confirmLabel={confirmLabel}
      confirmTone="primary"
      confirmDisabled={phase === "estimating"}
      pending={pending}
      error={failed ? ESTIMATE_FAILED_TEXT : error}
      onConfirm={failed ? onRetryEstimate : onConfirm}
      onCancel={onCancel}
    >
      <ClaudeEstimateText
        phase={phase}
        modelName={modelName}
        inputTokens={inputTokens}
        replyCapTokens={replyCapTokens}
        inputKind={inputKind}
        extra={extra}
      />
    </ConfirmDialog>
  );
}
