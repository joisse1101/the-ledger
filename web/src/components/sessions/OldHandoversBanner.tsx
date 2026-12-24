import type { Ref } from "react";
import { HintTip } from "../HintTip";
import styles from "./OldHandoversBanner.module.css";

/** How many handovers have waited more than 7 days, with the way into the checklist. Shown on this PC only. */
export function OldHandoversBanner({
  count,
  buttonRef,
  onReview,
}: {
  count: number;
  buttonRef: Ref<HTMLButtonElement>;
  onReview: () => void;
}) {
  return (
    <div className={styles.banner}>
      <p>
        <b>{count === 1 ? "1 handover has" : `${count} handovers have`} waited more than 7 days.</b> Some may already be continued.
      </p>
      <HintTip text="Opens a checklist. Nothing is marked done until you press the button there." align="end">
        {(tipId) => (
          <button ref={buttonRef} type="button" className="button" aria-describedby={tipId} onClick={onReview}>
            Review old handovers
          </button>
        )}
      </HintTip>
    </div>
  );
}
