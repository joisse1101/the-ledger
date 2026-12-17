import { useEffect, useRef, useState } from "react";
import { type DisplayEntry, editDiff } from "../../lib/conversation";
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
  /** Shows "Review in Changes" on an edit card; called with the edited file's path. */
  onReview?: (path: string) => void;
}

/** The most diff lines a card shows; the rest is counted, not drawn. */
const MAX_DIFF_LINES = 200;
const EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "MultiEdit", "Write"]);

/** The file path of an edit call whose diff did not build, read defensively from its input JSON. */
function inputPath(inputJson: string): string | null {
  try {
    const input: unknown = JSON.parse(inputJson);
    if (typeof input !== "object" || input === null) return null;
    const path = (input as Record<string, unknown>).file_path;
    return typeof path === "string" && path !== "" ? path : null;
  } catch {
    return null;
  }
}

/** One tool call: its name and main argument on a button, the full input and result below once
 *  opened. Collapsed unless the call is a shell command that failed. */
export function ToolCard({ tool, revealCount = 0, interrupted = false, onReview }: Props) {
  // The user's own choice wins; until then a failed shell command stays open.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const open = chosen ?? tool.defaultOpen;
  const cutShort = tool.result === null && interrupted;
  const failed = tool.result?.isError === true || cutShort;
  const diff = editDiff(tool.name, tool.input);
  const reviewPath = diff?.path ?? (EDIT_TOOLS.has(tool.name) ? inputPath(tool.input) : null);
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
          {diff !== null && (
            <>
              <span className={styles.label}>Changes</span>
              <div className={styles.diff} role="group" aria-label={`Edit of ${diff.path}`}>
                {diff.lines.slice(0, MAX_DIFF_LINES).map((line, index) => (
                  <div key={index} className={styles.diffLine} data-mark={line.mark}>
                    <span className={styles.mark}>{line.mark}</span>
                    <span>{line.text}</span>
                  </div>
                ))}
              </div>
              {diff.lines.length > MAX_DIFF_LINES && (
                <span className={styles.label}>{diff.lines.length - MAX_DIFF_LINES} more lines</span>
              )}
            </>
          )}
          {diff === null && tool.input !== "" && (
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
          {onReview !== undefined && reviewPath !== null && (
            <button type="button" className={`button ${styles.review}`} onClick={() => onReview(reviewPath)}>
              Review in Changes
            </button>
          )}
          {tool.result === null && (
            <span className={styles.label}>{interrupted ? "No result: the session crashed" : "Waiting for the result…"}</span>
          )}
        </div>
      )}
    </div>
  );
}
