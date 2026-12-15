import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../api/client";
import { useAnswerDecision, usePendingDecision } from "../../api/queries";
import type { DecisionAnswer, PendingDecision } from "../../api/types";
import { QUESTION_TOOL } from "../../api/types";
import { DecisionPrompt } from "../sessions/DecisionPrompt";
import styles from "./PromptDock.module.css";

const PLAN_TOOL = "ExitPlanMode";

interface CardProps {
  decision: PendingDecision;
  /** Disables every control: an answer is being sent, or the PC cannot be reached. */
  busy: boolean;
  /** `outcome` is what the settled card says once this answer is sent. */
  onAnswer: (answer: DecisionAnswer, outcome: string) => void;
}

const textField = (input: Record<string, unknown>, field: string): string =>
  typeof input[field] === "string" ? input[field] : "";

/** What the tool wants to run: its command, else its input as JSON without the description. */
function commandText(input: Record<string, unknown>): string {
  const command = textField(input, "command");
  if (command !== "") return command;
  const { description: _description, ...rest } = input;
  return JSON.stringify(rest, null, 2);
}

const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);

/** A tool-permission request: the description above the command, then Deny and Allow as a pair
 *  and Always allow as a link-style button under them on a phone and beside them on wide screens. */
function PermissionCard({ decision, busy, onAnswer }: CardProps) {
  const description = textField(decision.tool_input, "description");
  const shell = SHELL_TOOLS.has(decision.tool_name);
  return (
    <div className={styles.card} role="group" aria-label={`Permission request: ${decision.tool_name}`}>
      <p className={styles.heading}>{shell ? "Claude wants to run a command" : `Claude wants to use ${decision.tool_name}`}</p>
      {description !== "" && (
        <div className={styles.field}>
          <span className={styles.label}>Description</span>
          <p className={styles.description}>{description}</p>
        </div>
      )}
      <div className={styles.field}>
        <span className={styles.label}>{shell ? "Command" : "Input"}</span>
        <pre className={styles.command}>{commandText(decision.tool_input)}</pre>
      </div>
      <div className={styles.answers}>
        <div className={styles.pair}>
          <button type="button" className="button button-danger" disabled={busy} onClick={() => onAnswer({ decision: "deny" }, "Denied")}>
            Deny
          </button>
          <button type="button" className="button button-primary" disabled={busy} onClick={() => onAnswer({ decision: "allow" }, "Allowed")}>
            Allow
          </button>
        </div>
        <button
          type="button"
          className={styles.linkbtn}
          disabled={busy}
          onClick={() => onAnswer({ decision: "allow", always: true }, "Always allowed")}
        >
          Always allow
        </button>
      </div>
    </div>
  );
}

/** A finished plan: its text, Approve, and Keep planning with an optional note that reaches the
 *  session as the reason. */
function PlanCard({ decision, busy, onAnswer }: CardProps) {
  const [note, setNote] = useState("");
  const trimmed = note.trim();
  return (
    <div className={styles.card} role="group" aria-label="Plan ready">
      <p className={styles.heading}>Claude has a plan</p>
      <pre className={styles.plan}>{textField(decision.tool_input, "plan")}</pre>
      <label className={styles.note}>
        <span className={styles.description}>Note for Claude (optional)</span>
        <input type="text" value={note} maxLength={500} disabled={busy} onChange={(event) => setNote(event.target.value)} />
      </label>
      <div className={styles.actions}>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => onAnswer(trimmed === "" ? { decision: "deny" } : { decision: "deny", reason: trimmed }, "Kept planning")}
        >
          Keep planning
        </button>
        <button type="button" className="button button-primary" disabled={busy} onClick={() => onAnswer({ decision: "allow" }, "Plan approved")}>
          Approve
        </button>
      </div>
    </div>
  );
}

/** A prompt that vanished without this view answering it was settled in the Live list, on another
 *  device or by auto-approve. The pending-decision route does not say how, so the label stays
 *  neutral; the tool card shows whether the tool then ran. */
const OUTCOME_ELSEWHERE = "Answered elsewhere";

/** The session's oldest pending prompt, above the message box: a permission card, a question or a
 *  plan. It reads the prompt and answers it through the same routes the Live list uses, so a prompt
 *  answered there leaves here too and is shown as settled. `sessionId` is the Claude session id. */
const RECONNECT_TO_ANSWER = "Reconnect to answer";

/** `offline`: the view cannot reach the session, so the card stays but cannot be answered. */
export function PromptDock({ sessionId, offline = false }: { sessionId: string | null; offline?: boolean }) {
  const pending = usePendingDecision(sessionId);
  const answer = useAnswerDecision(sessionId ?? "");
  const decision = pending.data?.pending_decision ?? null;
  const decisionId = decision?.id ?? null;

  const previous = useRef<PendingDecision | null>(null);
  const answered = useRef<{ id: string; outcome: string } | null>(null);
  const [settled, setSettled] = useState<{ tool: string; outcome: string } | null>(null);

  useEffect(() => {
    const gone = previous.current;
    previous.current = decision;
    if (decisionId !== null) {
      setSettled(null);
      answer.reset();
    } else if (gone !== null) {
      const mine = answered.current?.id === gone.id ? answered.current.outcome : OUTCOME_ELSEWHERE;
      setSettled({ tool: gone.tool_name, outcome: mine });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `answer` is a fresh object every render
  }, [decisionId]);

  const send = (promptId: string, body: DecisionAnswer, outcome: string) => {
    answered.current = { id: promptId, outcome };
    answer.mutate({ promptId, answer: body });
  };

  const tooLate = answer.error instanceof ApiError && answer.error.status === 409;
  const failure = answer.error !== null && !tooLate ? answer.error.message : null;

  if (decision === null) {
    return settled === null ? null : (
      <p className={styles.settled} role="status">
        {settled.tool === PLAN_TOOL ? "Plan" : settled.tool}: {settled.outcome}
      </p>
    );
  }

  const busy = answer.isPending || offline;
  const props: CardProps = { decision, busy, onAnswer: (body, outcome) => send(decision.id, body, outcome) };
  return (
    <div className={styles.dock}>
      {decision.tool_name === QUESTION_TOOL ? (
        <DecisionPrompt
          key={decision.id}
          decision={decision}
          busy={busy}
          onAnswer={(body) => send(decision.id, body, "Answered")}
        />
      ) : decision.tool_name === PLAN_TOOL ? (
        <PlanCard key={decision.id} {...props} />
      ) : (
        <PermissionCard key={decision.id} {...props} />
      )}
      {offline && (
        <p className={styles.reconnect} role="status">
          {RECONNECT_TO_ANSWER}
        </p>
      )}
      {tooLate && <p role="alert">That prompt was already answered somewhere else.</p>}
      {failure !== null && <p role="alert">{failure}</p>}
    </div>
  );
}
