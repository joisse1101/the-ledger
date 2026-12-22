import { describe, expect, it } from "vitest";
import { claudeFailureReason } from "./claudeFailure";

describe("claudeFailureReason", () => {
  it.each([
    "Claude did not answer in time. Retry later.",
    "Claude could not be reached. Sign in to Claude Code, then Retry. (exit 1: boom)",
    "Claude returned no summary. Retry later.",
    "Claude did not answer.",
    "",
  ])("reads 'Claude did not answer.' for %j", (reason) => {
    expect(claudeFailureReason(reason)).toBe("Claude did not answer.");
  });

  it("reads 'Claude did not answer.' when there is no reason", () => {
    expect(claudeFailureReason(undefined)).toBe("Claude did not answer.");
  });

  it.each(["Claude Code was not found. Install it and sign in, then Retry.", "Claude Code could not be started."])(
    "keeps %j, which the user has to act on",
    (reason) => {
      expect(claudeFailureReason(reason)).toBe(reason);
    },
  );

  it("keeps a reason that is not about Claude's answer", () => {
    expect(claudeFailureReason("Nothing new to summarise")).toBe("Nothing new to summarise");
  });
});
