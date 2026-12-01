import { describe, expect, it } from "vitest";
import { TAP_THRESHOLD_PX, wheelSteps } from "./touchScroll";

const ROW = 20;
const STEP = 3 * ROW;

describe("wheelSteps", () => {
  it("gives no step and keeps the travel when it is under the tap threshold", () => {
    expect(wheelSteps(TAP_THRESHOLD_PX - 1, ROW)).toEqual({ steps: 0, leftover: TAP_THRESHOLD_PX - 1 });
    expect(wheelSteps(-(TAP_THRESHOLD_PX - 1), ROW)).toEqual({ steps: 0, leftover: -(TAP_THRESHOLD_PX - 1) });
  });

  it("gives no step when the travel is past the threshold but short of three rows", () => {
    expect(wheelSteps(STEP - 1, ROW)).toEqual({ steps: 0, leftover: STEP - 1 });
  });

  it("gives one positive step per three rows when the finger moves down", () => {
    expect(wheelSteps(STEP, ROW)).toEqual({ steps: 1, leftover: 0 });
    expect(wheelSteps(2 * STEP, ROW).steps).toBe(2);
  });

  it("gives one negative step per three rows when the finger moves up", () => {
    expect(wheelSteps(-STEP, ROW)).toEqual({ steps: -1, leftover: 0 });
    expect(wheelSteps(-2 * STEP, ROW).steps).toBe(-2);
  });

  it("returns the travel beyond whole steps as the leftover", () => {
    expect(wheelSteps(STEP + 7, ROW)).toEqual({ steps: 1, leftover: 7 });
    expect(wheelSteps(-(STEP + 7), ROW)).toEqual({ steps: -1, leftover: -7 });
  });

  it("makes a step once leftover from one move is added to the next", () => {
    const first = wheelSteps(STEP - 15, ROW);
    const second = wheelSteps(first.leftover + 15, ROW);

    expect(first.steps).toBe(0);
    expect(second.steps).toBe(1);
  });

  it("gives no step when the row height is zero", () => {
    expect(wheelSteps(100, 0)).toEqual({ steps: 0, leftover: 100 });
  });
});
