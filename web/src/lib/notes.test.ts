import { describe, expect, it } from "vitest";
import { dayWords, isoDay, nextMondayDay, savedToastText, tomorrowDay } from "./notes";

describe("note dates", () => {
  const tuesday = new Date(2026, 11, 15, 8, 30);

  it("gives tomorrow and the next Monday as local days", () => {
    expect(tomorrowDay(tuesday)).toBe("2026-12-16");
    expect(nextMondayDay(tuesday)).toBe("2026-12-21");
  });

  it("gives the Monday a week on when today is a Monday", () => {
    expect(nextMondayDay(new Date(2026, 11, 14))).toBe("2026-12-21");
  });

  it("writes a day in words and a date as YYYY-MM-DD", () => {
    expect(dayWords("2026-12-16")).toBe("Wed 16 Dec");
    expect(isoDay(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("writes the saved toast with the session, issue and reminder when given", () => {
    expect(savedToastText({ kind: "thought" })).toBe("Saved Thought.");
    expect(savedToastText({ kind: "log", sessionTitle: "S", issueTitle: "I", remindOn: "2026-12-16" })).toBe(
      'Saved Log on S, tagged to "I". Reminder: Wed 16 Dec.',
    );
  });
});
