import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ScrollableTerminal, useTouchScroll } from "./useTouchScroll";

const ROWS = 10;
const ROW_HEIGHT = 20;
const STEP_PX = 3 * ROW_HEIGHT;

let container: HTMLDivElement;
let xtermElement: HTMLDivElement;
let wheels: WheelEvent[];
let term: ScrollableTerminal;

function touch(type: "touchstart" | "touchmove" | "touchend", y: number): TouchEvent {
  const event = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
  const point = { clientX: 40, clientY: y };
  Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [point] });
  container.dispatchEvent(event);
  return event;
}

function swipe(fromY: number, toY: number): TouchEvent[] {
  touch("touchstart", fromY);
  const moves = [touch("touchmove", toY)];
  touch("touchend", toY);
  return moves;
}

function mount(enabled = true) {
  return renderHook(() => useTouchScroll({ current: container }, { current: term }, enabled));
}

beforeEach(() => {
  container = document.createElement("div");
  Object.defineProperty(container, "clientHeight", { value: ROWS * ROW_HEIGHT });
  xtermElement = document.createElement("div");
  container.appendChild(xtermElement);
  document.body.appendChild(container);
  wheels = [];
  xtermElement.addEventListener("wheel", (event) => wheels.push(event));
  term = { element: xtermElement, rows: ROWS, scrollLines: vi.fn(), modes: { mouseTrackingMode: "any" } };
});

afterEach(() => {
  container.remove();
  vi.restoreAllMocks();
});

describe("useTouchScroll", () => {
  it("dispatches wheel-up events when the finger swipes down", () => {
    mount();

    swipe(100, 100 + 2 * STEP_PX);

    expect(wheels).toHaveLength(2);
    expect(wheels[0].deltaY).toBe(-STEP_PX);
    expect(wheels[0].deltaMode).toBe(0);
    expect(wheels[0].clientX).toBe(40);
    expect(wheels[0].clientY).toBe(100 + 2 * STEP_PX);
  });

  it("dispatches wheel-down events when the finger swipes up", () => {
    mount();

    swipe(300, 300 - STEP_PX);

    expect(wheels).toHaveLength(1);
    expect(wheels[0].deltaY).toBe(STEP_PX);
  });

  it("cancels the browser's scroll when it dispatches wheel events", () => {
    mount();

    const [move] = swipe(100, 100 + STEP_PX);

    expect(move.defaultPrevented).toBe(true);
  });

  it("dispatches nothing and leaves the browser alone on a tap", () => {
    mount();

    const [move] = swipe(100, 103);

    expect(wheels).toHaveLength(0);
    expect(move.defaultPrevented).toBe(false);
  });

  it("scrolls the terminal's own history up and dispatches no wheel event while mouse reporting is off", () => {
    term.modes.mouseTrackingMode = "none";
    mount();

    const [move] = swipe(100, 100 + STEP_PX);

    expect(term.scrollLines).toHaveBeenCalledWith(-3);
    expect(wheels).toHaveLength(0);
    expect(move.defaultPrevented).toBe(true);
  });

  it("scrolls the terminal's own history down when the finger swipes up with mouse reporting off", () => {
    term.modes.mouseTrackingMode = "none";
    mount();

    swipe(300, 300 - STEP_PX);

    expect(term.scrollLines).toHaveBeenCalledWith(3);
  });

  it("does not scroll the terminal's own history while mouse reporting is on", () => {
    mount();

    swipe(100, 100 + STEP_PX);

    expect(term.scrollLines).not.toHaveBeenCalled();
  });

  it("carries leftover travel into the next move", () => {
    mount();

    touch("touchstart", 100);
    touch("touchmove", 100 + STEP_PX - 15);
    touch("touchmove", 100 + STEP_PX + 5);

    expect(wheels).toHaveLength(1);
  });

  it("dispatches nothing when it is not enabled", () => {
    mount(false);

    swipe(100, 100 + STEP_PX);

    expect(wheels).toHaveLength(0);
  });

  it("removes its listeners on unmount", () => {
    const { unmount } = mount();

    unmount();
    swipe(100, 100 + STEP_PX);

    expect(wheels).toHaveLength(0);
  });
});
