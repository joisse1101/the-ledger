import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CheckIcon, CopyIcon } from "../icons";
import { HintTip } from "../HintTip";

/** How long the button reads "Copied" before it goes back to its label. */
export const COPIED_MS = 2000;

const COPIED_MESSAGE = "Resume command copied. Paste it in a terminal.";
const FAILED_MESSAGE = "Could not copy the command. Select it and copy it by hand.";
const GONE_MESSAGE = "Folder no longer exists";

/** The two lines the button copies: go to the folder the session started in, then resume it. */
export function resumeCommandText(folder: string, sessionId: string): string {
  return `cd "${folder}"\nclaude --resume ${sessionId}`;
}

export interface ResumeTarget {
  sessionId: string;
  /** The folder the session was started in; empty when the server could not tell. */
  folder: string;
  folderExists: boolean;
}

type CopyState = "idle" | "copied" | "failed";

/** The shared Copied pattern: `copy(text)` writes the clipboard, then the state is `copied` (or `failed`)
 *  for about two seconds. Every copy button of the Sessions page uses it, and none shows a toast. */
export function useCopiedText(): { state: CopyState; copy: (text: string) => void } {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback((text: string) => {
    const finish = (next: CopyState) => {
      setState(next);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setState("idle"), COPIED_MS);
    };
    // `navigator.clipboard` is missing on a plain-http page, so a throw here is an expected failure.
    void (async () => {
      try {
        await navigator.clipboard.writeText(text);
        finish("copied");
      } catch {
        finish("failed");
      }
    })();
  }, []);

  return { state, copy };
}

export interface CopyResume {
  sessionId: string;
  folder: string;
  /** False when the folder is gone or unknown: nothing can be copied. */
  available: boolean;
  copied: boolean;
  /** The clipboard refused the write. */
  failed: boolean;
  /** The line under the button: empty most of the time, but the line itself always stays. */
  message: string;
  statusId: string;
  copy: () => void;
}

/** The state behind every Copy resume command button: writes the command, then holds "Copied" for
 *  about two seconds. */
export function useCopyResume({ sessionId, folder, folderExists }: ResumeTarget): CopyResume {
  const { state, copy: write } = useCopiedText();
  const statusId = useId();
  const available = folderExists && folder !== "";

  const copy = useCallback(() => {
    if (available) write(resumeCommandText(folder, sessionId));
  }, [available, folder, sessionId, write]);

  let message = "";
  if (!available) message = GONE_MESSAGE;
  else if (state === "copied") message = COPIED_MESSAGE;
  else if (state === "failed") message = FAILED_MESSAGE;

  return { sessionId, folder, available, copied: state === "copied", failed: state === "failed", message, statusId, copy };
}

/** The button, for the Timeline card and the session card. */
export function CopyResumeButton({ resume }: { resume: CopyResume }) {
  return (
    <HintTip text="Copies a command. Next, paste it in a terminal to reopen the same session.">
      {(tipId) => (
        <button
          type="button"
          className="button resume-copy-button"
          disabled={!resume.available}
          aria-describedby={resume.available ? tipId : `${resume.statusId} ${tipId}`}
          onClick={resume.copy}
        >
          {resume.copied ? <CheckIcon /> : <CopyIcon />}
          {resume.copied ? "Copied" : "Copy resume command"}
        </button>
      )}
    </HintTip>
  );
}

/** The status line. It keeps its height when empty, so nothing jumps when it fills. */
export function ResumeStatusLine({ resume }: { resume: CopyResume }) {
  return (
    <p id={resume.statusId} className="resume-status" role="status">
      {resume.message}
    </p>
  );
}
