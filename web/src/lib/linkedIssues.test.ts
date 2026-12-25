import { describe, expect, it } from "vitest";
import { addedText, linkHint, linkedLine, removeLabel, removedText } from "./linkedIssues";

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
