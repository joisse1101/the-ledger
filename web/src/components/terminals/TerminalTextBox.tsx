import { type FormEvent, useRef, useState } from "react";
import styles from "./TerminalTextBox.module.css";

const ENTER = "\r";

interface TerminalTextBoxProps {
  /** Delivers one input frame to the session. */
  onSend: (data: string) => void;
  disabled: boolean;
  /** Whether Send is styled as the view's primary action. Pass false while another primary button shows. */
  primary?: boolean;
}

/** A phone's own keyboard, with its suggestions and corrections, types into this single-line box. Only
 *  the final text reaches the session: Send adds Enter as a separate frame (Claude Code reads one chunk
 *  ending in a carriage return as a pasted line break), Insert adds none. */
export function TerminalTextBox({ onSend, disabled, primary = true }: TerminalTextBoxProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");

  function finish() {
    setText("");
    inputRef.current?.focus();
  }

  function send(event: FormEvent) {
    event.preventDefault();
    if (text) onSend(text);
    onSend(ENTER);
    finish();
  }

  function insert() {
    if (!text) return;
    onSend(text);
    finish();
  }

  return (
    <form className={styles.form} onSubmit={send}>
      <input
        ref={inputRef}
        className={`field ${styles.input}`}
        type="text"
        value={text}
        onChange={(event) => setText(event.target.value)}
        enterKeyHint="send"
        aria-label="Text to send to the terminal"
        autoCapitalize="off"
        disabled={disabled}
      />
      <button
        type="submit"
        className={`button ${primary ? "button-primary " : ""}${styles.action}`}
        disabled={disabled}
        // Keeps the input focused, so the phone keyboard stays up while a button is tapped.
        onPointerDown={(event) => event.preventDefault()}
      >
        Send
      </button>
      <button
        type="button"
        className={`button ${styles.action}`}
        aria-label="Insert without Enter"
        title="Insert the text without pressing Enter"
        disabled={disabled}
        onPointerDown={(event) => event.preventDefault()}
        onClick={insert}
      >
        Insert
      </button>
    </form>
  );
}
