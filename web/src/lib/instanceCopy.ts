import type { InstanceInfo } from "../api/types";

/** The words the "About this copy" card shows for one instance. */
export interface InstanceCopy {
  kind: "installed" | "checkout" | "unreadable";
  summary: string;
  version: string;
  /** Extra words beside the version; only set when the release file could not be read. */
  versionNote: string | null;
  commit: string;
}

const SHORT_COMMIT_LENGTH = 7;

/** The release builder writes "1.4.0" without a "v" and "pr-98-425056d" for a PR build: only the first gets one. */
function displayVersion(version: string): string {
  return /^\d/.test(version) ? `v${version}` : version;
}

/** Turns the instance data into the card's wording: a dev copy is a checkout, a stable copy with a
 *  version is installed, and a stable copy with none has a release file that could not be read. */
export function describeInstance(instance: InstanceInfo): InstanceCopy {
  if (instance.role === "dev") {
    return {
      kind: "checkout",
      summary: "You are using a source checkout, not the installed release. It has no version of its own.",
      version: "Not versioned",
      versionNote: null,
      commit: "None recorded",
    };
  }
  if (instance.version === null) {
    return {
      kind: "unreadable",
      summary: "You are using the installed release, but its release file could not be read.",
      version: "Unknown",
      versionNote: "ledger-release.json is unreadable",
      commit: "Unknown",
    };
  }
  return {
    kind: "installed",
    summary: "You are using the installed release.",
    version: displayVersion(instance.version),
    versionNote: null,
    commit: instance.commit === null ? "None recorded" : instance.commit.slice(0, SHORT_COMMIT_LENGTH),
  };
}
