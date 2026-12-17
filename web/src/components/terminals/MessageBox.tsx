import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { SendIcon } from "../icons";
import styles from "./MessageBox.module.css";

/** The most a message may hold, in UTF-8 bytes; the session host refuses a larger one. */
export const MAX_MESSAGE_BYTES = 100 * 1024;
const TOO_LARGE = "This message is larger than 100 KB, so it was not sent. Shorten it and send it again.";
/** A draft that is only a slash and the start of a command name. */
const COMMAND_DRAFT = /^\/(\S*)$/;

/** The text chips of the "Quick replies" row; each fills the box. */
const QUICK_REPLIES = ["Continue", "Summarize", "Run the tests"];

/** Text the page wants in the box; `id` rises on each request, so the same text can be asked twice. */
export interface FillRequest {
  id: number;
  text: string;
}

interface Props {
  /** The session is not running (or not connected): nothing can be typed or sent. */
  disabled: boolean;
  /** Show the "Quick replies" row (with the "/ Commands" chip) above the box: while the session is idle. */
  showQuickReplies: boolean;
  /** The slash commands the session reports, with or without the leading slash. */
  commands: string[];
  /** Sends the text; false when it could not be sent, which keeps the draft. */
  onSend: (text: string) => boolean;
  /** Controls placed before the text field (the mode picker). */
  leading?: ReactNode;
  /** Replaces an empty draft with the text, otherwise adds it on a new line; then focuses the box. */
  fillRequest?: FillRequest;
  /** Called after the request was applied, so the page does not offer it again to a remounted box. */
  onFillHandled?: () => void;
}

/** The message box: a multi-line field, Send, and the list of the session's slash commands that
 *  opens when the draft starts with `/` and narrows as the user types. */
export function MessageBox({ disabled, showQuickReplies, commands, onSend, leading, fillRequest, onFillHandled }: Props) {
  const [draft, setDraft] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // The last request taken, so a rerender does not add the same text again.
  const handledFill = useRef<number | null>(null);
  const [focusTick, setFocusTick] = useState(0);

  useEffect(() => {
    if (fillRequest === undefined || handledFill.current === fillRequest.id) return;
    handledFill.current = fillRequest.id;
    const current = draftRef.current;
    setDraft(current.trim() === "" ? fillRequest.text : `${current}\n${fillRequest.text}`);
    setRefusal(null);
    setFocusTick((tick) => tick + 1);
    onFillHandled?.();
    // `onFillHandled` is a fresh function each render; only a new request should rerun this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillRequest]);

  // After the new draft is drawn (and the box is shown), put the cursor at its end.
  useEffect(() => {
    if (focusTick === 0 || field.current === null) return;
    const end = field.current.value.length;
    field.current.focus();
    field.current.setSelectionRange(end, end);
  }, [focusTick]);

  const typed = COMMAND_DRAFT.exec(draft);
  const prefix = typed === null ? null : typed[1].toLowerCase();
  const names = commands.map((command) => command.replace(/^\//, ""));
  const matches = prefix === null ? [] : names.filter((name) => name.toLowerCase().startsWith(prefix));
  const empty = draft.trim() === "";

  function update(text: string) {
    setDraft(text);
    setRefusal(null);
  }

  function submit() {
    if (disabled || empty) return;
    if (new TextEncoder().encode(draft).length > MAX_MESSAGE_BYTES) {
      setRefusal(TOO_LARGE);
      return;
    }
    if (onSend(draft)) update("");
  }

  /** Puts text in the box and focuses it; never sends. */
  function fillBox(text: string) {
    update(text);
    field.current?.focus();
  }

  function startCommand() {
    fillBox("/");
  }

  function handleKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends and Shift+Enter breaks the line; Enter during text composition is not a send.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  }

  return (
    <div className={styles.box}>
      {prefix !== null && !disabled && (
        <div className={styles.slash} role="group" aria-label="Commands">
          {matches.map((name) => (
            <button key={name} type="button" className={styles.command} onClick={() => update(`/${name} `)}>
              /{name}
            </button>
          ))}
          {matches.length === 0 && <p className={styles.none}>No command starts with that.</p>}
        </div>
      )}
      {showQuickReplies && (
        <div className={styles.quick} role="group" aria-labelledby="quick-replies-label">
          <span id="quick-replies-label" className={styles.quickLabel}>
            Quick replies
          </span>
          {QUICK_REPLIES.map((text) => (
            <button key={text} type="button" className={styles.chip} disabled={disabled} onClick={() => fillBox(text)}>
              {text}
            </button>
          ))}
          <button type="button" className={styles.chip} disabled={disabled} onClick={startCommand}>
            / Commands
          </button>
        </div>
      )}
      {refusal !== null && (
        <p className={styles.refusal} role="alert">
          {refusal}
        </p>
      )}
      <div className={styles.row}>
        {leading}
        <label className={styles.hidden} htmlFor="message-box">
          Message Claude
        </label>
        <textarea
          id="message-box"
          ref={field}
          className={`field ${styles.field}`}
          rows={1}
          placeholder="Message Claude"
          enterKeyHint="send"
          disabled={disabled}
          value={draft}
          onChange={(event) => update(event.target.value)}
          onKeyDown={handleKey}
        />
        <button
          type="button"
          className={`button ${empty ? "" : "button-primary"} ${styles.send}`}
          aria-label="Send message"
          disabled={disabled || empty}
          onClick={submit}
        >
          <SendIcon />
        </button>
      </div>
    </div>
  );
}
