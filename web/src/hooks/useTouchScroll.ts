import { type RefObject, useEffect } from "react";
import { ROWS_PER_STEP, TAP_THRESHOLD_PX, wheelSteps } from "../lib/touchScroll";

/** The part of xterm.js's Terminal this hook reads. */
export interface ScrollableTerminal {
  element: HTMLElement | undefined;
  rows: number;
  scrollLines: (amount: number) => void;
  modes: { mouseTrackingMode: string };
}

/** Turns a vertical swipe on the container into scrolling. While the program has mouse reporting on
 *  (Claude Code) it dispatches wheel events on xterm.js's element, which sends the program the wheel
 *  codes in the encoding it asked for. Otherwise it scrolls xterm.js's own history. */
export function useTouchScroll(
  containerRef: RefObject<HTMLElement | null>,
  termRef: RefObject<ScrollableTerminal | null>,
  enabled: boolean,
): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return;
    let lastY = 0;
    let totalTravel = 0;
    let pendingTravel = 0;

    const onTouchStart = (event: TouchEvent) => {
      lastY = event.touches[0]?.clientY ?? 0;
      totalTravel = 0;
      pendingTravel = 0;
    };

    const onTouchMove = (event: TouchEvent) => {
      const term = termRef.current;
      const touch = event.touches[0];
      if (!term?.element || !touch) return;
      const travel = touch.clientY - lastY;
      lastY = touch.clientY;
      totalTravel += travel;
      pendingTravel += travel;
      if (Math.abs(totalTravel) < TAP_THRESHOLD_PX) return;

      event.preventDefault();
      const rowHeight = container.clientHeight / term.rows;
      const { steps, leftover } = wheelSteps(pendingTravel, rowHeight);
      pendingTravel = leftover;
      if (steps === 0) return;
      if (term.modes.mouseTrackingMode === "none") {
        // xterm.js ignores wheel events and touch drags on its own history, so scroll it directly.
        // A finger moving down shows earlier lines, so the line count is negative.
        term.scrollLines(-steps * ROWS_PER_STEP);
        return;
      }
      // A finger moving down shows earlier lines, which is a wheel turned up (negative deltaY).
      const deltaY = -Math.sign(steps) * ROWS_PER_STEP * rowHeight;
      for (let step = 0; step < Math.abs(steps); step += 1) {
        term.element.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY,
            deltaMode: WheelEvent.DOM_DELTA_PIXEL,
            clientX: touch.clientX,
            clientY: touch.clientY,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    };

    container.addEventListener("touchstart", onTouchStart, { passive: true });
    container.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchmove", onTouchMove);
    };
  }, [containerRef, termRef, enabled]);
}
