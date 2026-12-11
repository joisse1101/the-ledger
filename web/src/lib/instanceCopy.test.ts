import { describe, expect, it } from "vitest";
import { describeInstance } from "./instanceCopy";

describe("describeInstance", () => {
  it("adds a v and cuts the commit to 7 characters for an installed release", () => {
    const copy = describeInstance({ role: "stable", version: "1.0.0", commit: "4491750abcdef0123456789" });

    expect(copy).toEqual({
      kind: "installed",
      summary: "You are using the installed release.",
      version: "v1.0.0",
      versionNote: null,
      commit: "4491750",
    });
  });

  it("shows a pull-request build version as it is", () => {
    const copy = describeInstance({ role: "stable", version: "pr-98-425056d", commit: "425056dffff" });

    expect(copy.version).toBe("pr-98-425056d");
    expect(copy.commit).toBe("425056d");
  });

  it("says a source checkout has no version and no commit", () => {
    const copy = describeInstance({ role: "dev", version: null, commit: null });

    expect(copy).toEqual({
      kind: "checkout",
      summary: "You are using a source checkout, not the installed release. It has no version of its own.",
      version: "Not versioned",
      versionNote: null,
      commit: "None recorded",
    });
  });

  it("says the release file is unreadable when a stable copy has no version", () => {
    const copy = describeInstance({ role: "stable", version: null, commit: null });

    expect(copy).toEqual({
      kind: "unreadable",
      summary: "You are using the installed release, but its release file could not be read.",
      version: "Unknown",
      versionNote: "ledger-release.json is unreadable",
      commit: "Unknown",
    });
  });
});
