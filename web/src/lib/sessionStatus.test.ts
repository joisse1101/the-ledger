import { describe, expect, it } from "vitest";
import type { LiveStatus } from "../api/types";
import { claudeCallBlockReason, ONGOING_STATUSES } from "./sessionStatus";

describe("claudeCallBlockReason", () => {
  const cases: [LiveStatus | null | undefined, string | null][] = [
    ["working", "A turn is running. Wait until it ends."],
    ["working-in-background", "A turn is running. Wait until it ends."],
    ["needs-you", "Answer the question first."],
    [null, "Status could not be read."],
    [undefined, "Status could not be read."],
    ["your-turn", null],
    ["handed-over", null],
    ["ended", null],
  ];

  it.each(cases)("for %s returns %s", (status, reason) => {
    expect(claudeCallBlockReason(status)).toBe(reason);
  });
});

describe("ONGOING_STATUSES", () => {
  it("holds the four statuses of a session that is still going", () => {
    expect([...ONGOING_STATUSES].sort()).toEqual(["needs-you", "working", "working-in-background", "your-turn"]);
  });
});
