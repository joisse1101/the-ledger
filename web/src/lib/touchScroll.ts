/** Finger travel under this many pixels is a tap, not a scroll. */
export const TAP_THRESHOLD_PX = 10;
/** Claude Code moves 3 lines per wheel code, so one wheel step covers three rows of travel. */
export const ROWS_PER_STEP = 3;

export interface WheelSteps {
  /** Whole wheel steps: positive when the finger moved down, negative when it moved up. */
  steps: number;
  /** Travel not yet turned into a step, to carry into the next move. */
  leftover: number;
}

/** Turns finger travel in pixels into whole wheel steps, one per three rows. Travel under the tap
 *  threshold gives no step and is returned whole as the leftover. */
export function wheelSteps(travelPx: number, rowHeightPx: number): WheelSteps {
  const stepPx = ROWS_PER_STEP * rowHeightPx;
  if (Math.abs(travelPx) < TAP_THRESHOLD_PX || stepPx <= 0) return { steps: 0, leftover: travelPx };
  const steps = Math.trunc(travelPx / stepPx);
  return { steps, leftover: travelPx - steps * stepPx };
}
