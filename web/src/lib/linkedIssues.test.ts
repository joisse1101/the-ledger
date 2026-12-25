import { describe, expect, it } from "vitest";
import type { LinkedIssue } from "../api/types";
import {
  STATE_WORDS,
  addedText,
  allClosedText,
  checkedLine,
  checkedSaid,
  closedCount,
  closedLine,
  isAllClosed,
  issueLine,
  issueState,
  linkHint,
  linkedLine,
  numberHint,
  reasonWords,
  removeLabel,
  removedText,
  unlinkedText,
} from "./linkedIssues";

const GITHUB = { provider: "github", label: "alice/mock-app #12" } as const;
const GITLAB = { provider: "gitlab", label: "gitlab.example.com/bob/mock-api #45" } as const;

describe("the words for linked issues", () => {
  it("names the repo of a plain number in the hint, when there is one", () => {
    expect(linkHint("alice/mock-app")).toBe(
      "A GitHub or GitLab issue link, or a number such as #123 for alice/mock-app. Status is checked later, only when you ask.",
    );
    expect(linkHint(undefined)).toBe("A full GitHub or GitLab issue link. Status is checked later, only when you ask.");
  });

  it("announces what was added and removed", () => {
    expect(addedText([GITHUB], 2)).toBe("Added GitHub alice/mock-app #12. 2 linked.");
    expect(addedText([GITHUB, GITLAB], 2)).toBe(
      "Added GitHub alice/mock-app #12, GitLab gitlab.example.com/bob/mock-api #45. 2 linked.",
    );
    expect(addedText([], 1)).toBe("");
    expect(removedText(GITHUB)).toBe("Removed GitHub alice/mock-app #12.");
    expect(removeLabel(GITHUB)).toBe("Remove GitHub issue alice/mock-app #12");
  });

  it("says how many issues are linked", () => {
    expect(linkedLine(0)).toBeNull();
    expect(linkedLine(1)).toBe("1 issue is linked.");
    expect(linkedLine(2)).toBe("2 issues are linked.");
  });
});

const at = (h: number, m = 0) => new Date(2026, 11, 15, h, m).toISOString();

function issue(status: LinkedIssue["status"], error: LinkedIssue["error"] = "", checked_at: string | null = at(6)): LinkedIssue {
  return {
    id: 1, provider: "github", host: "github.com", repo: "alice/mock-app", number: 12,
    url: "https://example.com/alice/mock-app/issues/12", label: "alice/mock-app #12", title: "", status, error, checked_at,
  };
}

const unchecked = issue("not-checked", "", null);

describe("the status of linked issues", () => {
  it("has words for each status, and a failure outranks the status before it", () => {
    expect((["not-checked", "open", "closed", "not-planned"] as const).map((status) => STATE_WORDS[issueState(issue(status))])).toEqual([
      "Not checked", "Open", "Closed", "Closed as not planned",
    ]);
    expect(STATE_WORDS[issueState(issue("closed", "not-found"))]).toBe("Couldn’t check");
  });

  it("says why a check failed, naming the tool of the issue's server", () => {
    expect(reasonWords(issue("open"))).toBe("");
    expect(reasonWords(issue("open", "not-found"))).toBe("No access, or the issue was not found.");
    expect(reasonWords(issue("open", "no-cli"))).toBe("The GitHub command-line tool is not installed or not signed in.");
    expect(reasonWords({ provider: "gitlab", error: "no-cli" })).toBe("The GitLab command-line tool is not installed or not signed in.");
    expect(reasonWords(issue("open", "unreachable"))).toBe("The server could not be reached.");
    expect(reasonWords(issue("open", "failed"))).toBe("The check did not work. Try again later.");
  });

  it("is all closed only with issues that were each checked, without a failure, and closed either way", () => {
    expect(isAllClosed([])).toBe(false);
    expect(isAllClosed([issue("closed"), issue("closed")])).toBe(true);
    expect(isAllClosed([issue("closed"), issue("not-planned")])).toBe(true);
    expect(isAllClosed([issue("closed"), issue("open")])).toBe(false);
    expect(isAllClosed([issue("closed"), unchecked])).toBe(false);
    expect(isAllClosed([issue("closed"), issue("closed", "no-cli")])).toBe(false);
  });

  it("counts the closed ones, and says so only when all were checked and one is open", () => {
    const mixed = [issue("open"), issue("closed"), issue("not-planned")];
    expect(closedCount(mixed)).toBe(2);
    expect(closedLine(mixed)).toBe("2 of 3 closed.");
    expect(closedLine([issue("closed")])).toBeNull();
    expect(closedLine([issue("open"), unchecked])).toBeNull();
    expect(closedLine([issue("open"), issue("closed", "not-found")])).toBeNull();
    expect(allClosedText(1)).toBe("The 1 issue is closed.");
    expect(allClosedText(2)).toBe("All 2 issues are closed.");
  });

  it("takes the time line from the newest check, with issues that were never checked among them", () => {
    const now = new Date(2026, 11, 15, 8, 0);
    expect(checkedLine([], now)).toBe("Not checked yet");
    expect(checkedLine([unchecked], now)).toBe("Not checked yet");
    expect(checkedLine([issue("open", "", at(3)), unchecked, issue("open", "", at(6))], now)).toBe("Checked 2 h ago");
    expect(checkedLine([issue("open", "", at(8))], now)).toBe("Checked just now");
  });

  it("counts one and several issues on a row's line", () => {
    const now = new Date(2026, 11, 15, 8, 0);
    expect(issueLine([issue("open")], now)).toBe("1 issue: 1 open · checked 2 h ago");
    expect(issueLine([issue("open"), issue("closed")], now)).toBe("2 issues: 1 open, 1 closed · checked 2 h ago");
    expect(issueLine([issue("closed", "", at(8))], now)).toBe("1 issue: 1 closed · checked just now");
  });

  it("counts closed as not planned as closed, and names failed and unchecked ones, on a row's line", () => {
    const now = new Date(2026, 11, 15, 8, 0);
    expect(issueLine([issue("closed"), issue("not-planned")], now)).toBe("2 issues: 2 closed · checked 2 h ago");
    expect(issueLine([issue("closed"), issue("open", "not-found")], now)).toBe("2 issues: 1 closed, 1 couldn’t check · checked 2 h ago");
    expect(issueLine([issue("closed"), unchecked], now)).toBe("2 issues: 1 closed, 1 not checked · checked 2 h ago");
    expect(issueLine([issue("open"), issue("not-planned"), issue("closed", "no-cli"), unchecked], now)).toBe(
      "4 issues: 1 open, 1 closed, 1 couldn’t check, 1 not checked · checked 2 h ago",
    );
  });

  it("says on a row's line that nothing was checked yet", () => {
    const now = new Date(2026, 11, 15, 8, 0);
    expect(issueLine([unchecked], now)).toBe("1 issue · not checked yet");
    expect(issueLine([unchecked, unchecked], now)).toBe("2 issues · not checked yet");
  });

  it("announces what a check found", () => {
    expect(checkedSaid([issue("open"), issue("closed")])).toBe("Checked. 1 of 2 closed.");
    expect(checkedSaid([issue("closed"), issue("not-planned")])).toBe("Checked. All 2 issues are closed.");
    expect(checkedSaid([issue("closed"), issue("open", "not-found")])).toBe("Checked. 1 issue couldn’t be checked.");
  });

  it("words a removal and the hint of the trail's field", () => {
    expect(unlinkedText(GITLAB)).toBe("Removed the link to gitlab.example.com/bob/mock-api #45. Nothing changed on GitLab.");
    expect(numberHint("alice/mock-app")).toBe("A number is read as an issue of alice/mock-app.");
    expect(numberHint(undefined)).toBe("Paste a full GitHub or GitLab issue link.");
  });
});
