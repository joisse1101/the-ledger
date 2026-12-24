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

/** Continue on a Timeline card. */
export function ContinueButton({ onPress }: { onPress: () => void }) {
  return (
    <HintTip text={TIP}>
      {(tipId) => (
        <button type="button" className="button" aria-describedby={tipId} onClick={onPress}>
          Continue
        </button>
      )}
    </HintTip>
  );
}
