import { useState } from "react";
import type { DisplayEntry } from "../../lib/conversation";
import { ChevronDownIcon } from "../icons";
import styles from "./ToolCard.module.css";

type Tool = Extract<DisplayEntry, { type: "tool" }>;

/** One tool call: its name and main argument on a button, the full input and result below once
 *  opened. Collapsed unless the call is a shell command that failed. */
export function ToolCard({ tool }: { tool: Tool }) {
  // The user's own choice wins; until then a failed shell command stays open.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? tool.defaultOpen;
  const status = tool.result === null ? "Running" : tool.result.isError ? "Failed" : "";
  const failed = tool.result?.isError === true;

  return (
    <div className={styles.tool}>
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
          {tool.result === null && <span className={styles.label}>Waiting for the result…</span>}
        </div>
      )}
    </div>
  );
}
