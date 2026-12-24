import { useEffect, useId, useRef, useState } from "react";
import { NetworkError } from "../../api/client";
import { useContinuePrompt } from "../../api/queries";
import type { ContinuePrompt } from "../../api/types";
import { copiedLine, sameOff, type ContinueSource, type ContinueWhere } from "../../lib/continueDialog";
import { FOLLOW_UP_KIND_LABELS } from "../../lib/followUps";
import { ConfirmDialog, type ConfirmDialogProps } from "../ConfirmDialog";
import { HintTip } from "../HintTip";
import { resumeCommandText } from "./CopyResumeCommand";
import { InfoIcon, WarningIcon } from "./dialogIcons";
import styles from "./ContinueDialog.module.css";

const CANCEL_TIP = "Closes this without changing anything.";
const COPY_FAILED = "The browser refused the clipboard. Select the text and copy it by hand.";
const NOT_SAVED_TO_PROJECT = "The note could not be saved to the project. The prompt holds it.";

function loadError(error: Error): string {
  if (error instanceof NetworkError) return "The Ledger could not be reached. Check that it is running, then press Try again.";
  return error.message;
}

export interface ContinueDialogProps {
  /** Read once, when the dialog opens. */
  followUp: ContinueSource;
  /** The caller removes the dialog; focus goes back to the button that opened it. */
  onClose: () => void;
}

/** Continue a follow-up: in a new session with a prompt to copy, or in the same session with a command to
 *  copy. Copying changes nothing. */
export function ContinueDialog(props: ContinueDialogProps) {
  const [followUp] = useState(props.followUp);
  const [openedAt] = useState(() => Date.now());
  const { onClose } = props;
  const id = useId();
  const query = useContinuePrompt(followUp.id, openedAt);
  const answer = query.data;
  const [choice, setChoice] = useState<ContinueWhere | null>(null);
  const [copied, setCopied] = useState(false);
  const [again, setAgain] = useState(false);
  // How many times the clipboard said no: a second refusal brings the warning into view again.
  const [refusals, setRefused] = useState(0);
  const refused = refusals > 0;
  const refusedRef = useRef<HTMLParagraphElement>(null);
  // The warning may be below what a phone shows.
  useEffect(() => {
    refusedRef.current?.focus();
    refusedRef.current?.scrollIntoView?.({ block: "center" });
  }, [refusals]);
  const checkedRef = useRef<HTMLInputElement>(null);

  // While the prompt loads only Cancel can hold the focus; the choice takes it once there is one.
  const loaded = answer !== undefined;
  useEffect(() => {
    if (loaded) checkedRef.current?.focus();
  }, [loaded]);

  const same = answer?.same_session ?? null;
  const off = answer ? sameOff(answer) : null;
  // Without a prompt the same session is the way on, when it works.
  const where: ContinueWhere = choice ?? (answer && !answer.prompt && !off ? "same" : "new");
  const command = same && same.state === "available" ? resumeCommandText(same.folder, same.session_id) : null;
  const text = where === "new" ? (answer?.prompt ?? null) : command;

  async function copy(repeat: boolean) {
    if (text === null) return;
    // `navigator.clipboard` is missing on a plain-http page, so a throw here is an expected failure.
    try {
      await navigator.clipboard.writeText(text);
      setRefused(0);
      setCopied(true);
      setAgain(repeat);
    } catch {
      setRefused((count) => count + 1);
      setAgain(false);
    }
  }

  function option(value: ContinueWhere, label: string, hint: string, disabled: boolean) {
    return (
      <label className={[styles.opt, where === value && styles.on, disabled && styles.off].filter(Boolean).join(" ")}>
        <input
          type="radio"
          ref={where === value ? checkedRef : undefined}
          name={`${id}-where`}
          checked={where === value}
          disabled={disabled}
          onChange={() => {
            setChoice(value);
            setRefused(0);
          }}
        />
        <span>
          <b>{label}</b>
          <small>{hint}</small>
        </span>
      </label>
    );
  }

  function warning(words: React.ReactNode, urgent = true, ref?: React.Ref<HTMLParagraphElement>) {
    return (
      <p ref={ref} className={styles.alert} role={urgent ? "alert" : undefined} tabIndex={ref ? -1 : undefined}>
        <WarningIcon />
        <span>{words}</span>
      </p>
    );
  }

  /** Where to start a new session, before and after the prompt is copied. */
  function startLine(loaded: ContinuePrompt) {
    return (
      <p className={styles.meta}>
        {loaded.folder_exists ? (
          <>
            Start it in <code>{loaded.folder}</code>
          </>
        ) : loaded.file ? (
          "Start it in any folder of the project; the prompt has the note’s full path."
        ) : (
          "Start it in any folder of the project."
        )}
      </p>
    );
  }

  function newSession(loaded: ContinuePrompt) {
    if (!loaded.prompt) return warning(loaded.reason);
    const noFile = !loaded.file && followUp.kind !== "handover";
    return (
      <>
        {noFile && warning(NOT_SAVED_TO_PROJECT, false)}
        <pre className={styles.command}>{loaded.prompt}</pre>
        {startLine(loaded)}
      </>
    );
  }

  const meta = (
    <p className={styles.meta}>
      {[FOLLOW_UP_KIND_LABELS[followUp.kind], followUp.project, `follow-up FU-${followUp.id}`].filter(Boolean).join(" · ")}
    </p>
  );

  function content(): Omit<ConfirmDialogProps, "open" | "onCancel" | "title"> {
    if (!answer) {
      return {
        children: (
          <div className={styles.body}>
            {meta}
            {query.isError ? (
              warning(loadError(query.error))
            ) : (
              <p role="status">Preparing the prompt…</p>
            )}
          </div>
        ),
        step: query.isError ? "error" : "loading",
        cancelTip: CANCEL_TIP,
        confirmLabel: query.isError ? "Try again" : null,
        onConfirm: () => void query.refetch(),
      };
    }
    if (copied) {
      return {
        children: (
          <div className={styles.body}>
            {meta}
            <pre className={styles.command}>{text}</pre>
            {where === "new" && startLine(answer)}
            {refused && warning(COPY_FAILED, true, refusedRef)}
            <p className={styles.next} role="status" data-step-focus>
              <InfoIcon />
              <span>{copiedLine(followUp, where, answer.folder_exists)}</span>
            </p>
            <p className={styles.hint} role="status">
              {again ? "Copied again." : ""}
            </p>
          </div>
        ),
        step: "copied",
        cancelLabel: null,
        extraActions: (
          <HintTip text="Copies the same text again." hidden={refused}>
            {(tipId) => (
              <button type="button" className="button" aria-describedby={tipId} onClick={() => void copy(true)}>
                Copy again
              </button>
            )}
          </HintTip>
        ),
        confirmLabel: "Back to Follow-ups",
        confirmTip: "Returns to the list.",
        onConfirm: onClose,
      };
    }
    const open = where === "same" && same?.state === "open";
    const children = (
      <div className={styles.body}>
        {meta}
        {same?.state === "folder-gone" && (
          <p className={styles.alert} role="alert">
            <WarningIcon />
            <span>
              <b>Same session is off:</b> the folder it started in no longer exists.
              {answer.prompt && " A new session still works, because the note is kept."}
            </span>
          </p>
        )}
        <fieldset className={styles.choices}>
          <legend>Where do you want to carry on?</legend>
          {option("new", "In a new session", "A fresh start that reads the note.", false)}
          {option("same", "In the same session", off ?? "Keeps the whole conversation.", off !== null)}
        </fieldset>
        {where === "new" && newSession(answer)}
        {where === "same" && command !== null && <pre className={styles.command}>{command}</pre>}
        {open && (
          <p className={styles.next} role="status">
            <InfoIcon />
            <span>Still open in your terminal. Carry on there.</span>
          </p>
        )}
        {refused && warning(COPY_FAILED, true, refusedRef)}
        {text !== null && (
          <p className={styles.hint}>
            {where === "new" ? "Next: paste it into a new Claude Code session." : "Next: paste it in a terminal."}
          </p>
        )}
      </div>
    );
    let tip = `Copies a command that reopens ${same?.title}. Next, paste it in a terminal.`;
    if (where === "new") {
      tip = answer.folder_exists
        ? "Copies the prompt above. Next, paste it into a new Claude Code session."
        : "Copies the prompt with the note’s full path.";
    }
    return {
      children,
      step: "choose",
      cancelTip: CANCEL_TIP,
      confirmTipHidden: refused,
      confirmLabel: text === null ? null : where === "new" ? "Copy prompt" : "Copy resume command",
      confirmTip: tip,
      onConfirm: () => void copy(false),
    };
  }

  return (
    <ConfirmDialog
      {...content()}
      open
      title={`Continue: ${followUp.title}`}
      confirmTone="primary"
      drawn
      className={styles.dialog}
      onCancel={onClose}
    />
  );
}
