import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { LiveStatus } from "../../api/types";
import { CheckIcon, CopyIcon } from "../icons";

/** How long the button reads "Copied" before it goes back to its label. */
export const COPIED_MS = 2000;

const COPIED_MESSAGE = "Resume command copied. Paste it in a terminal.";
const FAILED_MESSAGE = "Could not copy the command. Select it and copy it by hand.";
const GONE_MESSAGE = "Folder no longer exists";

/** The two lines the button copies: go to the folder the session started in, then resume it. */
export function resumeCommandText(folder: string, sessionId: string): string {
  return `cd "${folder}"\nclaude --resume ${sessionId}`;
}

/** Copy resume command is offered on every session that is not working. When a row has no typed
 *  status (an older backend, or a status that could not be read), a live session counts as working. */
export function showsResumeCommand(session: { status?: LiveStatus | null; live?: boolean }): boolean {
  if (!session.status) return !session.live;
  return session.status !== "working" && session.status !== "working-in-background";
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
  /** False when the folder is gone or unknown: nothing can be copied. */
  available: boolean;
  copied: boolean;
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

  return { sessionId, available, copied: state === "copied", message, statusId, copy };
}

/** The button: a labelled one for cards, or an icon-only one for a list row. */
export function CopyResumeButton({ resume, compact = false }: { resume: CopyResume; compact?: boolean }) {
  const common = {
    type: "button" as const,
    disabled: !resume.available,
    "aria-describedby": resume.available ? undefined : resume.statusId,
    // A row opens its session when clicked; copying must not.
    onClick: (event: React.MouseEvent) => {
      event.stopPropagation();
      resume.copy();
    },
  };
  if (compact) {
    return (
      <button {...common} className="icon-button" aria-label="Copy resume command" title="Copy resume command">
        {resume.copied ? <CheckIcon size={20} /> : <CopyIcon size={20} />}
      </button>
    );
  }
  return (
    <button {...common} className="button resume-copy-button">
      {resume.copied ? <CheckIcon /> : <CopyIcon />}
      {resume.copied ? "Copied" : "Copy resume command"}
    </button>
  );
}

/** The status line. It keeps its height when empty, so nothing jumps when it fills. On a list row
 *  it is only for screen readers. */
export function ResumeStatusLine({ resume, hidden = false }: { resume: CopyResume; hidden?: boolean }) {
  return (
    <p id={resume.statusId} className={hidden ? "resume-status resume-status-hidden" : "resume-status"} role="status">
      {resume.message}
    </p>
  );
}

/** Button and status line together, for a place that has room for both. */
export function CopyResumeCommand({
  target,
  compact = false,
  onMessage,
}: {
  target: ResumeTarget;
  compact?: boolean;
  /** Told the status line whenever it changes, so a list row can print it in its Status cell. */
  onMessage?: (message: string) => void;
}) {
  const resume = useCopyResume(target);
  const { message } = resume;
  useEffect(() => {
    onMessage?.(message);
  }, [message, onMessage]);
  return (
    <span className={compact ? "resume-copy is-compact" : "resume-copy"}>
      <CopyResumeButton resume={resume} compact={compact} />
      <ResumeStatusLine resume={resume} hidden={compact} />
    </span>
  );
}
