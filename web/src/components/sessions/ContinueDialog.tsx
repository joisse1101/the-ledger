import { useEffect, useId, useRef, useState } from "react";
import { NetworkError } from "../../api/client";
import { useContinuePrompt } from "../../api/queries";
import type { ContinuePrompt } from "../../api/types";
import { copiedLine, sameOff, type ContinueSource, type ContinueWhere } from "../../lib/continueDialog";
import { FOLLOW_UP_KIND_LABELS } from "../../lib/followUps";
import { ConfirmDialog, type ConfirmDialogProps } from "../ConfirmDialog";
import { HintTip } from "../HintTip";
import { resumeCommandText } from "./CopyResumeCommand";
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
  const [refused, setRefused] = useState(false);
  const lineRef = useRef<HTMLParagraphElement>(null);
  const checkedRef = useRef<HTMLInputElement>(null);

  // While the prompt loads only Cancel can hold the focus; the choice takes it once there is one.
  const loaded = answer !== undefined;
  useEffect(() => {
    if (loaded) checkedRef.current?.focus();
  }, [loaded]);

  // The button that was pressed is gone, so the focus moves to the line that says what happened.
  useEffect(() => {
    if (copied) lineRef.current?.focus();
  }, [copied]);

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
      setRefused(false);
      setCopied(true);
      setAgain(repeat);
    } catch {
      setRefused(true);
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
            setRefused(false);
          }}
        />
        <span>
          <b>{label}</b>
          <small>{hint}</small>
        </span>
      </label>
    );
  }

  function newSession(loaded: ContinuePrompt) {
    if (!loaded.prompt) {
      return (
        <p className={styles.alert} role="alert">
          {loaded.reason}
        </p>
      );
    }
    const noFile = !loaded.file && followUp.kind !== "handover";
    return (
      <>
        {noFile && <p className={styles.alert}>{NOT_SAVED_TO_PROJECT}</p>}
        <pre className={styles.command}>{loaded.prompt}</pre>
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
              <p className={styles.alert} role="alert">
                {loadError(query.error)}
              </p>
            ) : (
              <p role="status">Preparing the prompt…</p>
            )}
          </div>
        ),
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
            {where === "new" && answer.folder_exists && (
              <p className={styles.meta}>
                Start it in <code>{answer.folder}</code>
              </p>
            )}
            {refused && (
              <p className={styles.alert} role="alert">
                {COPY_FAILED}
              </p>
            )}
            <p ref={lineRef} className={styles.next} role="status" tabIndex={-1}>
              {copiedLine(followUp, where, answer.folder_exists)}
            </p>
            <p className={styles.hint} role="status">
              {again ? "Copied again." : ""}
            </p>
          </div>
        ),
        cancelLabel: null,
        extraActions: (
          <HintTip text="Copies the same text again.">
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
            <b>Same session is off:</b> the folder it started in no longer exists.
            {answer.prompt && " A new session still works, because the note is kept."}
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
            Still open in your terminal. Carry on there.
          </p>
        )}
        {refused && (
          <p className={styles.alert} role="alert">
            {COPY_FAILED}
          </p>
        )}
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
      cancelTip: CANCEL_TIP,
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
      className={styles.dialog}
      onCancel={onClose}
    />
  );
}
