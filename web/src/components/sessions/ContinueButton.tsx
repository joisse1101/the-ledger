import type { HandoverView } from "../../api/types";
import type { ContinueSource } from "../../lib/continueDialog";
import { HintTip } from "../HintTip";

const TIP = "Choose where to carry on. Nothing changes until you copy a command or prompt.";

/** What Continue opens for a handed-over session: its handover's follow-up. Null when there is none yet (the
 *  card offers to create it) or it is Done. */
export function handoverContinue(handover: HandoverView | null | undefined, project: string): ContinueSource | null {
  const followUp = handover?.follow_up;
  if (!followUp || followUp.status === "done") return null;
  return { id: followUp.id, title: followUp.title, status: followUp.status, kind: "handover", project };
}

/** Continue on a session card, or as an icon on a list row. */
export function ContinueButton({ onPress, compact = false }: { onPress: () => void; compact?: boolean }) {
  const press = (event: React.MouseEvent) => {
    // A row opens its session when clicked; Continue must not.
    event.stopPropagation();
    onPress();
  };
  if (compact) {
    return (
      <button type="button" className="icon-button" aria-label="Continue" title={`Continue. ${TIP}`} onClick={press}>
        <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </button>
    );
  }
  return (
    <HintTip text={TIP}>
      {(tipId) => (
        <button type="button" className="button" aria-describedby={tipId} onClick={press}>
          Continue
        </button>
      )}
    </HintTip>
  );
}
