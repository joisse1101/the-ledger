import { useCallback, useId } from "react";
import type { HandoverView } from "../../api/types";
import { CheckIcon, CopyIcon } from "../icons";
import { useCopiedText } from "./CopyResumeCommand";

const COPIED_MESSAGE = "Resume prompt copied. Paste it into Claude Code.";
const FAILED_MESSAGE = "Could not copy the prompt. Read the handover and copy it by hand.";

/** What a place needs to offer Copy resume prompt: the server's prompt, or the reason there is none. */
export type PromptSource = Pick<HandoverView, "resume_prompt" | "resume_prompt_reason">;

/** Copy resume prompt copies the three-line prompt of a handover for a new session. Where a handover
 *  exists it is always shown; it is disabled, with the reason, when no prompt can be built. */
export function CopyResumePrompt({
  handover,
  disabledReason,
  compact = false,
}: {
  handover: PromptSource;
  /** A reason from the place itself (such as a deleted session), which wins over the server's. */
  disabledReason?: string;
  compact?: boolean;
}) {
  const { state, copy } = useCopiedText();
  const statusId = useId();
  const prompt = handover.resume_prompt ?? null;
  const reason = disabledReason ?? (prompt ? "" : handover.resume_prompt_reason || "No resume prompt can be built.");
  const disabled = reason !== "";
  const copied = state === "copied";

  const press = useCallback(
    (event: React.MouseEvent) => {
      // A row opens its session when clicked; copying must not.
      event.stopPropagation();
      if (prompt && !disabled) copy(prompt);
    },
    [copy, disabled, prompt],
  );

  let message = reason;
  if (!disabled && copied) message = COPIED_MESSAGE;
  else if (!disabled && state === "failed") message = FAILED_MESSAGE;

  const common = { type: "button" as const, disabled, onClick: press, "aria-describedby": disabled ? statusId : undefined };
  return (
    <span className={compact ? "resume-copy is-compact" : "resume-copy"}>
      {compact ? (
        <button {...common} className="icon-button" aria-label="Copy resume prompt" title="Copy resume prompt">
          {copied ? <CheckIcon size={20} /> : <CopyIcon size={20} />}
        </button>
      ) : (
        <button {...common} className="button resume-copy-button">
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? "Copied" : "Copy resume prompt"}
        </button>
      )}
      <p id={statusId} className={compact ? "resume-status resume-status-hidden" : "resume-status"} role="status">
        {message}
      </p>
    </span>
  );
}
