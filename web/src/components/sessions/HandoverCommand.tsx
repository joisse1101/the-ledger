// The flag dialog's parts for `/handover`: what is copied, how to install it, and the step after copying.

import { useEffect, useRef } from "react";
import { handoverCommand } from "../../lib/flagDialog";
import { ArrowIcon, InfoIcon, WarningIcon } from "./dialogIcons";
import styles from "./FlagDialog.module.css";

export const COMMAND_TIPS = {
  copy: "Copies the command. Next, paste it into that session and press Enter.",
  estimate: "Has a separate Claude run write the note instead. Shows the token estimate first.",
  close: "Closes this. The follow-up appears after you run the command.",
  closeRunning: "Closes this.",
};

const COPY_FAILED = "The browser refused the clipboard. Select the text and copy it by hand.";

/** The command as it will be copied, following the note as it is typed. */
export function CommandPreview({ note, refusals }: { note: string; refusals: number }) {
  const refusedRef = useRef<HTMLParagraphElement>(null);
  // The warning may be below what a phone shows.
  useEffect(() => {
    refusedRef.current?.focus();
    refusedRef.current?.scrollIntoView?.({ block: "center" });
  }, [refusals]);
  return (
    <>
      {note.trim() && <p className={styles.hint}>Your note fills the text after /handover.</p>}
      <pre className={styles.command} tabIndex={0} aria-label="The command">{handoverCommand(note)}</pre>
      {refusals > 0 && (
        <p ref={refusedRef} className={styles.alert} role="alert" tabIndex={-1}>
          <WarningIcon />
          <span>{COPY_FAILED}</span>
        </p>
      )}
      <p className={styles.hint}>Next: paste it into the session. The follow-up appears when Claude replies.</p>
    </>
  );
}

export function CommandNotInstalled({ running }: { running: boolean }) {
  return (
    <p className={styles.alert}>
      <WarningIcon />
      <span>
        <b>/handover is not installed.</b> With it, an open session writes its own note. To install it, run{" "}
        <code>.\Install-Ledger.ps1</code> and tick the /handover command.
        {running && " This session is Working, so a Claude run cannot start until the turn ends."}
      </span>
    </p>
  );
}

export function CommandCopied({ sessionTitle, turnRunning }: { sessionTitle: string | undefined; turnRunning: boolean }) {
  return (
    <p className={styles.next} role="status" data-step-focus>
      {turnRunning ? <InfoIcon /> : <ArrowIcon />}
      <span>
        Paste it into {sessionTitle} and press Enter.{" "}
        {turnRunning
          ? "It runs after this turn, and the follow-up appears when Claude replies."
          : "The Ledger adds the follow-up when the note is saved."}
      </span>
    </p>
  );
}
