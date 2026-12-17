import { describe, expect, it } from "vitest";
import { repoRelativePath } from "./repoPath";

describe("repoRelativePath", () => {
  it("strips a Windows folder whatever the case and separators", () => {
    expect(repoRelativePath("c:\\Users\\alice\\Mock-Repo\\src\\a.ts", "C:\\Users\\alice\\mock-repo")).toBe("src/a.ts");
  });

  it("strips a POSIX folder, also when it ends with a slash", () => {
    expect(repoRelativePath("/home/alice/repo/src/a.ts", "/home/alice/repo/")).toBe("src/a.ts");
  });

  it("keeps POSIX case significant", () => {
    expect(repoRelativePath("/home/alice/Repo/a.ts", "/home/alice/repo")).toBe("/home/alice/Repo/a.ts");
  });

  it("leaves an already relative path alone", () => {
    expect(repoRelativePath("src/a.ts", "/home/alice/repo")).toBe("src/a.ts");
  });

  it("only unifies separators for a path outside the folder", () => {
    expect(repoRelativePath("C:\\other\\a.ts", "C:\\repo")).toBe("C:/other/a.ts");
  });

  it("does not treat a sibling folder with the same prefix as inside", () => {
    expect(repoRelativePath("/home/alice/repo2/a.ts", "/home/alice/repo")).toBe("/home/alice/repo2/a.ts");
  });

  it("unifies separators when the folder is unknown", () => {
    expect(repoRelativePath("src\\a.ts", null)).toBe("src/a.ts");
  });
});
