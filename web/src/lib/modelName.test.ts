import { describe, expect, it } from "vitest";
import { modelName } from "./modelName";

describe("modelName", () => {
  it("names a family-first id with its version", () => {
    expect(modelName("claude-opus-4-5")).toBe("Opus 4.5");
    expect(modelName("claude-sonnet-4")).toBe("Sonnet 4");
    expect(modelName("claude-haiku-4-5")).toBe("Haiku 4.5");
  });

  it("drops a trailing date", () => {
    expect(modelName("claude-sonnet-4-5-20250929")).toBe("Sonnet 4.5");
  });

  it("drops a trailing context suffix", () => {
    expect(modelName("claude-opus-4-5[1m]")).toBe("Opus 4.5");
  });

  it("names a version-first id", () => {
    expect(modelName("claude-3-5-sonnet-20241022")).toBe("Sonnet 3.5");
    expect(modelName("claude-3-opus-20240229")).toBe("Opus 3");
  });

  it("returns an unknown id unchanged", () => {
    expect(modelName("mock-model-1")).toBe("mock-model-1");
    expect(modelName("claude-mystery-9")).toBe("claude-mystery-9");
    expect(modelName("")).toBe("");
  });
});
