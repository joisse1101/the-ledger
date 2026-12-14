import { useEffect, useRef, useState } from "react";
import type { DisplayEntry } from "../../lib/conversation";
import { ChevronDownIcon } from "../icons";
import styles from "./ToolCard.module.css";

type Tool = Extract<DisplayEntry, { type: "tool" }>;

interface Props {
  tool: Tool;
  /** Raised each time the page asks to show this card (such as "Show the last error"): the card
   *  opens and scrolls into view. Leave it at 0 for a card nobody asked for. */
  revealCount?: number;
  /** The session crashed while this call ran: with no result it reads Failed, not Running. */
  interrupted?: boolean;
}

/** One tool call: its name and main argument on a button, the full input and result below once
 *  opened. Collapsed unless the call is a shell command that failed. */
export function ToolCard({ tool, revealCount = 0, interrupted = false }: Props) {
  // The user's own choice wins; until then a failed shell command stays open.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const open = chosen ?? tool.defaultOpen;
  const cutShort = tool.result === null && interrupted;
  const failed = tool.result?.isError === true || cutShort;
  const status = tool.result === null ? (interrupted ? "Failed" : "Running") : failed ? "Failed" : "";

  useEffect(() => {
    if (revealCount === 0) return;
    setChosen(true);
    card.current?.scrollIntoView?.({ block: "center" });
  }, [revealCount]);

  return (
    <div ref={card} className={styles.tool} data-tool-id={tool.toolId ?? undefined}>
      <button type="button" className={styles.head} aria-expanded={open} onClick={() => setChosen(!open)}>
        <span className={styles.name}>{tool.name}</span>
        <span className={styles.arg}>{tool.summary}</span>
        {status !== "" && <span className={failed ? styles.failed : styles.status}>{status}</span>}
        <span className={open ? styles.chevronUp : styles.chevron}>
          <ChevronDownIcon />
        </span>
      </button>
      {open && (
        <div className={styles.body}>
          {tool.input !== "" && (
            <>
              <span className={styles.label}>Input</span>
              <pre className={styles.pre}>{tool.input}</pre>
            </>
          )}
          {tool.result !== null && (
            <>
              <span className={styles.label}>{failed ? "Error" : "Result"}</span>
              <pre className={styles.pre}>
                {tool.result.text === "" ? "(no output)" : tool.result.text}
                {tool.result.truncated ? "\n… (shortened)" : ""}
              </pre>
            </>
          )}
          {tool.result === null && (
            <span className={styles.label}>{interrupted ? "No result: the session crashed" : "Waiting for the result…"}</span>
          )}
        </div>
      )}
    </div>
  );
}
